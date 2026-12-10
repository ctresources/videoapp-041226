/**
 * How the words on a thumbnail are set (2026-10-25): the font, size, colour and
 * style chosen in the Publish step's thumbnail editor.
 *
 * Plain data, so the editor in the browser and the renderer on the server share
 * one definition without the renderer's server-only imports.
 */

export type ThumbFont = "anton" | "archivo" | "montserrat";
export type ThumbTextStyle = "outline" | "plain" | "box";

export interface ThumbStyle {
  font: ThumbFont;
  /** Multiplier on the size the words would otherwise get. 0.7 to 1.3. */
  size: number;
  /** Hex colour for the words, or the box in box style. null = the house look. */
  color: string | null;
  textStyle: ThumbTextStyle;
}

export const THUMB_FONTS: { id: ThumbFont; label: string }[] = [
  { id: "anton", label: "Condensed" },
  { id: "archivo", label: "Heavy" },
  { id: "montserrat", label: "Clean" },
];

export const THUMB_TEXT_STYLES: { id: ThumbTextStyle; label: string }[] = [
  { id: "outline", label: "Outline" },
  { id: "plain", label: "Plain" },
  { id: "box", label: "Box" },
];

/** Quick picks. The colour input beside them takes any colour. */
export const THUMB_COLOURS = ["#ffffff", "#ffe600", "#10132b", "#ef4444", "#22c55e", "#3b82f6"];

/**
 * Where things sit on the thumbnail (2026-12-10, the owner's mockup
 * docs/mockups/thumbnail-layouts-mockup.html). "auto" = never the same as the
 * agent's last 2.
 */
export type ThumbLayout = "classic" | "mirror" | "panel" | "bar" | "number" | "nophoto";
export const THUMB_LAYOUTS: { id: ThumbLayout; label: string }[] = [
  { id: "classic", label: "Classic" },
  { id: "mirror", label: "Mirror" },
  { id: "panel", label: "Brand panel" },
  { id: "bar", label: "Bottom bar" },
  { id: "number", label: "Big number" },
  { id: "nophoto", label: "No photo" },
];

/** The light and angle of the picture. "auto" = picked from the script. */
export type ThumbMood = "daylight" | "dusk" | "cozy" | "closeup" | "aerial" | "desk";
export const THUMB_MOODS: { id: ThumbMood; label: string; prompt: string }[] = [
  { id: "daylight", label: "Daylight", prompt: "crisp bright daylight, a deep blue sky if outdoors, punchy natural colour." },
  { id: "dusk", label: "Dusk", prompt: "blue hour at dusk, windows and lamps glowing warm amber, moody and cinematic but clearly lit." },
  { id: "cozy", label: "Cozy indoor", prompt: "shot INDOORS in a warm, cozy home interior (a kitchen, living room or entry) with the subject brought inside as objects on a table or counter, soft window light, shallow depth of field, inviting." },
  { id: "closeup", label: "Close-up", prompt: "an extreme close-up of one small object that stands for the subject, shallow depth of field, rich colour, dramatic side light." },
  { id: "aerial", label: "Aerial", prompt: "a high drone view over the town or neighbourhood, warm golden light, rich colour." },
  { id: "desk", label: "Desk", prompt: "shot INDOORS on a clean modern desk in an office, the subject shown as things on the desk (a small house model, keys, a coffee cup, papers), cool blue and white tones, any screens or papers completely out of focus." },
];

export const isThumbLayout = (v: unknown): v is ThumbLayout => THUMB_LAYOUTS.some((l) => l.id === v);
export const isThumbMood = (v: unknown): v is ThumbMood => THUMB_MOODS.some((m) => m.id === v);

/** The first number in the words, like "6.2%" or "$450K", for the Big number layout. */
export function headlineNumber(text: string): string | null {
  const m = text.match(/\$?\d[\d,.]*\s?(%|K|M|k|m)?/);
  return m ? m[0].replace(/\s/g, "").toUpperCase() : null;
}

/** The look every thumbnail had before this existed. */
export const DEFAULT_THUMB_STYLE: ThumbStyle = { font: "anton", size: 1, color: null, textStyle: "outline" };

/** Whatever came in, made safe to use. Unknown values take the default. */
export function cleanThumbStyle(input: unknown): ThumbStyle {
  const s = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const font = THUMB_FONTS.some((f) => f.id === s.font) ? (s.font as ThumbFont) : DEFAULT_THUMB_STYLE.font;
  const textStyle = THUMB_TEXT_STYLES.some((t) => t.id === s.textStyle)
    ? (s.textStyle as ThumbTextStyle)
    : DEFAULT_THUMB_STYLE.textStyle;
  const size = typeof s.size === "number" && Number.isFinite(s.size)
    ? Math.min(1.3, Math.max(0.7, s.size))
    : DEFAULT_THUMB_STYLE.size;
  const color = typeof s.color === "string" && /^#[0-9a-fA-F]{6}$/.test(s.color) ? s.color : null;
  return { font, size, color, textStyle };
}
