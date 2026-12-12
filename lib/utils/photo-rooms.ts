/**
 * What room each photo shows, and which rooms a piece of script names.
 *
 * Moved out of app/api/photos/match-to-script on 2026-12-12 so Cinematic AI
 * Avatar matches its scenes to photos with the very same labeller (the
 * owner's rule: existing logic reused, never copied).
 *
 * The vocabulary is closed deliberately: the labeller can only answer with one
 * of these, and the script is only scanned for these, so the two halves cannot
 * drift apart. The synonyms are what an agent actually writes — "primary
 * suite", "great room" — rather than what a model might label a photograph.
 */
import OpenAI from "openai";

export const ROOMS: { key: string; words: string[] }[] = [
  { key: "exterior", words: ["exterior", "curb appeal", "front of the home", "front door", "facade", "driveway", "welcome to"] },
  { key: "living", words: ["living room", "great room", "family room", "sitting room", "fireplace"] },
  { key: "kitchen", words: ["kitchen", "countertop", "island", "cabinetry", "appliances", "backsplash"] },
  { key: "dining", words: ["dining room", "dining area", "breakfast nook", "eat-in"] },
  { key: "primary_bedroom", words: ["primary bedroom", "primary suite", "master bedroom", "master suite", "owner's suite"] },
  { key: "bedroom", words: ["bedroom", "guest room", "nursery"] },
  { key: "bathroom", words: ["bathroom", "bath", "shower", "vanity", "powder room", "en suite", "ensuite"] },
  { key: "basement", words: ["basement", "lower level", "rec room", "recreation room"] },
  { key: "office", words: ["office", "study", "den", "workspace"] },
  { key: "laundry", words: ["laundry", "mudroom", "utility room"] },
  { key: "garage", words: ["garage", "carport"] },
  { key: "yard", words: ["yard", "garden", "patio", "deck", "porch", "outdoor", "landscap", "backyard"] },
  { key: "pool", words: ["pool", "hot tub", "spa"] },
  { key: "view", words: ["view", "overlook", "vista", "waterfront"] },
  { key: "community", words: ["community", "clubhouse", "neighborhood", "amenities", "playground", "trail"] },
];

export const ROOM_KEYS = ROOMS.map((r) => r.key);

/** The order the text first mentions each room. Rooms it never names are absent. */
export function scriptRoomOrder(script: string): string[] {
  const hay = script.toLowerCase();
  const firstAt = new Map<string, number>();
  for (const { key, words } of ROOMS) {
    let earliest = Infinity;
    for (const w of words) {
      const at = hay.indexOf(w.toLowerCase());
      if (at >= 0 && at < earliest) earliest = at;
    }
    if (earliest !== Infinity) firstAt.set(key, earliest);
  }
  // "primary bedroom" also contains "bedroom", so the generic match lands at
  // the same place as the specific one. Sorting by position keeps them in the
  // order they were written.
  return Array.from(firstAt.entries()).sort((a, b) => a[1] - b[1]).map(([key]) => key);
}

/**
 * One vision call labels every photo with a room ("" where it can't tell).
 * Throws without OPENAI_API_KEY or on any failure, so the caller can say so.
 */
export async function labelPhotoRooms(urls: string[]): Promise<string[]> {
  if (!process.env.OPENAI_API_KEY) throw new Error("no_openai_key");
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  // One call with every image rather than one per photo: same answer, a
  // twelfth of the round trips, and it cannot half-succeed.
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 300,
    messages: [
      {
        role: "system",
        content:
          `Label each real-estate photo with exactly one room from this list: ${ROOM_KEYS.join(", ")}. ` +
          `Reply with ONLY a JSON array of strings, one per photo, in the order given. No prose.`,
      },
      {
        role: "user",
        content: [
          { type: "text", text: `Label these ${urls.length} photos in order.` },
          // "low" detail is enough to tell a kitchen from a bedroom and is
          // markedly cheaper than analysing each at full resolution.
          ...urls.map((url) => ({ type: "image_url" as const, image_url: { url, detail: "low" as const } })),
        ],
      },
    ],
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const json = raw.replace(/^```(?:json)?|```$/g, "").trim();
  const parsed = JSON.parse(json) as unknown;
  if (!Array.isArray(parsed)) throw new Error("not an array");
  return urls.map((_, i) => {
    const v = typeof parsed[i] === "string" ? (parsed[i] as string).toLowerCase().trim() : "";
    return ROOM_KEYS.includes(v) ? v : "";
  });
}
