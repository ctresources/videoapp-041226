import type { SupabaseClient } from "@supabase/supabase-js";
import { zoneOf } from "@/lib/autopilot";
import { dayKey, zonedToUtc } from "@/lib/utils/time-zone";
import { loadBoldTrailToken, sendBoldTrailEmail, sendBoldTrailText } from "@/lib/api/boldtrail";
import { sendVideoEmail } from "@/lib/email/video-email-send";
import { loadAgentSignature } from "@/lib/utils/agent-signature";
import { greetingName, noteEmailAsHtml, personalNote } from "@/lib/utils/newsletter-html";
import { addSparkleeNote } from "@/lib/sparklee-notes";
import { defaultFields } from "@/lib/templates/designs";
import { makeTemplateVideo, templateProfile } from "@/lib/templates/make";
import { syncReminderContacts } from "@/lib/reminders/boldtrail-dates";
import {
  DEFAULT_REMINDER_SETTINGS, defaultNote, nextOccurrence, reelWords, sanitizeReminderSettings,
  type ReminderKind, type ReminderMode, type ReminderSettings,
} from "@/lib/reminders/settings";

/**
 * Birthdays and home anniversaries from BoldTrail (2026-12-02, the owner's
 * approved mockup, docs/mockups/boldtrail-reminders.html).
 *
 * Each morning (the halo-daily job) BoldTrail is read (lib/reminders/
 * boldtrail-dates.ts) and a card is written for every birthday, spouse's
 * birthday and home anniversary in the next week among the agent's chosen
 * contacts. Each card is Same video (one shared birthday or home anniversary
 * video, made once), Personal video (a Celebrations reel with their name, one
 * short video) or Email only, changeable on the card. Approve to send, and
 * the halo-post job emails that one client through the agent's BoldTrail on
 * the day, with the same video email as Email it (lib/email/video-email-send).
 * Nothing is made, charged or sent without a press, and nothing is posted
 * publicly.
 */

export const REMINDER_PROFILE_SELECT = "id, email, role, subscription_tier, time_zone, reminder_settings";
export interface ReminderProfile {
  id: string; email: string | null; role: string | null; subscription_tier: string | null; time_zone: string | null; reminder_settings: unknown;
}

/** What is kept beside the choices: the shared videos' projects and when BoldTrail was last read. */
interface ReminderState { same?: { birthday?: string | null; home?: string | null }; syncedAt?: string | null }

export const settingsOf = (p: { reminder_settings: unknown }): ReminderSettings =>
  p.reminder_settings ? sanitizeReminderSettings(p.reminder_settings) : DEFAULT_REMINDER_SETTINGS;
export const stateOf = (p: { reminder_settings: unknown }): ReminderState => {
  const r = (p.reminder_settings ?? {}) as Record<string, unknown>;
  return { same: (r.same ?? {}) as ReminderState["same"], syncedAt: typeof r.syncedAt === "string" ? r.syncedAt : null };
};

/** Saves choices and/or state together, keeping whatever isn't given. */
export async function saveReminderSettings(admin: SupabaseClient, userId: string, patch: Partial<ReminderSettings> & ReminderState) {
  const { data } = await admin.from("profiles").select("reminder_settings").eq("id", userId).single();
  const cur = ((data as { reminder_settings: unknown } | null)?.reminder_settings ?? {}) as Record<string, unknown>;
  const settings = sanitizeReminderSettings({ ...cur, ...patch }, settingsOf({ reminder_settings: cur }));
  const state = stateOf({ reminder_settings: cur });
  const next = {
    ...settings,
    same: { ...state.same, ...(patch.same ?? {}) },
    syncedAt: patch.syncedAt !== undefined ? patch.syncedAt : state.syncedAt ?? null,
  };
  await admin.from("profiles").update({ reminder_settings: next }).eq("id", userId);
  return settings;
}

export interface ReminderRow {
  id: string; user_id: string; contact_id: string; kind: ReminderKind; name: string; email: string | null; years: number | null;
  event_date: string; slot_at: string; mode: ReminderMode; subject: string; note: string; also_text: boolean;
  status: string; project_id: string | null; video_id: string | null; created_at: string;
}
export const REMINDER_COLS = "id, user_id, contact_id, kind, name, email, years, event_date, slot_at, mode, subject, note, also_text, status, project_id, video_id, created_at, sent_at, error";

