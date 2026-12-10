import OpenAI from "openai";
import { createAdminClient } from "@/lib/supabase/admin";
import { geminiImage, NANO_BANANA_3 } from "@/lib/api/gemini";
import { pictureSeason } from "@/lib/utils/picture-season";

let _openai: OpenAI | null = null;

function getOpenAI(): OpenAI | null {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!_openai) _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

/**
 * The image model, in one place and overridable.
 *
 * `flare` is the current generation's everyday generator — one-shot images
 * rather than the editing workflows `sunburst` is tuned for, which is exactly
 * what this file asks for three times. It also bills image output at $30 per
 * million tokens against gpt-image-1's $40.
 *
 * Env-overridable because a model name is somebody else's to retire, and a
 * redeploy is a poor way to react to that: if flare misbehaves, or something
 * newer lands, this moves without a code change. Every caller here already
 * falls back to a plain background when a request fails, so the worst case of
 * a bad value is graphics that look like they did before the key was added.
 */
// Sunburst since 2026-10-25 (the owner's ask for the latest model): OpenAI's
// most capable image model, at the same $30 per million output tokens as Flare.
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-sunburst";

/**
 * The agent's brand colours as a palette line (2026-10-25), so two agents in
 * the same town stop getting the same picture. Empty when none are set.
 */
function paletteLine(colors?: string[]): string {
  const hex = (colors ?? []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 3);
  if (!hex.length) return "";
  return `\nPalette: build the color grading around these brand colors, ${hex.join(", ")}: in the light, the sky, objects and accents where they look natural. Never flat blocks of color or tinted overlays.\n`;
}

/**
 * The bytes of a generated image, however this model chose to return them.
 *
 * gpt-image-1 always answers with base64 inline. A different model — which the
 * variable above now makes easy to switch to — may answer with a URL instead,
 * and reading only `b64_json` would turn that into a silent fall back to a
 * plain background: the most expensive kind of bug, because it looks like the
 * feature working badly rather than not running.
 */
