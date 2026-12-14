import { chatJson } from "@/lib/api/perplexity-chat";
import { openaiChatJson } from "@/lib/api/openai-chat";
import { sceneContext } from "@/lib/video/scene-context";
import { geminiImage, NANO_BANANA_3 } from "@/lib/api/gemini";
import { pictureSeason } from "@/lib/utils/picture-season";
import sharp from "sharp";

/**
 * Scenes for a reel that has no photos: the pictures are made from the script.
 *
 * The Cinematic reel moves a photograph the agent supplied. This makes the
 * picture itself, a few seconds at a time, from a description of what should
 * be on screen while each part of the narration is spoken. Same model, in its
 * text-to-video mode.
 *
 * What a first test of six clips found (2026-10-08), and what each became:
 *
 * - Asked for "an ordinary suburban house", it drew a British one: a
 *   semi-detached, pebble-dashed, with a letterbox in the door. So every scene
 *   is told outright that it is in the United States, in words about the
 *   building, because "suburban" is not a country.
 * - Six sent at once: three refused and one hung for six minutes. Two at a
 *   time, all four came back. So a few at a time, a deadline on each, and a
 *   second try, as the Cinematic clips already do.
 * - A reference image of a logo was refused three times running. Nothing here
 *   sends one.
 *
 * Nothing in a scene is checked against a source, because there is no source:
 * it is an invented picture, and is labelled as one (ai-made.ts). What keeps
 * it honest is what it is not allowed to show. No people, because an invented
 * resident in a neighbourhood scene is a statement about who lives there. No
 * lettering, no real place, no particular property.
 */

const API = "https://api.heygen.com";
const MODEL = "heygen-video-1";

/** Fewer than this is not a reel, and is not charged for. */
export const SCENES_MIN = 3;
export const SCENES_MAX = 24;
/**
 * The longest narration a Scenes reel takes. Three minutes, since the reel is
 * built after the reply has gone and no page has to stay open for it.
 */
export const SCENES_MAX_SECONDS = 180;
/** The provider makes clips of 5 to 15 seconds; past 10 a scene starts to wander. */
const CLIP_MIN_SECONDS = 5;
const CLIP_MAX_SECONDS = 10;

const CONCURRENCY = 4;
// 80 s → 120 s on 2026-12-11: clips were taking just over 80 s and every one
// was thrown away. The caller's giveUpAt still bounds the whole run.
const CLIP_TIMEOUT_MS = 120_000;
const POLL_MS = 3_000;

export type SceneAspect = "9:16" | "16:9" | "1:1";

export interface SceneClip {
  /** Signed URL of the MP4. Short-lived: download it straight away. */
  url: string;
  seconds: number;
  width: number;
  height: number;
  /**
   * Only the picture, as a data: URL JPEG, not a moving clip (2026-12-13):
   * shown with a slow pan. The clip is what costs ($0.18 for 5 s on the
   * owner's bill); the picture alone is about $0.03.
   */
  still?: boolean;
}

function apiKey(): string {
  const key = process.env.HEYGEN_API_KEY;
  if (!key) throw new Error("HEYGEN_API_KEY is not set");
  return key;
}

/**
 * What is said of every scene, after the one or two sentences that say what
 * it is of: the limits, which never change.
 *
 * The place, the camera and the light used to be in here too, the same three
 * sentences on every clip, and a three-minute reel came back as one grey and
 * brick house seen from across the street eighteen times in twenty-one (the
 * owner, 2026-10-10: "not enough variety, same background"). Every clip was
 * told what a house looks like, so every clip had that house in it, through a
 * window if it was indoors. Those three are chosen for each scene now; see
 * placeFor, SHOTS and LIGHTS.
 */
const LOOK = [
  // "Well exposed" since 2026-12-10: sets came back dark and murky, all alike.
  "True-to-life colour, well exposed and clear, never murky or underexposed, no teal-orange grade, no glamour lighting, real textures and materials.",
  "One clear subject, simple uncluttered frame, natural physical motion only.",
  "No people at all: no faces, no hands, no figures, no silhouettes, no reflections of people.",
  "No logos, brand names, printed words, numbers, signs, house numbers, licence plates or badges anywhere in frame.",
  "Not a real, identifiable place or landmark.",
  "Audio: quiet natural room tone or light outdoor ambience only. No speech. No music.",
].join(" ");

/**
 * How a scene is framed. The planner names one for each scene; a scene with
 * none is given one in turn.
 */
const SHOTS = {
  wide: "24mm at T4, a wide shot that takes in the whole space, with a very slow push in.",
  medium: "35mm at T2.8, locked off on a tripod with a very slow push in.",
  close: "85mm at T2, close on the subject so that it fills the frame, the background soft and out of focus, with a very slow slide to one side.",
  detail: "100mm macro at T2.8, a very close view of the one detail, shallow focus, almost still.",
  overhead: "35mm at T2.8, looking straight down from directly above, locked off.",
  low: "28mm at T2.8, from low down near the ground or the surface and looking slightly up, with a slow move forward.",
} as const;
type Shot = keyof typeof SHOTS;
/** The ones that suit any description, for a scene whose planner did not say. */
const SHOTS_IN_TURN: Shot[] = ["medium", "close", "wide", "low"];

