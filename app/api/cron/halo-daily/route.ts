import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autopilotEligible, skipPastDrafts } from "@/lib/autopilot";
import { HALO_PROFILE_SELECT, morningRun, type HaloProfile } from "@/lib/halo";
import { HOLIDAY_PROFILE_SELECT, draftHolidays, type HolidayProfile } from "@/lib/holiday-reels";
import { PAID_TIERS } from "@/lib/utils/plan-features";
import { REMINDER_PROFILE_SELECT, refreshReminders, type ReminderProfile } from "@/lib/reminders";

export const dynamic = "force-dynamic";
// Without this the job replays saved replies: see cron/ai-visibility (2026-12-01).
export const fetchCache = "force-no-store";
export const maxDuration = 800;

/**
 * GET /api/cron/halo-daily — every morning (vercel.json).
 *
 * For each paid agent with a Halo site: read the sites for new pages and
 * changes, then write drafts for the open Halo days in the next ten
 * (lib/halo/index.ts). A few agents at a time; each draft is a writer call of
 * about a minute.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  // Every account's drafts, Halo or not, whose day has passed (2026-12-01).
  const skipped = await skipPastDrafts(admin);
  // Holiday reels (2026-12-02): every paid account, Halo site or not.
  const holidays = await draftAllHolidays(admin);
  // Birthdays and home anniversaries from BoldTrail (2026-12-02).
  const reminders = await refreshAllReminders(admin);
  const { data: siteRows } = await admin.from("halo_sites").select("user_id");
  const userIds = Array.from(new Set(((siteRows ?? []) as { user_id: string }[]).map((r) => r.user_id)));
  if (!userIds.length) return NextResponse.json({ accounts: 0, skipped, holidays, reminders });

  const { data } = await admin.from("profiles").select(HALO_PROFILE_SELECT).in("id", userIds);
  const profiles = ((data ?? []) as HaloProfile[]).filter(autopilotEligible);

  const results: { userId: string; checked: number; drafts: number; error?: string }[] = [];
  const queue = [...profiles];
  async function worker() {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        results.push({ userId: p.id, ...(await morningRun(admin, p)) });
      } catch (err) {
        results.push({ userId: p.id, checked: 0, drafts: 0, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, profiles.length) }, worker));
  return NextResponse.json({ accounts: profiles.length, skipped, holidays, reminders, results });
}

/** Reads BoldTrail and writes the week's birthday and anniversary cards, for paid accounts with BoldTrail. */
async function refreshAllReminders(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  try {
    const { data: tokens } = await admin.from("integration_tokens").select("user_id").eq("provider", "boldtrail");
    const ids = ((tokens ?? []) as { user_id: string }[]).map((t) => t.user_id);
    if (!ids.length) return 0;
    const { data } = await admin.from("profiles").select(REMINDER_PROFILE_SELECT).in("id", ids);
    let made = 0;
    for (const p of ((data ?? []) as ReminderProfile[]).filter(autopilotEligible)) {
      made += (await refreshReminders(admin, p).catch((err) => { console.error("[reminders]", p.id, err instanceof Error ? err.message : err); return { drafted: 0 }; })).drafted;
    }
    return made;
  } catch (err) {
    console.error("[reminders] run:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/** Drafts the holidays coming up for every paid account with holiday reels on. */
async function draftAllHolidays(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  try {
    const { data } = await admin.from("profiles").select(HOLIDAY_PROFILE_SELECT)
      .or(`subscription_tier.in.(${PAID_TIERS.join(",")}),role.in.(admin,staff)`);
    let made = 0;
    for (const p of ((data ?? []) as HolidayProfile[]).filter(autopilotEligible)) {
      made += await draftHolidays(admin, p).catch((err) => { console.error("[holiday-reels]", p.id, err instanceof Error ? err.message : err); return 0; });
    }
    return made;
  } catch (err) {
    console.error("[holiday-reels] run:", err instanceof Error ? err.message : err);
    return 0;
  }
}
