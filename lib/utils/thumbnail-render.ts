import { createAdminClient } from "@/lib/supabase/admin";
import { perplexityChat } from "@/lib/api/perplexity";
import { generateThumbnailBackground } from "@/lib/api/openai-image";
import { photoBriefFor } from "@/lib/api/photo-brief";
import { removeImageBackground } from "@/lib/utils/remove-background";
import { parseScriptLocation } from "@/lib/utils/parse-address";
import { pictureSeason } from "@/lib/utils/picture-season";
import { readFileSync } from "fs";
import { createHash } from "crypto";
import path from "path";
import * as opentypeNs from "opentype.js";
import { glyphPathData } from "@/lib/utils/glyph-path-data";
import {
  cleanThumbStyle, DEFAULT_THUMB_STYLE, headlineNumber, isThumbLayout, isThumbMood, THUMB_MOODS,
  type ThumbFont, type ThumbLayout, type ThumbMood, type ThumbStyle,
} from "@/lib/utils/thumbnail-style";

// opentype.js is an old UMD package — depending on how the server bundle
// resolves it, its functions land on the namespace itself or on .default.
// The plain default import came back undefined in the deployed bundle
// (crashing with "Cannot read properties of undefined (reading 'parse')"),
// so resolve whichever shape is actually present.
const opentype = ((opentypeNs as unknown as { default?: typeof opentypeNs }).default ?? opentypeNs);

const W = 1280;
const H = 720;
/** The tall version, for a vertical video's cover on the other platforms. */
const TW = 1080;
const TH = 1920;

// Vercel's Linux runtime has no system fonts, so SVG <text> renders as empty
// boxes. Instead we bundle Anton (OFL license — the classic tall condensed
// YouTube-thumbnail font) and convert every string to vector <path> outlines
// with opentype.js — renders identically on any server, no fontconfig needed.
/**
 * The bundled fonts the thumbnail words can be set in (2026-10-25). Literal
 * paths under /fonts, one per font: the deployment's file tracer cannot follow
 * a path built from a table (see image-render.ts), and /public is not bundled.
 */
function readFontFile(font: ThumbFont): Buffer {
  if (font === "archivo") return readFileSync(path.join(process.cwd(), "fonts", "ArchivoBlack-Regular.ttf"));
  if (font === "montserrat") return readFileSync(path.join(process.cwd(), "fonts", "Montserrat-SemiBold.ttf"));
  return readFileSync(path.join(process.cwd(), "fonts", "Anton-Regular.ttf"));
}
const _fonts = new Map<ThumbFont, opentypeNs.Font>();
function getFont(font: ThumbFont = "anton"): opentypeNs.Font {
  let f = _fonts.get(font);
  if (!f) {
    const buf = readFontFile(font);
    f = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    _fonts.set(font, f);
  }
  return f;
}

function textPathData(text: string, x: number, y: number, fontSize: number, font: ThumbFont = "anton"): string {
  return glyphPathData(getFont(font).getPath(text, x, y, fontSize));
}

function textWidth(text: string, fontSize: number, font: ThumbFont = "anton"): number {
  return getFont(font).getAdvanceWidth(text, fontSize);
}

/** Black or white, whichever reads better on this colour. */
function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#10132b" : "#ffffff";
}

/**
 * The words as vector paths, in the chosen style (2026-10-25).
 *
 * outline is the house look: white and yellow, with a heavy dark edge. plain
 * drops the edge and uses one colour. box sets each line on a block in the
 * chosen colour, with the words in whichever of black or white reads on it.
 */
function headlineSvg(
  lines: string[],
  fontSize: number,
  lineHeight: number,
  placeAt: (upper: string, i: number) => { x: number; y: number },
  style: ThumbStyle,
): string {
  const strokeW = Math.max(12, Math.round(fontSize * 0.11));
  return lines
    .map((l, i) => {
      const upper = l.toUpperCase();
      const { x, y } = placeAt(upper, i);
      const d = textPathData(upper, x, y, fontSize, style.font);
      if (style.textStyle === "box") {
        const boxFill = style.color ?? "#ffe600";
        const padX = Math.round(fontSize * 0.2);
        const w = textWidth(upper, fontSize, style.font);
        const top = y - Math.round(fontSize * 0.82);
        const h = Math.round(fontSize * 1.0);
        return `<rect x="${x - padX}" y="${top}" width="${w + padX * 2}" height="${h}" rx="${Math.round(fontSize * 0.08)}" fill="${boxFill}"/>
<path d="${d}" fill="${readableOn(boxFill)}"/>`;
      }
      const fill = style.color ?? (i % 2 === 0 ? "#ffffff" : "#ffe600");
      if (style.textStyle === "plain") return `<path d="${d}" fill="${fill}"/>`;
      // Two passes: heavy dark outline underneath, colored fill on top. This
      // renders in librsvg without relying on paint-order support.
      return `<path d="${d}" fill="none" stroke="#10132b" stroke-width="${strokeW}" stroke-linejoin="round"/>
<path d="${d}" fill="${fill}"/>`;
    })
    .join("\n");
}

const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT",
  virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const STATE_ABBRS = new Set(Object.values(STATE_NAMES));
// Leading words that aren't part of a city name ("Moving To Blue Bell PA")
const CITY_STOP_WORDS = new Set(["in", "to", "of", "near", "the", "why", "move", "moving", "living", "live", "buy", "buying", "sell", "selling", "visit", "about", "from"]);

