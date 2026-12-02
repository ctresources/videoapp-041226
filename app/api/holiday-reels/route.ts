import { NextRequest, NextResponse } from "next/server";
import { haloSession } from "@/lib/halo/session";
import { HOLIDAY_PROFILE_SELECT, applyHolidaySettings, draftHolidays, settingsOf, type HolidayDraftSetup, type HolidayProfile } from "@/lib/holiday-reels";
import { sanitizeHolidaySettings } from "@/lib/holiday-reels/settings";
import { scriptWithoutRepeats } from "@/lib/utils/script-assembly";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Holiday reels on AutoSparks (2026-12-02, the owner's approved mockup).
 * GET  — the agent's choices.
 * POST { action: "settings", settings }               save them; drafts follow
 * POST { action: "words", draftId, title, line2, script }  one draft's words
 * Make video and Approve go through /api/halo/approve; Skip, the time and
 * Delete post through /api/halo/draft, as on every AutoSparks card.
 */
async function profileOf(s: Extract<Awaited<ReturnType<typeof haloSession>>, { ok: true }>) {
  const { data } = await s.admin.from("profiles").select(HOLIDAY_PROFILE_SELECT).eq("id", s.user.id).single();
  return data as HolidayProfile | null;
}

export async function GET() {
  const s = await haloSession();
  if (!s.ok) return s.response;
  const p = await profileOf(s);
  if (!p) return NextResponse.json({ error: "Profile not found." }, { status: 400 });
  // Anything due is drafted now too, not only by the morning run.
  const drafted = await draftHolidays(s.admin, p).catch(() => 0);
  return NextResponse.json({ settings: settingsOf(p), drafted });
}

export async function POST(req: NextRequest) {
  const s = await haloSession();
  if (!s.ok) return s.response;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (b.action === "settings") {
    const p = await profileOf(s);
    if (!p) return NextResponse.json({ error: "Profile not found." }, { status: 400 });
    const settings = sanitizeHolidaySettings(b.settings, settingsOf(p));
    const { error } = await s.admin.from("profiles").update({ holiday_settings: settings }).eq("id", s.user.id);
    if (error) return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
    await applyHolidaySettings(s.admin, { ...p, holiday_settings: settings });
    return NextResponse.json({ settings });
  }

  if (b.action === "words") {
    const { data } = await s.admin.from("autopilot_drafts").select("id, status, setup")
      .eq("id", String(b.draftId ?? "")).eq("user_id", s.user.id).eq("source", "holiday").single();
    const d = data as { id: string; status: string; setup: HolidayDraftSetup } | null;
    if (!d?.setup.holiday) return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    if (d.status !== "draft") return NextResponse.json({ error: "This one is already approved." }, { status: 409 });
    const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
    const title = text(b.title, 80);
    if (!title) return NextResponse.json({ error: "Add a headline." }, { status: 400 });
    const script = scriptWithoutRepeats(text(b.script, 600));
    if (!script) return NextResponse.json({ error: "Add what you'll say." }, { status: 400 });
    const holiday = { ...d.setup.holiday, script, fields: { ...d.setup.holiday.fields, title, line2: text(b.line2, 100) } };
    await s.admin.from("autopilot_drafts").update({ setup: { ...d.setup, holiday } }).eq("id", d.id).eq("status", "draft");
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
