import { createAdminClient } from "@/lib/supabase/admin";
import { getVideoStatus, estimateRenderCostUsd } from "@/lib/api/heygen";
import { mixBackgroundMusic } from "@/lib/utils/mix-music";
import { compositePhotos, burnSubtitles, flattenCutout, prependClip, type BackgroundItem } from "@/lib/utils/composite-photos";
import { makeAgentOpener, type OpenerStyle } from "@/lib/api/agent-opener";
import { ensureFaststart } from "@/lib/utils/faststart";
import { transcribeToSrt } from "@/lib/utils/srt";
import { makeSceneClips, pickMovingScenes, planScenes, planScenesForBeats, SCENES_MIN } from "@/lib/api/scene-clips";
import { beatsFromSrt, beatsForLines } from "@/lib/utils/script-beats";
import { matchPhotosToSentences } from "@/lib/utils/photo-sort";
import { recentBroll } from "@/lib/video/recent-broll";
import { captionLanguageFor } from "@/lib/api/writer-rules";
import { lineIsWaiting } from "@/lib/video/render-queue";
import { makeCinematicClips, type CinematicClip } from "@/lib/api/cinematic-clips";
import { CINEMATIC_DISCLOSURE } from "@/lib/utils/ai-made";
import { checkMode, checkVideo, recordCheck, remakeProblem, scriptFor, type CheckResult } from "@/lib/video/video-check";
import { waitUntil } from "@vercel/functions";
import { addStudioCards } from "@/lib/studio/cards";

/** Adds "Photos animated with AI." to the video's YouTube description, once. */
async function discloseAnimatedPhotos(admin: ReturnType<typeof createAdminClient>, videoId: string) {
  const { data: v } = await admin.from("generated_videos").select("project_id").eq("id", videoId).maybeSingle();
  const projectId = (v as { project_id: string | null } | null)?.project_id;
  if (!projectId) return;
  const { data: p } = await admin.from("projects").select("seo_data").eq("id", projectId).maybeSingle();
  const seo = ((p as { seo_data: Record<string, unknown> | null } | null)?.seo_data) ?? {};
  const desc = typeof seo.youtube_description === "string" ? seo.youtube_description : "";
  if (desc.includes(CINEMATIC_DISCLOSURE)) return;
  await admin.from("projects").update({
    seo_data: { ...seo, youtube_description: [desc.trim(), CINEMATIC_DISCLOSURE].filter(Boolean).join("\n\n") },
  }).eq("id", projectId);
}

/** Listing photos animated behind Avatar in circle (2026-10-24); the rest stay stills. */
const ANIMATED_PHOTOS = 12;
/** Each one's clip: 6 s, which with the 1.4× slow-down covers up to ~8.4 s on screen. */
const ANIMATED_CLIP_SECONDS = 6;
import { promises as fs } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { photosFromPlan, type PhotoPlanStep } from "@/lib/utils/photo-plan";

const BUCKET = "videos";

export interface StoreOptions {
  musicUrl?: string | null;
  /** Photos to composite as b-roll behind the avatar (Direct Video renders). */
  photoUrls?: string[] | null;
  /** The listing script's photo-by-photo plan, when it was written to the photos (photo-plan.ts). */
  photoPlan?: PhotoPlanStep[] | null;
  /**
   * Stock footage to use as b-roll when the user supplied no photos of their
   * own. Only consulted if photoUrls is empty — the user's own photos always
   * win over stock.
   */
  clipUrls?: string[] | null;
  /**
   * The script, when the background should be made for it.
   *
   * Set on a short Direct Video render. Scenes are then generated to match
   * the words and used in place of the stock clips, which stay as the
   * fallback: a free stock library has two or three loosely related clips
   * for most scripts, and the same aerial turned up behind video after
   * video. A few photos take a sentence each among the scenes.
   */
  sceneScript?: string | null;
  /**
   * AI Avatar in Circle with a new place each line (2026-12-18, the owner's
   * approved mockup, docs/mockups/circle-cinematic-places.html): the lines
   * and places the agent planned in the editor. Every line gets a moving
   * shot of its place; no panning pictures, no photos.
   */
  scenePlaces?: { line: string; place: string }[] | null;
  /** "chest": the circle shows the speaker from the chest up (2026-12-18). */
  circleFrame?: "chest" | null;
  /** Target frame size, needed for photo compositing. */
  dimension?: { width: number; height: number } | null;
  /**
   * HeyGen's sidecar SRT. We burn captions ourselves because HeyGen's own
   * burn-in has no font size control and renders too small to read on a phone.
   */
  subtitleUrl?: string | null;
  /**
   * HeyGen's id for this render, so the sidecar SRT can be asked for again.
   * It is not ready when the video-ready webhook fires — measured at ~12s
   * later — and that single early miss was why captions silently never
   * appeared on Direct Video renders.
   */
  heygenVideoId?: string | null;
  /**
   * Whether the user asked for captions. Defaults to on, matching the
   * "Burn synchronized captions" checkbox. When there is no sidecar SRT — the
   * Video Agent never produces one — the narration is transcribed and captions
   * are burned from that instead.
   */
  captionsEnabled?: boolean;
  /**
   * Whether to burn the captions into the picture. False for Video Agent
   * renders, which caption themselves (2026-10-16); the SRT is still made, for
   * the Captions (SRT) download.
   */
  burnCaptions?: boolean;
  /** An SRT already transcribed for this video, so a replay never pays twice. */
  cachedSrt?: string | null;
  /** A Digital Twin: the circle follows the speaker (2026-10-24). */
  followSubject?: boolean;
  /**
   * The render is a see-through WebM of the twin (2026-10-31), laid over the
   * b-roll at the side or in the corner instead of in a circle. It is never
   * published as it is: iPhones can't play WebM.
   */
  cutout?: "side" | "corner" | null;
  /** The contact card over the last seconds: headline first (2026-10-24). */
  endCard?: { lines: string[]; logoUrl?: string | null; notice?: string | null } | null;
  /** The agent in front of the home, put first (2026-10-24). */
  opener?: { style: OpenerStyle; lookId: string; photoUrl: string; line?: string | null } | null;
}