async function imageBytes(
  item: { b64_json?: string | null; url?: string | null } | undefined,
): Promise<Buffer | null> {
  if (!item) return null;
  if (item.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item.url) {
    const res = await fetch(item.url, { signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!res?.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }
  return null;
}

/**
 * Generate a bright, vibrant YouTube-thumbnail background that looks like a
 * still frame from the video. Returns the raw PNG buffer (caller composites
 * headline + headshot and uploads), or null when OPENAI_API_KEY is missing or
 * the request fails — the caller falls back to a gradient background.
 */
export async function generateThumbnailBackground(opts: {
  topic: string;
  city?: string;
  state?: string;
  /**
   * What to photograph, written from the video itself.
   *
   * Without it this fell back to the topic as "visual mood only" — an
   * instruction to ignore it as a subject — and the only concrete nouns left
   * in the prompt were a blue sky, a lawn and some brick. Every video got the
   * same house.
   */
  scene?: string;
  /** The agent's brand colours, used as the palette. */
  brandColors?: string[];
  /** The light and angle (2026-12-10, lib/utils/thumbnail-style.ts THUMB_MOODS). */
  moodPrompt?: string;
  /** Which side the layout puts the words and person on, kept simple. */
  clearSide?: "left" | "right" | "bottom" | "none";
  /** The agent typed the scene: show it literally, and it outranks the mood. */
  typed?: boolean;
}): Promise<Buffer | null> {
  // No invented fallback. This used to default to "an aspirational American
  // neighborhood", which is a house with extra steps and was in every prompt
  // that had no market set.
  const location = [opts.city, opts.state].filter(Boolean).join(", ");
  const scene = (opts.scene || "").trim().slice(0, 300);

  // Nano Banana 3 first (2026-12-10, the owner: thumbnails "always seem to look
  // the same"). Its pictures read as real photos and follow the mood; OpenAI
  // below stays as the backup.
  const banana = await nanoBananaBackground(opts, location, scene);
  if (banana) return banana;

  const openai = getOpenAI();
  if (!openai) {
    console.log("[openai-image] OPENAI_API_KEY not set — using gradient thumbnail background");
    return null;
  }

  /**
   * A thumbnail makes no claim either, so the same relaxation applies here as
   * on an article header: an absolute ban on figures made a market-stats video
   * impossible to illustrate, and the model answered with generic property.
   * Legible text stays banned — the headline is drawn in real type on top.
   */
  const prompt = `A scroll-stopping YouTube thumbnail background photo that looks like a real still frame from a video${location ? ` shot in ${location}` : ""}.

SUBJECT: ${scene || `the subject of this video — "${(opts.topic || "").trim().slice(0, 140)}" — photographed literally, not a generic property shot`}

Style: bright, vibrant, high-energy. Punchy color grading built around TWO dominant colors with one warm accent. Use the light and camera angle the subject describes (crisp daylight if it names none), high contrast, HD photographic quality. If the subject is outdoors, a deep saturated sky belongs in the upper frame (rich blue by day, deep blue at dusk); if it is indoors or a close subject, light it bright and clean instead.
${paletteLine(opts.brandColors)}
${opts.moodPrompt ? `Look: ${opts.moodPrompt}\n` : ""}${pictureSeason(opts.state)}
Composition: ${CLEAR_SIDE[opts.clearSide ?? "right"] || "fill the frame with the subject."} One clear subject — this is seen small, on a phone, while scrolling.

STRICT RULES:
- NO people, NO faces, NO hands. A cutout of the presenter is composited into this frame afterwards.
- NO READABLE text. Charts, screens and printed pages may appear, but every letter and figure must be out of focus, cropped, or far too small to read. No logos, no watermarks, no captions.
- NO collages, NO split panels, NO borders or frames.
- One cohesive photographic scene that fills the entire frame edge to edge.`;

  try {
    console.log(`[openai-image] generating thumbnail background for: "${(opts.topic || "").slice(0, 60)}"`);
    const result = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: "1536x1024",
      n: 1,
    });
    return await imageBytes(result.data?.[0]);
  } catch (err) {
    console.error("[openai-image] thumbnail background failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

const CLEAR_SIDE: Record<string, string> = {
  left: "Keep the left 40% of the frame simple and uncluttered; words and a person are placed there.",
  right: "Keep the right 40% of the frame simple and uncluttered; a person is placed there.",
  bottom: "Keep the bottom third of the frame simple; a bar of words sits there.",
  none: "",
};

/** The thumbnail picture from Nano Banana 3, or null so the caller can try OpenAI. */
async function nanoBananaBackground(
  opts: { topic: string; state?: string; moodPrompt?: string; clearSide?: string; brandColors?: string[]; typed?: boolean },
  location: string,
  scene: string,
): Promise<Buffer | null> {
  const subject = scene || `the subject of this video — "${(opts.topic || "").trim().slice(0, 140)}" — shown literally, not a generic property shot`;
  const prompt = [
    `A scroll-stopping YouTube thumbnail background: a real photograph, like a still frame from a video${location ? `, in ${location}` : ""}.`,
    opts.typed
      ? `SHOW EXACTLY THIS, large, clear and in focus as the hero of the frame, interpreted literally: ${subject}\n` +
        "Symbols it names, like a % sign or an arrow, may appear big as real objects or bold graphic shapes. Still no words, numbers or brand names."
      : `SUBJECT: ${subject}`,
    opts.moodPrompt
      ? opts.typed
        ? `Light and colour: ${opts.moodPrompt} The subject above comes first.`
        : `LOOK (follow this over any light, angle or setting in the subject; keep what the subject is about): ${opts.moodPrompt}`
      : "Crisp bright daylight, punchy natural colour.",
    paletteLine(opts.brandColors),
    pictureSeason(opts.state),
    CLEAR_SIDE[opts.clearSide ?? "right"] ?? "",
    "One clear subject, seen small on a phone. HD, sharp, well exposed.",
    `NO people, faces or hands. NO readable words, signs, logos or watermarks${opts.typed ? " (named symbols allowed, as above)" : ""}. One cohesive scene edge to edge, no collage, panels or borders.`,
  ].filter(Boolean).join("\n");
  const out = await geminiImage({ prompt, aspectRatio: "16:9", model: NANO_BANANA_3, label: "thumb-bg" });
  return out?.buf ?? null;
}

/**
 * What each image-generator template should look like when the agent has not
 * described a scene. Also sent alongside a described one, as mood.
 */
const TEMPLATE_MOOD: Record<string, string> = {
  just_listed: "an inviting, well-lit photograph of a home's most appealing room or its exterior, the shot a listing leads with",
  open_house: "a welcoming home exterior or front entry in warm daylight, with the walkway or front door in view",
  market_update: "a wide, calm view over a residential neighborhood or a small-town main street",
  // Quiet on purpose: four white cards of figures sit over this, and a busy
  // scene behind them turns the whole card into noise.
  market_report: "a calm, uncluttered photograph with large plain areas — a wide sky over rooftops, a quiet street, a still table — that will sit behind large numbers",
  blog_header: "an editorial lifestyle photograph of a home that sets the scene for an article",
  blank: "a clean, premium real estate lifestyle photograph",
};

/**
 * A photographic background for the Spark Tools image generator. The words on
 * the finished image are drawn afterwards as real type, never by the model,
 * which is why the prompt forbids text outright: an image model misspells, and
 * a wrong price on a listing graphic is worse than no graphic.
 *
 * Returns the raw PNG, or null when OPENAI_API_KEY is missing or the request
 * fails; the caller falls back to a plain background and does not count it.
 */
/**
 * A background for the agent's Digital Twin to stand in front of (2026-10-24):
 * a place they described, or their town. The twin is cut out and placed in
 * the middle, so the picture is the room or view behind a presenter: eye
 * level, the middle kept open, softly focused like a real backdrop. Never
 * people or words. Null when the key is missing or the request fails.
 */
export async function generateTwinBackdrop(opts: {
  description: string;
  orientation: "portrait" | "landscape";
}): Promise<Buffer | null> {
  const openai = getOpenAI();
  if (!openai) return null;
  const description = opts.description.trim().slice(0, 300);
  const prompt = `A photograph of a place, to sit behind a person speaking to camera in a video.

PLACE: ${description}

Camera at standing eye level, as if two metres in front of someone standing in this place. The middle of the frame is open space where the presenter will stand; keep anything important to the left and right thirds and the background. Natural light, true-to-life color, believable, like a well-shot video interview. The background slightly soft, as with a real camera lens.

STRICT RULES:
- NO people, faces, figures or silhouettes anywhere.
- NO text, words, numbers, signs with writing, logos or watermarks.
- NO collages, split panels, borders or frames. One scene, edge to edge.`;
  try {
    const result = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: opts.orientation === "portrait" ? "1024x1536" : "1536x1024",
      quality: "medium",
      n: 1,
    });
    return await imageBytes(result.data?.[0]);
  } catch (err) {
    console.error("[openai-image] twin backdrop failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The Spark Podcast desk (2026-11-02): the front of a podcast desk with two
 * microphones along the bottom of a wide frame, everything above it
 * see-through, to lay over the two people. Null on failure.
 */
export async function generatePodcastDesk(): Promise<Buffer | null> {
  const openai = getOpenAI();
  if (!openai) return null;
  const prompt = `Front view of a long modern podcast desk in warm walnut wood, seen straight on at seated eye level, spanning the whole width of the image and filling only the bottom fifth of it. Two black broadcast microphones on short desk arms rise from the desk, one about 30 percent from the left and one about 70 percent from the left, angled slightly toward the camera, their tops no higher than the bottom third of the image. Photorealistic, warm studio lighting.

Everything above the desk and the microphones is completely transparent. No people, no chairs, no wall, no text, no logos.`;
  try {
    const result = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: "1536x1024",
      quality: "high",
      background: "transparent",
      output_format: "png",
      n: 1,
    } as Parameters<typeof openai.images.generate>[0]);
    return await imageBytes((result as { data?: { b64_json?: string; url?: string }[] }).data?.[0]);
  } catch (err) {
    console.error("[openai-image] podcast desk failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

export async function generateImageBackground(opts: {
  template: string;
  scene?: string;
  city?: string;
  state?: string;
  orientation: "portrait" | "landscape";
  /** 0 for the first option; anything else asks for a different take. */
  variant: number;
  /** The agent's brand colours, used as the palette. */
  brandColors?: string[];
}): Promise<Buffer | null> {
  const openai = getOpenAI();
  if (!openai) {
    console.log("[openai-image] OPENAI_API_KEY not set — image generator using a plain background");
    return null;
  }

  const mood = TEMPLATE_MOOD[opts.template] ?? TEMPLATE_MOOD.blank;
  const scene = (opts.scene || "").trim().slice(0, 300);
  const location = [opts.city, opts.state].filter(Boolean).join(", ");

  /**
   * An article header is not a listing graphic.
   *
   * The framing and the style line both said "real estate", which dragged
   * every subject back toward property however the scene was described — ask
   * for a kitchen table of paperwork and the model still reached for the house
   * it imagined that table was in. Just Listed and Open House keep that
   * framing, because they genuinely are about a property.
   */
  const editorial = opts.template === "blog_header";

  /**
   * People, on the article side only.
   *
   * The blanket ban exists because image models ruin faces, and a warped face
   * on a listing graphic is unusable. But an empty room is the wrong picture
   * for a piece about a family deciding whether to move, and "no people at
   * all" is a good part of why these headers read as stock furniture. Faces
   * stay banned; a figure from behind or at a distance is what a magazine
   * would have shot anyway.
   */
  const peopleRule = editorial
    ? "- NO faces: people may appear only from behind, at a distance, blurred, or cropped below the chin. No close-up hands."
    : "- NO people, NO faces, NO hands.";

  /**
   * Readable text, on the article side only.
   *
   * The blanket ban is there for listing graphics: an AI-drawn price or street
   * name goes out under the agent's name, and a subtly wrong one is worse than
   * no graphic. But it also made whole subjects impossible. Asked for "a market
   * stats report with graphs and data" the model was told in the same prompt
   * that it may not draw numbers or letters — so it dropped the subject, kept
   * the two words it could still act on, and drew a house.
   *
   * An article header claims nothing, and a chart with unreadable axis labels
   * is what a magazine would run. The headline is still set in real type
   * afterwards, so nothing legible in the photograph competes with it.
   */
  const textRule = editorial
    ? "- NO READABLE text. Charts, screens, printed pages and documents may appear, but every letter and figure must be out of focus, cropped, or far too small to read. No logos, no watermarks, no captions."
    : "- NO text, words, numbers, letters, signs with writing, logos or watermarks anywhere.";

  const prompt = `${editorial
    ? `An editorial photograph to head an article${location ? `, set in ${location}` : ""}.`
    : `A photograph for a real estate marketing graphic${location ? ` in ${location}` : ""}.`}

SUBJECT: ${scene || mood}
${scene ? "" : `MOOD: ${mood}
`}${opts.variant > 0 ? "Make this a clearly different take from the obvious one: another angle, another time of day, or another part of the scene.\n" : ""}
Style: natural light, true-to-life color, sharp detail, ${editorial
    ? "editorial magazine photography. Photograph the SUBJECT of the article — a house belongs in frame only if the article is about a house."
    : "professional real estate photography."} Believable, not glossy CGI.
${paletteLine(opts.brandColors)}
Composition: keep the lower third calmer and less detailed, because headline text will sit over it. Keep the key subject out of the top corners.

STRICT RULES:
${textRule}
${peopleRule}
- NO collages, split panels, borders or frames.
- One photographic scene that fills the frame edge to edge.`;

  try {
    console.log(`[openai-image] image generator background (${opts.template}, ${opts.orientation}, v${opts.variant})`);
    const result = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: opts.orientation === "portrait" ? "1024x1536" : "1536x1024",
      // Medium keeps a background to a few cents. The type drawn on top is what
      // has to be crisp, and that is rendered at full size afterwards.
      quality: "medium",
      n: 1,
    });
    return await imageBytes(result.data?.[0]);
  } catch (err) {
    console.error("[openai-image] image generator background failed:", err instanceof Error ? err.message : err);
    return null;
  }
}
