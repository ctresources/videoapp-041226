import { featureTopics, isSparkreelsMode } from "@/lib/sparkreels-mode";
import { STUDIO_IDEAS, ideaText, shuffleIdeas } from "@/lib/studio/ideas";
import { hasAdminPerks } from "@/lib/utils/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { perplexityChat } from "@/lib/api/perplexity";
import { PAID_TIERS } from "@/lib/utils/plan-features";
import { DEFAULT_TIME_ZONE, addDays, dayKey, isValidTimeZone, weekdayOf, zonedToUtc } from "@/lib/utils/time-zone";

/**
 * Weekly Autopilot, step 1 (2026-10-21, the owner's plan: 3 a week, all paid
 * plans, a Monday email). SparkReels picks the week's topics and writes each
 * one as an ordinary project (script, blog, title and description) through
 * the same writer the Create page uses. Nothing is rendered, posted or charged:
 * the agent approves, changes or skips each draft on /autopilot.
 */

export const AUTOPILOT_PER_WEEK = 3;
/** Ideas an agent may ask for in a week, on top of the Sunday three. */
export const AUTOPILOT_ASKS_PER_WEEK = 6;
/**
 * The days and time the week's drafts are set for, in the agent's own time
 * zone: their choice since 2026-10-21 (profiles.autopilot_days, 0 = Sunday …
 * 6 = Saturday, and autopilot_time), Tuesday, Thursday, Saturday at 9 to start.
 */
const DEFAULT_DAYS = [2, 4, 6];
const DEFAULT_TIME = "09:00";

function daysOf(p: Pick<AutopilotProfile, "autopilot_days">): number[] {
  const days = (p.autopilot_days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return days.length ? Array.from(new Set(days)) : DEFAULT_DAYS;
}
function timeOf(p: Pick<AutopilotProfile, "autopilot_time">): string {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(p.autopilot_time ?? "") ? p.autopilot_time! : DEFAULT_TIME;
}

type Admin = ReturnType<typeof createAdminClient>;

export interface AutopilotProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  role: string | null;
  subscription_tier: string | null;
  location_city: string | null;
  location_state: string | null;
  time_zone: string | null;
  autopilot_enabled: boolean | null;
  /** How many of the week's 3 are videos; the rest are blog posts (0–3). */
  autopilot_videos: number | null;
  /** The days the drafts are set for, 0 = Sunday … 6 = Saturday. */
  autopilot_days: number[] | null;
  /** The time they are set for, "HH:MM". */
  autopilot_time: string | null;
}

export const AUTOPILOT_PROFILE_SELECT =
  "id, email, full_name, role, subscription_tier, location_city, location_state, time_zone, autopilot_enabled, autopilot_videos, autopilot_days, autopilot_time";

/** Paid plans and admins. */
export function autopilotEligible(p: Pick<AutopilotProfile, "role" | "subscription_tier">): boolean {
  return hasAdminPerks(p.role) || PAID_TIERS.includes(p.subscription_tier ?? "free");
}

export function zoneOf(p: Pick<AutopilotProfile, "time_zone">): string {
  return isValidTimeZone(p.time_zone) ? p.time_zone : DEFAULT_TIME_ZONE;
}

/** The Monday of the week a draft belongs to: this week's, or next week's on a Sunday. */
export function mondayFor(now: Date, tz: string): string {
  const today = dayKey(now, tz);
  const wd = weekdayOf(today);
  return wd === 0 ? addDays(today, 1) : addDays(today, 1 - wd);
}

/** The week's slots on the agent's days, Monday first and Sunday last. */
export function weekSlots(monday: string, tz: string, days: number[] = DEFAULT_DAYS, time = DEFAULT_TIME): Date[] {
  return days
    .map((d) => (d + 6) % 7) // Monday = 0 … Sunday = 6, counted from the week's Monday
    .sort((a, b) => a - b)
    .map((offset) => zonedToUtc(addDays(monday, offset), time, tz));
}

/**
 * Skips every draft whose day ended without an Approve, in the agent's own
 * time zone (2026-12-01, the owner's ask). Run each morning by the halo-daily
 * job. Through its own day a draft can still be approved. Approved, scheduled
 * and posted ones are never touched, and a video already made stays in My Sparks.
 */