/**
 * Download a video from a temporary URL (e.g. HeyGen signed URL) and upload
 * it to Supabase Storage so it never expires. Updates the generated_videos row.
 *
 * Order matters. The raw render is stored and committed to the DB FIRST, then
 * post-processing runs and overwrites it in place. Post-processing used to come
 * first, which meant an ffmpeg step that ran past the function's 300s limit
 * killed the upload too — the row kept HeyGen's signed URL and the render was
 * eventually lost to link expiry. Storing first turns that worst case into a
 * merely-unpolished video at a permanent URL.
 *
 * Optional post-processing (each falls back to the already-stored video on
 * failure so a render is never lost):
 *   - photoUrls: composite the photos as background b-roll with the avatar as a
 *     corner PiP (Direct Video renders the avatar full-frame with no b-roll).
 *   - musicUrl: mix a music track under the voiceover.
 *
 * Returns the permanent public URL, or null if the video could not be stored
 * at all. Post-processing failures do NOT produce a null — the stored raw
 * render is still a good result.
 *
 * Also returns null when the row has no owner, which is a data problem rather
 * than a storage one: the caller keeps whatever source URL it already had and
 * the row is left alone, so storing can be retried once ownership is fixed.
 */
export async function downloadAndStoreVideo(
  sourceUrl: string,
  videoId: string,
  opts: StoreOptions = {},
): Promise<string | null> {
  return (await storeVideoDetailed(sourceUrl, videoId, opts)).url;
}

/**
 * What became of a request to store a render.
 *
 * "stored"    this call did the work; `url` is the finished file.
 * "elsewhere" another call holds the claim. `url` is the finished file if
 *             that call has already published it, and null while it is still
 *             working, in which case it will publish and this caller must not.
 * "failed"    nothing could be stored; `url` is null and the caller falls
 *             back to the source it already has.
 *
 * The plain function above flattens the last two into null, which is fine
 * for a caller that has already published something. The webhook no longer
 * does, so it has to be able to tell "wait" from "give up".
 */
export interface StoreResult {
  url: string | null;
  state: "stored" | "elsewhere" | "failed";
}