/** What a scene is lit by. Named by the planner too. */
const LIGHTS = {
  morning: "Low, warm early-morning sun with long soft shadows.",
  midday: "Bright, clear daylight.",
  overcast: "Soft, even overcast daylight.",
  golden: "Late-afternoon golden light, warm and low.",
  dusk: "Dusk: blue evening light outdoors, warm lamps on indoors.",
} as const;
type Light = keyof typeof LIGHTS;
const LIGHTS_IN_TURN: Light[] = ["overcast", "morning", "midday", "golden", "dusk"];

/**
 * A different house each time one is shown.
 *
 * It still has to be said what a house is: asked for "an ordinary suburban
 * house" with nothing more, the model drew a British one (see the top of this
 * file). So it is said, but only on a scene that has a house in it, and not
 * the same one twice.
 */
const HOUSES = [
  "a white two-storey colonial with dark shutters and a centred front door",
  "a single-storey ranch with tan horizontal siding and a low roof",
  "a craftsman bungalow painted sage green, with a deep covered front porch",
  "a two-storey red-brick home with a covered entry",
  "a blue-grey cape cod with dormer windows and white trim",
  "a white board-and-batten farmhouse-style home with a dark metal porch roof",
  "a stone-and-stucco home with an arched entry",
  "a split-level with cream siding and a brick lower storey",
];
/**
 * A scene with the outside of a home in it. "Home" alone is not one: a home
 * office is a room. Nor is a front door or an entryway, which is as often
 * seen from indoors, and given a house to show put the one opposite in the
 * doorway.
 */
const SHOWS_A_HOUSE = /\b(houses?|street|neighbou?rhood|driveway|porch|yard|lawn|curb|kerb|roof|gutters?|garage|exterior|facade|cul-de-sac|sidewalk|pavement)\b/i;

/**
 * A house the planner already described in the town's own style (2026-12-10):
 * "a fieldstone colonial", "a stucco ranch". Then the fixed list above stays
 * out of it, which is what made every agent's houses the same eight.
 */
const HOUSE_STYLED = /\b(colonial|ranch|cape cod|craftsman|bungalow|victorian|farmhouse|tudor|split-level|townhomes?|townhouses?|rowhomes?|row houses?|twin homes?|stucco|stone|fieldstone|brick|siding|adobe|mediterranean|contemporary|cottage|bi-level|brownstone|shingle-style|saltbox|foursquare)\b/i;

/**
 * One look for the whole video, different from one video to the next
 * (2026-12-10): every set had the same dark, grainy film look.
 */
const STYLES = [
  "Overall look: bright and airy, clean whites, soft natural light.",
  "Overall look: warm and inviting, honey-toned light, rich natural colour.",
  "Overall look: crisp, clean daylight with clear blue skies and true greens.",
  "Overall look: vivid and colourful, saturated but natural, high clarity.",
  "Overall look: soft and fresh, gentle pastel morning tones.",
  "Overall look: polished and cinematic, gentle contrast, still bright and clear.",
];

function placeFor(description: string, houseNumber: number): string {
  if (SHOWS_A_HOUSE.test(description) && HOUSE_STYLED.test(description)) {
    return "This is in the United States. Any house is an American home exactly as described, with its own driveway.";
  }
  return SHOWS_A_HOUSE.test(description)
    ? `This is in the United States. Any house is an American single-family home: ${HOUSES[houseNumber % HOUSES.length]}, with a pitched shingle roof and a driveway.`
    // Nothing about houses, or one turns up through the window.
    : "This is in the United States; any room has American fixtures and outlets. A window or open door in frame shows only sky, trees or soft light, never a building or a street.";
}

/**
 * The planner's choice of shot and light travels at the front of its
 * description, as "[close/dusk] A hand turns...", so that a plan is still a
 * list of strings to everything that passes one along.
 */
const TAG = /^\s*\[\s*([a-z]+)\s*\/\s*([a-z]+)\s*(?:\/\s*([a-z]+)\s*)?\]\s*/i;

/**
 * Scenes where people's faces may be seen (2026-12-10, the owner: "show
 * people from all different backgrounds once in a while instead of their
 * backs all the time"). The planner marks them "[medium/golden/faces]"; about
 * one in four, at least one in a video of four or more.
 */
const facesAllowed = (n: number) => (n >= 4 ? Math.max(1, Math.round(n / 4)) : n >= 2 ? 1 : 0);

interface Shoot { description: string; shot: Shot; light: Light; place: string; style: string; faces: boolean }

/**
 * Settles how each scene is shot: the planner's choice where it made one, the
 * next in turn where it did not, and never the same framing twice running.
 */