export async function skipPastDrafts(admin: Admin, now = new Date()): Promise<number> {
  const { data } = await admin
    .from("autopilot_drafts")
    .select("id, user_id, slot_at")
    .in("status", ["draft", "failed"])
    .lt("slot_at", now.toISOString())
    .order("slot_at")
    .limit(1000);
  const rows = (data ?? []) as { id: string; user_id: string; slot_at: string }[];
  if (!rows.length) return 0;
  const { data: profs } = await admin.from("profiles").select("id, time_zone").in("id", Array.from(new Set(rows.map((r) => r.user_id))));
  const zone = new Map(((profs ?? []) as { id: string; time_zone: string | null }[]).map((p) => [p.id, zoneOf(p)]));
  const past = rows.filter((r) => {
    const tz = zone.get(r.user_id) ?? DEFAULT_TIME_ZONE;
    return dayKey(new Date(r.slot_at), tz) < dayKey(now, tz);
  }).map((r) => r.id);
  let skipped = 0;
  for (let i = 0; i < past.length; i += 100) {
    // Still a draft and still in the past: one approved or moved meanwhile is left alone.
    const { data: done, error } = await admin.from("autopilot_drafts").update({ status: "skipped" })
      .in("id", past.slice(i, i + 100)).in("status", ["draft", "failed"]).lt("slot_at", now.toISOString()).select("id");
    if (error) console.error("[autopilot] skipping past drafts:", error.message);
    skipped += done?.length ?? 0;
  }
  if (skipped) console.log(`[autopilot] skipped ${skipped} draft(s) whose day has passed`);
  return skipped;
}

const plain = (s: unknown) => (typeof s === "string" ? s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() : "");

/**
 * Whether what was just written is already another draft: the same project,
 * or the same title as one from the last 30 days that wasn't skipped
 * (2026-12-01, after one Halo article filled three weeks).
 */
export async function repeatsADraft(admin: Admin, userId: string, draftId: string, projectId: string): Promise<boolean> {
  const { data: same } = await admin.from("autopilot_drafts").select("id")
    .eq("user_id", userId).eq("project_id", projectId).neq("id", draftId).limit(1);
  if (same?.length) return true;
  const { data: p } = await admin.from("projects").select("title:ai_script->>title").eq("id", projectId).maybeSingle();
  const title = plain((p as { title: string | null } | null)?.title);
  if (!title) return false;
  const { data: others } = await admin.from("autopilot_drafts")
    .select("projects(title:ai_script->>title)")
    .eq("user_id", userId).neq("id", draftId).not("project_id", "is", null)
    .not("status", "in", "(skipped,failed)")
    .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
    .limit(200);
  return ((others ?? []) as unknown as { projects: { title: string | null } | null }[]).some((o) => plain(o.projects?.title) === title);
}

interface TopicIdea { topic: string; reason: string; kind: "video" | "blog" }

/** `count` idea types from the library, each from a different topic area, in a random order. */
function weeklyIdeaKinds(count: number, town: string): string[] {
  // Not the listing ideas: a draft never names a specific property.
  const cats = shuffleIdeas(STUDIO_IDEAS.length).map((i) => i.cat).filter((c, n, a) => c !== "listings" && a.indexOf(c) === n);
  const out: string[] = [];
  for (let n = 0; n < count; n++) {
    const cat = cats[n % cats.length];
    const [idea] = shuffleIdeas(1, [], STUDIO_IDEAS.filter((i) => i.cat === cat && i.how === "topic"));
    if (idea) out.push(`${idea.title}: ${ideaText(idea.desc, town)}`);
  }
  return out;
}

/**
 * The topics, from the market, the season, what buyers ask AI, and anything
 * the agent asked for. Never repeats a recent title.
 */