export async function storeVideoDetailed(
  sourceUrl: string,
  videoId: string,
  opts: StoreOptions = {},
): Promise<StoreResult> {
  const admin = createAdminClient();
  const storeStarted = Date.now();

  /**
   * Whose video this is, taken from the row.
   *
   * Not a permission check against a signed-in user — there is no session
   * here. The webhook is called by HeyGen and the status poll runs on a timer,
   * so the row is the only statement of ownership either of them has. What it
   * buys is that the storage path cannot be influenced by a caller: every
   * entry point passes a videoId and nothing else, and the owner is looked up
   * rather than supplied.
   *
   * Files used to land at the bucket root as <video id>.mp4, with no user
   * folder at all — which is also why the bucket's own policies, written to
   * match auth.uid() against the first path segment, could never match
   * anything.
   */
  const { data: ownerRow } = await admin
    .from("generated_videos")
    .select("user_id")
    .eq("id", videoId)
    .single();
  const userId = (ownerRow as { user_id: string } | null)?.user_id ?? null;

  if (!userId) {
    /**
     * Refuse rather than fall back to an unscoped path.
     *
     * A render with no owner is a data-integrity problem, and writing it to
     * the bucket root would quietly create exactly the unscoped public file
     * this change exists to stop. Returning null leaves the caller on its
     * current source URL and leaves the row untouched, so this is retryable —
     * deliberately checked BEFORE the claim below, so a refusal does not
     * consume the one attempt and block a later retry.
     */
    console.error(
      `[store-video] ${videoId}: no user_id on the video row — refusing to store an ` +
      `unscoped file. The source URL is unchanged; fix the row's ownership and store again.`,
    );
    return { url: null, state: "failed" };
  }

  const path = `${userId}/${videoId}.mp4`;

  // The webhook, the status poll and refresh-url all land here, and all three
  // can fire for the same render within seconds. Unclaimed, they each ran the
  // full job: one video was measured compositing the same 6 photos for 225s
  // twice, both writing this storage path and racing to stamp video_url.
  // Whoever claims first does the work; the rest take the stored URL and go.
  const { data: claimed } = await admin.rpc("claim_video_post_processing", { p_video_id: videoId });
  if (claimed !== true) {
    const { data: row } = await admin
      .from("generated_videos")
      .select("video_url")
      .eq("id", videoId)
      .single();
    console.log(`[store-video] ${videoId}: already claimed or finished, skipping`);
    return { url: (row?.video_url as string | null) ?? null, state: "elsewhere" };
  }

  /**
   * Upload to storage and hand back the URL — without pointing the row at it.
   *
   * Publishing is deliberately deferred to a single write at the end. The raw
   * render used to be published the moment it landed, roughly four minutes
   * before compositing finished, so the app showed a finished-looking video
   * that was a bare talking head with no b-roll, music or captions. Watched in
   * that window it reads as a failed render.
   *
   * The processed write overwrites the SAME storage path as the raw one, so
   * without a changing URL the browser keeps showing whatever it cached first.
   * `version` appends a cache-busting query so the finished video is fetched
   * fresh; a short cacheControl alone would not fix it, because the stale copy
   * is already in the browser by the time post-processing finishes.
   */
  const store = async (buf: Buffer, version?: number, seeThrough = false): Promise<string> => {
    // A see-through twin (2026-10-31) is kept safe as what it is, a WebM,
    // beside the MP4 path; the finished MP4 goes to the usual path.
    const target = seeThrough ? `${userId}/${videoId}-cutout.webm` : path;
    const { error } = await admin.storage
      .from(BUCKET)
      .upload(target, buf, { contentType: seeThrough ? "video/webm" : "video/mp4", upsert: true, cacheControl: "60" });
    if (error) throw error;
    const { data: { publicUrl } } = admin.storage.from(BUCKET).getPublicUrl(target);
    return version ? `${publicUrl}?v=${version}` : publicUrl;
  };

  const publish = async (url: string) => {
    await admin.from("generated_videos").update({ video_url: url }).eq("id", videoId);
  };

  let buffer: Buffer;
  let publicUrl: string;
  try {
    const res = await fetch(sourceUrl);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    buffer = Buffer.from(await res.arrayBuffer());
    publicUrl = await store(buffer, undefined, !!opts.cutout);
    console.log(`[store-video] Stored raw ${videoId} → ${publicUrl}`);
  } catch (err) {
    console.error("[store-video] Failed for", videoId, err instanceof Error ? err.message : err);
    return { url: null, state: "failed" };
  }

  // ── Post-processing ───────────────────────────────────────────────────────
  // The bytes are already safe in storage at this point; only the row still
  // needs pointing at them, which happens once at the very end. Anything that
  // fails here is logged and skipped, and the raw render gets published in its
  // place rather than the row being left with nothing.
  const srtDir = join(tmpdir(), `srt-${randomUUID()}`);
  /** The file that gets published, for the video check below (2026-11-15). */
  let finalBuf: Buffer | null = opts.cutout ? null : buffer;
  let checkFlags = { captions: false, background: false };
  try {
    let processed = buffer;
    let changed = false;
    /**
     * Still the see-through WebM (2026-10-31). Nothing below that expects an
     * MP4 may touch it, and it is never re-stored as the finished video: the
     * layering turns it into an MP4, or failing that it is flattened onto the
     * studio color.
     */
    let seeThrough = !!opts.cutout;

    // Get the captions up front — they feed either the composite pass or the
    // standalone burn below.
    let srtPath: string | null = null;
    const { srt, transcribed } = await resolveCaptions(videoId, buffer, opts, await captionLanguageFor(admin, userId));
    if (srt) {
      // Burned only when the render didn't caption itself (a Video Agent
      // render does, 2026-10-16); the SRT is kept for download either way.
      if (opts.burnCaptions !== false) {
        await fs.mkdir(srtDir, { recursive: true });
        srtPath = join(srtDir, "captions.srt");
        await fs.writeFile(srtPath, srt, "utf8");
      }
      // Cache a transcript so a later replay of this same video (the repair
      // path re-runs post-processing) never pays for transcription twice. The
      // .srt download endpoint reads the same key.
      if (transcribed) await mergeMetadata(admin, videoId, { srt });
    } else if (opts.captionsEnabled !== false) {
      // The user asked for captions and is getting none. Every branch that
      // gives up above logs its own reason; this line is what makes the
      // outcome searchable, because the failure is otherwise invisible in the
      // finished video until someone watches it.
      console.warn(`[store-video] ${videoId}: captions were requested but none were produced`);
    }

    // B-roll first (rebuilds the video frame), then music (mixes the audio).
    // The user's own photos take precedence; stock footage only fills the gap
    // when they supplied none.
    // Photos first, then stock. Stock used to be an either/or fallback, so six
    // photos under a three-minute script looped every 24 seconds with nothing
    // able to break it up. Appending clips lengthens and varies the sequence;
    // the user's own photos still lead.
    let clips: { url: string; seconds?: number; loop?: boolean; slow?: number }[] = (opts.clipUrls ?? []).map((url) => ({ url }));
    const photos = opts.photoUrls ?? [];
    /**
     * The photos, moving (2026-10-24, the owner's ask after HeyGen's own
     * listing sample): behind Avatar in circle, each listing photo becomes a
     * few seconds of a barely-there forward drift, made from the photo itself
     * (the Cinematic reel's image-to-video, gentle push-in only) and checked
     * to have stayed on the photo; any that wandered stay a still. Started now
     * so it runs while the scenes are planned. Short circle videos only (they
     * carry sceneScript); up to ANIMATED_PHOTOS of them, ~$0.10 each.
     */
    // The opener, started now so it is made while everything else is.
    const openerMaking = opts.opener && opts.dimension
      ? makeAgentOpener({
          ...opts.opener,
          aspect: opts.dimension.height > opts.dimension.width ? "9:16" : "16:9",
        })
      : Promise.resolve(null);
    const toAnimate = opts.sceneScript ? photos.slice(0, ANIMATED_PHOTOS) : [];
    const animating: Promise<(CinematicClip | null)[]> = toAnimate.length
      ? makeCinematicClips(toAnimate, ANIMATED_CLIP_SECONDS).catch((err) => {
          console.warn(`[store-video] ${videoId}: photo animation skipped:`, err instanceof Error ? err.message : err);
          return [];
        })
      : Promise.resolve([]);
    // Photos and scenes as one sequence cut to the narration, when there is one.
    let cutToWords: BackgroundItem[] | null = null;
    if (opts.sceneScript && opts.dimension) {
      // The captions say when each sentence is spoken, which is what lets a
      // scene be cut to it. With none, the scenes are still made, untimed.
      // What this agent's last videos showed, so the scenes don't repeat it.
      const recent = await recentBroll(userId, videoId);
      // A new place each line (2026-12-18): the places are the background, not the photos.
      const places = opts.scenePlaces ?? null;
      const made = await sceneBackground(videoId, opts.sceneScript, opts.dimension, srt ?? opts.cachedSrt ?? null, places ? [] : photos, opts.clipUrls ?? [], recent.scenes, userId, places);
      const scenes = made.items.filter((it) => it.kind === "clip");
      if (scenes.length > 0) {
        if (made.photosPlaced) cutToWords = made.items;
        else clips = scenes;
        await mergeMetadata(admin, videoId, {
          scene_clips: scenes.length,
          scenes_timed: scenes.some((c) => !!c.seconds),
          // Kept so the agent's next videos can avoid these (recent-broll.ts).
          ...(made.plan.length > 0 && { scene_plan: made.plan.map((s) => s.slice(0, 200)) }),
          ...(photos.length > 0 && made.photosPlaced && { scene_photos: made.items.length - scenes.length - (made.stills ?? 0) }),
          ...(made.stills && { scene_stills: made.stills }),
        });
        await admin.from("api_usage_log").insert({
          user_id: userId,
          api_provider: "heygen",
          endpoint: "scene-background",
          credits_used: 0,
          response_status: 200,
        });
      }
    }
    // Photos with no clips are spread across the whole narration (2026-10-16)
    // rather than shown 4s each and looped, so twelve photos under a 99-second
    // video each hold about 8 seconds and none comes round twice.
    const spoken = clips.length === 0 && photos.length > 0 ? srtEndSeconds(srt ?? opts.cachedSrt ?? null) : 0;
    const hold = spoken > 0 ? Math.max(4, spoken / photos.length) : 0;
    // Each photo under the sentence it shows (2026-12-15, the owner's ask),
    // when the photos are the whole background. Falls back to the even spread.
    let matchedToWords: BackgroundItem[] | null = null;
    if (!cutToWords && clips.length === 0 && photos.length > 1 && spoken > 0) {
      // The script was written to the photos in the agent's order: play them
      // in that order, each under its own words (2026-12-16). Matching is the
      // fallback, for a script rewritten since or written without photos.
      const planned = photosFromPlan(opts.photoPlan, photos, (srt ?? opts.cachedSrt) as string);
      if (planned) {
        matchedToWords = planned.map((p) => ({ url: p.url, kind: "photo" as const, seconds: p.seconds }));
        console.log(`[store-video] ${videoId}: ${planned.length} photo(s) in the order the script was written to`);
        await mergeMetadata(admin, videoId, { photos_by_plan: planned.length });
      } else {
        matchedToWords = await photosUnderSentences(videoId, photos, (srt ?? opts.cachedSrt) as string);
        if (matchedToWords) await mergeMetadata(admin, videoId, { photos_matched: matchedToWords.length });
      }
    }
    let broll: BackgroundItem[] = cutToWords ?? matchedToWords ?? [
      ...photos.map((url) => (hold ? { url, kind: "photo" as const, seconds: hold } : { url, kind: "photo" as const })),
      ...clips.map((c) => ({ ...c, kind: "clip" as const })),
    ];

    // Each animated photo takes its own still's place: the clip for as long as
    // its moment lasts (up to 1.4× slower), then the still holds the rest.
    const animated = await animating;
    const clipFor = new Map(toAnimate.map((url, i) => [url, animated[i] ?? null] as const));
    let moving = 0;
    broll = broll.flatMap((item): BackgroundItem[] => {
      const c = item.kind === "photo" ? clipFor.get(item.url) : null;
      if (!c) return [item];
      moving++;
      const t = item.seconds;
      if (!t) return [{ url: c.url, kind: "clip" }];
      if (t <= c.seconds - 0.2) return [{ url: c.url, kind: "clip", seconds: t }];
      if (t <= c.seconds * 1.4) return [{ url: c.url, kind: "clip", seconds: t, slow: t / c.seconds }];
      const own = c.seconds * 1.4;
      return [{ url: c.url, kind: "clip", seconds: own, slow: 1.4 }, { url: item.url, kind: "photo", seconds: t - own }];
    });
    if (toAnimate.length) {
      console.log(`[store-video] ${videoId}: ${moving}/${toAnimate.length} photo(s) moving behind the speaker`);
      await mergeMetadata(admin, videoId, { animated_photos: moving });
      // Disclosed in the description, as the Cinematic reel is (the owner's
      // rule, 2026-10-06): "Photos animated with AI."
      if (moving > 0) await discloseAnimatedPhotos(admin, videoId).catch(() => {});
    }

    let brollApplied = false;
    if (broll.length > 0 && opts.dimension) {
      // Captions ride along in pass 2 — that pass re-encodes every frame
      // regardless, so burning them there costs essentially nothing.
      const withBroll = await compositePhotos(
        processed, broll, opts.dimension.width, opts.dimension.height, srtPath,
        { followSubject: opts.followSubject === true, endCard: opts.endCard ?? null, cutout: opts.cutout ?? null, chestUp: opts.circleFrame === "chest" },
      );
      if (withBroll) { processed = withBroll; changed = true; brollApplied = true; seeThrough = false; }
      else console.warn(`[store-video] ${videoId}: b-roll compositing skipped, keeping plain avatar video`);
    }

    // A see-through twin with nothing behind them (no b-roll, or the layering
    // failed): onto the studio color, so it is still an MP4 every phone plays.
    if (seeThrough && opts.dimension) {
      const flat = await flattenCutout(processed, opts.dimension.width, opts.dimension.height);
      if (flat) { processed = flat; changed = true; seeThrough = false; }
    }
    if (seeThrough) {
      console.error(`[store-video] ${videoId}: see-through twin could not be made into an MP4 — publishing the WebM`);
    }

    // Captions only ride along when the b-roll pass actually ran. This was an
    // `else if` on "there is no b-roll", which meant a compositing FAILURE took
    // the captions down with it — one error costing the user two features, and
    // the video arriving as a bare talking head with no subtitles either. Keyed
    // on whether b-roll was applied, not on whether it was attempted.
    if (!brollApplied && !seeThrough && srtPath && opts.dimension) {
      const withSubs = await burnSubtitles(processed, srtPath, opts.dimension.width, opts.dimension.height);
      if (withSubs) { processed = withSubs; changed = true; }
    }
    // On-screen cards from a library idea (2026-12-13, lib/studio/cards.ts):
    // over the finished picture and captions, timed by the captions, and
    // before the opener, which would shift every time after it.
    if (!seeThrough && opts.dimension) {
      const carded = await addStudioCards(admin, videoId, processed, srt ?? opts.cachedSrt ?? null, opts.dimension, brollApplied);
      if (carded) {
        processed = carded.buf;
        changed = true;
        await mergeMetadata(admin, videoId, { studio_cards: { kind: carded.kind, states: carded.cards } });
      }
    }
    // The agent in front of the home, first (2026-10-24): after the circle and
    // captions are made, so both stay in time with the speech, and before the
    // music, so the music runs under the opener too.
    const openerShot = await openerMaking;
    if (openerShot && !seeThrough) {
      // A talking opener keeps its own voice; a silent one gets silence.
      const withOpener = await prependClip(processed, openerShot.url, openerShot.seconds, openerShot.talks);
      if (withOpener) {
        processed = withOpener;
        changed = true;
        await mergeMetadata(admin, videoId, { opener_seconds: openerShot.seconds });
        await discloseAnimatedPhotos(admin, videoId).catch(() => {});
      }
    }
    if (opts.musicUrl && !seeThrough) {
      const mixed = await mixBackgroundMusic(processed, opts.musicUrl);
      if (mixed) { processed = mixed; changed = true; }
    }

    // Last in the chain, deliberately. Every pass above writes its own MP4 and
    // ffmpeg parks the index at the end unless told not to, so a faststart done
    // any earlier would be undone by the next step that touched the file.
    const fast = seeThrough ? processed : await ensureFaststart(processed, videoId);
    // Kept apart from `changed`, which means "post-processing produced
    // something that was asked for". A remux is repair work nobody requested,
    // and folding it in would silence the did-nothing warning below.
    const remuxed = fast !== processed;
    if (remuxed) processed = fast;

    if ((changed || remuxed) && !seeThrough) {
      // New URL, so anyone already holding the raw copy refetches the finished one.
      publicUrl = await store(processed, Date.now());
      console.log(`[store-video] Re-stored ${videoId} (processed=${changed}, faststart=${remuxed}) → ${publicUrl}`);
    }
    // post_processed means "the pass ran to completion" — the repair path uses
    // it to avoid re-mixing music into an already-finished video. It does NOT
    // mean anything was produced, and it was previously the only thing
    // recorded: a render where every single step failed was stamped exactly
    // like one where they all worked, so the row reported success for a bare
    // talking head with no music and no captions. post_processing_applied
    // carries that distinction, and the error below makes the silent case
    // searchable — inputs were supplied and none of them landed.
    if (!changed && (broll.length > 0 || srtPath || opts.musicUrl)) {
      console.error(
        `[store-video] ${videoId}: post-processing produced NOTHING — ` +
        `b-roll=${broll.length}, captions=${srtPath ? "yes" : "no"}, music=${opts.musicUrl ? "yes" : "no"}. ` +
        `Video published as the raw avatar render.`,
      );
    }
    await mergeMetadata(admin, videoId, { post_processed: true, post_processing_applied: changed });
    finalBuf = seeThrough ? null : processed;
    checkFlags = { captions: !!srtPath || opts.burnCaptions === false, background: brollApplied };
  } catch (err) {
    console.error("[store-video] Post-processing failed for", videoId, err instanceof Error ? err.message : err);
  } finally {
    await fs.rm(srtDir, { recursive: true, force: true }).catch(() => {});
  }

  /**
   * The video check (2026-11-15, the owner's approved plan): before the video
   * shows as ready for admin accounts (and everyone, once the owner turns it
   * on). A problem in the added captions, b-roll or music gets finishing redone
   * once, free; a problem in the render itself offers a free Remake. For
   * everyone else it runs after publishing and only records what it found.
   */
  const mode = finalBuf ? await checkMode(userId).catch(() => null) : null;
  if (mode === "enforce" && finalBuf) {
    const script = await scriptFor(videoId).catch(() => "");
    const result = await Promise.race([
      checkVideo(finalBuf, script, checkFlags),
      new Promise<CheckResult>((r) => setTimeout(() => r({ status: "error", problems: [], seconds: 90 }), 90_000)),
    ]).catch((): CheckResult => ({ status: "error", problems: [], seconds: 0 }));
    const { data: metaRow } = await admin.from("generated_videos").select("metadata").eq("id", videoId).single();
    const already = !!(metaRow?.metadata as Record<string, unknown> | null)?.video_check_refinish;
    const finishing = result.problems.some((p) => p.kind === "finishing");
    const renderProblem = remakeProblem(result);
    const elapsed = (Date.now() - storeStarted) / 1000;
    if (finishing && !renderProblem && !already && elapsed < 360) {
      console.log(`[store-video] ${videoId}: video check found finishing problems, redoing finishing once`);
      await recordCheck({ videoId, userId, mode, result, action: "refinished" });
      await mergeMetadata(admin, videoId, { video_check_refinish: true, post_processed: false, post_processing_started_at: null });
      return storeVideoDetailed(sourceUrl, videoId, opts);
    }
    await recordCheck({ videoId, userId, mode, result, action: renderProblem ? "remake_offered" : null });
    if (renderProblem) {
      await mergeMetadata(admin, videoId, { video_check: { remake: { at: renderProblem.at, what: renderProblem.what } } });
    }
  }

  // The one and only publish: the finished file if post-processing got there,
  // the raw render if it didn't. Until this line the row carries no video_url,
  // so nothing downstream can present a half-made video as ready to watch.
  await publish(publicUrl);

  if (mode === "record" && finalBuf) {
    const buf = finalBuf;
    const flags = checkFlags;
    waitUntil((async () => {
      const script = await scriptFor(videoId).catch(() => "");
      const result = await checkVideo(buf, script, flags);
      const action = remakeProblem(result) ? "would_offer_remake" : result.problems.length ? "would_refinish" : null;
      await recordCheck({ videoId, userId, mode, result, action });
    })().catch((e) => console.error(`[video-check] ${videoId}:`, e instanceof Error ? e.message : e)));
  }

  /**
   * What the vendor actually charged for this render.
   *
   * Recorded here because this is the one place a finished render passes
   * through exactly once — the claim above makes sure of it, and the webhook,
   * the status poll and refresh-url all arrive at this same line.
   *
   * The delta is only trustworthy when renders do not overlap, so both raw
   * readings are kept rather than just the subtraction: two videos rendering
   * at once will attribute some of each other's cost, and that is recoverable
   * from the readings but not from a single number. Best effort throughout —
   * the video is published by the line above, and a balance reading is not
   * worth risking it.
   */
  try {
    const { data: row } = await admin
      .from("generated_videos")
      .select("metadata, render_provider")
      .eq("id", videoId)
      .single();
    const meta = (row?.metadata as Record<string, unknown> | null) ?? {};

    /**
     * The render's cost from its own duration, which is the figure to trust.
     *
     * HeyGen bills on the finished video's length, so duration times the
     * engine's rate is the charge — and it is unaffected by whatever else is
     * rendering. Confirmed on a live render: 133.8s on the Video Agent at
     * $0.0333/sec came to $4.45.
     *
     * This is now the only cost recorded. The wallet cross-check that used to
     * sit below it is gone; see the note after this block for why.
     */
    if (opts.heygenVideoId && meta.heygen_duration_seconds === undefined) {
      try {
        const { duration } = await getVideoStatus(opts.heygenVideoId);
        const provider = (row as { render_provider?: string | null } | null)?.render_provider ?? null;
        const cost = estimateRenderCostUsd({
          renderProvider: provider,
          // Recorded at submit — see create-blog. Absent on anything rendered
          // before that shipped, which yields null rather than a wrong figure.
          engine: typeof meta.heygen_engine === "string" ? meta.heygen_engine : null,
          avatarType: typeof meta.heygen_avatar_type === "string" ? meta.heygen_avatar_type : null,
          durationSeconds: duration,
        });
        if (duration !== null) {
          await mergeMetadata(admin, videoId, {
            heygen_duration_seconds: duration,
            // Stored beside the duration rather than instead of it, so a
            // corrected rate can be reapplied later without re-rendering.
            heygen_cost_usd: cost,
            heygen_rate_provider: provider,
          });
          // The column as well as the metadata. Every row had a duration in
          // metadata and a NULL in the column it belongs in, so anything
          // querying generated_videos.duration_seconds — which is the obvious
          // place to look — saw nothing at all.
          await admin
            .from("generated_videos")
            .update({ duration_seconds: Math.round(duration) })
            .eq("id", videoId);
          console.log(
            `[store-video] ${videoId}: ${duration}s on ${provider ?? "unknown engine"}` +
            `${cost === null ? "" : ` → ~$${cost.toFixed(2)}`}`,
          );
        }
      } catch (err) {
        console.warn(`[store-video] ${videoId}: duration lookup failed:`, err instanceof Error ? err.message : err);
      }
    }

    /**
     * The wallet before-and-after used to be read here as a cross-check.
     * Removed, because measured against a real render it does not measure
     * anything: a 2:14 video costing $4.45 by duration read 19.97 before and
     * 21.98 after — the balance rose $2.01 across its own render. Ten
     * concurrent jobs, trial top-ups and refunds all land in that one
     * subtraction, so the guard below it discarded the answer as meaningless
     * every time it ran, which was correct and also the whole outcome.
     *
     * Duration × rate above is the figure, and it is the one confirmed against
     * an invoice. Nothing here needs a second opinion that cannot form one.
     */
  } catch (err) {
    console.warn(`[store-video] ${videoId}: cost reading failed:`, err instanceof Error ? err.message : err);
  }

  return { url: publicUrl, state: "stored" };
}

