import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { haloSession } from "@/lib/halo/session";
import { loadBoldTrailToken } from "@/lib/api/boldtrail";
import { dayKey, addDays } from "@/lib/utils/time-zone";
import { zoneOf } from "@/lib/autopilot";
import {
  REMINDER_COLS, REMINDER_PROFILE_SELECT, draftReminders, makeReminderVideo, refreshReminders, saveReminderSettings,
  settingsOf, stateOf, videoFor, type ReminderProfile, type ReminderRow,
} from "@/lib/reminders";
import { cleanDate, defaultNote, type ReminderMode } from "@/lib/reminders/settings";
import { zonedToUtc } from "@/lib/utils/time-zone";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Birthdays and home anniversaries on AutoSparks (2026-12-02, the owner's
 * approved mockup). GET: the choices, what BoldTrail gave, and the cards.
 * POST { action, … }: settings, mode, note, make, approve, unapprove, skip,
 * useRecording, closingDate, refresh.
 */
type S = Extract<Awaited<ReturnType<typeof haloSession>>, { ok: true }>;
async function profileOf(s: S) {
  const { data } = await s.admin.from("profiles").select(REMINDER_PROFILE_SELECT).eq("id", s.user.id).single();
  return data as ReminderProfile | null;
}

export async function GET() {
  const s = await haloSession();
  if (!s.ok) return s.response;
  const p = await profileOf(s);
  if (!p) return NextResponse.json({ error: "Profile not found." }, { status: 400 });
  const settings = settingsOf(p);
  const connected = !!(await loadBoldTrailToken(s.admin, s.user.id).catch(() => null));
  if (!connected) return NextResponse.json({ settings, connected });

  // BoldTrail is read at most once a day; the first time takes a while, so it runs after the reply.
  let syncing = false;
  if (settings.on) {
    const last = stateOf(p).syncedAt;
    if (!last || Date.now() - Date.parse(last) > 20 * 3600_000) { syncing = true; waitUntil(refreshReminders(s.admin, p).then(() => {}).catch(() => {})); }
    else await draftReminders(s.admin, p).catch(() => 0);
  }

  const tz = zoneOf(p);
  const today = dayKey(new Date(), tz);
  const [{ data: rows }, { data: people }, { data: recorded }] = await Promise.all([
    s.admin.from("client_reminders").select(REMINDER_COLS).eq("user_id", s.user.id)
      .or(`and(status.in.(open,approved,failed),event_date.gte.${addDays(today, -1)}),and(status.eq.sent,sent_at.gte.${addDays(today, -7)})`)
      .order("slot_at").limit(60),
    s.admin.from("client_reminder_contacts").select("contact_id, name, status, birthday, closing_date, manual_closing_date")
      .eq("user_id", s.user.id).not("email", "is", null),
    // Recorded with Record it myself: a Celebrations video made on camera lately.
    s.admin.from("generated_videos").select("id, created_at, video_url, projects(title)")
      .eq("user_id", s.user.id).eq("render_status", "completed").eq("metadata->>source", "camera")
      .gte("created_at", new Date(Date.now() - 14 * 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(5),
  ]);
  const state = stateOf(p);
  const list = (rows ?? []) as (ReminderRow & { sent_at: string | null; error: string | null })[];
  const cards = await Promise.all(list.map(async (r) => ({ ...r, video: await videoFor(s.admin, r, state) })));
  type Person = { contact_id: string; name: string | null; status: number; birthday: string | null; closing_date: string | null; manual_closing_date: string | null };
  const ppl = ((people ?? []) as Person[]).filter((x) => settings.statuses.includes(x.status));
  return NextResponse.json({
    settings, connected, syncing,
    found: { birthdays: ppl.filter((x) => x.birthday).length, closings: ppl.filter((x) => x.closing_date || x.manual_closing_date).length },
    // Closed clients with no closing date, for Add closing dates.
    missing: ((people ?? []) as Person[]).filter((x) => x.status === 2 && !x.closing_date)
      .map((x) => ({ contactId: x.contact_id, name: x.name ?? "", date: x.manual_closing_date })).slice(0, 80),
    cards,
    recorded: ((recorded ?? []) as unknown as { id: string; created_at: string; projects: { title: string | null } | null }[])
      .map((v) => ({ id: v.id, title: v.projects?.title ?? "My recording", at: v.created_at })),
  });
}

export async function POST(req: NextRequest) {
  const s = await haloSession();
  if (!s.ok) return s.response;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const p = await profileOf(s);
  if (!p) return NextResponse.json({ error: "Profile not found." }, { status: 400 });

  if (b.action === "settings") {
    const before = settingsOf(p);
    const settings = await saveReminderSettings(s.admin, s.user.id, (b.settings ?? {}) as Record<string, unknown>);
    // Cards still to approve follow a new time and text choice.
    if (settings.time !== before.time || settings.text !== before.text) {
      const tz = zoneOf(p);
      const { data } = await s.admin.from("client_reminders").select("id, event_date").eq("user_id", s.user.id).eq("status", "open");
      for (const r of (data ?? []) as { id: string; event_date: string }[]) {
        await s.admin.from("client_reminders").update({ slot_at: zonedToUtc(r.event_date, settings.time, tz).toISOString(), also_text: settings.text }).eq("id", r.id).eq("status", "open");
      }
    }
    const fresh = { ...p, reminder_settings: { ...(p.reminder_settings as object ?? {}), ...settings } };
    if (settings.on && !before.on) waitUntil(refreshReminders(s.admin, fresh).then(() => {}).catch(() => {}));
    else await draftReminders(s.admin, fresh).catch(() => 0);
    return NextResponse.json({ settings });
  }

  if (b.action === "refresh") {
    waitUntil(refreshReminders(s.admin, p, { force: true }).then(() => {}).catch(() => {}));
    return NextResponse.json({ ok: true });
  }

  if (b.action === "closingDate") {
    const id = String(b.contactId ?? "");
    const date = b.date === null || b.date === "" ? null : cleanDate(b.date);
    if (b.date && !date) return NextResponse.json({ error: "Pick a date." }, { status: 400 });
    if (date && date > dayKey(new Date(), zoneOf(p))) return NextResponse.json({ error: "Pick a date that has passed." }, { status: 400 });
    const { error } = await s.admin.from("client_reminder_contacts").update({ manual_closing_date: date }).eq("user_id", s.user.id).eq("contact_id", id);
    if (error) return NextResponse.json({ error: "Couldn't save that." }, { status: 500 });
    await draftReminders(s.admin, p).catch(() => 0);
    return NextResponse.json({ ok: true });
  }

  // The rest act on one card.
  const { data } = await s.admin.from("client_reminders").select(REMINDER_COLS).eq("id", String(b.id ?? "")).eq("user_id", s.user.id).single();
  const r = data as ReminderRow | null;
  if (!r) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const open = r.status === "open" || r.status === "failed";
  const state = stateOf(p);

  if (b.action === "unapprove") {
    if (r.status !== "approved") return NextResponse.json({ error: "It isn't waiting to send." }, { status: 409 });
    await s.admin.from("client_reminders").update({ status: "open" }).eq("id", r.id).eq("status", "approved");
    return NextResponse.json({ ok: true });
  }
  if (!open) return NextResponse.json({ error: r.status === "approved" ? "It's approved. Undo first to change it." : "This one is done." }, { status: 409 });

  if (b.action === "mode") {
    const mode = b.mode as ReminderMode;
    if (!["same", "personal", "email"].includes(mode)) return NextResponse.json({ error: "Pick one." }, { status: 400 });
    // The starting note follows, unless it was changed.
    const was = defaultNote(r.kind, r.mode, r.years), now = defaultNote(r.kind, mode, r.years);
    await s.admin.from("client_reminders").update({
      mode, video_id: null, status: "open",
      ...(r.note === was.note && { note: now.note }), ...(r.subject === was.subject && { subject: now.subject }),
    }).eq("id", r.id);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "note") {
    const subject = String(b.subject ?? "").trim().slice(0, 150), note = String(b.note ?? "").trim().slice(0, 3000);
    if (!subject || !note) return NextResponse.json({ error: "Add a subject and a note." }, { status: 400 });
    await s.admin.from("client_reminders").update({ subject, note }).eq("id", r.id);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "skip") {
    await s.admin.from("client_reminders").update({ status: "skipped" }).eq("id", r.id);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "make") {
    const res = await makeReminderVideo(s.admin, s.user, r, state, { remake: b.remake === true });
    return NextResponse.json(res.out, { status: res.status });
  }
  if (b.action === "useRecording") {
    const { data: v } = await s.admin.from("generated_videos").select("id").eq("id", String(b.videoId ?? "")).eq("user_id", s.user.id).eq("render_status", "completed").maybeSingle();
    if (!v) return NextResponse.json({ error: "That video isn't ready." }, { status: 404 });
    await s.admin.from("client_reminders").update({ video_id: (v as { id: string }).id, mode: r.mode === "email" ? "personal" : r.mode }).eq("id", r.id);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "approve") {
    if (r.mode !== "email") {
      const v = await videoFor(s.admin, r, state);
      if (!v?.ready) return NextResponse.json({ error: "Make the video first and watch it, then approve it." }, { status: 409 });
    }
    if (!r.email) return NextResponse.json({ error: "They have no email in BoldTrail." }, { status: 409 });
    await s.admin.from("client_reminders").update({ status: "approved", error: null }).eq("id", r.id);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
