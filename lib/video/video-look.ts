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
 *   effect   Photo reel (2026-12-12, Spark Studio part 3): each photo
 *            sharpening out of a blur, the price revealed near the end after
 *            a stutter, or a SOLD stamp landing on the first photo.
 *   Also since part 3: camera "punch" (quick punch-in) and "crash" (fast
 *   deep zoom), and between "glitch" (a colour-split flicker on each cut).
 *   footage  "animated" draws the Scenes reel's pictures in an animated-film
 *            style. Not character animation, which nothing here makes.
 *
 * Client-safe: no server imports.
 */

export type LookFootage = "photos" | "video" | "animated";
export type LookCamera = "zoom" | "pan" | "moving" | "still" | "punch" | "crash";
export type LookCuts = "fast" | "medium" | "slow";
export type LookBetween = "fade" | "cut" | "glitch";
export type LookEffect = "none" | "blur" | "price" | "sold";
export type LookColour = "warm" | "bright" | "moody" | "none";

export interface VideoLook {
  footage: LookFootage;
  camera: LookCamera;
  cuts: LookCuts;
  between: LookBetween;
  colour: LookColour;
  effect: LookEffect;
}

/** What it is today, before anyone picks: what every reel has always been. */
export const DEFAULT_LOOK: VideoLook = { footage: "photos", camera: "zoom", cuts: "medium", between: "fade", colour: "none", effect: "none" };

export const LOOK_ROWS: { key: keyof VideoLook; label: string; options: { id: string; label: string }[] }[] = [
  { key: "footage", label: "Footage", options: [
    { id: "photos", label: "Real photos" }, { id: "video", label: "Real video" }, { id: "animated", label: "Animated" },
  ] },
  { key: "camera", label: "Camera", options: [
    { id: "zoom", label: "Slow zoom" }, { id: "pan", label: "Pan" }, { id: "punch", label: "Punch-in" }, { id: "crash", label: "Crash zoom" },
    { id: "moving", label: "Moving shots" }, { id: "still", label: "Still" },
  ] },
  { key: "cuts", label: "Cuts", options: [
    { id: "fast", label: "Fast" }, { id: "medium", label: "Every few seconds" }, { id: "slow", label: "Slow" },
  ] },
  { key: "between", label: "Between shots", options: [
    { id: "fade", label: "Soft fade" }, { id: "cut", label: "Straight cut" }, { id: "glitch", label: "Glitch" },
  ] },
  { key: "colour", label: "Colour", options: [
    { id: "warm", label: "Warm" }, { id: "bright", label: "Bright" }, { id: "moody", label: "Moody" }, { id: "none", label: "As is" },
  ] },
  { key: "effect", label: "Effect", options: [
    { id: "none", label: "None" }, { id: "blur", label: "Blur reveal" }, { id: "price", label: "Price reveal" }, { id: "sold", label: "SOLD stamp" },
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
    camera: pick(r.camera, ["zoom", "pan", "moving", "still", "punch", "crash"] as const, base.camera),
    cuts: pick(r.cuts, ["fast", "medium", "slow"] as const, base.cuts),
    between: pick(r.between, ["fade", "cut", "glitch"] as const, base.between),
    colour: pick(r.colour, ["warm", "bright", "moody", "none"] as const, base.colour),
    effect: pick(r.effect, ["none", "blur", "price", "sold"] as const, base.effect ?? "none"),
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
  camera?: "zoom" | "pan" | "still" | "punch" | "crash";
  between?: LookBetween;
  colour?: LookColour;
  /** Each photo sharpens out of a blur as it comes on. */
  reveal?: "blur";
  /** Shown big near the end, after a stutter zoom on the photo under it. */
  price?: string;
  /** Stamped onto the first photo, e.g. "SOLD". */
  stamp?: string;
}

/** "549000" or "$549,000.00" → "$549,000"; anything else ("$1.2M") kept as typed. */
export function formatPrice(raw: string): string {
  const t = raw.replace(/[%\\'"]/g, "").trim().slice(0, 24);
  const digits = t.replace(/[$,\s]/g, "");
  if (/^\d+(\.\d+)?$/.test(digits)) {
    const n = Math.round(Number(digits));
    if (n > 0) return `$${n.toLocaleString("en-US")}`;
  }
  return t;
}

/** `price` is the listing price, for the Price reveal effect. */
export function renderLookOf(look: VideoLook, opts?: { price?: string | null }): RenderLook {
  const price = formatPrice(opts?.price ?? "");
  return {
    camera: look.camera === "pan" || look.camera === "still" || look.camera === "punch" || look.camera === "crash" ? look.camera : "zoom",
    between: look.between,
    colour: look.colour,
    ...(look.effect === "blur" && { reveal: "blur" as const }),
    ...(look.effect === "price" && price && { price }),
    ...(look.effect === "sold" && { stamp: "SOLD" }),
  };
}