/**
 * How many scenes to make at once: four, or two while videos wait in line.
 *
 * HeyGen's ten slots are shared by everyone's videos and every scene clip.
 * When people are waiting for their video to start, scenes for someone
 * else's finished video should not be the thing holding the slots.
 */
async function scenesAtOnce(): Promise<number> {
  return (await lineIsWaiting()) ? 2 : 4;
}

/** The most seconds of scene one video has made for it, which is what bounds its cost. */
const SCENE_SECONDS_BUDGET = 96;

/** Moving scenes a video gets when the rest are panning pictures (2026-12-13). */
const MOVING_SCENES = 6;

/** The most places one video is made with, the same as Cinematic AI Avatar's scenes. */
const MAX_PLACES = 24;

/**
 * What a planned place is made from (2026-12-18): the place itself, with the
 * room left for the speaker that every background behind them gets.
 */
function placeDescription(place: string): string {
  return `${place}. The place itself, real and inviting, with gentle natural movement in it.`;
}

/**
 * A background made for this script: short realistic scenes.
 *
 * Two ways, in order:
 *
 * Matched. With a caption file, the narration is cut into its sentences and
 * each gets a scene of what it is about, on screen for exactly as long as it
 * is spoken. People may appear, from behind or at a distance (the owner's
 * choice; see scene-clips.ts).
 *
 * Unmatched. With no timings to cut to, a handful of scenes played in turn,
 * which is all this did at first. It put a porch and a kitchen behind a
 * script about making videos.
 *
 * With photos (since 2026-10-13). It was only for a video that came with
 * none, so one attached photo switched all of this off and the video got
 * that photo and whatever a free stock library had. Now a few photos take a
 * sentence each, spread through the video with the first on the opening
 * line, and scenes are made for the other sentences: `photosPlaced`, and the
 * items are then the whole background in order. With so many photos that
 * fewer than three sentences would be left for scenes, none are made and
 * the photos stay the background with stock behind them, as before.
 *
 * Returns nothing rather than throwing, and the caller keeps its stock clips.
 * It is given two and a half minutes at most: this runs between the render
 * arriving and the video being shown, and every second here is one the agent
 * spends looking at "rendering".
 */