function shootingPlan(scenes: string[]): Shoot[] {
  const out: Shoot[] = [];
  // A different first house each video (2026-12-04): it always started at the
  // white colonial, so every video's first house shot was the same house.
  let houses = Math.floor(Math.random() * HOUSES.length);
  const style = STYLES[Math.floor(Math.random() * STYLES.length)];
  let facesLeft = facesAllowed(scenes.length);
  scenes.forEach((raw, i) => {
    const m = raw.match(TAG);
    const description = m ? raw.slice(m[0].length) : raw;
    const asked = m?.[1]?.toLowerCase() as Shot | undefined;
    const lit = m?.[2]?.toLowerCase() as Light | undefined;
    let shot: Shot = asked && asked in SHOTS ? asked : SHOTS_IN_TURN[i % SHOTS_IN_TURN.length];
    const before = out[i - 1]?.shot;
    if (shot === before) {
      shot = SHOTS_IN_TURN.find((x) => x !== before && x !== out[i - 2]?.shot) ?? shot;
    }
    const light: Light = lit && lit in LIGHTS ? lit : LIGHTS_IN_TURN[i % LIGHTS_IN_TURN.length];
    const place = placeFor(description, houses);
    if (SHOWS_A_HOUSE.test(description) && !HOUSE_STYLED.test(description)) houses++;
    // More than its share marked: the rest keep people at a distance.
    const faces = m?.[3]?.toLowerCase() === "faces" && facesLeft > 0;
    if (faces) facesLeft--;
    out.push({ description, shot, light, place, style, faces });
  });
  return out;
}

/** The whole prompt for one clip. */
function promptFor(s: Shoot, look: SceneLook, drawn = false): string {
  const limits = look === "no-people" ? LOOK
    : s.faces ? (look === "behind-speaker" ? LOOK_FACES + SPEAKER_CORNER : LOOK_FACES)
    : look === "behind-speaker" ? LOOK_BEHIND_SPEAKER : LOOK_DISTANT_PEOPLE;
  // Animated (2026-12-12, "Describe the style"): the same shot, drawn.
  if (drawn) {
    return `${s.description} ${s.place} ${DRAWN} ${SHOTS[s.shot]} ${LIGHTS[s.light]} ${limits.replace(/real textures and materials/i, "clean simple textures")}`;
  }
  return `${s.description} ${s.place} Shot on an ARRI Alexa Mini LF, ${SHOTS[s.shot]} ${LIGHTS[s.light]} ${s.style} ${limits}`;
}

/** The animated look: illustrated, like a modern animated film. Never a photograph. */
const DRAWN = "Illustrated in a warm animated-film style, like a frame from a modern animated feature: soft rounded shapes, clean colours, gentle painted light. Not a photograph.";

/**
 * The same look, for a background that has to show what is being talked
 * about, which is often someone doing something.
 *
 * The owner's choice (2026-10-09), made for the scenes behind an avatar
 * video: people may appear, from behind or at a distance, never a face. The
 * line about who they are is the fair-housing one. A scene that describes its
 * people is choosing them, and nothing here should.
 */
const LOOK_DISTANT_PEOPLE = LOOK
  // A real park, station or landmark the narration names may be shown
  // (the owner's call, 2026-10-24), still with no readable signs.
  .replace("Not a real, identifiable place or landmark.", "A real public place may be shown as it generally looks; no private homes.")
  .replace(
    "No people at all: no faces, no hands, no figures, no silhouettes, no reflections of people.",
    "Any person is seen only from behind or at a distance, at work or walking away, never posed: no face turned towards the camera, no close-up of a face, no eye contact. " +
    "Any phone, laptop or camera screen shows only a soft glow or blurred shapes, never words, pictures of people or an interface.",
  )
  + " One continuous shot: no cuts, no dissolves, no change of scene.";

/**
 * And for a picture with the speaker over it: behind an avatar video they sit
 * in a circle in the bottom right corner. A Scenes reel has nobody there.
 */
const SPEAKER_CORNER =
  " Compose with the subject in the left two thirds of the frame; the bottom right corner will be covered, so nothing important is there.";
const LOOK_BEHIND_SPEAKER = LOOK_DISTANT_PEOPLE + SPEAKER_CORNER;

/**
 * A scene the planner marked for faces (2026-12-10, the owner). Candid, never
 * posed. Who the people are is left to this line, the same for every scene,
 * so the planner never picks one kind of person (fair housing); a mix across
 * the video is what HUD's advertising guidance asks for.
 */
const LOOK_FACES = LOOK_DISTANT_PEOPLE.replace(
  /Any person is seen only from behind[^.]*\./,
  "People appear naturally and candidly, busy with what they are doing; their faces may be seen, but they never pose, never look into the camera, and there is no close-up portrait. " +
  // "A natural mix" alone came back as everyone alike (live test, 2026-12-10).
  "The people are clearly a mix, as in any American town: different racial and ethnic backgrounds and different ages together in the same scene, never everyone alike. Shown warmly and with dignity.",
);

