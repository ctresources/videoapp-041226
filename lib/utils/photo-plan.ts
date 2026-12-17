/**
 * A listing video's photos, played in the order the script was written to
 * follow (2026-12-16, the owner's idea: "write the script after the photos
 * are in order, and then write the script to match the photos").
 *
 * The listing script is written photo by photo (app/api/ai/listing-video), and
 * each segment of it remembers the photos it was written about. Here, once the
 * voice is recorded, each segment is found in the captions by its opening
 * words, and its photos are on screen from the moment it starts until the
 * next one does. Nothing is guessed after the fact, so a photo can't drift
 * onto the wrong sentence.
 *
 * Pure: plan, photos and captions in, timings out. Null whenever the plan no
 * longer fits (the script was rewritten, the photos were swapped), and the
 * caller matches photos to sentences the old way.
 */
import { parseSrt } from "@/lib/utils/srt";

export interface PhotoPlanStep {
  /** The photos shown while this part is spoken, in order. */
  urls: string[];
  /** The words of this part, as written. */
  text: string;
}

export interface PlannedPhoto {
  url: string;
  seconds: number;
}

/** A photo shorter than this on screen is a flicker; extras are left out. */
const MIN_PHOTO_SECONDS = 2;

function stamp(s: string): number {
  const m = s.match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000 : 0;
}