/**
 * The listing photos, each under the sentence it shows (2026-12-15). The
 * narration is cut into sentences as the scenes are (3.5 to 8 seconds), a
 * photo is picked for each (matchPhotosToSentences), and it holds from where
 * its sentence starts to where the next one does, so the times add up to the
 * whole video. The same photo twice in a row is one longer hold. Null on any
 * failure: the caller keeps the even spread.
 */
async function photosUnderSentences(videoId: string, photos: string[], srt: string): Promise<BackgroundItem[] | null> {
  try {
    const beats = beatsFromSrt(srt, 3.5, 24, 8);
    if (beats.length < 2) return null;
    const picks = await matchPhotosToSentences(photos, beats.map((b) => b.text));
    if (!picks) return null;
    const end = srtEndSeconds(srt) + 0.5;
    const out: BackgroundItem[] = [];
    beats.forEach((b, i) => {
      const from = i === 0 ? 0 : b.start;
      const to = i + 1 < beats.length ? beats[i + 1].start : Math.max(end, b.end + 0.5);
      const seconds = Math.max(0.5, to - from);
      const url = photos[picks[i]];
      const last = out[out.length - 1];
      if (last && last.url === url && last.seconds) last.seconds += seconds;
      else out.push({ url, kind: "photo", seconds });
    });
    console.log(`[store-video] ${videoId}: ${beats.length} sentence(s) matched to ${new Set(picks).size} of ${photos.length} photo(s)`);
    return out;
  } catch (err) {
    console.warn(`[store-video] ${videoId}: photo matching skipped:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** When the last caption ends, in seconds; 0 when there are no captions. */
function srtEndSeconds(srt: string | null): number {
  if (!srt) return 0;
  let end = 0;
  for (const m of Array.from(srt.matchAll(/-->\s*(\d+):(\d+):(\d+)[,.](\d+)/g))) {
    end = Math.max(end, +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000);
  }
  return end;
}

async function sceneBackground(
  videoId: string,
  script: string,
  dimension: { width: number; height: number },
  srt: string | null,
  photos: string[] = [],
  /** Free stock clips, to fill time a scene can't (2026-10-24). */
  stock: string[] = [],
  /** Scenes from the agent's recent videos, not to repeat (2026-12-04). */
  avoid: string[] = [],
  /** Whose video: their town and other agents' recent scenes (2026-12-10). */
  userId?: string,
  /** A new place each line, planned in the editor (2026-12-18). */
  places: { line: string; place: string }[] | null = null,
): Promise<{ items: BackgroundItem[]; photosPlaced: boolean; plan: string[]; stills?: number }> {
  const started = Date.now();
  const aspect = dimension.height > dimension.width ? "9:16" as const : "16:9" as const;
  const none = { items: [] as BackgroundItem[], photosPlaced: false, plan: [] as string[] };
  try {
    /**
     * One picture per sentence (2026-10-24, the owner's ask): up to 12 beats
     * used to cut a 99-second video into 6–15 second stretches, each holding
     * two ideas and one picture. Now a beat is 3.5–8 seconds, as many as that
     * makes; a very long script is held to 30 so the plan stays one call.
     */
    let beats = srt ? beatsFromSrt(srt, 3.5, 24, 8) : [];
    if (beats.length > 30 && srt) beats = beatsFromSrt(srt, 4, 24);
    /**
     * A new place each line (2026-12-18): a beat is one of the agent's lines,
     * and its scene is that line's place, moving. With no captions to time
     * the lines by, the usual scenes are made instead.
     */
    const byLine = places && srt ? beatsForLines(srt, places.map((p) => p.line)) : null;
    const placesMode = !!byLine && byLine.length >= SCENES_MIN;
    if (placesMode) {
      beats = byLine!;
      console.log(`[store-video] ${videoId}: a new place for each of ${beats.length} line(s)`);
    } else if (places) {
      console.warn(`[store-video] ${videoId}: places asked for but the lines couldn't be timed — usual scenes`);
    }
    if (photos.length > 0 && beats.length >= SCENES_MIN && photos.length > beats.length - SCENES_MIN) {
      console.log(`[store-video] ${videoId}: ${photos.length} photo(s) for ${beats.length} sentence(s) — the photos are the background, no scenes made`);
      return none;
    }
    const plan = placesMode
      ? byLine!.map((b) => placeDescription(places![b.line].place))
      : beats.length >= SCENES_MIN ? await planScenesForBeats(beats.map((b) => b.text), { avoid, userId }) : [];

    if (plan.length === beats.length && plan.length >= SCENES_MIN) {
      // Which sentence each photo is shown over: spread evenly, the first on
      // the opening line. There are never more photos than sentences here,
      // so no two land on the same one.
      const photoAt = new Map<number, string>();
      photos.forEach((url, j) => photoAt.set(Math.floor((j * beats.length) / photos.length), url));
      // The sentences left, which are the ones a scene is made for.
      const open = beats.map((_, i) => i).filter((i) => !photoAt.has(i));
      /**
       * The scene budget, unchanged (2026-10-24): about 96 seconds of scene a
       * video, at least 5 seconds a clip, so at most 19 scenes. A longer video
       * gives the sentences past that a free stock clip, spread through it,
       * rather than making more scenes or repeating one.
       */
      const maxScenes = placesMode ? MAX_PLACES : Math.floor(SCENE_SECONDS_BUDGET / 5);
      const stockAt = new Map<number, string>();
      if (open.length > maxScenes && stock.length) {
        const keep = new Set(Array.from({ length: maxScenes }, (_, k) => open[Math.floor((k * open.length) / maxScenes)]));
        let s = 0;
        for (const i of open) if (!keep.has(i)) stockAt.set(i, stock[s++ % stock.length]);
      }
      const forScenes = open.filter((i) => !stockAt.has(i));
      /**
       * Six moving scenes, the rest pictures with a slow pan (2026-12-13, the
       * owner's ask; tested on her video, for everyone since 2026-12-14). The
       * first sentence moves, and the five with the most movement in them
       * (pickMovingScenes); spread evenly if that can't be asked. Every other
       * sentence still has its own picture, so nothing repeats.
       */
      // A new place each line: every one of them moves (2026-12-18).
      let moving: Set<number> | null = null;
      if (forScenes.length > MOVING_SCENES && !placesMode) {
        const picked = await pickMovingScenes(forScenes.map((i) => plan[i]), MOVING_SCENES);
        moving = new Set(picked
          ? picked.map((k) => forScenes[k])
          : Array.from({ length: MOVING_SCENES }, (_, k) => forScenes[Math.floor((k * forScenes.length) / MOVING_SCENES)]));
      }
      const stillOnly = forScenes.map((i) => !!moving && !moving.has(i));
      // How long each is on screen. The last runs half a second past the
      // final word, so the picture does not give out before the video does.
      const onScreen = beats.map((b, i) => b.end - b.start + (i === beats.length - 1 ? 0.5 : 0));
      // How long a clip to make for it: its time on screen, within what the
      // model makes well, and within the budget for the whole video.
      // A line's place is made as long as the model makes them (10 s) and
      // slowed a little to fill the rest of its line.
      const cap = placesMode ? 10 : moving ? 5 : Math.max(5, Math.floor(SCENE_SECONDS_BUDGET / Math.max(1, forScenes.length)));
      const lengths = forScenes.map((i) => Math.min(cap, Math.ceil(onScreen[i])));
      // 2½ minutes for the clips from when the plan is in (2026-10-24): the
      // plan can now take up to 2½ minutes itself and mustn't eat into this.
      // A new place each line makes every shot move, so it is given 4½.
      const madeFor = await makeSceneClips(forScenes.map((i) => plan[i]), lengths, aspect, Date.now() + (placesMode ? 270_000 : 150_000), "behind-speaker", await scenesAtOnce(), { stillOnly });
      const made = new Map(forScenes.map((i, k) => [i, madeFor[k]] as const));
      const got = madeFor.filter(Boolean).length;
      if (got >= Math.max(SCENES_MIN, Math.ceil(forScenes.length / 2))) {
        const out: BackgroundItem[] = [];
        let owed = 0;
        let stillsPlaced = 0;
        // Free stock clips, in turn, for time a scene can't fill.
        let nextStock = 0;
        const filler = (): string | null => (stock.length ? stock[nextStock++ % stock.length] : null);
        /**
         * A scene shorter than its sentence used to run again from its first
         * frame, which read as the picture popping in and out (Daniel Okiro's
         * videos, 2026-10-24). Now it plays a little slower, up to 1.4 times,
         * and anything past that goes to a stock clip. Only with no stock at
         * all does it still run again.
         */
        const placeScene = (url: string, made: number, t: number) => {
          if (t <= made - 0.2) { out.push({ url, kind: "clip", seconds: t }); return; }
          if (t <= made * 1.4) { out.push({ url, kind: "clip", seconds: t, slow: t / made }); return; }
          const fill = filler();
          if (!fill) { out.push({ url, kind: "clip", seconds: t, loop: true }); return; }
          const own = made * 1.4;
          out.push({ url, kind: "clip", seconds: own, slow: 1.4 });
          out.push({ url: fill, kind: "clip", seconds: t - own, loop: true });
        };
        beats.forEach((_, i) => {
          const photo = photoAt.get(i);
          const clip = made.get(i);
          const t = onScreen[i] + owed;
          if (photo) { owed = 0; out.push({ url: photo, kind: "photo", seconds: t }); return; }
          if (clip?.still) { owed = 0; stillsPlaced++; out.push({ url: clip.url, kind: "photo", seconds: t, pan: true }); return; }
          if (clip) { owed = 0; placeScene(clip.url, clip.seconds, t); return; }
          // A sentence given stock, or whose scene couldn't be made: a stock
          // clip of its own when there is one.
          const fill = stockAt.get(i) ?? filler();
          if (fill) { owed = 0; out.push({ url: fill, kind: "clip", seconds: t, loop: true }); return; }
          // No stock either: covered by the picture before it, or the next.
          const before = out[out.length - 1];
          if (before) {
            before.seconds = (before.seconds ?? 0) + onScreen[i];
            if (before.kind === "clip") { before.loop = true; delete before.slow; }
          } else owed += onScreen[i];
        });
        console.log(
          `[store-video] ${videoId}: ${got}/${forScenes.length} scene(s), ${stillsPlaced} as panning pictures${photos.length ? ` and ${photos.length} photo(s)` : ""} matched to the narration in ${Math.round((Date.now() - started) / 1000)}s ` +
          `(${onScreen.map((t) => t.toFixed(1)).join(", ")}s)`,
        );
        return { items: out, photosPlaced: photos.length > 0 || stillsPlaced > 0, plan: forScenes.filter((i) => made.get(i)).map((i) => plan[i]), stills: stillsPlaced };
      }
      console.warn(`[store-video] ${videoId}: only ${got}/${forScenes.length} matched scene(s) could be made — using stock footage`);
      return none;
    }

    const seconds = script.split(/\s+/).filter(Boolean).length / 2.4;
    const count = Math.max(4, Math.min(6, Math.ceil(seconds / 8)));
    // Untimed, the photos lead and the scenes follow them. Not worth making
    // when the photos already outnumber the scenes there would be.
    if (photos.length >= count) return none;
    const loose = await planScenes(script, count);
    const made = (await makeSceneClips(loose, 8, aspect, started + 150_000, undefined, await scenesAtOnce()))
      .filter((c): c is NonNullable<typeof c> => !!c);
    if (made.length < SCENES_MIN) {
      console.warn(`[store-video] ${videoId}: only ${made.length} scene(s) could be made — using stock footage`);
      return none;
    }
    console.log(`[store-video] ${videoId}: ${made.length} scene(s) made for the background in ${Math.round((Date.now() - started) / 1000)}s (not timed: no captions to cut to)`);
    return { items: made.map((c) => ({ url: c.url, kind: "clip" as const })), photosPlaced: false, plan: loose };
  } catch (err) {
    console.warn(`[store-video] ${videoId}: scenes failed, using stock footage:`, err instanceof Error ? err.message : err);
    return none;
  }
}