/** Trailing run of word-ish tokens before a state, minus leading stop words. */
function trailingCityWords(before: string): string {
  const words = before.trim().replace(/[,\s]+$/, "").split(/\s+/);
  const out: string[] = [];
  for (let i = words.length - 1; i >= 0 && out.length < 3; i--) {
    if (/^[A-Za-z.'-]+$/.test(words[i])) out.unshift(words[i]);
    else break;
  }
  while (out.length > 1 && CITY_STOP_WORDS.has(out[0].toLowerCase())) out.shift();
  return out.join(" ");
}

/**
 * Pull a "City, ST" / "City Pennsylvania" market mention out of free text
 * (video title or typed headline) — used when no project supplies one.
 */
function extractMarketFromText(text: string): { city: string; state: string } | null {
  const cleaned = text.replace(/[^\w\s,.'-]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  // Full state name anywhere ("... Blue Bell Pennsylvania ...")
  for (const [name, abbr] of Object.entries(STATE_NAMES)) {
    const idx = lower.indexOf(` ${name}`);
    if (idx > 0) {
      const city = trailingCityWords(cleaned.slice(0, idx + 1));
      if (city) return { city, state: abbr };
    }
  }

  // Two-letter abbreviation as its own UPPERCASE word ("Blue Bell, PA" /
  // "BLUE BELL PA"). Uppercase-only avoids "in"/"or"/"me" false matches;
  // the LAST valid candidate wins since markets usually close the phrase.
  const abbrRe = /(?:^|[\s,])([A-Z]{2})(?=[\s,.]|$)/g;
  let best: { city: string; state: string } | null = null;
  let m: RegExpExecArray | null;
  while ((m = abbrRe.exec(cleaned))) {
    const abbr = m[1];
    if (!STATE_ABBRS.has(abbr)) continue;
    const city = trailingCityWords(cleaned.slice(0, m.index));
    if (city) best = { city, state: abbr };
  }
  return best;
}

/** Largest font size at which the lines fit the width and height budget. */
function fitFontSize(lines: string[], maxWidth: number, maxBlockH: number, startSize: number, font: ThumbFont): number {
  let f = startSize;
  const widest = () => Math.max(...lines.map((l) => textWidth(l, f, font)));
  while (f > 60 && (widest() > maxWidth || lines.length * f * 1.05 > maxBlockH)) f -= 6;
  return f;
}

/**
 * Try every contiguous 1–3 line wrap of the (max 4 word) headline and keep
 * whichever renders at the biggest font — short words stack for huge type.
 * startSize is the largest size tried; the editor's size setting moves it.
 */
function bestHeadlineLayout(
  text: string,
  maxWidth: number,
  maxBlockH: number,
  font: ThumbFont,
  startSize = 300,
): { lines: string[]; fontSize: number } {
  const words = text.trim().split(/\s+/).slice(0, 4);
  const n = words.length;
  const candidates: string[][] = [[words.join(" ")]];
  for (let i = 1; i < n; i++) candidates.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
  for (let i = 1; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      candidates.push([words.slice(0, i).join(" "), words.slice(i, j).join(" "), words.slice(j).join(" ")]);
    }
  }
  let best: { lines: string[]; fontSize: number } = { lines: candidates[0], fontSize: 0 };
  for (const cand of candidates) {
    const size = fitFontSize(cand.map((l) => l.toUpperCase()), maxWidth, maxBlockH, startSize, font);
    if (size > best.fontSize) best = { lines: cand, fontSize: size };
  }
  return best;
}

/**
 * The same thumbnail laid out for a vertical video: 1080×1920.
 *
 * Not the wide one cropped. A 16:9 picture on a 9:16 video becomes a strip
 * down the middle with the headline cut off both sides, so the same three
 * things are placed again for the taller frame: the headline across the top
 * third, the market under it, and the person standing on the bottom edge.
 *
 * The top 300px are left clear because a Reel draws its own header there.
 * The background is the wide one's, enlarged to cover; it is soft at this
 * size, which matters little behind type this heavy.
 */
export async function composeTall(
  base: Buffer,
  headlineText: string,
  market: string,
  cutout: Buffer | null,
  style: ThumbStyle = DEFAULT_THUMB_STYLE,
): Promise<Buffer> {
  // @ts-ignore -- types unresolvable in some tsconfig setups, runtime import is fine
  const sharp = (await import("sharp")).default;
  const background = await sharp(base).resize(TW, TH, { fit: "cover" }).png().toBuffer();

  const { lines, fontSize } = bestHeadlineLayout(headlineText, TW - 140, 600, style.font, Math.round(300 * style.size));
  const lineHeight = Math.round(fontSize * 1.05);
  const top = 300;
  const headlinePaths = headlineSvg(
    lines,
    fontSize,
    lineHeight,
    (upper, i) => ({
      x: Math.round((TW - textWidth(upper, fontSize, style.font)) / 2),
      y: top + Math.round(fontSize * 0.8) + i * lineHeight,
    }),
    style,
  );

  let badgeSvg = "";
  if (market) {
    let size = 56;
    while (size > 28 && textWidth(market, size, style.font) > TW - 220) size -= 4;
    const textW = textWidth(market, size, style.font);
    const badgeH = Math.round(size * 1.7);
    const badgeW = textW + 58;
    const badgeX = Math.round((TW - badgeW) / 2);
    const badgeY = top + lines.length * lineHeight + 44;
    const d = textPathData(market, badgeX + 28, badgeY + Math.round(badgeH * 0.72), size, style.font);
    badgeSvg = `
  <rect x="${badgeX}" y="${badgeY}" rx="14" width="${badgeW}" height="${badgeH}" fill="#ffe600"/>
  <path d="${d}" fill="#10132b"/>`;
  }

  const overlaySvg = `
<svg width="${TW}" height="${TH}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="scrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#000000" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="#000000" stop-opacity="0.1"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="${TW}" height="${TH}" fill="url(#scrim)"/>
  ${headlinePaths}
  ${badgeSvg}
</svg>`;

  const composites: { input: Buffer; left: number; top: number }[] = [
    { input: Buffer.from(overlaySvg), left: 0, top: 0 },
  ];
  if (cutout) {
    const photo = await sharp(cutout).rotate().resize({ width: 820, height: 860, fit: "inside" }).png().toBuffer();
    const meta = await sharp(photo).metadata();
    const pw = meta.width || 820;
    const ph = meta.height || 860;
    composites.push({ input: photo, left: Math.round((TW - pw) / 2), top: TH - ph });
  }
  return sharp(background).composite(composites).jpeg({ quality: 90 }).toBuffer();
}

/**
 * A tall cover from a wide thumbnail that has no tall version of its own:
 * the whole picture across the middle, over a blurred, darkened copy of
 * itself. For thumbnails built before the tall version was drawn with them.
 */
export async function tallFromWide(wide: Buffer): Promise<Buffer> {
  // @ts-ignore -- types unresolvable in some tsconfig setups, runtime import is fine
  const sharp = (await import("sharp")).default;
  const back = await sharp(wide).resize(TW, TH, { fit: "cover" }).blur(40).modulate({ brightness: 0.6 }).png().toBuffer();
  const front = await sharp(wide).resize({ width: TW }).png().toBuffer();
  const frontH = (await sharp(front).metadata()).height || 608;
  return sharp(back)
    .composite([{ input: front, left: 0, top: Math.round((TH - frontH) / 2) }])
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** What a project is called when nobody named it. Not a title. */
const NO_TITLE = /^(untitled( video)?|my script)$/i;

/**
 * AI-writes the thumbnail text: 3–4 words max, curiosity-driven, ALL CAPS,
 * never reusing words from the video title (the thumbnail must add to the
 * title, not repeat it).
 */
async function generateHeadline(title: string, script = ""): Promise<string | null> {
  // Enough of the script to know what it is about. The title was all this
  // had, and it was told the video was about real estate, so a pasted script
  // called "Untitled Video", about building an app, came back as "HIDDEN
  // PROPERTY SECRET" (2026-10-13).
  const said = script.replace(/\s+/g, " ").trim().slice(0, 1200);
  try {
    const raw = await perplexityChat([
      {
        role: "system",
        content: "You are a YouTube thumbnail copy specialist. You write ultra-short, curiosity-driven thumbnail text. Return only valid JSON.",
      },
      {
        role: "user",
        content: `Write ONE piece of YouTube thumbnail text for this video.

Video title: "${title}"
${said ? `What the video says: "${said}"\n` : ""}
STRICT RULES:
- 3 to 4 words MAXIMUM.
- It must be about what THIS video says. Most of these videos are about real estate, but not all of them: never mention homes, property or the market unless the video is about them.
- Create CURIOSITY — make the viewer need to click, but stay clear (no confusing wordplay).
- Do NOT reuse ANY meaningful word that already appears in the video title — the thumbnail must add new information, not repeat the title.
- ALL CAPS.
- No punctuation except ? or !.

Return ONLY this JSON: {"headline": "YOUR TEXT HERE"}`,
      },
    ], "sonar");

    let text = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start !== -1 && end !== -1) text = text.slice(start, end + 1);
    const { headline } = JSON.parse(text) as { headline?: string };
    if (!headline?.trim()) return null;
    return headline.trim().split(/\s+/).slice(0, 4).join(" ").toUpperCase();
  } catch (err) {
    console.error("[thumbnail-render] headline generation failed:", err);
    return null;
  }
}

/**
 * Give the project a YouTube thumbnail if it doesn't have one yet.
 *
 * Called from every path that finishes a render, because only one of them
 * actually runs — the others find the video already stored and stand down. It
 * used to live solely in the webhook, below the duplicate guard, so a render
 * finalized by the status poll or the repair path got no thumbnail at all.
 *
 * Never throws and never overwrites: a thumbnail the user made in AI Tools is
 * already on the project, and this returns without generating anything.
 */
export async function ensureProjectThumbnail(projectId: string, userId: string): Promise<void> {
  const admin = createAdminClient();
  try {
    const { data } = await admin
      .from("projects")
      .select("thumbnail_url")
      .eq("id", projectId)
      .maybeSingle();
    if ((data as { thumbnail_url: string | null } | null)?.thumbnail_url) return;

    console.log(`[thumbnail] auto-generating for project ${projectId}`);
    await renderAndSaveThumbnail({ userId, projectId });
  } catch (err) {
    console.error("[thumbnail] auto-generate failed:", err instanceof Error ? err.message : err);
  }
}

export interface RenderThumbnailOptions {
  userId: string;
  projectId?: string;
  /** User-typed text; AI writes a 3–4 word curiosity hook when omitted. */
  headline?: string;
  /** Topic/title fallback when no project is given. */
  topic?: string;
  /** Photo to place on the thumbnail; defaults to the profile headshot. */
  photoUrl?: string;
  /** Which side the photo sits on; text takes the opposite side. Default right. */
  photoSide?: "left" | "right";
  /**
   * Reuse a previously generated background instead of creating a new one —
   * lets the user edit just the text and re-render in seconds.
   */
  backgroundUrl?: string;
  /**
   * What the picture should show, typed by the agent.
   *
   * Overrides the brief written from the script. Only ever consulted when a
   * background is being generated: a chosen photo is already the answer to
   * this question.
   */
  scene?: string;
  /**
   * The market to print on the badge, typed by the user.
   *
   * Everything else in the chain is inferred — the project's stored market, a
   * "City, ST" found in the title, the profile's home market — and inference
   * has no way to be corrected. This is the correction, so it outranks all
   * three. When a projectId is given it is also written back to the project,
   * because a badge that says the wrong town usually means the project's
   * market is wrong too, and fixing it in one place should fix it in both.
   */
  city?: string;
  state?: string;
  /**
   * No market at all: no badge, and a picture that is not themed to a town.
   *
   * A blank market used to mean "work one out", and there was always one to
   * find, ending at the agent's home market. So the boxes could be empty and
   * the thumbnail still said a town, with no way to take it off. Not every
   * video is about a place.
   *
   * Remembered on the project, so a later rebuild (a new backdrop, new words)
   * does not bring the badge back. Typing a market turns it off again.
   */
  noMarket?: boolean;
  /**
   * How the words are set: font, size, colour and style (2026-10-25). Any
   * value left out keeps the one the project was last built with, else the
   * house look. Remembered on the project.
   */
  style?: Partial<ThumbStyle>;
  /**
   * Where things go (2026-12-10). Left out: the one the project was last built
   * with, else Auto. "auto": a new pick, never the same as the agent's last 2.
   */
  layout?: ThumbLayout | "auto";
  /** The light and angle of a new AI picture. Left out or "auto": picked from the script. */
  mood?: ThumbMood | "auto";
}

/**
 * Renders a 1280×720 HD YouTube thumbnail and uploads it to storage:
 * - Text: 3–4 word ALL CAPS curiosity hook (AI-written when omitted) —
 *   thick and bold, white + vivid yellow with a heavy dark outline.
 * - Background: AI-generated bright vibrant still-frame-style scene with an
 *   exaggerated blue sky (bright two-color gradient fallback).
 * - The chosen photo (or profile headshot) bottom-right, market badge
 *   bottom-left. No logo — thumbnails stay clean.
 * When projectId is given, the URL is saved to the project (column +
 * seo_data) so the Publish window picks it up. Throws on failure.
 */
export async function renderAndSaveThumbnail(
  opts: RenderThumbnailOptions,
): Promise<{ url: string; headline: string; backgroundUrl: string; scene: string; city: string; state: string; layout: ThumbLayout }> {
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("profiles")
    .select("full_name, avatar_url, location_city, location_state, brand_colors")
    .eq("id", opts.userId)
    .single();

  const p = profile as {
    full_name: string | null; avatar_url: string | null;
    location_city: string | null; location_state: string | null;
    brand_colors: string[] | null;
  } | null;

  // Project context — title for the "no repeated words" rule, market for the scene
  const { projectTitle, projectSeoData, projCity, projState, scriptText } = await loadThumbProject(admin, opts.userId, opts.projectId);
  /** What the background was asked to show — reported back so the box that
   *  edits it can open on the truth. Empty when a photo was used instead. */
  let sceneUsed = "";

  const sourceTitle = (opts.topic || projectTitle || "").trim();
  let headlineText = opts.headline?.trim() || "";
  if (!headlineText) {
    if (!sourceTitle) throw new Error("Select a project or type a headline first");
    headlineText = (await generateHeadline(sourceTitle, scriptText)) || "";
  }
  if (!headlineText) throw new Error("Could not write a headline — type one and try again");
  headlineText = headlineText.split(/\s+/).slice(0, 4).join(" ").toUpperCase();

  // Market priority: the project's stored market → a "City, ST" mention in
  // the title/headline text itself → the profile's home market.
  const textMarket = extractMarketFromText([sourceTitle, opts.headline].filter(Boolean).join(" "));
  const typedCity = opts.city?.trim() || "";
  const typedState = opts.state?.trim() || "";
  // Unless there is to be none: asked for now, or asked for before on this
  // project and not since replaced by a typed one.
  const noMarket = !typedCity && !typedState &&
    (opts.noMarket === true || (opts.noMarket === undefined && projectSeoData?.thumbnail_no_market === true));
  const city = noMarket ? undefined : typedCity || projCity || textMarket?.city || p?.location_city || undefined;
  const state = noMarket ? undefined : typedState || projState || textMarket?.state || p?.location_state || undefined;

  // A typed market is a correction to the project, not just to this image.
  // Written before the render so a failed render still keeps the fix.
  if (opts.projectId && (typedCity || typedState)) {
    const patch: Record<string, string> = {};
    if (typedCity) patch.location_city = typedCity;
    if (typedState) patch.location_state = typedState;
    await admin.from("projects").update(patch).eq("id", opts.projectId);
    console.log(`[thumbnail] Market corrected on project ${opts.projectId}: ${typedCity || "—"}, ${typedState || "—"}`);
  }

  // The person: the caller's pick, else the one this project was last built
  // with, else the profile headshot. The middle step is what keeps a chosen
  // look across a rebuild that says nothing about the person.
  const rememberedPhoto = typeof (projectSeoData as { thumbnail_photo_url?: unknown } | null)?.thumbnail_photo_url === "string"
    ? ((projectSeoData as { thumbnail_photo_url: string }).thumbnail_photo_url)
    : null;
  // "none" (2026-10-27, the owner): no person on the thumbnail, kept across rebuilds.
  const chosenPhoto = opts.photoUrl || rememberedPhoto;
  let photoSrc = chosenPhoto === "none" ? null : (chosenPhoto || p?.avatar_url);

  // ── Layout and mood (2026-12-10, the owner's mockup) ──
  const seo = (projectSeoData ?? {}) as { thumbnail_layout?: unknown; thumbnail_mood?: unknown };
  const recent = await recentLooks(admin, opts.userId, opts.projectId);
  let layout: ThumbLayout;
  // A photo picked now beats a remembered "no photo" layout (2026-12-14: the
  // editor's preview showed the photo, then Apply drew it without).
  const pickedPhoto = !!opts.photoUrl && opts.photoUrl !== "none";
  const keptLayout = isThumbLayout(seo.thumbnail_layout) && !(pickedPhoto && seo.thumbnail_layout === "nophoto")
    ? seo.thumbnail_layout : null;
  if (isThumbLayout(opts.layout)) layout = opts.layout;
  else if (opts.layout !== "auto" && keptLayout) layout = keptLayout;
  else if (opts.layout !== "auto" && opts.photoSide === "left") layout = "mirror";
  else layout = pickLayout(headlineText, recent.layouts);
  if (layout === "number" && !headlineNumber(headlineText)) layout = "classic";
  if (!photoSrc) layout = "nophoto";
  if (layout === "nophoto") photoSrc = null;
  const mood: ThumbMood = isThumbMood(opts.mood)
    ? opts.mood
    : pickMood([sourceTitle, headlineText, scriptText].join(" "), recent.moods);

  // @ts-ignore -- types unresolvable in some tsconfig setups, runtime import is fine
  const sharp = (await import("sharp")).default;

  // ── Background: reuse the caller's, else AI scene, else bright gradient ──
  let baseBuffer: Buffer | null = null;
  let backgroundUrl = "";
  /** Set when a new AI picture was made in this mood; otherwise the saved one stands. */
  let generatedMood: ThumbMood | null = null;

  if (opts.backgroundUrl) {
    try {
      const res = await fetch(opts.backgroundUrl);
      if (res.ok) {
        baseBuffer = await sharp(Buffer.from(await res.arrayBuffer()))
          // EXIF first: a phone portrait is a landscape buffer plus a tag, so
          // cropping without this crops the sideways frame.
          .rotate()
          .resize(W, H, { fit: "cover" })
          .png()
          .toBuffer();
        backgroundUrl = opts.backgroundUrl;
        // A mood picture picked in the editor (2026-12-10): it was made for
        // this scene in this mood, so both are kept as if made here.
        if (isThumbMood(opts.mood)) generatedMood = opts.mood;
        if (opts.scene?.trim()) sceneUsed = opts.scene.trim();
      }
    } catch { /* fall through to a fresh background */ }
  }

  if (!baseBuffer) {
    /**
     * What this video is actually about, read from the video.
     *
     * The title alone was all the prompt ever had, and it was handed over as
     * "visual mood" rather than as a subject — so a thumbnail for a probate
     * explainer and one for a listing tour were the same house. The script is
     * the part that knows; the brief turns it into a scene.
     *
     * Skipped when a scene cannot be written: the prompt still falls back to
     * the title, which is at least this video rather than any video.
     */
    const typed = (opts.scene || "").trim();
    sceneUsed = await briefScene(admin, {
      userId: opts.userId, projectId: opts.projectId, typed,
      headline: sourceTitle || headlineText, scriptText, city, state,
    });

    const aiBg = await generateThumbnailBackground({
      topic: sourceTitle || headlineText,
      scene: sceneUsed || undefined,
      city,
      state,
      brandColors: p?.brand_colors ?? [],
      // A typed description is the picture (2026-12-10, the owner: "interest
      // rates % up" came back as a blurry phone on a desk, because Auto picked
      // Desk from the script and the mood outranked her words). Auto adds no
      // mood to it; a mood she picks still sets the light.
      moodPrompt: typed && !isThumbMood(opts.mood) ? undefined : THUMB_MOODS.find((m) => m.id === mood)?.prompt,
      typed: !!typed,
      clearSide: CLEAR_SIDE[layout],
    });
    if (!typed || isThumbMood(opts.mood)) generatedMood = mood;

    if (aiBg) {
      baseBuffer = await sharp(aiBg).resize(W, H, { fit: "cover" }).png().toBuffer();
    } else {
      // Bright two-color palettes — picked at random so "New Background"
      // visibly changes even without an AI image key.
      const palettes: [string, string, string][] = [
        ["#0ea5e9", "#2563eb", "#f59e0b"], // sky blue → gold
        ["#22c55e", "#047857", "#fde047"], // green → yellow
        ["#8b5cf6", "#6d28d9", "#f472b6"], // violet → pink
        ["#f97316", "#b91c1c", "#facc15"], // orange → red
        ["#06b6d4", "#0e7490", "#a3e635"], // teal → lime
      ];
      const [c1, c2, c3] = palettes[Math.floor(Math.random() * palettes.length)];
      const gradSvg = `
<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="60%" stop-color="${c2}"/>
      <stop offset="100%" stop-color="${c3}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="${W - 120}" cy="${H - 80}" r="340" fill="#ffffff" opacity="0.08"/>
  <circle cx="120" cy="60" r="220" fill="#ffffff" opacity="0.06"/>
</svg>`;
      baseBuffer = await sharp(Buffer.from(gradSvg)).png().toBuffer();
    }

    // Store the bare background so "edit text only" re-renders can reuse it
    // without paying for a new AI image.
    const bgPath = `thumbnails/${opts.userId}/bg_${Date.now()}.png`;
    const { error: bgErr } = await admin.storage
      .from("assets")
      .upload(bgPath, baseBuffer, { contentType: "image/png", upsert: false });
    if (!bgErr) {
      backgroundUrl = admin.storage.from("assets").getPublicUrl(bgPath).data.publicUrl;
    }
  }

  // ── The words, badge and person, placed by the layout (2026-12-10) ──
  const savedStyle = (projectSeoData as { thumbnail_style?: unknown } | null)?.thumbnail_style;
  const style: ThumbStyle = cleanThumbStyle({ ...(savedStyle as object | undefined), ...opts.style });
  const market = [city, state].filter(Boolean).join(", ").toUpperCase();
  /** The person, before sizing, kept so the tall version can place them too. */
  let cutoutForTall: Buffer | null = null;
  if (photoSrc) {
    // Each unique photo is cut out once, ever, and the cut-out kept.
    try { cutoutForTall = (await personCutout(admin, photoSrc))?.buffer ?? null; } catch { /* renders without the photo */ }
  }
  const drawn = await drawLayout({ layout, headline: headlineText, market, style, brandColors: p?.brand_colors ?? [], person: cutoutForTall });
  const composites: { input: Buffer; left: number; top: number }[] = [
    { input: Buffer.from(drawn.svg), left: 0, top: 0 },
    ...(drawn.person ? [drawn.person] : []),
  ];

  // HD export: full-quality PNG at 1280×720
  const png = await sharp(baseBuffer).composite(composites).png({ compressionLevel: 6 }).toBuffer();

  const storagePath = `thumbnails/${opts.userId}/thumb_${Date.now()}.png`;
  const { error: uploadErr } = await admin.storage
    .from("assets")
    .upload(storagePath, png, { contentType: "image/png", upsert: false });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data: { publicUrl } } = admin.storage.from("assets").getPublicUrl(storagePath);

  // The tall version, drawn from the same background, words and person, for
  // a vertical video's cover on the other platforms. Best-effort: the
  // thumbnail asked for is the wide one, and it is already saved.
  let tallUrl = "";
  try {
    const tall = await composeTall(baseBuffer, headlineText, market, cutoutForTall, style);
    const tallPath = `thumbnails/${opts.userId}/thumb_tall_${Date.now()}.jpg`;
    const { error: tallErr } = await admin.storage
      .from("assets")
      .upload(tallPath, tall, { contentType: "image/jpeg", upsert: false });
    if (!tallErr) tallUrl = admin.storage.from("assets").getPublicUrl(tallPath).data.publicUrl;
  } catch (err) {
    console.error("[thumbnail] tall version failed:", err instanceof Error ? err.message : err);
  }

  if (opts.projectId) {
    // Save on the project column AND inside seo_data — the Publish window
    // reads the thumbnail from there when uploading to YouTube.
    await admin
      .from("projects")
      .update({
        thumbnail_url: publicUrl,
        seo_data: {
          ...(projectSeoData || {}),
          thumbnail_url: publicUrl,
          // Which cutout this was built with. Rebuilding without it — swapping
          // the backdrop from the Share Kit, say — otherwise fell back to the
          // profile headshot and silently replaced a look the user had chosen
          // by hand. A backdrop swap should change the backdrop.
          ...(chosenPhoto === "none" ? { thumbnail_photo_url: "none" } : photoSrc ? { thumbnail_photo_url: photoSrc } : {}),
          // The words on the image, for the same reason: without them stored,
          // the field that edits them can only open empty, and every rebuild
          // has to let the AI write new ones over a headline someone chose.
          thumbnail_headline: headlineText,
          // The font, size, colour and style the words were set in, so a
          // rebuild over a new backdrop keeps them (2026-10-25).
          thumbnail_style: style,
          // The layout, kept across rebuilds, and the mood of the AI picture
          // when one was made; both feed Auto's "not the last 2" (2026-12-10).
          thumbnail_layout: layout,
          ...(generatedMood ? { thumbnail_mood: generatedMood } : {}),
          // And what the picture shows. Only written when one was generated —
          // a rebuild over a chosen photo has no scene and must not erase the
          // last one, which is still what the box should offer.
          ...(sceneUsed ? { thumbnail_scene: sceneUsed } : {}),
          // Whether the badge was left off on purpose; see noMarket.
          thumbnail_no_market: noMarket,
          // The tall one that goes with this wide one. Written even when
          // empty, so a failed tall build cannot leave the PREVIOUS
          // thumbnail's tall version to go out beside the new wide one.
          thumbnail_tall_url: tallUrl,
        },
      })
      .eq("id", opts.projectId)
      .eq("user_id", opts.userId);
  }

  // The market that was printed, so the boxes that edit it can show it.
  return { url: publicUrl, headline: headlineText, backgroundUrl, scene: sceneUsed, city: city ?? "", state: state ?? "", layout };
}

/** The project's words, title and market, for the headline and the picture. */
async function loadThumbProject(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  projectId?: string,
): Promise<{ projectTitle: string; projectSeoData: Record<string, unknown> | null; projCity: string | null; projState: string | null; scriptText: string }> {
  const out = { projectTitle: "", projectSeoData: null as Record<string, unknown> | null, projCity: null as string | null, projState: null as string | null, scriptText: "" };
  if (!projectId) return out;
  const { data: proj } = await admin
    .from("projects")
    .select("title, seo_data, ai_script, location_city, location_state, user_id")
    .eq("id", projectId)
    .single();
  const pr = proj as { title: string; seo_data: Record<string, unknown> | null; ai_script: Record<string, unknown> | null; location_city: string | null; location_state: string | null; user_id: string } | null;
  if (!pr || pr.user_id !== userId) {
    throw new Error("Project not found");
  }
  out.projectTitle = pr.title || "";
  out.projectSeoData = pr.seo_data;
  // The words of the video, for the photo brief. The hook first: it is
  // the sentence the video opens on and the one the thumbnail sits beside.
  out.scriptText = [pr.ai_script?.hook, pr.ai_script?.script]
    .filter((v): v is string => typeof v === "string" && !!v.trim())
    .join(" ");
  // A pasted script's project has no title of its own, only a placeholder,
  // and a placeholder says nothing about the video. Its real name is the
  // title it will be published under, or the line it opens on.
  if (NO_TITLE.test(out.projectTitle.trim())) {
    const named = [pr.seo_data?.youtube_title, pr.ai_script?.title, pr.ai_script?.hook]
      .find((v): v is string => typeof v === "string" && !!v.trim() && !NO_TITLE.test(v.trim()));
    out.projectTitle = named?.trim() || out.scriptText.split(/(?<=[.?!])\s/)[0]?.slice(0, 140) || out.projectTitle;
  }
  // Older projects stored the typed market only inside ai_script.location —
  // use it before falling back to the profile's home market.
  //
  // Parsed rather than split on the first comma: a listing's location is its
  // full street address, so part [0] is the street and part [1] is the city.
  // A thumbnail for a Harleysville listing was captioned "24 Shagbark Ct E".
  const scriptLoc = parseScriptLocation(pr.ai_script?.location as string | undefined);
  out.projCity = pr.location_city || scriptLoc.city || null;
  out.projState = pr.location_state || scriptLoc.state || null;
  return out;
}

/**
 * What this video's picture shows, read from the video.
 *
 * The title alone was all the prompt ever had, and it was handed over as
 * "visual mood" rather than as a subject — so a thumbnail for a probate
 * explainer and one for a listing tour were the same house. The script is
 * the part that knows; the brief turns it into a scene.
 *
 * A scene the agent typed is used exactly as written. Otherwise the brief
 * sees this agent's last few scenes so the next one differs (2026-11-15).
 * Empty when a scene cannot be written: the prompt then falls back to the title.
 */
async function briefScene(
  admin: ReturnType<typeof createAdminClient>,
  a: { userId: string; projectId?: string; typed: string; headline: string; scriptText: string; city?: string; state?: string },
): Promise<string> {
  if (a.typed) return a.typed;
  let q = admin
    .from("projects")
    .select("id, scene:seo_data->>thumbnail_scene")
    .eq("user_id", a.userId)
    .not("seo_data->>thumbnail_scene", "is", null)
    .order("updated_at", { ascending: false })
    .limit(9);
  if (a.projectId) q = q.neq("id", a.projectId);
  const { data: recent } = await q;
  const recentScenes = ((recent ?? []) as { scene: string | null }[])
    .map((r) => r.scene ?? "")
    .filter(Boolean)
    .slice(0, 8);
  return (await photoBriefFor({
    headline: a.headline,
    body: a.scriptText,
    city: a.city,
    state: a.state,
    kind: "thumbnail",
    recentScenes,
  })) || "";
}

/**
 * This video's picture in each of the six moods (2026-12-10, the owner: the
 * Mood choices should show pictures "from what the user's video script or
 * description" is, not samples). One scene, written once from the script or
 * typed by the agent, drawn six ways. Picking one in the editor uses that
 * very picture as the background, so nothing is made twice.
 *
 * Kept on the project per description and layout side: reopening the editor
 * shows the same six without paying again.
 */
export async function thumbnailMoodPictures(opts: {
  userId: string;
  projectId?: string;
  /** Typed by the agent; empty = written from the script. */
  scene?: string;
  topic?: string;
  layout?: ThumbLayout;
  /** Make new ones even if this description has some already. */
  fresh?: boolean;
}): Promise<{ scene: string; suggested: ThumbMood | null; pictures: Partial<Record<ThumbMood, string>> }> {
  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("location_city, location_state, brand_colors")
    .eq("id", opts.userId)
    .single();
  const p = profile as { location_city: string | null; location_state: string | null; brand_colors: string[] | null } | null;
  const ctx = await loadThumbProject(admin, opts.userId, opts.projectId);
  const typed = (opts.scene || "").trim();
  const clearSide = CLEAR_SIDE[opts.layout ?? "classic"];
  // The time of year is in the key, so December's pictures are not kept into spring.
  const seasonKey = pictureSeason(ctx.projState || p?.location_state || undefined);
  const key = createHash("sha1").update(`${typed}|${clearSide}|${seasonKey}`).digest("hex");

  type Saved = { key: string; scene: string; suggested: ThumbMood | null; pictures: Partial<Record<ThumbMood, string>> };
  const saved = ctx.projectSeoData?.thumbnail_mood_pictures as Saved | undefined;
  if (!opts.fresh && saved?.key === key && saved.pictures && Object.keys(saved.pictures).length) {
    return { scene: saved.scene, suggested: saved.suggested, pictures: saved.pictures };
  }

  const noMarket = ctx.projectSeoData?.thumbnail_no_market === true;
  const city = noMarket ? undefined : ctx.projCity || p?.location_city || undefined;
  const state = noMarket ? undefined : ctx.projState || p?.location_state || undefined;
  const headline = (opts.topic || ctx.projectTitle || "").trim();
  if (!headline && !typed && !ctx.scriptText) throw new Error("Select a project or describe the picture first");

  const scene = await briefScene(admin, {
    userId: opts.userId, projectId: opts.projectId, typed, headline, scriptText: ctx.scriptText, city, state,
  });
  const recent = await recentLooks(admin, opts.userId, opts.projectId);
  const suggested = typed ? null : pickMood([headline, ctx.scriptText].join(" "), recent.moods);

  // @ts-ignore -- types unresolvable in some tsconfig setups, runtime import is fine
  const sharp = (await import("sharp")).default;
  const stamp = Date.now();
  const made = await Promise.all(THUMB_MOODS.map(async (m) => {
    const ask = () => generateThumbnailBackground({
      topic: headline || typed,
      scene: scene || undefined,
      city,
      state,
      brandColors: p?.brand_colors ?? [],
      moodPrompt: m.prompt,
      typed: !!typed,
      clearSide,
    }).catch(() => null);
    // A second try: in testing one in twelve came back empty.
    const img = (await ask()) ?? (await ask());
    if (!img) return null;
    const png = await sharp(img).resize(W, H, { fit: "cover" }).png().toBuffer();
    const path = `thumbnails/${opts.userId}/mood_${m.id}_${stamp}.png`;
    const { error } = await admin.storage.from("assets").upload(path, png, { contentType: "image/png", upsert: false });
    return error ? null : ([m.id, admin.storage.from("assets").getPublicUrl(path).data.publicUrl] as const);
  }));
  const pictures: Partial<Record<ThumbMood, string>> = Object.fromEntries(made.filter((x): x is readonly [ThumbMood, string] => !!x));
  if (!Object.keys(pictures).length) throw new Error("Couldn't make the pictures this time. Try again in a minute.");

  if (opts.projectId) {
    // Read again: the pictures took a while, and the project may have moved on.
    const { data: now } = await admin.from("projects").select("seo_data").eq("id", opts.projectId).single();
    const seo = ((now as { seo_data: Record<string, unknown> | null } | null)?.seo_data) ?? {};
    await admin.from("projects")
      .update({ seo_data: { ...seo, thumbnail_mood_pictures: { key, scene, suggested, pictures } satisfies Saved } })
      .eq("id", opts.projectId)
      .eq("user_id", opts.userId);
  }
  console.log(`[thumbnail] mood pictures: ${Object.keys(pictures).length}/6${typed ? " (typed scene)" : ""}`);
  return { scene, suggested, pictures };
}

// ─────────────────────────── Layouts (2026-12-10) ───────────────────────────
// The owner: thumbnails "always seem to look the same". Six layouts from her
// mockup (docs/mockups/thumbnail-layouts-mockup.html), six moods for the picture.

/** Which part of the picture the layout covers, so the AI keeps it simple. */
const CLEAR_SIDE: Record<ThumbLayout, "left" | "right" | "bottom" | "none"> = {
  classic: "right",
  mirror: "left",
  panel: "left",
  bar: "bottom",
  number: "right",
  nophoto: "left",
};

/** The layouts and moods of this agent's last few thumbnails, newest first. */
async function recentLooks(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  projectId?: string,
): Promise<{ layouts: ThumbLayout[]; moods: ThumbMood[] }> {
  try {
    let q = admin
      .from("projects")
      .select("id, layout:seo_data->>thumbnail_layout, mood:seo_data->>thumbnail_mood")
      .eq("user_id", userId)
      .not("seo_data->>thumbnail_layout", "is", null)
      .order("updated_at", { ascending: false })
      .limit(3);
    if (projectId) q = q.neq("id", projectId);
    const { data } = await q;
    const rows = (data ?? []) as { layout: string | null; mood: string | null }[];
    return {
      layouts: rows.map((r) => r.layout).filter(isThumbLayout),
      moods: rows.map((r) => r.mood).filter(isThumbMood),
    };
  } catch {
    return { layouts: [], moods: [] };
  }
}

const pickOne = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];

/**
 * Auto: never the same as the last 2. Big number when the words have a number
 * and it was not just used. No photo is never picked for them: it is a choice.
 */
function pickLayout(headline: string, recent: ThumbLayout[]): ThumbLayout {
  const last2 = recent.slice(0, 2);
  if (headlineNumber(headline) && !last2.includes("number")) return "number";
  const pool = (["classic", "mirror", "panel", "bar"] as ThumbLayout[]).filter((l) => !last2.includes(l));
  return pickOne(pool.length ? pool : ["classic", "mirror", "panel", "bar"]);
}

const MOOD_WORDS: Record<ThumbMood, RegExp> = {
  desk: /\b(rates?|mortgage|interest|inventory|prices?|tax(es)?|loan|credit|data|report|budget|afford\w*|market update|numbers?)\b/gi,
  aerial: /\b(town|neighbou?rhoods?|community|area|county|downtown|suburbs?|moving to|living in|best places|main street)\b/gi,
  dusk: /\b(holidays?|christmas|evening|night|lights|halloween|new year|dusk|sunset)\b/gi,
  cozy: /\b(kitchen|cozy|winter|staging|decor|living room|family|home tour|inside|fireplace)\b/gi,
  closeup: /\b(keys?|closing|offers?|inspection|contract|appraisal|lockbox|deal|negotiat\w*|paperwork)\b/gi,
  daylight: /\b(listing|curb appeal|spring|summer|open house|just listed|sold|yard|exterior|backyard|pool)\b/gi,
};

/** Auto mood: the one the script talks about most; with nothing to go on, one not used lately. */
function pickMood(text: string, recent: ThumbMood[]): ThumbMood {
  let best: ThumbMood[] = [];
  let top = 0;
  for (const [mood, re] of Object.entries(MOOD_WORDS) as [ThumbMood, RegExp][]) {
    const n = (text.match(re) ?? []).length;
    if (n > top) { top = n; best = [mood]; } else if (n === top && n > 0) best.push(mood);
  }
  if (best.length) return pickOne(best);
  const pool = THUMB_MOODS.map((m) => m.id).filter((m) => !recent.slice(0, 2).includes(m));
  return pickOne(pool.length ? pool : THUMB_MOODS.map((m) => m.id));
}

function badgeAt(text: string, x: number, y: number, size: number, font: ThumbFont, fill: string, maxW: number, fromRight = false): string {
  if (!text) return "";
  let s = size;
  while (s > 24 && textWidth(text, s, font) + 58 > maxW) s -= 4;
  const w = textWidth(text, s, font) + 58;
  const h = Math.round(s * 1.7);
  const left = fromRight ? x - w : x;
  const d = textPathData(text, left + 28, y + Math.round(h * 0.72), s, font);
  return `<rect x="${left}" y="${y}" rx="14" width="${w}" height="${h}" fill="${fill}"/><path d="${d}" fill="${readableOn(fill)}"/>`;
}

const sideScrim = (photoLeft: boolean, strength = 0.45) => `
  <defs>
    <linearGradient id="scrim" x1="${photoLeft ? "100%" : "0%"}" y1="0%" x2="${photoLeft ? "0%" : "100%"}" y2="0%">
      <stop offset="0%" stop-color="#000000" stop-opacity="${strength}"/>
      <stop offset="55%" stop-color="#000000" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#scrim)"/>`;

/**
 * Everything drawn over the picture for one layout: an SVG the size of the
 * thumbnail, and the person sized and placed. Exported for the sample check.
 */
export async function drawLayout(a: {
  layout: ThumbLayout;
  headline: string;
  market: string;
  style: ThumbStyle;
  brandColors: string[];
  person: Buffer | null;
}): Promise<{ svg: string; person: { input: Buffer; left: number; top: number } | null }> {
  // @ts-ignore -- types unresolvable in some tsconfig setups, runtime import is fine
  const sharp = (await import("sharp")).default;
  const { style, market } = a;
  const start = Math.round(300 * style.size);
  const sized = async (maxW: number, maxH: number) => {
    if (!a.person) return null;
    const input = await sharp(a.person).rotate().resize({ width: maxW, height: maxH, fit: "inside" }).png().toBuffer();
    const m = await sharp(input).metadata();
    return { input, w: m.width || maxW, h: m.height || maxH };
  };
  const wrap = (body: string) => `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
  const layout = a.layout === "number" && !headlineNumber(a.headline) ? "classic" : a.layout;

  if (layout === "panel") {
    // A block of the agent's brand colour down the left half, the words on it,
    // the person standing on its edge.
    const panel = a.brandColors.find((c) => /^#[0-9a-fA-F]{6}$/.test(c)) ?? "#0f3d4c";
    const onPanel = readableOn(panel);
    const panelStyle: ThumbStyle = {
      ...style,
      textStyle: style.textStyle === "outline" ? "plain" : style.textStyle,
      color: style.color ?? (onPanel === "#ffffff" ? null : "#10132b"),
    };
    const { lines, fontSize } = bestHeadlineLayout(a.headline, 440, 430, style.font, start);
    const lh = Math.round(fontSize * 1.05);
    const top = Math.round((H - 120 - lines.length * lh) / 2 + fontSize * 0.8);
    const words = headlineSvg(lines, fontSize, lh, (_u, i) => ({ x: 56, y: top + i * lh }), panelStyle);
    const ph = await sized(460, 660);
    return {
      svg: wrap(`<rect x="0" y="0" width="${W / 2}" height="${H}" fill="${panel}"/>${words}${badgeAt(market, 56, H - 112, 44, style.font, "#ffe600", 440)}`),
      person: ph ? { input: ph.input, left: 512, top: H - ph.h } : null,
    };
  }

  if (layout === "bar") {
    // A dark band along the bottom with the words on blocks; the market at top left.
    const barStyle: ThumbStyle = { ...style, textStyle: "box" };
    const { lines, fontSize } = bestHeadlineLayout(a.headline, 680, 200, style.font, Math.min(start, 150));
    const lh = Math.round(fontSize * 1.12);
    const words = headlineSvg(lines, fontSize, lh, (_u, i) => ({ x: 64, y: H - 52 - (lines.length - 1 - i) * lh }), barStyle);
    const bandTop = Math.round(H - lines.length * lh - 100);
    const ph = await sized(460, 634);
    return {
      svg: wrap(`
  <defs><linearGradient id="band" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0%" stop-color="#000000" stop-opacity="0"/><stop offset="35%" stop-color="#000000" stop-opacity="0.45"/><stop offset="100%" stop-color="#000000" stop-opacity="0.8"/>
  </linearGradient></defs>
  <rect x="0" y="${bandTop}" width="${W}" height="${H - bandTop}" fill="url(#band)"/>
  ${words}${badgeAt(market, 50, 44, 40, style.font, "#ffe600", 600)}`),
      person: ph ? { input: ph.input, left: W - ph.w - 30, top: H - ph.h } : null,
    };
  }

  if (layout === "number") {
    // The figure huge, the rest of the words small under it.
    const num = headlineNumber(a.headline)!;
    const rest = a.headline.replace(num, " ").replace(/\s+/g, " ").trim();
    let numSize = Math.round(330 * style.size);
    while (numSize > 120 && textWidth(num, numSize, style.font) > 700) numSize -= 10;
    const numTop = 70 + Math.round(numSize * 0.8);
    const numSvg = headlineSvg([num], numSize, numSize, () => ({ x: 60, y: numTop }), { ...style, color: style.color ?? "#ffe600" });
    let restSvg = "";
    if (rest) {
      const r = bestHeadlineLayout(rest, 680, 200, style.font, 130);
      const rlh = Math.round(r.fontSize * 1.05);
      const rTop = numTop + 40 + Math.round(r.fontSize * 0.8);
      restSvg = headlineSvg(r.lines, r.fontSize, rlh, (_u, i) => ({ x: 64, y: rTop + i * rlh }), { ...style, color: "#ffffff" });
    }
    const ph = await sized(480, 640);
    return {
      svg: wrap(`${sideScrim(false, 0.5)}${numSvg}${restSvg}`),
      person: ph ? { input: ph.input, left: W - ph.w - 40, top: H - ph.h } : null,
    };
  }

  if (layout === "nophoto") {
    // No person: the words get the room, the market under them.
    const { lines, fontSize } = bestHeadlineLayout(a.headline, 1000, 440, style.font, start);
    const lh = Math.round(fontSize * 1.08);
    const top = Math.round((H - 130 - lines.length * lh) / 2 + fontSize * 0.8);
    const words = headlineSvg(lines, fontSize, lh, (_u, i) => ({ x: 60, y: top + i * lh }), style);
    return {
      svg: wrap(`${sideScrim(false, 0.55)}${words}${badgeAt(market, 60, H - 120, 48, style.font, "#ffffff", 900)}`),
      person: null,
    };
  }

  // Classic (words left, person right) and Mirror (the other way round).
  const photoLeft = layout === "mirror";
  const { lines, fontSize } = bestHeadlineLayout(a.headline, 700, 460, style.font, start);
  const lh = Math.round(fontSize * 1.05);
  const textStartY = Math.round(H / 2 - (lines.length * lh) / 2 + fontSize * 0.8);
  const words = headlineSvg(
    lines,
    fontSize,
    lh,
    (upper, i) => ({ x: photoLeft ? W - 60 - textWidth(upper, fontSize, style.font) : 60, y: textStartY + i * lh }),
    style,
  );
  const badge = photoLeft
    ? badgeAt(market, W - 60, H - 122, 52, style.font, "#ffffff", 620, true)
    : badgeAt(market, 60, H - 122, 52, style.font, "#ffe600", 620);
  const ph = await sized(480, 640);
  return {
    svg: wrap(`${sideScrim(photoLeft)}${words}${badge}`),
    person: ph ? { input: ph.input, left: photoLeft ? 40 : W - ph.w - 40, top: H - ph.h } : null,
  };
}


/**
 * The person with the background removed, made once per photo and kept in
 * storage (the remove.bg free tier allows 50 a month, so each photo is cut out
 * once, ever). Used by the thumbnail renderer and, since 2026-10-27, by the
 * editor's preview so it shows the cut-out the thumbnail will use. Without a
 * remove.bg key, or if it fails, the photo as it is.
 */
export async function personCutout(
  admin: ReturnType<typeof createAdminClient>,
  photoSrc: string,
): Promise<{ buffer: Buffer; url: string | null; cut: boolean } | null> {
  const cutoutKey = `thumbnails/cutouts/${createHash("sha1").update(photoSrc).digest("hex")}.png`;
  const publicUrl = () => admin.storage.from("assets").getPublicUrl(cutoutKey).data.publicUrl;
  // Always looked up now (2026-12-10): the cut-out is Nano Banana 3's, no key needed.
  const { data: cached } = await admin.storage.from("assets").download(cutoutKey);
  if (cached) return { buffer: Buffer.from(await cached.arrayBuffer()), url: publicUrl(), cut: true };
  const res = await fetch(photoSrc);
  if (!res.ok) return null;
  const original = Buffer.from(await res.arrayBuffer());
  const cutout = await removeImageBackground(original);
  if (!cutout) return { buffer: original, url: null, cut: false };
  let trimmed = cutout;
  const sharp = (await import("sharp")).default;
  // Trim the transparent padding so the subject sizes and anchors consistently.
  try { trimmed = await sharp(cutout).trim().png().toBuffer(); } catch { /* keep it untrimmed */ }
  await admin.storage.from("assets").upload(cutoutKey, trimmed, { contentType: "image/png", upsert: true });
  return { buffer: trimmed, url: publicUrl(), cut: true };
}
