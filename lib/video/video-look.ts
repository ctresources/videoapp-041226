/**
 * A video's look (2026-12-12, the owner's approved mockup
 * mockups/video-style-direction.html).
 *
 * "Make one like this" already copies how a video is BUILT. This is how it
 * LOOKS: real or animated, the camera, how often it cuts, what happens between
 * shots and the colour. Read off a video the agent loves, or from their own
 * words ("Describe the style"), and handed to the makers that can do it:
 *
 *   camera   Photo reel: slow zoom (as always), pan, or still; "moving" is
 *            the Cinematic reel (moving shots made from the photos).
 *   cuts     Scenes reel: how long each scene stays on.
 *   between  Photo reel and Scenes reel: soft fade, or a straight cut.
 *   colour   Photo reel and Scenes reel: a grade over the whole picture.
 *   footage  "animated" draws the Scenes reel's pictures in an animated-film
 *            style. Not character animation, which nothing here makes.
 *
 * Client-safe: no server imports.
 */

export type LookFootage = "photos" | "video" | "animated";
export type LookCamera = "zoom" | "pan" | "moving" | "still";
export type LookCuts = "fast" | "medium" | "slow";
export type LookBetween = "fade" | "cut";
export type LookColour = "warm" | "bright" | "moody" | "none";

export interface VideoLook {
  footage: LookFootage;
  camera: LookCamera;
  cuts: LookCuts;
  between: LookBetween;
  colour: LookColour;
}

/** What it is today, before anyone picks: what every reel has always been. */
export const DEFAULT_LOOK: VideoLook = { footage: "photos", camera: "zoom", cuts: "medium", between: "fade", colour: "none" };

export const LOOK_ROWS: { key: keyof VideoLook; label: string; options: { id: string; label: string }[] }[] = [
  { key: "footage", label: "Footage", options: [
    { id: "photos", label: "Real photos" }, { id: "video", label: "Real video" }, { id: "animated", label: "Animated" },
  ] },
  { key: "camera", label: "Camera", options: [
    { id: "zoom", label: "Slow zoom" }, { id: "pan", label: "Pan" }, { id: "moving", label: "Moving shots" }, { id: "still", label: "Still" },
  ] },
  { key: "cuts", label: "Cuts", options: [
    { id: "fast", label: "Fast" }, { id: "medium", label: "Every few seconds" }, { id: "slow", label: "Slow" },
  ] },
  { key: "between", label: "Between shots", options: [
    { id: "fade", label: "Soft fade" }, { id: "cut", label: "Straight cut" },
  ] },
  { key: "colour", label: "Colour", options: [
    { id: "warm", label: "Warm" }, { id: "bright", label: "Bright" }, { id: "moody", label: "Moody" }, { id: "none", label: "As is" },
  ] },
];

/** One-tap starting points for "Describe the style". */
export const LOOK_IDEAS = [
  "Animated, cartoon style",
  "Fast cuts, punchy",
  "Moving shots of each room",
  "Bright and airy",
  "Moody, cinematic",
];

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  (typeof v === "string" && (allowed as readonly string[]).includes(v) ? v : fallback) as T;

/** Anything from a request or a model, made safe. */
export function sanitizeLook(raw: unknown, base: VideoLook = DEFAULT_LOOK): VideoLook {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    footage: pick(r.footage, ["photos", "video", "animated"] as const, base.footage),
    camera: pick(r.camera, ["zoom", "pan", "moving", "still"] as const, base.camera),
    cuts: pick(r.cuts, ["fast", "medium", "slow"] as const, base.cuts),
    between: pick(r.between, ["fade", "cut"] as const, base.between),
    colour: pick(r.colour, ["warm", "bright", "moody", "none"] as const, base.colour),
  };
}

export type LookMaker = "photo" | "scenes";

/**
 * Which maker can make this look. Real photos go to the Photo reel (the
 * agent's own pictures); real video and animated go to the Scenes reel,
 * which makes its footage.
 */
export function bestMaker(look: VideoLook): LookMaker {
  return look.footage === "photos" ? "photo" : "scenes";
}

export const MAKER_LABEL: Record<LookMaker, { name: string; line: string }> = {
  photo: { name: "Photo reel", line: "Your photos, moved the way you picked." },
  scenes: { name: "Scenes reel", line: "Your voice over scenes made for each line." },
};

/** What the renderer is given (lib/api/ffmpeg-render.ts). */
export interface RenderLook {
  camera?: "zoom" | "pan" | "still";
  between?: LookBetween;
  colour?: LookColour;
}

export function renderLookOf(look: VideoLook): RenderLook {
  return {
    camera: look.camera === "pan" || look.camera === "still" ? look.camera : "zoom",
    between: look.between,
    colour: look.colour,
  };
}