/**
 * The captions to burn, if any.
 *
 * HeyGen's sidecar SRT is used when there is one — it is free and already
 * aligned. There is none on the Video Agent path: `caption` is a Direct Video
 * parameter, and asking the agent for captions in its prompt is a request it
 * is free to ignore, which is exactly what it did. So the fallback transcribes
 * the render's own narration.
 *
 * `transcribed` says whether the SRT is newly ours and therefore worth caching.
 */
async function resolveCaptions(
  videoId: string,
  video: Buffer,
  opts: StoreOptions,
  /** The agent's Video Language, for a transcription (2026-12-04). */
  language = "en",
): Promise<{ srt: string | null; transcribed: boolean }> {
  if (opts.captionsEnabled === false) return { srt: null, transcribed: false };

  // The URL is asked for once when the video-ready webhook fires, and HeyGen
  // does not have it yet at that moment — it arrives about 12 seconds later.
  // Since we are about to spend minutes compositing, waiting a few seconds for
  // a free, perfectly aligned SRT is far cheaper than transcribing the audio
  // ourselves, and cheaper still than the silence this used to produce.
  const subtitleUrl = opts.subtitleUrl ?? (await waitForCaptionUrl(opts.heygenVideoId, videoId));

  if (subtitleUrl) {
    try {
      const res = await fetch(subtitleUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const srt = await res.text();
      // An empty SRT would make ffmpeg fail for no gain.
      if (srt.trim()) return { srt, transcribed: false };
      console.warn(`[store-video] ${videoId}: sidecar SRT was empty, falling back`);
    } catch (err) {
      console.warn(`[store-video] ${videoId}: subtitle fetch failed:`, err instanceof Error ? err.message : err);
    }
  }

  if (opts.cachedSrt?.trim()) return { srt: opts.cachedSrt, transcribed: false };

  if (!process.env.ELEVENLABS_API_KEY) {
    console.warn(`[store-video] ${videoId}: no sidecar SRT and no ELEVENLABS_API_KEY — captions skipped`);
    return { srt: null, transcribed: false };
  }

  try {
    const srt = await transcribeToSrt(video, "video/mp4", language);
    if (!srt) {
      console.warn(`[store-video] ${videoId}: no speech found, captions skipped`);
      return { srt: null, transcribed: false };
    }
    console.log(`[store-video] ${videoId}: transcribed captions (${srt.split("\n\n").length} cues)`);
    return { srt, transcribed: true };
  } catch (err) {
    console.warn(`[store-video] ${videoId}: transcription failed:`, err instanceof Error ? err.message : err);
    return { srt: null, transcribed: false };
  }
}

/**
 * Waits for HeyGen to publish this render's sidecar SRT.
 *
 * Direct Video renders get one, but it trails the video-ready webhook by
 * roughly 12 seconds, so the single ask made when that webhook fires reliably
 * came back empty. Polling briefly costs a fraction of the compositing pass
 * that follows and saves a transcription call — but it is strictly best
 * effort: the caller falls back to transcribing when this gives up.
 */
async function waitForCaptionUrl(
  heygenVideoId: string | null | undefined,
  videoId: string,
  // Kept deliberately short. Compositing was measured at 225s against a 300s
  // function ceiling, so seconds spent here come straight out of the margin
  // that keeps a render from being killed mid-encode. The SRT was observed
  // landing ~12s after the video event, so 20s covers it with room to spare.
  attempts = 5,
  intervalMs = 4000,
): Promise<string | null> {
  if (!heygenVideoId) return null;
  const admin = createAdminClient();

  for (let i = 0; i < attempts; i++) {
    await new Promise((r) => setTimeout(r, intervalMs));

    // The caption webhook may have landed in the meantime and cached it, which
    // is free to read and beats asking HeyGen again.
    try {
      const { data } = await admin
        .from("generated_videos")
        .select("metadata")
        .eq("id", videoId)
        .single();
      const cached = (data?.metadata as Record<string, unknown> | null)?.caption_url;
      if (typeof cached === "string" && cached) {
        console.log(`[store-video] ${videoId}: sidecar SRT arrived by webhook after ${((i + 1) * intervalMs) / 1000}s`);
        return cached;
      }
    } catch { /* fall through to asking HeyGen */ }

    try {
      const url = (await getVideoStatus(heygenVideoId)).captionUrl;
      if (url) {
        console.log(`[store-video] ${videoId}: sidecar SRT ready after ${((i + 1) * intervalMs) / 1000}s`);
        return url;
      }
    } catch (err) {
      console.warn(`[store-video] ${videoId}: caption poll failed:`, err instanceof Error ? err.message : err);
      return null; // A failing status endpoint won't start working in 20 seconds.
    }
  }
  console.warn(`[store-video] ${videoId}: no sidecar SRT after ${(attempts * intervalMs) / 1000}s — transcribing instead`);
  return null;
}

/** Merge keys into a video row's metadata without dropping what is already there. */
async function mergeMetadata(
  admin: ReturnType<typeof createAdminClient>,
  videoId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  try {
    const { data } = await admin
      .from("generated_videos")
      .select("metadata")
      .eq("id", videoId)
      .single();
    await admin
      .from("generated_videos")
      .update({ metadata: { ...((data?.metadata as Record<string, unknown> | null) ?? {}), ...patch } })
      .eq("id", videoId);
  } catch (err) {
    console.warn(`[store-video] ${videoId}: metadata update failed:`, err instanceof Error ? err.message : err);
  }
}

// isHeygenUrl / isExpiredHeygenUrl live in lib/utils/video-url.ts — they are
// imported by client components, and this module must stay server-only (the
// music mixer uses ffmpeg/child_process, which cannot be bundled for the browser).