/** Which of these a clip is shot in. */
export type SceneLook = "no-people" | "distant-people" | "behind-speaker";

/** Used when the planner cannot be reached. Plain, safe, and true of any market. */
const STOCK_SCENES = [
  "The front of a tidy house with a freshly painted front door, potted plants either side of the step, and a few leaves drifting across the path.",
  "A set of plain house keys on a simple metal ring resting on a clean kitchen counter, morning light moving slowly across it.",
  "A bright, empty living room with hardwood floors and tall windows, sunlight falling in long shapes across the floor.",
  "A stack of sealed plain cardboard moving boxes in an empty bedroom, a window open and a curtain moving gently.",
  "A clean modern kitchen with a kettle steaming on the stove and a bowl of fruit on the island.",
  "A quiet tree-lined residential street seen from the pavement, leaves moving in a light breeze, no cars.",
  "A back garden with a wooden deck, two empty chairs and a small table, late afternoon light through the trees.",
  "A neat home office desk with a closed laptop, a plain notebook, a pen and a mug of coffee, steam rising.",
];

/**
 * One description per scene, in the order the narration is spoken.
 *
 * The planner reads the script and says what should be on screen for each part
 * of it. It is told the same limits the clips are, and they are stated again
 * on every clip, because the planner's word that a scene has no people in it
 * is not what keeps people out of it.
 */
export async function planScenes(script: string, count: number): Promise<string[]> {
  const n = Math.min(SCENES_MAX, Math.max(SCENES_MIN, Math.round(count)));
  const system = `You choose the pictures for a short real-estate video that has no footage. The narration below is read aloud while ${n} short clips play one after another. Describe what each clip shows.

Return ONLY a JSON object: {"scenes": ["...", "..."]} with exactly ${n} strings, in the order the narration is spoken, each matching the part of the narration it plays under.

Each string is one or two plain sentences, at most 40 words, describing ONE still, simple thing a camera on a tripod could be pointed at: a room, a detail in a home, an object on a surface, the outside of a house, a garden, a quiet street. Include one small natural movement (light moving, steam rising, leaves drifting, a curtain stirring).

Hard limits, every scene:
- No people, hands, faces, figures or crowds. Show the thing, not someone using it.
- Nothing with words or numbers on it: no signs, screens with text, documents you could read, price tags, charts, house numbers, licence plates.
- No brands or logos. No real, nameable place, building or landmark, even if the narration names a town.
- A generic American home or neighbourhood. Not a specific property, and nothing that claims to be the town in the narration.
- Do not illustrate a statistic with a chart. Show something ordinary that fits the subject instead.
- No two scenes alike, and no two next to each other in the same kind of place. At most one in three is the outside of a house; the rest are rooms, and details and objects seen close.
- Do not say what colour a house is or what it is built of.`;

  const out = await chatJson(system, [{ role: "user", content: `NARRATION:\n${script.slice(0, 2000)}\n\n${pictureSeason()}` }], {
    maxTokens: 900,
    temperature: 0.4,
    label: "scene-plan",
  });
  const raw = Array.isArray(out?.scenes) ? (out!.scenes as unknown[]) : [];
  const scenes = raw
    .filter((s): s is string => typeof s === "string" && s.trim().length > 12)
    .map((s) => s.trim().slice(0, 400))
    .slice(0, n);
  // Short of the number asked for, or nothing at all: made up from the stock list.
  for (let i = 0; scenes.length < n; i++) scenes.push(STOCK_SCENES[i % STOCK_SCENES.length]);
  return scenes;
}

/**
 * One picture for each stretch of narration, showing what that stretch is
 * about.
 *
 * planScenes above is for a reel about property and keeps to homes. This one
 * is for the background behind someone talking, where the subject is whatever
 * they are talking about: a script about making content was getting a porch
 * and a kitchen, because rooms were all the planner was allowed.
 *
 * Returns exactly one description per beat, or nothing at all if the planner
 * could not be reached, so the caller can fall back rather than show pictures
 * that were not chosen for these words.
 */