/** Writes a card for each birthday and anniversary coming up in the next week. */
export async function draftReminders(admin: SupabaseClient, p: ReminderProfile, now = new Date()): Promise<number> {
  const s = settingsOf(p);
  if (!s.on || !s.statuses.length) return 0;
  const tz = zoneOf(p);
  const today = dayKey(now, tz);
  const { data } = await admin.from("client_reminder_contacts")
    .select("contact_id, name, email, status, birthday, spouse_name, spouse_birthday, closing_date, manual_closing_date")
    .eq("user_id", p.id).in("status", s.statuses).not("email", "is", null);
  type C = { contact_id: string; name: string | null; email: string | null; status: number; birthday: string | null; spouse_name: string | null; spouse_birthday: string | null; closing_date: string | null; manual_closing_date: string | null };
  const rows: Record<string, unknown>[] = [];
  const add = (c: C, kind: ReminderKind, name: string, date: string | null) => {
    if (!date || !name.trim()) return;
    const at = nextOccurrence(date, today);
    if (!at) return;
    if (kind === "home" && at.years < 1) return;
    const years = kind === "home" ? at.years : null;
    const words = defaultNote(kind, s.mode, years);
    rows.push({
      user_id: p.id, contact_id: c.contact_id, kind, name: name.trim(), email: c.email, years,
      event_date: at.day, slot_at: zonedToUtc(at.day, s.time, tz).toISOString(),
      mode: s.mode, subject: words.subject, note: words.note, also_text: s.text,
    });
  };
  for (const c of (data ?? []) as C[]) {
    add(c, "birthday", c.name ?? "", c.birthday);
    if (c.spouse_name) add(c, "spouse_birthday", c.spouse_name, c.spouse_birthday);
    add(c, "home", c.name ?? "", c.manual_closing_date ?? c.closing_date);
  }
  if (!rows.length) return 0;
  const { data: made, error } = await admin.from("client_reminders")
    .upsert(rows, { onConflict: "user_id,contact_id,kind,event_date", ignoreDuplicates: true }).select("id");
  if (error) console.error("[reminders] drafting:", error.message);
  return made?.length ?? 0;
}

/** Reads BoldTrail (at most once a day unless forced), then writes the week's cards. */
export async function refreshReminders(admin: SupabaseClient, p: ReminderProfile, opts: { force?: boolean } = {}) {
  const s = settingsOf(p);
  if (!s.on) return { synced: false, drafted: 0 };
  const token = await loadBoldTrailToken(admin, p.id).catch(() => null);
  if (!token) return { synced: false, drafted: 0 };
  const last = stateOf(p).syncedAt;
  let synced = false;
  if (opts.force || !last || Date.now() - Date.parse(last) > 20 * 3600_000) {
    await syncReminderContacts(admin, p.id, token, dayKey(new Date(), zoneOf(p)));
    await saveReminderSettings(admin, p.id, { syncedAt: new Date().toISOString() });
    synced = true;
  }
  return { synced, drafted: await draftReminders(admin, p) };
}

// ── Videos ──────────────────────────────────────────────────────────────────

type Video = { id: string; ready: boolean; failed: boolean; url: string | null };
async function latestVideo(admin: SupabaseClient, userId: string, projectId: string | null | undefined): Promise<Video | null> {
  if (!projectId) return null;
  const { data } = await admin.from("generated_videos").select("id, render_status, video_url")
    .eq("project_id", projectId).eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const v = data as { id: string; render_status: string | null; video_url: string | null } | null;
  return v ? { id: v.id, ready: v.render_status === "completed" && !!v.video_url, failed: v.render_status === "failed", url: v.video_url } : null;
}
const sharedKind = (k: ReminderKind): "birthday" | "home" => (k === "home" ? "home" : "birthday");

/** The video a card would send, as it stands. */
export async function videoFor(admin: SupabaseClient, r: ReminderRow, state: ReminderState): Promise<Video | null> {
  if (r.mode === "email") return null;
  if (r.video_id) {
    const { data } = await admin.from("generated_videos").select("id, render_status, video_url").eq("id", r.video_id).eq("user_id", r.user_id).maybeSingle();
    const v = data as { id: string; render_status: string | null; video_url: string | null } | null;
    if (v) return { id: v.id, ready: v.render_status === "completed" && !!v.video_url, failed: v.render_status === "failed", url: v.video_url };
  }
  return latestVideo(admin, r.user_id, r.mode === "personal" ? r.project_id : state.same?.[sharedKind(r.kind)]);
}

async function contactLine(admin: SupabaseClient, userId: string) {
  const tp = await templateProfile(admin, userId);
  const d = defaultFields("celebration", {
    name: tp?.full_name, mobile: tp?.mobile_phone || tp?.phone, office: tp?.company_phone, company: tp?.company_name,
    website: tp?.website, city: tp?.location_city, state: tp?.location_state,
  });
  return { agent: d.agent ?? "", phones: d.phones ?? "" };
}

/**
 * Make video (or Make it again) for a card: its personal reel, or the shared
 * one for everyone, through the Celebrations maker. One short video.
 */