async function pickTopics(opts: {
  city: string; state: string; monthName: string; year: number;
  recent: string[]; request?: string; count: number;
  /** SparkReels mode (2026-11-01): the features to promote, newest first. */
  features?: string[];
  /** How many are videos; the rest are blog posts. */
  videos: number;
}): Promise<TopicIdea[]> {
  const place = opts.city && opts.state ? `${opts.city}, ${opts.state}` : "the agent's area";
  // Shuffled through Spark Studio's idea library, one topic area each
  // (2026-12-12, the owner's ask): the first idea, which is the video, was
  // always "the local market right now".
  const kinds = weeklyIdeaKinds(opts.count, opts.city);
  const ask = opts.request?.trim()
    ? `The agent asked for: "${opts.request.trim().slice(0, 300)}". Every idea must follow that request.`
    : `Make each one fit its idea type, in this order:\n${kinds.map((k, n) => `${n + 1}. ${k}`).join("\n")}\nMake it timely for ${opts.monthName} where it fits.`;
  const content = opts.features ? await perplexityChat([
    {
      role: "system",
      content:
        "You plan SparkReels.ai's own short videos and blog posts, which show real estate agents what SparkReels does for them. Reply with ONLY a JSON array, no prose. " +
        'Each item: {"topic": a specific video topic in under 14 words, "reason": why now in under 10 words, "kind": "video" or "blog"}. ' +
        "Every topic is about one real SparkReels feature from the list given, from an agent's point of view (a problem it solves, a how-to, a result). Never invent a feature.",
    },
    {
      role: "user",
      content:
        `SparkReels features, newest first:\n${opts.features.slice(0, 30).join("\n")}\n\nGive ${opts.count} ideas. ` +
        (opts.request?.trim() ? `The owner asked for: "${opts.request.trim().slice(0, 300)}". Every idea must follow that request. ` : "Favor the newest features. ") +
        `Make the first ${opts.videos} "video" and the other ${opts.count - opts.videos} "blog". ` +
        (opts.recent.length ? `Do not repeat these recent topics: ${opts.recent.slice(0, 15).join(" | ")}.` : ""),
    },
  ]) : await perplexityChat([
    {
      role: "system",
      content:
        "You plan a real estate agent's short videos and blog posts. Reply with ONLY a JSON array, no prose. " +
        'Each item: {"topic": a specific video topic in under 14 words, "reason": why it fits now in under 10 words, ' +
        '"kind": "video" or "blog"}. Topics are concrete and local, never generic, and never name a specific property.',
    },
    {
      role: "user",
      content:
        `Agent's market: ${place}. Today: ${opts.monthName} ${opts.year}. Give ${opts.count} ideas. ${ask} ` +
        `Make the first ${opts.videos} "video" and the other ${opts.count - opts.videos} "blog". ` +
        (opts.recent.length ? `Do not repeat these recent topics: ${opts.recent.slice(0, 15).join(" | ")}.` : ""),
    },
  ]);
  const match = content.match(/\[[\s\S]*\]/);
  if (!match) throw new Error("No topics came back.");
  const parsed = JSON.parse(match[0]) as Partial<TopicIdea>[];
  return parsed
    .filter((i) => typeof i.topic === "string" && i.topic.trim())
    .slice(0, opts.count)
    // The agent's mix decides the kind, whatever the model said: the first
    // ones are videos, the rest blog posts (2026-10-21).
    .map((i, n) => ({
      topic: i.topic!.trim().slice(0, 200),
      reason: (i.reason ?? "").trim().slice(0, 120),
      kind: n < opts.videos ? "video" : "blog",
    }));
}

/** Where the writer route lives; the production site unless told otherwise. */
function baseUrl(): string {
  return (process.env.AUTOPILOT_BASE_URL || "https://www.sparkreels.ai").replace(/\/$/, "");
}

/** One draft written through the Create page's own writer, as the agent. */
async function writeDraft(admin: Admin, draftId: string, userId: string, idea: TopicIdea, city: string, state: string, now: Date) {
  try {
    const res = await fetch(`${baseUrl()}/api/ai/generate-location-script`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: `Bearer ${process.env.CRON_SECRET ?? ""}`,
        "x-autopilot-user": userId,
      },
      body: JSON.stringify({
        videoType: "custom",
        customTopic: idea.topic,
        city, state,
        month: now.toLocaleString("en-US", { month: "long" }),
        year: now.getFullYear(),
        videoLength: "standard",
        // A video draft renders in the circle (Avatar III, the cheap one) unless
        // the agent changes it; a blog draft is the article alone.
        ...(idea.kind === "video" ? { avatarStyle: "circle" } : { blogOnly: true }),
      }),
    });
    const body = await res.json().catch(() => ({}));
    const projectId = (body as { project?: { id?: string } }).project?.id;
    if (!res.ok || !projectId) throw new Error((body as { error?: string }).error || `Writer ${res.status}`);
    if (await repeatsADraft(admin, userId, draftId, projectId)) throw new Error("It repeats another draft.");
    await admin.from("autopilot_drafts").update({ project_id: projectId, status: "draft" }).eq("id", draftId);
  } catch (err) {
    console.error(`[autopilot] draft ${draftId} failed:`, err instanceof Error ? err.message : err);
    await admin.from("autopilot_drafts").update({ status: "failed" }).eq("id", draftId);
  }
}