export async function planScenesForBeats(
  beats: string[],
  opts: {
    /** Scenes from the agent's recent videos, not to be shown again (lib/video/recent-broll.ts). */
    avoid?: string[];
    /**
     * Whose video (2026-12-10): adds their home town and what other agents'
     * recent videos showed (lib/video/scene-context.ts).
     */
    userId?: string;
  } = {},
): Promise<string[]> {
  const n = beats.length;
  if (n === 0) return [];
  const ctx = opts.userId ? await sceneContext(opts.userId).catch(() => null) : null;
  const systemHead = `You choose the pictures for a short video made by a real-estate professional, who narrates it. Their narration is below, cut into ${n} numbered parts. While each part is spoken, one short clip plays. For each part, describe what that clip shows.

Return ONLY a JSON object: {"scenes": ["...", "..."]} with exactly ${n} strings, one per numbered part, in order.

Every string begins with a tag in square brackets naming the shot and the light, then the description:
"[close/morning] A hand turns a brass key in a front door lock."
- shot is one of: wide (the whole room or place), medium (one thing in its setting), close (one object filling the frame, background soft), detail (a very close view of one small thing), overhead (straight down onto a table, desk or counter), low (from near the ground or the surface).
- light is one of: morning, midday, overcast, golden, dusk.
${facesAllowed(n) ? `- PEOPLE'S FACES in ${facesAllowed(n) === 1 ? "exactly one part" : `about ${facesAllowed(n)} parts, never two running`}: add /faces to the tag, as "[medium/golden/faces] Neighbours chat over coffee at a farmers market stall." Pick parts where people are the point: neighbours at a market or a park, a couple carrying moving boxes up a front path, a family around a kitchen table, buyers walking through an open house, someone handing over house keys. They are candid and busy with something, never posing or looking into the camera. Every other part keeps people from behind or at a distance.
` : ""}
The rule that matters most: each clip shows THE THING THAT PART IS ABOUT. Read the part, decide what a viewer should be looking at while hearing it, and describe that. If the part is about recording a video, show a phone on a tripod. If it is about not having time, show a full desk and a clock. If it is about a house, a kitchen or a street, show that. Do not default to rooms and houses: show a home only when the part is about homes or places.

After the tag, one or two plain sentences, at most 40 words, describing ONE simple scene a camera could be pointed at.

The second rule: THE PICTURES MUST KEEP CHANGING. A viewer shown the same kind of picture twice stops watching.
- Show the particular thing the part names, not the general subject of the video. In a video about selling a house, a part about the furnace shows a hand sliding a filter into a furnace, a part about lighting shows a finger on a light switch, a part about first impressions shows a doormat and a pair of boots. It does not show the house again.
- The outside of a house: in at most one part in four, never in two parts running, and never seen through a window or a doorway from indoors.
- No two parts running share a setting (the same room, the same desk, the same street) or a shot. Use every shot at least once when there are six parts or more, and make about half of all parts close or detail.
- Change the light too: not the same light in more than two parts running. Use dusk where lamps or lit windows are the point.
- SCREENS AT MOST ONCE: no more than one part in the whole video may show a laptop, computer, tablet or phone screen, even when the narration is about websites, apps, blogs, email or marketing (2026-12-04, the owner: ten videos about websites were all laptops and desks). For those parts show what the work is FOR, out in the real world: the main street of the town the narration names, a local café or park (name a real place only if the narration names it; never one from the examples here), a front door with a lockbox, someone from behind walking up to an open house, a buyer's car pulling into a driveway, a neighbour's porch at dusk, a farmers market, a moving truck.
- If the narration is about a season or a kind of weather, name it in the words of every description where the outdoors can be seen at all, through a window included ("on a winter day", "bare trees outside"). Do not mix snow with green summer lawns.
- When the narration speaks to a community or culture (its food, celebrations, music, customs, family back home), show it through things and occasions: dishes on a table, a festive meal, decorations, fabric patterns, music playing, a family gathering seen from behind. Never through people's skin, faces, features or dress as a way of saying who they are, and never as a neighbourhood full of one kind of people.
- A hallway, entryway or front door seen from indoors has its door closed.
- When a part shows a house, describe it the way homes really look in that town: its usual style and material (a fieldstone colonial in Pennsylvania, a stucco ranch in Arizona, a brick rowhome in Philadelphia). No two houses alike.
- Mostly daylight: dusk in at most one part in four, unless the narration is about evening, nights out or holiday lights.`;

/**
 * Who the video is for (2026-12-10, the owner: sets looked "the same for every
 * user"). Added to the narration only when the agent's town is known.
 */
const townBlock = (town: string) => `

THE AGENT'S TOWN: ${town}. When the narration names no town, this is the town. Any part about the area, the community, things to do, schools, shopping, or living there shows a real public place in or near ${town} (its main street, a park, a landmark, a market, a trail), named in the description like "Main Street in ${town}". Prefer these real places over generic scenes whenever a part allows it.`;

const PLAN_RULES_END = `

What may appear:
- The tools and places of the work: a phone on a tripod, a ring light, a microphone, a laptop, a notebook, a calendar, a desk, a front door with a lockbox, house keys, a doormat, moving boxes, a car in a driveway.
- People: in the parts tagged /faces, people doing something together, faces seen naturally; everywhere else only from behind or at a distance (someone at a desk seen over their shoulder, hands holding a phone, a figure walking up a path). Never a face looking into the camera.
- Homes, rooms and streets, when the part is about them: homes and streets as they really look in that town, never a specific private home.

Hard limits, every scene:
- Never describe who a person is: no age, race, ethnicity, gender, family, religion or disability. Say "a person" or "someone" and nothing more about them.
- No readable words or numbers anywhere: no signs of any kind (no yard sign, no for-sale sign, no sign post, no street sign), no documents you could read, no charts, no price tags, no house numbers. Screens show only a soft glow or blurred shapes.
- No brands, logos or app interfaces. Do not show or name the product being talked about.
- A real public place the part names may be shown (the owner's call, 2026-10-24): a park, shopping center, train station, main street or landmark in that town. Write its name and town, like "Reiff Park in Harleysville, Pennsylvania", and describe it as such a place generally looks there. Never a specific private home or property.
- No two scenes alike.`;
  const system = systemHead + PLAN_RULES_END;

  // What the agent's last videos already showed (2026-12-04): the planner
  // never knew, and ten videos about websites came out as ten sets of the
  // same laptops and desks. Since 2026-12-10, other agents' recent scenes too.
  const avoid = Array.from(new Set([...(opts.avoid ?? []), ...(ctx?.avoid ?? [])]))
    .map((s) => s.replace(TAG, "").trim()).filter(Boolean).slice(0, 80);
  const avoidBlock = avoid.length
    ? `\n\nALREADY SHOWN in this agent's or other agents' recent videos. Viewers have seen these; do not show any of them again or anything close to them (same object, same setting, same kind of shot). Pick different pictures:\n${avoid.map((s) => `- ${s.slice(0, 160)}`).join("\n")}`
    : "";
  const town = ctx?.town ? townBlock(ctx.town) : "";
  // The time of year where the agent is, and a holiday's touches when one is
  // near (2026-12-10, the owner: the same as the thumbnails). The narration's
  // own season still wins.
  const timeOfYear = `\n\n${pictureSeason(ctx?.state)}\nName this season in the words of every description where the outdoors can be seen, through a window included, and show the holiday touches on homes, doors and streets where they appear.`;
  const turns = [{ role: "user" as const, content: `NARRATION:\n${beats.map((b, i) => `${i + 1}. ${b.slice(0, 400)}`).join("\n")}${town}${timeOfYear}${avoidBlock}` }];
  const read = (out: Record<string, unknown> | null): string[] => {
    const raw = Array.isArray(out?.scenes) ? (out!.scenes as unknown[]) : [];
    const scenes = raw
      .filter((x): x is string => typeof x === "string" && x.trim().length > 12)
      .map((x) => x.trim().slice(0, 400));
    // One per beat or it is not a plan for these beats.
    return scenes.length === n ? scenes : [];
  };

  // OpenAI first (2026-10-24, the owner's ask): the cheap Perplexity model
  // matched about half the lines of a real events video. Perplexity stays as
  // the fallback, so a missing key or an outage still gets a plan.
  // Up to 2½ minutes (was 60 s, which the first live plan ran past). The clip
  // budget starts after the plan arrives, so a slow plan doesn't cost clips.
  const asked = Date.now();
  const fromOpenAI = read(await openaiChatJson(system + SCENE_PLAN_EXTRA, turns, { maxTokens: 4000, label: "scene-plan-beats", timeoutMs: 150_000 }));
  if (fromOpenAI.length) {
    console.log(`[scenes] beat plan: openai (${n} scenes, ${Math.round((Date.now() - asked) / 1000)}s)`);
    return fromOpenAI;
  }
  let out: Record<string, unknown> | null = null;
  try {
    // Room for 24 of them, and warmer than it was: the cooler it ran, the
    // more often it chose the same picture.
    out = await chatJson(system, turns, { maxTokens: 2400, temperature: 0.6, label: "scene-plan-beats" });
  } catch (err) {
    console.warn("[scenes] beat plan failed:", err instanceof Error ? err.message : err);
    return [];
  }
  const fromPerplexity = read(out);
  if (fromPerplexity.length) console.log(`[scenes] beat plan: perplexity fallback (${n} scenes)`);
  return fromPerplexity;
}

