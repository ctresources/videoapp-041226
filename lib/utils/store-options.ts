/**
 * Post-processing options for a finished render, derived from its row.
 *
 * Three call sites finalize a render — the HeyGen webhook, the status poll that
 * covers for a webhook that never arrives, and the repair path on the Videos
 * page — and whichever one gets there first is the only one that runs: the
 * other two see a video already stored in our bucket and stand down. So they
 * have to ask for exactly the same work. They did not: only the webhook passed
 * the captions, so a render finalized by either of the other two came back
 * fully composited and silent-captioned. Deriving the options in one place is
 * what keeps that from drifting again.
 */

import { getVideoStatus } from "@/lib/api/heygen";
import type { StoreOptions } from "@/lib/utils/store-video";
import { parseOpenerStyle } from "@/lib/api/agent-opener";
import type { PhotoPlanStep } from "@/lib/utils/photo-plan";

export async function buildStoreOptions(
  metadata: Record<string, unknown> | null,
  heygenVideoId?: string | null,
): Promise<StoreOptions> {
  const meta = metadata ?? {};
  // Absent means on: it matches the "Burn synchronized captions" checkbox,
  // which is checked by default and only recorded when the user unchecks it.
  const captionsEnabled = meta.captions_enabled !== false;

  // The sidecar SRT is not in the callback payload — only the status endpoint
  // returns it. Direct Video renders have one; Video Agent renders do not, and
  // store-video transcribes the narration for those instead.
  // A url the caption webhook already saw is authoritative and free; otherwise
  // ask HeyGen, accepting that this early ask usually comes back empty.
  let subtitleUrl: string | null = typeof meta.caption_url === "string" ? meta.caption_url : null;
  if (!subtitleUrl && captionsEnabled && heygenVideoId) {
    try {
      subtitleUrl = (await getVideoStatus(heygenVideoId)).captionUrl;
    } catch (err) {
      console.warn("[store-options] Could not fetch subtitle URL:", err instanceof Error ? err.message : err);
    }
  }

  return {
    musicUrl: (meta.music_url as string | undefined) || null,
    photoUrls: Array.isArray(meta.photo_urls) ? (meta.photo_urls as string[]) : null,
    photoPlan: Array.isArray(meta.photo_plan) ? (meta.photo_plan as PhotoPlanStep[]) : null,
    clipUrls: Array.isArray(meta.stock_clip_urls) ? (meta.stock_clip_urls as string[]) : null,
    sceneScript: typeof meta.scene_script === "string" && meta.scene_script.trim() ? meta.scene_script : null,
    scenePlaces: placesOf(meta.scene_places),
    circleFrame: meta.circle_frame === "chest" ? "chest" : null,
    dimension: (meta.dimension as { width: number; height: number } | undefined) || null,
    subtitleUrl,
    // Carried through so store-video can ask again — the sidecar SRT is not
    // ready at the moment this runs, and one early miss used to mean no
    // captions at all. A url cached by the caption webhook wins outright.
    heygenVideoId: heygenVideoId ?? null,
    captionsEnabled,
    // A Video Agent render captions itself; burning ours too showed two sets.
    burnCaptions: meta.captions_by_agent !== true,
    cachedSrt: typeof meta.srt === "string" ? meta.srt : null,
    // A Digital Twin moves; its circle follows it (2026-10-24).
    followSubject: meta.is_digital_twin === true,
    // A see-through twin in front of the footage (2026-10-31).
    cutout: meta.twin_cutout === "side" || meta.twin_cutout === "corner" ? meta.twin_cutout : null,
    opener: openerOf(meta.opener),
    endCard: cardOf(meta.contact_card),
  };
}

/** The planned places, a line and a place each (2026-12-18); null when none are whole. */
export function placesOf(v: unknown): { line: string; place: string }[] | null {
  if (!Array.isArray(v)) return null;
  const out = v
    .map((x) => x as { line?: unknown; place?: unknown })
    .filter((x) => typeof x?.line === "string" && x.line.trim() && typeof x?.place === "string" && x.place.trim())
    .slice(0, 24)
    .map((x) => ({ line: (x.line as string).replace(/\s+/g, " ").trim().slice(0, 400), place: (x.place as string).replace(/\s+/g, " ").trim().slice(0, 60) }));
  return out.length >= 3 ? out : null;
}

/** The opener asked for at render time, if it is whole. */
function openerOf(v: unknown): StoreOptions["opener"] {
  const o = v as { style?: unknown; look_id?: unknown; photo_url?: unknown; line?: unknown } | null;
  const style = parseOpenerStyle(o?.style);
  if (!style || typeof o?.look_id !== "string" || typeof o?.photo_url !== "string") return null;
  return { style, lookId: o.look_id, photoUrl: o.photo_url, line: typeof o.line === "string" && o.line.trim() ? o.line.slice(0, 160) : null };
}

/** The contact card recorded at render time, if it has anything to say. */
function cardOf(v: unknown): StoreOptions["endCard"] {
  const c = v as { lines?: unknown; logo_url?: unknown; notice?: unknown } | null;
  const lines = Array.isArray(c?.lines) ? c!.lines.filter((l): l is string => typeof l === "string" && !!l.trim()) : [];
  if (!lines.length) return null;
  return {
    lines,
    logoUrl: typeof c?.logo_url === "string" ? c.logo_url : null,
    notice: typeof c?.notice === "string" && c.notice.trim() ? c.notice.trim().slice(0, 60) : null,
  };
}

/** True once post-processing has run for this render — see store-video. */
export function isPostProcessed(metadata: Record<string, unknown> | null): boolean {
  return (metadata ?? {}).post_processed === true;
}