/**
 * Picks the topics and starts the drafts. Returns once the rows exist (marked
 * "writing"); `written` resolves when every draft has been written or failed,
 * for callers that run it in the background.
 */
export async function startDrafts(
  admin: Admin,
  profile: AutopilotProfile,
  opts: { request?: string; count?: number; now?: Date } = {},
): Promise<{ ids: string[]; written: Promise<void> }> {
  const now = opts.now ?? new Date();
  const tz = zoneOf(profile);
  const monday = mondayFor(now, tz);
  const city = profile.location_city?.trim() ?? "";
  const state = profile.location_state?.trim() ?? "";

  const { data: recentRows } = await admin
    .from("projects")
    .select("title")
    .eq("user_id", profile.id)
    .gte("created_at", new Date(now.getTime() - 45 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(20);
  const recent = ((recentRows ?? []) as { title: string | null }[]).map((r) => r.title ?? "").filter(Boolean);

  const count = opts.count ?? AUTOPILOT_PER_WEEK;
  // The agent's weekly mix (1 video + 2 blogs unless they chose otherwise,
  // since 2026-10-24: every plan has 4 short videos a month), scaled to
  // however many are being written.
  const weekly = Math.max(0, Math.min(AUTOPILOT_PER_WEEK, profile.autopilot_videos ?? 1));
  // An ask that says "blog" or "video" gets that, whatever the weekly mix.
  const asked = opts.request ?? "";
  const videos = /\bblogs?\b|\barticles?\b/i.test(asked) && !/\bvideos?\b|\breels?\b/i.test(asked)
    ? 0
    : /\bvideos?\b|\breels?\b/i.test(asked) && !/\bblogs?\b|\barticles?\b/i.test(asked)
      ? count
      : Math.round((weekly / AUTOPILOT_PER_WEEK) * count);
  // SparkReels mode: ideas promote SparkReels' features instead.
  const features = (await isSparkreelsMode(profile.id)) ? featureTopics().map((f) => `- ${f.title}: ${f.blurb}`) : undefined;
  const ideas = await pickTopics({
    videos, features,
    city, state,
    monthName: now.toLocaleString("en-US", { month: "long", timeZone: tz }),
    year: now.getFullYear(),
    recent, request: opts.request, count,
  });
  if (!ideas.length) return { ids: [], written: Promise.resolve() };

  // The Sunday three take Tuesday, Thursday and Saturday. Asked-for ideas take
  // the next mornings from tomorrow, so they land in the days ahead.
  const slots = opts.request
    ? ideas.map((_, i) => zonedToUtc(addDays(dayKey(now, tz), i + 1), timeOf(profile), tz))
    : weekSlots(monday, tz, daysOf(profile), timeOf(profile));

  const { data: rows, error } = await admin
    .from("autopilot_drafts")
    .insert(ideas.map((idea, i) => ({
      user_id: profile.id,
      week_of: monday,
      slot_at: (slots[i] ?? slots[slots.length - 1]).toISOString(),
      kind: idea.kind,
      topic: idea.topic,
      reason: idea.reason || null,
      requested: !!opts.request,
      status: "writing",
    })))
    .select("id");
  if (error || !rows) throw new Error(error?.message || "Couldn't save the drafts.");
  const ids = (rows as { id: string }[]).map((r) => r.id);

  // One after another, not all at once (2026-11-12): written together they
  // tripped Perplexity's rate limit and most drafts failed.
  const written = (async () => {
    for (let i = 0; i < ideas.length; i++) {
      await writeDraft(admin, ids[i], profile.id, ideas[i], city, state, now);
    }
  })();
  return { ids, written };
}

/** Try again on a draft that couldn't be written: the same topic, written again. */
export async function rewriteDraft(
  admin: Admin,
  profile: AutopilotProfile,
  draft: { id: string; kind: string; topic: string; reason: string | null },
): Promise<void> {
  await admin.from("autopilot_drafts").update({ status: "writing" }).eq("id", draft.id);
  await writeDraft(admin, draft.id, profile.id, {
    topic: draft.topic,
    reason: draft.reason ?? "",
    kind: draft.kind === "video" ? "video" : "blog",
  }, profile.location_city?.trim() ?? "", profile.location_state?.trim() ?? "", new Date());
}
