import sharp from "sharp";
import { countGemini, geminiJson, geminiKey, type GeminiPart } from "@/lib/api/gemini";

/**
 * Sorts an imported listing's photos (2026-11-15, the owner's approved plan,
 * docs/mockups/gemini-five-mockup.html #1).
 *
 * Gemini looks at every photo once, small, and labels it. The app then drops
 * the junk (headshots, logos, lender ads, "coming soon" cards, blurry shots,
 * near-duplicates) and puts the rest in tour order with the best front of the
 * home first. Null when it can't, and the photos stay as they came.
 */

const ORDER = [
  "front", "exterior", "entry", "living", "kitchen", "dining", "family", "bedroom", "bath",
  "office", "laundry", "basement", "garage", "yard", "deck", "pool", "view", "community", "neighborhood", "floorplan", "other",
];

interface Label { n: number; label: string; quality?: number; junk?: boolean; why?: string }

async function smallPart(url: string, size = 512): Promise<GeminiPart | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const small = await sharp(buf).rotate().resize(size, size, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer();
    return { inlineData: { mimeType: "image/jpeg", data: small.toString("base64") } };
  } catch {
    return null;
  }
}

export interface PhotoSort { urls: string[]; removed: { url: string; why: string }[]; original: string[] }

export async function sortListingPhotos(urls: string[]): Promise<PhotoSort | null> {
  if (!geminiKey() || urls.length < 2) return null;
  const list = urls.slice(0, 30);
  const parts = await Promise.all(list.map(smallPart));
  const seen = list.map((u, i) => ({ u, i, part: parts[i] })).filter((x) => x.part);
  if (seen.length < 2) return null;

  const content: GeminiPart[] = [];
  seen.forEach((x, k) => {
    content.push({ text: `Photo ${k + 1}:` });
    content.push(x.part as GeminiPart);
  });
  content.push({
    text: `These are the photos from one real estate listing. Label every photo.

label: one of ${ORDER.join(", ")}.
quality: 1 to 5, how good it would look in a video of this home (sharp, bright, well framed = 5).
junk: true only for photos that are not of this property or are useless in a video: a person or agent headshot, a company or brokerage logo, a lender or mortgage ad, a "coming soon" or text card, a map, a very blurry shot, or a near-duplicate of an earlier photo. Floor plans are not junk.
why: for junk only, 1 to 4 words ("agent headshot", "logo", "duplicate").

Also pick best_front: the photo number of the best front-of-home exterior shot, or 0 if there is none.

Return ONLY JSON: {"photos":[{"n":1,"label":"front","quality":4,"junk":false,"why":""}],"best_front":1}`,
  });

  const out = await geminiJson<{ photos?: Label[]; best_front?: number }>({
    parts: content, temperature: 0.1, timeoutMs: 30_000, label: "photo-sort",
  });
  if (!out?.photos?.length) return null;
  void countGemini("photo_sorts");

  const byN = new Map(out.photos.map((p) => [p.n, p]));
  const rows = seen.map((x, k) => {
    const l = byN.get(k + 1);
    return { url: x.u, i: x.i, label: ORDER.includes(l?.label ?? "") ? (l?.label as string) : "other", quality: Number(l?.quality) || 3, junk: !!l?.junk, why: (l?.why || "not the home").slice(0, 40), front: out.best_front === k + 1 };
  });

  // A model that calls most of a gallery junk is more likely wrong than the
  // gallery: keep everything and only reorder.
  const junk = rows.filter((r) => r.junk);
  const dropJunk = junk.length <= Math.floor(rows.length / 2);
  const kept = rows.filter((r) => !(dropJunk && r.junk));

  kept.sort((a, b) => {
    if (a.front !== b.front) return a.front ? -1 : 1;
    const oa = ORDER.indexOf(a.label), ob = ORDER.indexOf(b.label);
    if (oa !== ob) return oa - ob;
    if (a.quality !== b.quality) return b.quality - a.quality;
    return a.i - b.i;
  });

  // Photos that couldn't be looked at keep their place at the end, and so do
  // any beyond the first 30.
  const unseen = list.filter((_, i) => !parts[i]);
  return {
    urls: [...kept.map((r) => r.url), ...unseen, ...urls.slice(30)],
    removed: dropJunk ? junk.map((r) => ({ url: r.url, why: r.why })) : [],
    original: urls,
  };
}

