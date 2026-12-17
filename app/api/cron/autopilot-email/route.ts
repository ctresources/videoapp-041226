import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AUTOPILOT_PROFILE_SELECT, autopilotEligible, mondayFor, zoneOf, type AutopilotProfile } from "@/lib/autopilot";
import { sendAutopilotWeek } from "@/lib/email";
import { hubAlert, weekReadyText } from "@/lib/exp-hub/sparklee";

export const dynamic = "force-dynamic";
// Without this the job replays saved replies: see cron/ai-visibility (2026-12-01).
export const fetchCache = "force-no-store";
export const maxDuration = 300;

/**
 * GET /api/cron/autopilot-email — Monday morning (vercel.json).
 *
 * "Your week is ready" to every account whose Sunday drafts are written and
 * waiting. Only the Sunday drafts count; asked-for ideas are already in front
 * of whoever asked.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select(AUTOPILOT_PROFILE_SELECT)
    .eq("autopilot_enabled", true);
  const profiles = ((data ?? []) as AutopilotProfile[]).filter((p) => autopilotEligible(p) && !!p.email);

  let sent = 0;
  let hub = 0;
  for (const p of profiles) {
    const monday = mondayFor(new Date(), zoneOf(p));
    const { data: drafts } = await admin
      .from("autopilot_drafts")
      .select("kind")
      .eq("user_id", p.id)
      .eq("week_of", monday)
      .eq("requested", false)
      .eq("status", "draft");
    const list = (drafts ?? []) as { kind: string }[];
    if (!list.length) continue;
    const videos = list.filter((d) => d.kind === "video").length;
    const blogs = list.filter((d) => d.kind === "blog").length;
    const ok = await sendAutopilotWeek({ email: p.email!, name: p.full_name, videos, blogs, monday });
    if (ok) sent++;
    // And in the eXp Hub, for an agent who connected it (2026-12-17).
    if (await hubAlert(admin, p.id, weekReadyText(videos, blogs))) hub++;
  }
  return NextResponse.json({ accounts: profiles.length, sent, hub });
}
