import { createAdminClient } from "@/lib/supabase/admin";
import {
  editAgentScenes, findAgentSessionForVideo, getSceneDoc, getVideoV3Status, type SceneDoc,
} from "@/lib/api/heygen";
import { storeVideoDetailed } from "@/lib/utils/store-video";
import { buildStoreOptions } from "@/lib/utils/store-options";

/**
 * Fix this part (2026-12-08, the owner's approved plan).
 *
 * When the video check flags a problem in a Video Agent video ("lips not
 * moving at 1:25", a photo where the presenter's circle should be), only the
 * scene with the problem is redone: HeyGen's scene edit keeps every other
 * scene's script and visuals. The fixed draft is then finished like any render
 * (captions, music, the video check) and replaces the old file on the same row.
 *
 * Admin accounts only until a real fix has been billed and checked: HeyGen
 * doesn't say whether a scene edit bills the scene or the whole video.
 *
 * State lives on metadata.scene_fix:
 *   rendering → storing → done, or failed (the free Remake comes back).
 */

export interface SceneFix {
  status: "rendering" | "storing" | "done" | "failed";
  session_id: string;
  draft_video_id: string;
  scene_id: string;
  scene_index: number;
  at: string;
  what: string;
  started_at: string;
  finished_at?: string;
  error?: string;
}

type Admin = ReturnType<typeof createAdminClient>;
interface Row {
  id: string;
  user_id: string;
  project_id: string | null;
  render_provider: string | null;
  render_job_id: string | null;
  created_at: string;
  duration_seconds: number | null;
  metadata: Record<string, unknown> | null;
}

// ── Finding the scene ────────────────────────────────────────────────────────

/** "1:25" or "01:25" → seconds; null if it isn't a time. */
export function secondsOf(at: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** SRT cues as [start, end, words]. */
export function srtCues(srt: string): { start: number; end: number; words: number }[] {
  const t = (h: string, m: string, s: string, ms: string) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
  const out: { start: number; end: number; words: number }[] = [];
  for (const block of srt.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const timeAt = lines.findIndex((l) => l.includes("-->"));
    if (timeAt < 0) continue;
    const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)/.exec(lines[timeAt]);
    if (!m) continue;
    const text = lines.slice(timeAt + 1).join(" ").trim();
    out.push({ start: t(m[1], m[2], m[3], m[4]), end: t(m[5], m[6], m[7], m[8]), words: text ? text.split(/\s+/).length : 0 });
  }
  return out;
}

/**
 * How far through the narration (0 to 1) a moment of the render is.
 *
 * From the captions when there are any: the words spoken before that moment
 * over all the words. Otherwise by time over the render's length. The time is
 * on the finished video, so a talking opener put in front is taken off first.
 */
export function narrationShareAt(seconds: number, opts: { srt?: string | null; openerSeconds?: number; duration?: number | null }): number {
  const t = Math.max(0, seconds - (opts.openerSeconds ?? 0));
  const cues = opts.srt ? srtCues(opts.srt) : [];
  const total = cues.reduce((n, c) => n + c.words, 0);
  if (total > 0) {
    let before = 0;
    for (const c of cues) {
      if (c.end <= t) before += c.words;
      else if (c.start < t) before += c.words * ((t - c.start) / Math.max(0.01, c.end - c.start));
    }
    return Math.min(1, before / total);
  }
  const d = opts.duration ?? 0;
  return d > 0 ? Math.min(1, t / Math.max(1, d - (opts.openerSeconds ?? 0))) : 0;
}

/** The scene that is speaking at that share of the narration (index into scenes). */
export function sceneAtShare(scenes: { words: number }[], share: number): number {
  const total = scenes.reduce((n, s) => n + s.words, 0);
  if (scenes.length === 0) return -1;
  if (total === 0) return Math.min(scenes.length - 1, Math.floor(share * scenes.length));
  const target = share * total;
  let run = 0;
  for (let i = 0; i < scenes.length; i++) {
    run += scenes[i].words;
    if (scenes[i].words > 0 && run >= target) return i;
  }
  // Past the last spoken word: the last scene that speaks.
  for (let i = scenes.length - 1; i >= 0; i--) if (scenes[i].words > 0) return i;
  return scenes.length - 1;
}