export async function makeReminderVideo(
  admin: SupabaseClient, user: { id: string }, r: ReminderRow, state: ReminderState, opts: { remake?: boolean } = {},
): Promise<{ status: number; out: Record<string, unknown> }> {
  if (r.mode === "email") return { status: 400, out: { error: "Email only has no video." } };
  const existing = await videoFor(admin, { ...r, video_id: null }, state);
  if (existing && !existing.failed) {
    if (!opts.remake) return { status: 200, out: { ok: true, ready: existing.ready } };
    if (!existing.ready) return { status: 409, out: { error: "Your video is still being made. Watch it when it's done." } };
  }
  const kind = sharedKind(r.kind);
  const personal = r.mode === "personal";
  const first = personal ? greetingName(r.name) : "";
  const reel = reelWords(kind, first, personal ? r.years : null, r.contact_id.length % 3);
  const fields = { ...(await contactLine(admin, user.id)), ...reel.words, occ: kind, hol: "", wc: "", side: "right" };
  const made = await makeTemplateVideo(admin, user, {
    design: "celebration", shape: "vertical", fields, photos: [], script: reel.script,
    title: reel.words.title.slice(0, 100), music: true,
  });
  if ("error" in made) return { status: made.status, out: { error: made.error, code: made.code } };
  if (personal) {
    await admin.from("client_reminders").update({ project_id: made.projectId, video_id: null, error: null }).eq("id", r.id);
  } else {
    await saveReminderSettings(admin, user.id, { same: { [kind]: made.projectId } });
    // Cards that had picked a recording keep it; the rest follow the new shared video.
  }
  return { status: 200, out: { ok: true, ready: false } };
}

// ── Sending ─────────────────────────────────────────────────────────────────

/**
 * Sends approved cards whose day and time have come (the halo-post job, every
 * 10 minutes). One email to that client through the agent's BoldTrail, and a
 * one-line text after it when asked for.
 */
export async function sendDueReminders(admin: SupabaseClient, limit = 15) {
  const { data } = await admin.from("client_reminders").select(REMINDER_COLS)
    .eq("status", "approved").lte("slot_at", new Date().toISOString()).order("slot_at").limit(limit);
  const out: { id: string; outcome: string }[] = [];
  for (const r of (data ?? []) as ReminderRow[]) {
    // Claimed first, so two runs can't both send it.
    const { data: claimed } = await admin.from("client_reminders").update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", r.id).eq("status", "approved").select("id");
    if (!claimed?.length) continue;
    const fail = async (why: string) => {
      await admin.from("client_reminders").update({ status: "failed", sent_at: null, error: why }).eq("id", r.id);
      await addSparkleeNote(admin, {
        userId: r.user_id, kind: "needs", title: `Your ${r.kind === "home" ? "home anniversary" : "birthday"} email to ${greetingName(r.name)} didn't send.`,
        body: why, actionLabel: "Open AutoSparks", actionHref: "/autosparks", dedupeKey: `reminder-send-${r.id}`,
      });
      out.push({ id: r.id, outcome: why });
    };
    const token = await loadBoldTrailToken(admin, r.user_id).catch(() => null);
    if (!token) { await fail("Connect BoldTrail in Settings, then approve it again."); continue; }
    const first = greetingName(r.name);
    const subject = personalNote(r.subject, first).slice(0, 150);
    let ok = false, why = "";
    if (r.mode === "email") {
      const signature = await loadAgentSignature(admin, r.user_id);
      const res = await sendBoldTrailEmail(token, r.contact_id, subject, noteEmailAsHtml({ subject, note: r.note, firstName: first, signature }));
      ok = res.ok; why = res.ok ? "" : `BoldTrail said ${res.status}.`;
    } else {
      const { data: prof } = await admin.from("profiles").select("reminder_settings, email").eq("id", r.user_id).single();
      const v = await videoFor(admin, r, stateOf(prof as { reminder_settings: unknown }));
      if (!v?.ready) { await fail("Its video isn't ready. Make it again, then approve it."); continue; }
      const res = await sendVideoEmail(admin, { id: r.user_id, email: (prof as { email: string | null } | null)?.email ?? null }, {
        videoId: v.id, subject, note: r.note, contacts: [{ id: r.contact_id, name: r.name, email: r.email ?? "" }],
      });
      ok = res.status === 200; why = ok ? "" : String(res.body.error ?? "It didn't send.");
    }
    if (!ok) { await fail(why || "It didn't send."); continue; }
    if (r.also_text) {
      const what = r.kind === "home" ? "home anniversary" : "birthday";
      await sendBoldTrailText(token, r.contact_id, `Hi ${first || "there"}, I just emailed you a little ${what} ${r.mode === "email" ? "note" : "video"}. Have a great day!`).catch(() => null);
    }
    await admin.from("client_reminders").update({ error: null }).eq("id", r.id);
    out.push({ id: r.id, outcome: "sent" });
  }
  return out;
}