/**
 * Added for the OpenAI planner (2026-10-24), from what Daniel Okiro's events
 * video got wrong: named events and places became empty rooms and hallways.
 */
const SCENE_PLAN_EXTRA = `

More rules:
- Read the whole narration first so you know what the video is about, then picture each part.
- When a part names a local event, place or activity, show it happening there: a Halloween parade is children in costumes walking down the town's decorated main street; a named park is that park's paths and trees; a volunteer planting day is people from behind planting by the creek it names; a historic log house is that old log cabin. Never an empty room or hallway standing in for it.
- An address, a date, a price or a phone number is not a picture: show the thing the part is about instead.
- Each part is only a few seconds long. Show the one thing being said in it.
- When a part is about a website, an app, a video, posting online, social media, email or a blog, show a person using a phone or laptop in a real place, seen from behind or the side, the screen only a soft glow. Never a newspaper, book, magazine or paper standing in for it.`;

/**
 * Which scenes move (2026-12-14, the owner's yes): the ones with the most
 * movement in them, people doing things, traffic, water, crowds, plus the
 * first, which opens the video. The rest are shown as pictures with a pan,
 * where a still loses least. Null when it can't be asked: the caller spreads
 * them evenly instead.
 */
export async function pickMovingScenes(scenes: string[], n: number): Promise<number[] | null> {
  if (scenes.length <= n) return scenes.map((_, i) => i);
  const raw = await openaiChatJson(
    `These are the scenes of a short video, one per line. ${n - 1} of them will be moving video clips; the rest will be still photos with a slow pan.
Pick the ${n - 1} scenes (not counting scene 1, which always moves) that lose the most as a still photo: people doing something, vehicles, water, crowds, hands at work, anything where the motion is the point. Calm views, rooms and objects lose least.
Return ONLY JSON: {"moving": [scene numbers]}`,
    [{ role: "user", content: scenes.map((s, i) => `${i + 1}. ${s.slice(0, 240)}`).join("\n") }],
    { maxTokens: 120, label: "scene-moving-pick", timeoutMs: 20_000 },
  ).catch(() => null);
  const picked = Array.isArray(raw?.moving) ? (raw!.moving as unknown[]).map((v) => Math.round(Number(v)) - 1) : [];
  const out = new Set<number>([0]);
  for (const i of picked) if (Number.isFinite(i) && i > 0 && i < scenes.length && out.size < n) out.add(i);
  return out.size === n ? Array.from(out).sort((a, b) => a - b) : null;
}