/**
 * Which listing photo goes under which spoken sentence (2026-12-15, the
 * owner's ask). A listing video's photos used to play in gallery order, each
 * for an equal share, so "a fireplace in the family room" played over the
 * front of the house. Gemini looks at the photos and reads the sentences and
 * picks one photo per sentence: what it talks about, the front of the home on
 * the opening line, an unused photo when one fits as well.
 *
 * "Each photo once before any repeats" was a rule until 2026-12-16: with more
 * photos than sentences it had to put the leftover rooms somewhere, and they
 * landed on the closing lines about trails and the clubhouse.
 *
 * Returns a 0-based photo index per sentence, or null when it can't, and the
 * caller keeps the even spread.
 */
export async function matchPhotosToSentences(urls: string[], sentences: string[]): Promise<number[] | null> {
  if (!geminiKey() || urls.length < 2 || sentences.length < 2) return null;
  const list = urls.slice(0, 24);
  // Smaller than for sorting: which room it is reads fine at 384, and twenty
  // photos at 512 ran into the 30-second limit (2026-12-16).
  const parts = await Promise.all(list.map((u) => smallPart(u, 384)));
  const seen = list.map((u, i) => ({ i, part: parts[i] })).filter((x) => x.part);
  if (seen.length < 2) return null;
  const content: GeminiPart[] = [];
  seen.forEach((x, k) => {
    content.push({ text: `Photo ${k + 1}:` });
    content.push(x.part as GeminiPart);
  });
  content.push({
    text: `These are the photos of one home for sale. An agent narrates a video tour of it, one sentence at a time, and one photo is shown behind each sentence:
${sentences.map((s, k) => `Sentence ${k + 1}: ${s.replace(/\s+/g, " ").trim().slice(0, 300)}`).join("\n")}

For every sentence, pick the photo that best shows what that sentence is about (a room, feature or part of the home it names).
Rules, in order of importance:
- What the sentence is about comes first. Never put a room or feature behind a sentence about something else: no bedroom behind "walking trails", no dining room behind "the clubhouse".
- Sentence 1 gets the best front-of-home exterior photo, if there is one.
- A sentence about the community, the neighborhood, trails, a clubhouse, nearby shopping or the lifestyle gets an outdoor or community photo of that place if there is one, otherwise the best exterior of the home. Reusing such a photo is fine.
- Prefer a photo not used yet when it fits the sentence equally well. Not every photo has to be used.
- A sentence that names nothing visible (the price, a call to action, the agent's phone number) gets a good exterior or main-room photo, keeping a natural tour order.
- Never put the same photo on two sentences in a row.
Return ONLY JSON: {"picks":[{"sentence":1,"photo":3}]}`,
  });
  const out = await geminiJson<{ picks?: { sentence?: number; photo?: number }[] }>({
    parts: content, temperature: 0.1, timeoutMs: 75_000, label: "photo-match", thinking: "low",
  });
  if (!out?.picks?.length) return null;
  void countGemini("photo_matches");
  const bySentence = new Map(out.picks.map((p) => [Number(p.sentence), Number(p.photo)]));
  const picks: number[] = [];
  for (let k = 0; k < sentences.length; k++) {
    const n = bySentence.get(k + 1);
    // A missing or out-of-range pick means the answer can't be trusted whole.
    if (!n || n < 1 || n > seen.length) return null;
    picks.push(seen[n - 1].i);
  }
  return picks;
}

/**
 * What each listing photo shows, in the agent's order (2026-12-16, the
 * owner's idea): "write the script after the photos are in order, to match
 * the photos". The script writer reads these and walks the tour photo by
 * photo, instead of the photos being matched to a script afterwards.
 *
 * One short line per photo: the room or view and what a buyer would notice.
 * Null when it can't look, and the script is written the old way.
 */