/** The plain-language change sent for the scene. */
export function fixInstruction(problem: { at: string; what: string }): string {
  return [
    `Fix only this problem in this scene: ${problem.what}${problem.at ? ` (around ${problem.at})` : ""}.`,
    "Keep the narration, its words and its timing exactly the same.",
    "The presenter must be shown speaking, lip-synced, for the whole time they are on screen.",
    "If the presenter appears in a circle or inset, that shape holds only the presenter speaking: never a photo, a still image, b-roll or another person.",
  ].join(" ");
}

// ── Starting a fix ───────────────────────────────────────────────────────────

export type StartResult = { ok: true; fix: SceneFix } | { ok: false; status: number; error: string };

export async function startSceneFix(admin: Admin, row: Row): Promise<StartResult> {
  const meta = row.metadata ?? {};
  const vc = (meta.video_check ?? null) as { remake?: { at?: string; what?: string } | null; remake_used?: boolean } | null;
  const problem = vc?.remake;
  if (row.render_provider !== "heygen_agent") return { ok: false, status: 400, error: "This video can't be fixed a part at a time." };
  if (!problem?.what || vc?.remake_used) return { ok: false, status: 400, error: "There's nothing to fix on this video." };
  const running = meta.scene_fix as SceneFix | undefined;
  if (running && (running.status === "rendering" || running.status === "storing")) return { ok: true, fix: running };
  // One try per video: after a fix (or a failed one) the free Remake is the way.
  if (running?.status === "done" || running?.status === "failed") return { ok: false, status: 409, error: "This video was already fixed once. Use Remake instead." };
  const heygenVideoId = row.render_job_id;
  if (!heygenVideoId) return { ok: false, status: 400, error: "This video isn't finished yet." };

  const sessionId = (typeof meta.agent_session_id === "string" && meta.agent_session_id)
    || await findAgentSessionForVideo(heygenVideoId, new Date(row.created_at));
  if (!sessionId) return { ok: false, status: 409, error: "This video can't be fixed a part at a time. Use Remake instead." };

  const doc: SceneDoc | null = await getSceneDoc(heygenVideoId);
  if (!doc || doc.scenes.length === 0) return { ok: false, status: 409, error: "This video can't be fixed a part at a time. Use Remake instead." };

  const at = String(problem.at ?? "");
  const seconds = secondsOf(at);
  const duration = row.duration_seconds ?? null;
  const share = seconds === null ? 0 : narrationShareAt(seconds, {
    srt: typeof meta.srt === "string" ? meta.srt : null,
    openerSeconds: typeof meta.opener_seconds === "number" ? meta.opener_seconds : 0,
    duration,
  });
  const index = sceneAtShare(doc.scenes, share);
  const scene = doc.scenes[index];
  if (!scene) return { ok: false, status: 409, error: "Couldn't find that part of the video. Use Remake instead." };

  let draft: string;
  try {
    draft = await editAgentScenes(sessionId, [{
      scene_id: scene.id,
      text: fixInstruction({ at, what: problem.what }),
      scene_snapshot_video_id: doc.videoId,
      edit_version: doc.editVersion,
    }], `scene-fix:${row.id}:${doc.editVersion.slice(0, 16)}`);
  } catch (err) {
    console.error(`[scene-fix] ${row.id}: edit refused:`, err instanceof Error ? err.message : err);
    return { ok: false, status: 502, error: "That part couldn't be fixed right now. Use Remake instead." };
  }

  const fix: SceneFix = {
    status: "rendering", session_id: sessionId, draft_video_id: draft, scene_id: scene.id,
    scene_index: index + 1, at, what: problem.what, started_at: new Date().toISOString(),
  };
  // remake_used hides the Remake note while the fix runs; a failed fix gives it back.
  await admin.from("generated_videos").update({
    metadata: { ...meta, agent_session_id: sessionId, scene_fix: fix, video_check: { ...(vc ?? {}), remake_used: true } },
  }).eq("id", row.id);
  console.log(`[scene-fix] ${row.id}: scene ${index + 1}/${doc.scenes.length} sent (draft ${draft}) for "${problem.what}" at ${at || "?"}`);
  return { ok: true, fix };
}