/** Marks a refusal because HeyGen is running its ten jobs, with the wait it asked for. */
const AT_CAPACITY = "AT_CAPACITY:";

/**
 * Scenes from a still (2026-12-10, the owner's yes): Nano Banana 3 makes the
 * picture for each scene, and the same video model brings it to life. The
 * picture is sharper, brighter and closer to the description than the video
 * model draws on its own. The old way, text straight to video, is the backup
 * for any scene whose picture or clip fails, and for every scene when
 * SCENES_FROM_STILLS=off.
 */
const stillsOn = () => process.env.SCENES_FROM_STILLS !== "off";
const STILL_CONCURRENCY = 6;
const STILL_EDGE = 1536;

async function sceneStill(prompt: string, aspect: SceneAspect, drawn = false): Promise<Buffer | null> {
  const out = await geminiImage({
    prompt: drawn
      ? `A single illustrated frame from an animated film. Clean, bright, no text anywhere.\n\n${prompt}`
      : `A single photograph: one real still frame from this video shot. Sharp, well exposed, photographic, no text anywhere.\n\n${prompt}`,
    aspectRatio: aspect,
    model: NANO_BANANA_3,
    label: "scene-still",
  });
  if (!out) return null;
  return sharp(out.buf)
    .resize({ width: STILL_EDGE, height: STILL_EDGE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
}

/** What the video model is told when it starts from a still. */
const fromStill = (prompt: string) =>
  `Start exactly on this first frame and keep its look, colours and everything in it. ${prompt} ` +
  "Move gently as the shot describes. Nothing that would not be in this place appears; no text, logos or new faces. Quiet, no speech, no music.";

async function generateOnce(prompt: string, seconds: number, aspect: SceneAspect, giveUpAt: number, still?: Buffer): Promise<SceneClip> {
  const headers = { "x-api-key": apiKey(), "Content-Type": "application/json" };
  const create = await fetch(`${API}/v3/models/videos`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: MODEL,
      ...(still
        ? {
            mode: "image_to_video",
            prompt: fromStill(prompt),
            image: { type: "base64", media_type: "image/jpeg", data: still.toString("base64") },
          }
        : { mode: "text_to_video", prompt, aspect_ratio: aspect }),
      duration: seconds,
      resolution: "768p",
      // Written out in full above, and meant to be followed as written.
      prompt_enhancement: "disabled",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  // HeyGen's ten jobs are all taken: a place in a queue, not a failed scene.
  if (create.status === 429) {
    throw new Error(`${AT_CAPACITY}${Number(create.headers.get("retry-after")) || 15}`);
  }
  const created = await create.json().catch(() => null);
  const id = created?.data?.video_id as string | undefined;
  if (!create.ok || !id) {
    throw new Error(`not accepted (HTTP ${create.status}) ${JSON.stringify(created?.error ?? created ?? {}).slice(0, 200)}`);
  }

  const deadline = Math.min(Date.now() + CLIP_TIMEOUT_MS, giveUpAt);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const r = await fetch(`${API}/v3/models/videos/${id}`, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const d = r ? (await r.json().catch(() => null))?.data : null;
    if (!d) continue; // a dropped poll is not a failed clip
    if (d.status === "completed" && d.video_url) {
      return {
        url: d.video_url as string,
        seconds: Number(d.duration) || seconds,
        width: Number(d.width) || 0,
        height: Number(d.height) || 0,
      };
    }
    if (d.status === "failed" || d.status === "cancelled") {
      throw new Error(`${d.status}: ${d.failure_code ?? ""} ${d.failure_message ?? ""}`.trim());
    }
  }
  throw new Error("timed out");
}

/**
 * One clip per scene, in order. A scene whose clip could not be made comes
 * back as null and is left out of the reel; the others share its time.
 *
 * Each scene gets two tries while there is time for one. `giveUpAt` is when
 * the whole request has to move on to rendering, whatever has been made: a
 * reel of six scenes that exists beats one of eight that ran out of clock.
 */
export async function makeSceneClips(
  scenes: string[],
  /** One length for every clip, or a length for each. */
  secondsEach: number | number[],
  aspect: SceneAspect,
  giveUpAt: number,
  look: SceneLook = "no-people",
  /**
   * How many to make at once. Fewer when videos are waiting in line
   * (lib/video/render-queue), so scenes leave HeyGen's slots for them.
   */
  concurrency: number = CONCURRENCY,
  /** Drawn in an animated-film style (2026-12-12, the video's look). */
  opts: { drawn?: boolean; stillOnly?: boolean[] } = {},
): Promise<(SceneClip | null)[]> {
  const clamp = (v: number) => Math.min(CLIP_MAX_SECONDS, Math.max(CLIP_MIN_SECONDS, Math.ceil(v)));
  const lengths = scenes.map((_, i) => clamp(Array.isArray(secondsEach) ? (secondsEach[i] ?? CLIP_MIN_SECONDS) : secondsEach));
  const seconds = Array.isArray(secondsEach) ? Math.round(lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length)) : lengths[0] ?? CLIP_MIN_SECONDS;
  const out: (SceneClip | null)[] = new Array(scenes.length).fill(null);
  // Settled for the whole reel before any is made, so that which house and
  // which framing a scene gets does not depend on the order they come back.
  const shoots = shootingPlan(scenes);
  console.log(`[scenes] shots: ${shoots.map((x) => `${x.shot}/${x.light}`).join(", ")}`);
  const prompts = shoots.map((s) => promptFor(s, look, opts.drawn));

  // Every scene's picture started at once (a few at a time), so the pictures
  // are being made while the first clips are.
  const stills: (Promise<Buffer | null> | undefined)[] = new Array(scenes.length);
  if (stillsOn()) {
    let nextStill = 0;
    const gates: (() => void)[] = [];
    let running = 0;
    const take = () => new Promise<void>((r) => { if (running < STILL_CONCURRENCY) { running++; r(); } else gates.push(() => { running++; r(); }); });
    const give = () => { running--; gates.shift()?.(); };
    for (; nextStill < scenes.length; nextStill++) {
      const i = nextStill;
      stills[i] = take()
        .then(() => sceneStill(prompts[i], aspect, opts.drawn))
        .catch((e) => { console.warn(`[scenes] still ${i + 1}: ${e instanceof Error ? e.message : e}`); return null; })
        .finally(give);
    }
  }
  let fromStills = 0;
  let next = 0;

  async function worker() {
    while (next < scenes.length) {
      const i = next++;
      // The picture first; with none, straight to the backup.
      const still = stills[i] ? await stills[i] : null;
      // Picture only: no clip is made for it, and none is made instead.
      if (opts.stillOnly?.[i]) {
        if (still) out[i] = { url: `data:image/jpeg;base64,${still.toString("base64")}`, seconds: 0, width: 0, height: 0, still: true };
        continue;
      }
      for (let attempt = still ? 1 : 2; attempt <= 3 && !out[i]; attempt++) {
        // Not worth starting a clip there is no time to wait for.
        if (giveUpAt - Date.now() < 20_000) break;
        try {
          // Try 1: from the picture. Tries 2 and 3: the backup, text to video.
          out[i] = await generateOnce(prompts[i], lengths[i], aspect, giveUpAt, attempt === 1 ? still ?? undefined : undefined);
          if (attempt === 1) fromStills++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.startsWith(AT_CAPACITY)) {
            // HeyGen is full: wait the time it asked for and ask again, which
            // does not use up a try. It used to count as one, so two refusals
            // in a row lost the scene while the clock still had minutes on it.
            const wait = Math.min(Number(msg.slice(AT_CAPACITY.length)) || 15, 30) * 1000;
            if (giveUpAt - Date.now() - wait < 20_000) break;
            await new Promise((r) => setTimeout(r, wait));
            attempt -= 1;
            continue;
          }
          console.warn(`[scenes] scene ${i + 1}, try ${attempt}: ${msg}`);
        }
      }
    }
  }

  const started = Date.now();
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, scenes.length)) }, worker));
  console.log(
    `[scenes] ${out.filter(Boolean).length}/${scenes.length} made (${out.filter((c) => c?.still).length} picture-only, ${fromStills} clips from pictures) at ${Array.isArray(secondsEach) ? "about " : ""}${seconds}s each in ${Math.round((Date.now() - started) / 1000)}s`,
  );
  return out;
}