/** Lower case, letters and digits only: "$425,000," and "425,000" agree. */
function norm(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function words(text: string): string[] {
  return text.split(/\s+/).map(norm).filter(Boolean);
}

/** The same photo, whatever size or copy of it the URL asks for. */
function photoKey(url: string): string {
  const last = url.split("?")[0].split("/").pop() ?? url;
  return last.replace(/-cc_ft_\d+|-uncropped_scaled_within_\d+_\d+/i, "").replace(/\.[a-z0-9]+$/i, "").toLowerCase();
}

/**
 * Where each step starts in the captions: the first place after the previous
 * step where at least three of its first four words appear in order.
 */
function findStarts(plan: PhotoPlanStep[], spoken: { w: string; at: number }[]): (number | null)[] {
  let cursor = 0;
  return plan.map((step) => {
    const head = words(step.text).slice(0, 4);
    if (head.length < 2) return null;
    const need = Math.min(3, head.length);
    // Not too far ahead: a step that can't be found shouldn't swallow the rest.
    const limit = Math.min(spoken.length, cursor + 160);
    for (let i = cursor; i < limit; i++) {
      let hits = 0;
      for (let k = 0; k < head.length && i + k < spoken.length; k++) {
        if (spoken[i + k].w === head[k]) hits++;
      }
      if (hits >= need && spoken[i].w === head[0]) {
        cursor = i + 1;
        return spoken[i].at;
      }
    }
    return null;
  });
}

export function photosFromPlan(
  plan: PhotoPlanStep[] | null | undefined,
  photos: string[],
  srt: string,
): PlannedPhoto[] | null {
  if (!Array.isArray(plan) || plan.length < 2 || photos.length < 1 || !srt) return null;

  // Every caption word with a time, the words of a cue spread across it.
  const spoken: { w: string; at: number }[] = [];
  let end = 0;
  for (const cue of parseSrt(srt)) {
    const from = stamp(cue.start);
    const to = Math.max(from, stamp(cue.end));
    end = Math.max(end, to);
    const ws = cue.text.split(/\s+/).filter(Boolean);
    ws.forEach((w, i) => {
      const n = norm(w);
      if (n) spoken.push({ w: n, at: from + ((to - from) * i) / ws.length });
    });
  }
  if (spoken.length < 4) return null;

  // The plan's photos, as they are in this video now: a photo taken out since
  // the script was written is skipped, and one swapped for a touched-up copy
  // is still itself.
  const here = new Map(photos.map((u) => [photoKey(u), u] as const));
  const steps = plan.map((s) => ({
    text: s.text,
    urls: (Array.isArray(s.urls) ? s.urls : []).map((u) => (photos.includes(u) ? u : here.get(photoKey(u)))).filter((u): u is string => !!u),
  }));

  const starts = findStarts(steps, spoken);
  const found = starts.filter((t) => t !== null).length;
  // Mostly rewritten: the plan is about other words now.
  if (found < Math.max(2, Math.ceil(steps.length * 0.6))) return null;

  // A step that wasn't found, or has no photos left, joins the one before:
  // its photos are shown in that time.
  type Run = { start: number; urls: string[] };
  const runs: Run[] = [];
  steps.forEach((s, i) => {
    const at = starts[i];
    const prev = runs[runs.length - 1];
    if (at === null || s.urls.length === 0 || (prev && at <= prev.start)) {
      if (prev) prev.urls.push(...s.urls);
      else if (s.urls.length) runs.push({ start: 0, urls: [...s.urls] });
      return;
    }
    runs.push({ start: runs.length === 0 ? 0 : at, urls: [...s.urls] });
  });
  if (runs.length < 2) return null;
  // The first picture is up before the first word (the hook is spoken over it).
  runs[0].start = 0;

  const out: PlannedPhoto[] = [];
  runs.forEach((r, i) => {
    const to = i + 1 < runs.length ? runs[i + 1].start : end + 0.5;
    const span = Math.max(0.5, to - r.start);
    const urls = Array.from(new Set(r.urls));
    // As many of its photos as fit at two seconds each, the first ones first.
    const fit = Math.max(1, Math.min(urls.length, Math.floor(span / MIN_PHOTO_SECONDS)));
    const each = span / fit;
    urls.slice(0, fit).forEach((url) => {
      const last = out[out.length - 1];
      if (last && last.url === url) last.seconds += each;
      else out.push({ url, seconds: each });
    });
  });
  return out;
}

/**
 * The same plan for a Cinematic AI Avatar video (2026-12-16, the owner's ask:
 * "do the same for cinematic videos too"). A Cinematic video is one scene per
 * line, each the agent standing in one photo, so here each line is found in
 * the plan by its opening words and takes a photo of the part it belongs to:
 * a part spoken over three lines hands its photos out in order, one a line.
 *
 * The hook, before the first part, opens on the first part's first photo. A
 * line after the last part (the closing ask) gets none and keeps a made-up
 * place, as Cinematic always has. Null when the plan no longer fits the
 * script, and the caller matches photos to lines as before.
 */
export function scenePhotosFromPlan(
  lines: string[],
  plan: PhotoPlanStep[] | null | undefined,
  photos: string[],
): (string | null)[] | null {
  if (!Array.isArray(plan) || plan.length < 2 || lines.length === 0 || photos.length === 0) return null;
  const here = new Map(photos.map((u) => [photoKey(u), u] as const));
  const stepUrls = plan.map((s) =>
    (Array.isArray(s.urls) ? s.urls : []).map((u) => (photos.includes(u) ? u : here.get(photoKey(u)))).filter((u): u is string => !!u),
  );

  // Every word of the plan, marked with the part it belongs to.
  const stream: { w: string; step: number }[] = [];
  plan.forEach((s, i) => words(s.text).forEach((w) => stream.push({ w, step: i })));
  if (stream.length < 4) return null;

  // Which part each line starts in.
  let cursor = 0;
  const stepOf: (number | null)[] = lines.map((line) => {
    const head = words(line).slice(0, 4);
    if (head.length < 2) return null;
    const need = Math.min(3, head.length);
    for (let i = cursor; i < stream.length; i++) {
      if (stream[i].w !== head[0]) continue;
      let hits = 0;
      for (let k = 0; k < head.length && i + k < stream.length; k++) if (stream[i + k].w === head[k]) hits++;
      if (hits >= need) {
        cursor = i + 1;
        return stream[i].step;
      }
    }
    return null;
  });
  const found = stepOf.filter((x) => x !== null).length;
  if (found < Math.max(2, Math.ceil(lines.length * 0.5))) return null;

  // Unfound lines between found ones belong to the part before them; before
  // the first found line is the hook (the first part); after the last, the close.
  const firstFound = stepOf.findIndex((x) => x !== null);
  let lastFound = -1;
  stepOf.forEach((x, i) => { if (x !== null) lastFound = i; });
  const assigned: (number | null)[] = stepOf.map((x, i) => {
    if (i < firstFound) return 0;
    if (i > lastFound) return null;
    if (x !== null) return x;
    for (let j = i - 1; j >= 0; j--) if (stepOf[j] !== null) return stepOf[j];
    return 0;
  });

  // Each part's photos, handed out across its lines in order.
  const out: (string | null)[] = lines.map(() => null);
  const byStep = new Map<number, number[]>();
  assigned.forEach((s, i) => { if (s !== null) byStep.set(s, [...(byStep.get(s) ?? []), i]); });
  byStep.forEach((lineIdx, s) => {
    const urls = stepUrls[s];
    if (!urls.length) return;
    lineIdx.forEach((li, j) => {
      out[li] = urls[Math.min(urls.length - 1, Math.floor((j * urls.length) / lineIdx.length))];
    });
  });
  return out.some(Boolean) ? out : null;
}
