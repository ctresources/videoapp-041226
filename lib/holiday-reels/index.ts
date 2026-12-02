import type { createAdminClient } from "@/lib/supabase/admin";
import { mondayFor, zoneOf } from "@/lib/autopilot";
import { dayKey, zonedToUtc } from "@/lib/utils/time-zone";
import { celebrationScript, celebrationWords, holidayById } from "@/lib/templates/celebrations";
import { defaultFields } from "@/lib/templates/designs";
import { makeTemplateVideo, templateProfile } from "@/lib/templates/make";
import type { HaloSetup } from "@/lib/halo";
import { DEFAULT_HOLIDAY_SETTINGS, dueForDraft, postDayOf, sanitizeHolidaySettings, type HolidaySettings } from "@/lib/holiday-reels/settings";

/**
 * Holiday reels on AutoSparks (2026-12-02, the owner's approved mockup,
 * docs/mockups/autosparks-holiday-drafts.html).
 *
 * Each holiday the agent ticks becomes a draft about ten days before its day,
 * with the Celebrations words, picture and a ready greeting filled in. Writing
 * the draft costs nothing and uses no AI. Make video makes it through the same
 * Quick Reels Templates maker as the Celebrations page (one short video);
 * Approve to post then hands it to the same posting job as Halo drafts
 * (lib/halo/post.ts), which posts it on the holiday at the agent's time.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** What a holiday draft keeps: the Celebrations words and script, beside the usual setup. */
export interface HolidayDraftSetup extends HaloSetup {
  holiday: { id: string; year: number; fields: Record<string, string>; script: string };
}

export interface HolidayProfile {
  id: string; role: string | null; subscription_tier: string | null; time_zone: string | null; holiday_settings: unknown;
}
export const HOLIDAY_PROFILE_SELECT = "id, role, subscription_tier, time_zone, holiday_settings";

export const settingsOf = (p: { holiday_settings: unknown }): HolidaySettings =>
  p.holiday_settings ? sanitizeHolidaySettings(p.holiday_settings) : DEFAULT_HOLIDAY_SETTINGS;

/** The draft's setup for one holiday: words and script as the Celebrations page fills them. */
function setupFor(s: HolidaySettings, id: string, year: number, contact: Record<string, string>, variant: number): HolidayDraftSetup {
  const choice = { occ: "holiday" as const, hol: id, first: "", years: "", year };
  const w = celebrationWords(choice);
  return {
    look: "circle", lookId: s.lookId, size: s.shape, picture: "ai", pictureUrl: null, onScreen: "stock", photos: [],
    platforms: s.platforms, captions: false, music: "",
    holiday: {
      id, year,
      fields: { ...contact, headline: w.headline, title: w.title, line2: w.line2, occ: "holiday", hol: id, wc: "", side: "right" },
      script: celebrationScript(choice, variant),
    },
  };
}

/** Drafts every ticked holiday that posts in the next ten days and isn't drafted yet. */
export async function draftHolidays(admin: Admin, p: HolidayProfile, now = new Date()): Promise<number> {
  const s = settingsOf(p);
  if (!s.on || !s.holidays.length) return 0;
  const tz = zoneOf(p);
  const today = dayKey(now, tz);
  const due = s.holidays
    .map((id) => ({ h: holidayById(id)!, at: postDayOf(holidayById(id)!, today) }))
    .filter((x): x is { h: NonNullable<typeof x.h>; at: { day: string; year: number } } => !!x.h && !!x.at && dueForDraft(x.at.day, today));
  if (!due.length) return 0;

  const { data: have } = await admin.from("autopilot_drafts").select("topic")
    .eq("user_id", p.id).eq("source", "holiday").in("topic", due.map((x) => `${x.h.id}:${x.at.year}`));
  const taken = new Set(((have ?? []) as { topic: string }[]).map((r) => r.topic));
  const todo = due.filter((x) => !taken.has(`${x.h.id}:${x.at.year}`));
  if (!todo.length) return 0;

  // Name, brokerage and phones under the words, as the Celebrations page fills them.
  const tp = await templateProfile(admin, p.id);
  const d = defaultFields("celebration", {
    name: tp?.full_name, mobile: tp?.mobile_phone || tp?.phone, office: tp?.company_phone, company: tp?.company_name,
    website: tp?.website, city: tp?.location_city, state: tp?.location_state,
  });
  const contact = { agent: d.agent ?? "", phones: d.phones ?? "" };

  let made = 0;
  for (const { h, at } of todo) {
    const slot = zonedToUtc(at.day, s.time, tz);
    // One of the three greetings, so agents don't all post the same words.
    const variant = (p.id.charCodeAt(0) + at.year + h.id.length) % 3;
    const { error } = await admin.from("autopilot_drafts").insert({
      user_id: p.id, week_of: mondayFor(slot, tz), slot_at: slot.toISOString(), kind: "video",
      topic: `${h.id}:${at.year}`, source: "holiday", status: "draft",
      setup: setupFor(s, h.id, at.year, contact, variant),
    });
    if (!error) made++;
    else if (error.code !== "23505") console.error("[holiday-reels] draft:", error.message);
  }
  return made;
}