// ── Finishing a fix ──────────────────────────────────────────────────────────

/**
 * Checks the draft; once HeyGen has it, finishes it into the same row.
 *
 * The row moves rendering → storing with a conditional update, so of all the
 * polls that see the draft finished, exactly one does the work.
 */
export async function advanceSceneFix(admin: Admin, row: Row): Promise<SceneFix | null> {
  const meta = row.metadata ?? {};
  const fix = meta.scene_fix as SceneFix | undefined;
  if (!fix || fix.status !== "rendering") return fix ?? null;

  let v: Awaited<ReturnType<typeof getVideoV3Status>>;
  try {
    v = await getVideoV3Status(fix.draft_video_id);
  } catch {
    return fix;
  }
  const ageMin = (Date.now() - Date.parse(fix.started_at)) / 60_000;

  if (v.status === "failed" || (v.status !== "completed" && ageMin > 60)) {
    const failed: SceneFix = { ...fix, status: "failed", finished_at: new Date().toISOString(), error: v.error || (v.status === "failed" ? "failed" : "timed out") };
    const vc = (meta.video_check ?? {}) as Record<string, unknown>;
    await admin.from("generated_videos").update({ metadata: { ...meta, scene_fix: failed, video_check: { ...vc, remake_used: false } } }).eq("id", row.id);
    console.warn(`[scene-fix] ${row.id}: draft ${fix.draft_video_id} ${failed.error}; the free Remake is back`);
    return failed;
  }
  if (v.status !== "completed" || !v.videoUrl) return fix;

  // Claim: only the poll that moves it out of "rendering" finishes it.
  const storing: SceneFix = { ...fix, status: "storing" };
  const { data: claimed } = await admin.from("generated_videos")
    .update({ metadata: { ...meta, scene_fix: storing } })
    .eq("id", row.id)
    .eq("metadata->scene_fix->>status", "rendering")
    .select("metadata")
    .maybeSingle();
  if (!claimed) return storing;

  /**
   * Finished like a fresh render. The old captions, caption link and check
   * result belong to the old file (a redone scene can shift the timing), and
   * post_processed is cleared so store-video's claim lets this run.
   */
  const fresh = { ...((claimed as { metadata: Record<string, unknown> }).metadata) };
  for (const k of ["srt", "caption_url", "video_check", "video_check_refinish", "post_processed", "post_processing_started_at", "post_processing_applied"]) delete fresh[k];
  await admin.from("generated_videos").update({ render_job_id: fix.draft_video_id, metadata: fresh }).eq("id", row.id);

  const opts = await buildStoreOptions(fresh, fix.draft_video_id);
  const result = await storeVideoDetailed(v.videoUrl, row.id, opts).catch((e) => {
    console.error(`[scene-fix] ${row.id}: storing threw:`, e instanceof Error ? e.message : e);
    return { url: null, state: "failed" as const };
  });

  const { data: after } = await admin.from("generated_videos").select("metadata").eq("id", row.id).single();
  const done: SceneFix = { ...storing, status: "done", finished_at: new Date().toISOString() };
  await admin.from("generated_videos").update({
    ...(result.state === "failed" ? { video_url: v.videoUrl } : {}),
    metadata: { ...((after as { metadata: Record<string, unknown> } | null)?.metadata ?? fresh), scene_fix: done },
  }).eq("id", row.id);
  console.log(`[scene-fix] ${row.id}: fixed video ${result.state === "failed" ? "published raw (store failed)" : "stored"}`);
  return done;
}