export async function describeListingPhotos(urls: string[]): Promise<string[] | null> {
  if (!geminiKey() || urls.length < 2) return null;
  const list = urls.slice(0, 24);
  const parts = await Promise.all(list.map((u) => smallPart(u, 384)));
  if (parts.filter(Boolean).length < 2) return null;
  const content: GeminiPart[] = [];
  list.forEach((_, i) => {
    if (!parts[i]) return;
    content.push({ text: `Photo ${i + 1}:` });
    content.push(parts[i] as GeminiPart);
  });
  content.push({
    text: `These are the photos of one home for sale, in the order the agent wants them shown in a video tour.
For each photo write one short line (at most 12 words): the room or view, and the details a buyer would notice (for example "kitchen with granite island, dark cabinets and stainless fridge", "front of the home at dusk with two-car garage", "floor plan drawing", "paved walking trail through woods").
Describe only what is visible. Do not guess what is not in the photo.
Return ONLY JSON: {"photos":[{"photo":1,"shows":"..."}]}`,
  });
  const out = await geminiJson<{ photos?: { photo?: number; shows?: string }[] }>({
    parts: content, temperature: 0.1, timeoutMs: 45_000, label: "photo-describe", thinking: "low",
  });
  if (!out?.photos?.length) return null;
  void countGemini("photo_descriptions");
  const byPhoto = new Map(out.photos.map((p) => [Number(p.photo), String(p.shows ?? "").trim().slice(0, 120)]));
  // A photo it couldn't see keeps its place with no description, so the
  // numbers still line up with the agent's order.
  const lines = list.map((_, i) => byPhoto.get(i + 1) || "");
  return lines.filter(Boolean).length >= 2 ? lines : null;
}

/**
 * Screens the pictures pulled off an article or other web page (2026-12-08,
 * the owner's ask).
 *
 * A page about the agent carried other agents' video thumbnails and press
 * tiles; they went into an Avatar video as b-roll, one with a stranger's face
 * full screen. Only pictures of places, homes and scenes are kept: anything
 * where a person is the subject, a thumbnail or graphic with words on it, a
 * logo, badge, ad or screenshot is dropped.
 *
 * Unlike a listing, an article can be mostly junk, so there is no "keep all if
 * half is junk" rule here. Pictures that couldn't be looked at are dropped too:
 * an unseen picture is exactly the one that could be a stranger. Null when
 * the check can't run, and the caller keeps what it had.
 */
export async function screenPagePhotos(urls: string[]): Promise<PhotoSort | null> {
  if (!geminiKey() || urls.length === 0) return null;
  const list = urls.slice(0, 20);
  const parts = await Promise.all(list.map(smallPart));
  const seen = list.map((u, i) => ({ u, part: parts[i] })).filter((x) => x.part);
  if (seen.length === 0) return null;

  const content: GeminiPart[] = [];
  seen.forEach((x, k) => {
    content.push({ text: `Picture ${k + 1}:` });
    content.push(x.part as GeminiPart);
  });
  content.push({
    text: `These pictures came from one web page. They may be shown behind a real estate agent's video, so only real photographs of places belong there.

keep: true for a real photograph of a home, room, building, street, town, park, business, landscape or event, where any people are small or in the background.
keep: false for anything else:
- a person is the main subject (a portrait, headshot, a face filling much of the frame, a speaker on stage)
- a video thumbnail, magazine cover, poster, flyer or graphic with large words on it
- a logo, badge, seal, icon, press or "as seen on" tile, or an ad
- a screenshot, chart, map or text card
why: for keep false only, 1 to 4 words ("person", "thumbnail", "logo").

Return ONLY JSON: {"pictures":[{"n":1,"keep":true,"why":""}]}`,
  });

  const out = await geminiJson<{ pictures?: { n: number; keep?: boolean; why?: string }[] }>({
    parts: content, temperature: 0.1, timeoutMs: 25_000, label: "page-photo-screen",
  });
  if (!out?.pictures?.length) return null;
  void countGemini("photo_sorts");

  const byN = new Map(out.pictures.map((p) => [p.n, p]));
  const kept: string[] = [];
  const removed: { url: string; why: string }[] = [];
  seen.forEach((x, k) => {
    const p = byN.get(k + 1);
    if (p?.keep === true) kept.push(x.u);
    else removed.push({ url: x.u, why: (p?.why || "not a place").slice(0, 40) });
  });
  return { urls: kept, removed, original: urls };
}