/**
 * After the agent changes their choices: open drafts with no video yet follow
 * the new time, accounts, outfit and shape; ones for holidays no longer ticked
 * (or all of them, when turned off) are removed so ticking again drafts them
 * anew. Then anything newly due is drafted.
 */
export async function applyHolidaySettings(admin: Admin, p: HolidayProfile): Promise<void> {
  const s = settingsOf(p);
  const tz = zoneOf(p);
  const { data } = await admin.from("autopilot_drafts").select("id, slot_at, setup")
    .eq("user_id", p.id).eq("source", "holiday").eq("status", "draft").is("project_id", null);
  for (const row of (data ?? []) as { id: string; slot_at: string; setup: HolidayDraftSetup }[]) {
    if (!s.on || !s.holidays.includes(row.setup.holiday?.id)) {
      await admin.from("autopilot_drafts").delete().eq("id", row.id).eq("status", "draft").is("project_id", null);
      continue;
    }
    const slot = zonedToUtc(dayKey(new Date(row.slot_at), tz), s.time, tz);
    await admin.from("autopilot_drafts").update({
      slot_at: slot.toISOString(),
      setup: { ...row.setup, platforms: s.platforms, lookId: s.lookId, size: s.shape },
    }).eq("id", row.id).eq("status", "draft").is("project_id", null);
  }
  await draftHolidays(admin, p);
}

/**
 * Make video (and Make it again) for a holiday draft: the Celebrations reel
 * from its words, script, outfit and shape, through Quick Reels Templates.
 * One short video, charged as on the Celebrations page. The draft follows the
 * newest video; the old one stays in My Sparks.
 */
export async function makeHolidayVideo(
  admin: Admin,
  user: { id: string },
  d: { id: string; setup: HolidayDraftSetup; project_id: string | null },
  opts: { remake?: boolean } = {},
): Promise<{ status: number; out: Record<string, unknown> }> {
  const hol = d.setup.holiday;
  if (!hol?.fields) return { status: 400, out: { error: "This draft has no words. Skip it and it will be drafted again." } };
  if (d.project_id) {
    const { data: v } = await admin.from("generated_videos").select("id, render_status")
      .eq("project_id", d.project_id).eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const existing = v as { id: string; render_status: string | null } | null;
    if (existing && existing.render_status !== "failed") {
      if (!opts.remake) return { status: 200, out: { ok: true, made: true, ready: existing.render_status === "completed" } };
      if (existing.render_status !== "completed") {
        return { status: 409, out: { error: "Your video is still being made. Watch it when it's done, then make it again if you need to." } };
      }
    }
  }
  const r = await makeTemplateVideo(admin, user, {
    design: "celebration", shape: d.setup.size === "horizontal" ? "horizontal" : "vertical",
    fields: hol.fields, photos: [], script: hol.script, title: (hol.fields.title || "Happy Holidays").slice(0, 100),
    ...(d.setup.lookId && { lookId: d.setup.lookId }), music: true,
  });
  if ("error" in r) return { status: r.status, out: { error: r.error, code: r.code } };
  await admin.from("autopilot_drafts").update({ project_id: r.projectId, video_id: null, post_error: null }).eq("id", d.id);
  return { status: 200, out: { ok: true, made: true, ready: false } };
}
