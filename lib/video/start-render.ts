import { hasAdminPerks, staffCapMessage } from "@/lib/utils/roles";
import { ensureVoiceForRender, VoiceGoneError } from "@/lib/utils/voice-slot";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  generateVideoAgent,
  getCinematicStyleId,
  generateVideoV3,
  resolveVoiceId,
  getAvatarLooks,
  uploadTalkingPhoto,
  getLookInfo,
  isCapacityError,
  preflightRenderBalance,
  capacityRetryAfterSeconds,
  lookOrientation,
  DIMENSIONS,
  type VideoType,
  type VideoAgentFile,
  type HeygenEngine,
} from "@/lib/api/heygen";
import { sanitizeNarration } from "@/lib/utils/sanitize-narration";
import { spokenAddressWords } from "@/lib/utils/spoken-addresses";
import { buildCallbackUrl } from "@/lib/utils/webhook-callback";
import { cropPhotosToAspect } from "@/lib/utils/crop-photos";
import { stockBrollFor, countWords } from "@/lib/utils/stock-broll";
import { recentBroll } from "@/lib/video/recent-broll";
import { footageTerms } from "@/lib/utils/script-keywords";
import { MUSIC_PROMPT_INSTRUCTION } from "@/lib/utils/music-presets";
import { chargeFor, chargeOneVideo, type VideoKind } from "@/lib/utils/video-allowance";
import { freeRedoFor, REDO_CREDIT_SOURCE } from "@/lib/utils/free-redo";
import { canUseDigitalTwin, canUseTwinInFullVideo, TWIN_FULL_VIDEO_MESSAGE } from "@/lib/utils/plan-features";
import { CIRCLE_CREDIT_SOURCE, hasUnlimitedCircle } from "@/lib/plan-limits";
import { circleFreeToday } from "@/lib/usage/circle";
import { parseScriptLocation } from "@/lib/utils/parse-address";
import { formatPhone, formatPhones } from "@/lib/utils/format-phone";
import { notifyRenderBalanceLow } from "@/lib/email";
import { registerFormatLooks } from "@/lib/utils/avatar-crops";
import { dropDuplicateCta, dropRepeatedLines, dropRepeatsOfOpening } from "@/lib/utils/script-assembly";
import { AGENT_PHOTO_LIMIT, DIRECT_PHOTO_LIMIT } from "@/lib/utils/render-limits";
import { cleanVisualDirection, fitVisualDirection, visualDirectionBlock } from "@/lib/utils/visual-direction";
import { NextResponse } from "next/server";
import { joinLineIfBusy, joinLine } from "@/lib/video/render-queue";
import { parseChoice, photoCircleBackdrop, resolveTwinBackdrop, twinFootageLayout } from "@/lib/twin-backgrounds";
import { isTwinLook, pickTwin } from "@/lib/utils/twin-looks";
import { linkedTwins, type LinkedTwin } from "@/lib/utils/linked-twins";
import { canAccessFeature, getAccessLevel, isPaidLevel } from "@/lib/access";
import { friendlyRenderError } from "@/lib/utils/render-errors";
import { addSparkleeNote } from "@/lib/sparklee-notes";
import { scriptPrint } from "@/lib/utils/script-print";
import { parseOpenerStyle, welcomeLine } from "@/lib/api/agent-opener";
import { placesOf } from "@/lib/utils/store-options";
import { standardMaxWords, standardMaxMinutes, clampScript, WPM } from "@/lib/utils/video-length";

/**
 * Starting a render: the body of POST /api/video/create-blog, moved here
 * (2026-10-14) so the waiting line can start a queued render the same way,
 * as the person who asked for it. The route checks the session and calls
 * this; the line (lib/video/render-queue) calls it with the queued request.
 */
export interface RenderCaller {
  id: string;
  email: string | null;
}

// Word budgets at a natural ~145 wpm delivery.
//
// SHORT videos render on the Video Agent, which carries the script inside its
// prompt — so length is capped by both plan AND the prompt budget. Past ~4 min
// the script squeezes out the quality instructions, and at ~4.8 min there is no
// room left for any of them, so 4 min is the practical ceiling.
// One number for every plan now — read from lib/utils/video-length.ts, which
// calls itself the one source of truth for length, rather than kept as a second
// copy here that can silently drift out of step.
const MAX_SHORT_WORDS = standardMaxWords();

/**
 * The longest a short may run, stated to the Video Agent in its prompt.
 *
 * The Agent's API takes no duration parameter — prompt, avatar, voice,
 * orientation, files, callbacks and nothing else — so the only place a ceiling
 * can be set is in the words we send it. That makes this an instruction rather
 * than a limit, and the credit reading recorded on every render is how we find
 * out whether it is being honoured.
 *
 * It matters because the Agent bills on the FINISHED VIDEO'S DURATION, $2.00 a
 * minute to the second. Anything it adds to fill time is charged at the same
 * rate as the part anyone asked for — and what it adds, left to itself, is
 * stock footage of towns that are not the one in the script.
 *
 * Three fits what the script budget already produces: MAX_SHORT_WORDS is about
 * 400 words, roughly 2 minutes 45 at a natural 145 wpm, leaving something like
 * fifteen seconds for the contact card. So it caps the padding without ever
 * contradicting the instruction one line below it to speak every word.
 */
const MAX_SHORT_MINUTES = 3;

// LONG videos render on Direct Video (script is a separate field, no prompt
// limit), so this is a pure product/cost choice: 8 min at $1/min (Avatar III
// digital twin) or $2.60/min (Avatar III photo avatar).
const MAX_LONG_FORM_SCRIPT_WORDS = 1160; // ~8 min

// Admins render test videos beyond what any plan sells, so they get HeyGen's
// own practical ceiling (~15 min) rather than the product limit. Safe to raise
// only for long form: it uses Direct Video, where the script is a separate
// field with no prompt budget. The SHORT cap must stay put — that one is a
// technical ceiling, not a plan choice (see the note above).
const MAX_LONG_FORM_SCRIPT_WORDS_ADMIN = 2175; // ~15 min

// Short and long videos draw from SEPARATE monthly allowances (1 each), so
// there is no shared cost multiplier. See the plan allotments in lib/stripe.ts.

// clampScript now lives in lib/utils/video-length.ts, shared with the
// generation-time clamp — a script must never be shown to the user at a
// length this route would then silently cut down further. Every call site
// below still reads clampScript(text, maxWords) unchanged.

/**
 * Expand common address/unit abbreviations into full words so the TTS engine
 * pronounces "Ln" as "Lane" instead of "L-N", "St" as "Street", etc.
 *
 * Also removes phone numbers from the narration entirely — contact info is
 * display-only (end-frame contact card / video description) and the avatar
 * must never speak it.
 *
 * Runs sanitizeNarration first: markdown, bullets, emoji, and citation
 * markers make the Video Agent rewrite the script in its own words instead
 * of speaking it verbatim.
 */
function normalizeScriptForTTS(text: string): string {
  if (!text) return text;
  text = sanitizeNarration(text);

  // Street short forms in full, the same list every voice uses (2026-12-12).
  let out = spokenAddressWords(text);

  // Remove phone numbers from the narration entirely — contact info is
  // display-only (end-frame contact card / video description) and the avatar
  // must never speak it. Also swallows a leading "call/text (me/us) at" so
  // the sentence doesn't dangle.
  out = out.replace(
    /(?:(?:call|text)(?:\s+or\s+(?:call|text))?(?:\s+(?:me|us))?\s+(?:at|on)\s+)?\+?1?[\s.\-]?\(?\d{3}\)?[\s.\-]\d{3}[\s.\-]?\d{4}\b/gi,
    "",
  );
  out = out.replace(/ {2,}/g, " ").replace(/\s+([,.!?])/g, "$1");

  return out;
}

const AUDIENCE_VISUALS: Record<string, string> = {
  "Buyers": "Entry-level to mid-range homes, young couples and families arriving, neighborhood community feel",
  "Sellers": "Curb-appeal-focused exteriors, well-maintained homes, proud homeowner moments",
  "Investors": "Duplexes, multi-unit properties, city growth aerial shots, ROI chart overlays",
  "First-Time Buyers": "Welcoming neighborhood homes, approachable community scenes, first-key-handover moments",
  "Luxury": "High-end home exteriors and interiors, waterfront or hilltop properties, premium finishes and details",
  "Mixed": "Range of homes from starter to luxury, diverse buyers and sellers",
};

const TONE_VISUALS: Record<string, string> = {
  "Luxury": "Cinematic slow-motion shots, subtle gold color grading, premium interior close-ups",
  "Friendly": "Warm daylight exterior shots, families in yards, walkable neighborhood street scenes",
  "High-Energy": "Fast dynamic cuts, bold animated text overlays, high-contrast motion graphics",
  "Educational": "Clean data overlays, bar and line chart animations, split-screen comparisons",
  "Modern": "Minimal clean aesthetic, sharp cuts, geometric overlay elements",
};

/** The last scene when the contact card is off (2026-11-25, AI apps). */
const NO_CONTACT_FINAL = `FINAL SCENE
- End on the last spoken words over a closing visual already used in this video. No contact card, no CTA headline, no phone numbers, no website.

`;

export function buildVideoAgentPrompt(params: {
  script: string;
  city: string;
  state: string;
  agentName?: string;
  brokerage?: string;
  audience?: string;
  tone?: string;
  ctaPreference?: string;
  phone1?: string;
  phone2?: string;
  website?: string;
  logoUrl?: string;
  keywords: string[];
  isShortForm: boolean;
  /** 1:1 square (1080×1080). Square is "short form" for pacing but is NOT vertical. */
  isSquare?: boolean;
  isLongForm?: boolean;
  burnCaptions?: boolean;
  /**
   * The presenter's look is registered at this canvas's aspect ratio, so it
   * cannot arrive the wrong shape. Set from what the render actually resolved,
   * never assumed — see create-blog, where a failed crop or a look still
   * pending at HeyGen leaves it false and the full rules in place.
   */
  avatarMatchesCanvas?: boolean;
  hookText?: string;
  listingAddress?: string;
  listingPhotoCount?: number;
  extraPhotoCount?: number;
  /**
   * Whether the attached photos are of a property. Asked of the project rather
   * than counted, because the count is zero on every listing — see the note by
   * propertyPhotos below.
   */
  isListing?: boolean;
  /**
   * Photo-led layout: photos full-frame for the whole runtime with the
   * presenter as a corner inset, instead of cutting between the two.
   *
   * OFF by default and deliberately untested — it is a request, and the Video
   * Agent has a record of declining requests (it ignores the caption block
   * every time, and used 5 of 8 photos when told to use all of them). Worth one
   * render to find out: at an even cut a 90-second video has room for about
   * five photos, and with the photos on screen throughout it has room for
   * twelve.
   */
  pipLayout?: boolean;
  /** An upright Digital Twin in a widescreen video: corner inset over full-screen b-roll (2026-10-29). */
  uprightTwinInset?: boolean;
  pdfContent?: string;
  /** What the agent asked to see on screen, from an AI assistant's plan (2026-11-23). */
  visualDirection?: string;
  /** No contact card at the end (2026-11-25, AI apps' "contact card off"). */
  noContactCard?: boolean;
  /**
   * Whether an avatar is actually being placed on screen.
   *
   * Omitting avatar_id was treated as enough to mean "voice only", but this
   * prompt then went on demanding a full-screen presenter, a 50/50 intercut
   * and an avatar title card — so the agent supplied a stock presenter to
   * satisfy the instructions it had been given. Voice-only has to be said
   * here too, not only left unsaid in the payload.
   */
  hasAvatar: boolean;
}): { head: string; tail: string } {
  const location = [params.city, params.state].filter(Boolean).join(", ");
  const locationOr = location || "the local area";

  const ctaText =
    params.ctaPreference === "website" ? `Visit ${params.website || "Our Website"} to Learn More` :
    params.ctaPreference === "consultation" ? "Schedule Your Private Consultation Today" :
    "Call or Text Today to Get Started";

  // Display-only contact line for the final frame. BOTH phones appear on-screen;
  // neither is ever spoken (see PRONUNCIATION in the tail).
  const contactLine = [
    params.agentName,
    params.brokerage,
    params.phone1 ? `Mobile: ${params.phone1}` : "",
    params.phone2 ? `Office: ${params.phone2}` : "",
    params.website,
  ].filter(Boolean).join("  ·  ");

  const audienceVisual = params.audience ? AUDIENCE_VISUALS[params.audience] || "" : "";
  const toneVisual = params.tone ? TONE_VISUALS[params.tone] || "" : "";

  // Canvas label reused by every shared block, so a vertical or square render is
  // never told to "fill the 16:9 canvas".
  const canvasLabel = params.isSquare ? "1:1 square" : params.isShortForm ? "9:16 vertical" : "16:9 widescreen";

  /**
   * How the canvas gets filled when the source footage is the wrong shape.
   *
   * Background first, zoom never. This used to read "zoom and crop the
   * presenter to fill it; if that can't fill the frame, place them over a
   * blurred enlarged copy" — and the fallback was unreachable, because zooming
   * CAN always fill a frame. So a squarish avatar source stretched to
   * 1080x1920 arrived as a face filling the screen, which is exactly what the
   * instruction asked for. Nothing anywhere bounded how large the head could
   * get; PRESENTER FRAMING below now does.
   */
  // Changed 2026-10-25: the old wording asked for "blurred enlarged footage" in
  // leftover space, which produced the blurred side panels the owner rejected,
  // and let portrait clips sit pillarboxed in a landscape frame. Footage now
  // matches the frame's own shape and fills it.
  const footageShape = params.isSquare ? "square" : params.isShortForm ? "portrait" : "landscape";
  const fillRule = `Every shot fills the frame edge to edge with ${footageShape} footage cropped or zoomed to fit; never footage of another shape, pillarboxed or letterboxed clips, or blurred side panels`
    + (params.hasAvatar ? " — and never by zooming into the presenter." : ".");

  /**
   * The short form, used when the presenter's look was registered at this
   * canvas's own shape.
   *
   * Everything trimmed here — never render portrait, the menu of ways to fill
   * leftover space, never crop the head to gain width — describes repairing a
   * mismatch that cannot occur once the look matches the frame. What survives
   * is the check rather than the workaround: the agent still zooms for reasons
   * of its own composition, which is a separate habit and was reported against
   * a correctly shaped avatar.
   *
   * Around 600 characters, and they are the difference between the style
   * direction arriving and being truncated away.
   */
  const shortOrientationBlock = `OUTPUT FORMAT — ${canvasLabel} (NON-NEGOTIABLE)
Fill the canvas edge to edge — no black bars, which are a failed render.${params.hasAvatar
    ? " Never gain width by zooming into the presenter, and never crop the head, chin or ears."
    : ""}
Every shot is ${footageShape} footage filling the frame edge to edge: no portrait or square clips, no pillarboxing, no blurred side panels.`;

  const orientationBlock = params.avatarMatchesCanvas ? shortOrientationBlock : params.isSquare
    ? `OUTPUT FORMAT — 1:1 SQUARE (NON-NEGOTIABLE)
CANVAS: 1080 × 1080, perfectly square. NOT vertical, NOT widescreen.
Fill the square edge-to-edge — no black bars. ${fillRule}`
    : params.isShortForm
    ? `OUTPUT FORMAT — 9:16 VERTICAL (NON-NEGOTIABLE)
CANVAS: 1080 wide × 1920 tall, portrait — like a Reel/TikTok. NOT landscape.
Fill the vertical frame edge-to-edge — no black bars. ${fillRule}`
    : `OUTPUT FORMAT — 16:9 WIDESCREEN (NON-NEGOTIABLE)
CANVAS: 1920 wide × 1080 tall, landscape. NEVER render vertical/portrait.
Fill the frame edge-to-edge — no black bars. ${fillRule} Never crop the head to gain width. Black side panels are a failed render.`;

  const listingCount = params.listingPhotoCount ?? 0;
  const extraCount = params.extraPhotoCount ?? 0;
  const totalPhotos = listingCount + extraCount;

  /**
   * Whether these photos are OF a property, which decides whether the agent may
   * source property imagery of its own.
   *
   * It used to be `listingPhotoCount > 0`, and that number is zero on every
   * listing video. The editor loads the listing's photos into its grid so they
   * can be seen and removed, so they come back in extraPhotoUrls, and
   * create-blog then subtracts anything the editor already sent to avoid
   * counting a photo twice — correct for the count, fatal as a gate. Every
   * listing therefore took the lenient branch, which does not merely omit the
   * rule: it says stock b-roll is allowed between photos. We told it to invent
   * the backyard.
   *
   * Asked of the project now, not inferred from a residual count.
   */
  const propertyPhotos = totalPhotos > 0 && params.isListing;

  /**
   * Photo-led layout only makes sense with a presenter to inset and photos to
   * put behind them, so it is gated on both rather than trusted to the caller.
   */
  const pipMode = !!params.pipLayout && params.hasAvatar && totalPhotos > 0;

  /** Upright twin, widescreen canvas: inset over b-roll, never a split screen. */
  const twinInset = !!params.uprightTwinInset && params.hasAvatar && !pipMode && !params.isShortForm && !params.isSquare;

  /**
   * The photo rules, at the front of the tail. Rewritten shorter on 2026-10-22,
   * most important first: on a listing render the prompt hit its 9,800-character
   * cap with only 621 of the tail kept, which cut these off before the rule
   * that forbids invented property imagery.
   */
  const photoBlock = totalPhotos > 0
    ? `
ATTACHED PHOTOS — PRIMARY B-ROLL (${totalPhotos}${params.isListing ? `, of ${params.listingAddress || "the listing"}` : ""})
${propertyPhotos
  ? `- These are the ONLY property visuals allowed: every home, room, yard or street shot comes from them. Never add stock, generated or invented property imagery, not even as a transition or background. If the narration outruns them, re-use them or cut to a plain branded text card.
`
  : ""}- Use all ${totalPhotos}, each in at least one scene, time split evenly; shorten the holds rather than drop a photo.
- Each photo fills the frame (cover scaling, never letterboxed), with slow Ken Burns motion, matched to the sentence describing it.
${propertyPhotos
  ? "- Non-property b-roll (maps, lifestyle) only where the script is not describing the home."
  : "- Never replace them with stock or generated imagery; stock only between photos as transitions."}`
    : "";

  const monthName = new Date().toLocaleString("en-US", { month: "long" });

  // ── HEAD: must-have instructions + the full narration script. Never trimmed. ──
  //
  // On the verbatim rule, deliberately against HeyGen's own advice: their Video
  // Agent guide calls it mandatory to declare the script "a concept and theme to
  // convey — not a verbatim transcript", with "full creative freedom to expand,
  // elaborate, add examples". Do not add that here.
  //
  // This is regulated advertising. An agent free to elaborate invents
  // statistics, neighbourhood claims and school or demographic references — the
  // exact things the FAIR HOUSING block forbids — and talks over the user's own
  // CTA and contact details. Verbatim delivery is what makes those compliance
  // rules worth anything.
  //
  // The failure that directive guards against is dead air, and DURATION already
  // covers it: filler and silent gaps are banned, and no target runtime is ever
  // stated, so there is nothing for the agent to pad towards.
  /**
   * What the video should LOOK like, as opposed to what it must not do.
   *
   * The rest of this prompt is prohibitions. There was one STYLE block and it
   * lived in the tail, which is trimmed blind at the character cap — on a
   * listing render the photo rules alone exhausted the budget, so the only art
   * direction in the prompt never reached the agent at all. Every scene came
   * back on a plain white canvas. That is not the agent ignoring a look; it is
   * the agent never being given one.
   *
   * Written as HeyGen's prompting guide describes: a named direction, art
   * direction, motion, transitions, and a closing line for the feel. Colour and
   * type are deliberately NOT stated here — brand_kit_id is sent on the same
   * request and applies the agent's own palette and fonts deterministically,
   * which beats describing them in prose and then disagreeing with the kit.
   */
  // Tightened 2026-10-24 (same points, fewer words) to make room in the
  // never-trimmed head for the b-roll-matches-the-words and photo rules.
  const styleBlock = `STYLE — ${params.isShortForm ? "Social Property Cut" : "Local Property Feature"}
Calm, premium, editorial. Photos fill the frame in true natural colour, no grade (never washed-out, grey or teal-and-orange). Graphics sit on the bottom band (RULE #1) in the brand kit's colours and type. Slow, deliberate motion: a gentle push or drift on each photo; text rises into place and holds — no sliding, spinning, bouncing, shake, whip pans or fast zooms. ${params.isShortForm ? "Quick straight cuts, no dissolves" : "Straight cuts, an occasional half-second dissolve between subjects"}. Charts: bars for prices, lines for trends${toneVisual ? `; ${params.tone!.toLowerCase()}: ${toneVisual}` : ""}. Feel: ${params.isShortForm ? "immediate and confident" : "warm, confident, never salesy"}. Never a blank, white, grey or plain background. No captions or subtitles: SparkReels adds them afterward, in the bottom strip (the bottom 12%), so keep that strip empty.`;

  /**
   * Moved into the head on 2026-10-24 (the owner: "b-roll to match words is
   * important"). In the tail they were cut on most 2-minute renders: with
   * music and a look not registered at the canvas shape, 23 of the tail's
   * 1,220 characters survived.
   */
  const matchBlock = `B-ROLL MATCHES THE WORDS (RULE #3)
- Every cutaway shows what is being said at that moment: a room → that room; a street or neighborhood → that place; a number or price → that number on screen in the bottom band; a lifestyle benefit → show it.
- Change the shot when the topic changes. Never show one topic while narrating another.
- Footage must be of what is said: a named place or street → footage of that place; a price or figure → that figure on screen. No generic stock (couples, offices, staged rooms) where the narration is about a place, a number or the market.
- NEVER REPEAT: every b-roll shot is a different clip. No clip or footage appears twice in the video, not even trimmed or re-cropped.
- Not enough footage of the place itself? Use varied footage of the TOPIC (for stucco: home exteriors, stucco close-ups, an inspector at work; for a market: homes for sale, neighbourhood streets, interiors) in the region's style. A new relevant clip always beats a repeat; only a shot naming the place must be the place.${propertyPhotos ? `
- PROPERTY: the ${totalPhotos} attached photos${params.listingAddress ? ` of ${params.listingAddress}` : ""} are the ONLY property visuals. Never stock, generated or invented rooms, yards or exteriors. Use every photo, each with the sentence that describes it.` : ""}`;

  /**
   * Sits above the compliance block, which overrides everything. The last line
   * matters: asked to "show the website", the agent would otherwise draw a
   * made-up one, which misrepresents a real product.
   */
  const directionBlock = params.visualDirection ? visualDirectionBlock(params.visualDirection, totalPhotos > 0) : "";

  const head = `You are producing a professional real estate marketing video.

${orientationBlock}

${styleBlock}

${pipMode ? `PHOTO-LED LAYOUT — THE PROPERTY FILLS THE FRAME (RULE #1)
- The attached photos are the picture. Each one fills the whole ${canvasLabel} canvas edge to edge, with gentle Ken Burns motion, for the entire runtime.
- The presenter is a PICTURE-IN-PICTURE inset: a small rounded rectangle in a BOTTOM CORNER, about 25% of the frame width, over the photo. Animated and lip-synced, never a static image, and never full screen.
- The inset stays in the same corner for the whole video. Do not move it, do not cut to a full-screen presenter, do not remove it between photos.
- The inset holds ONLY the presenter, lip-synced, from first frame to last. Never put a photo, b-roll or graphic inside it.
- Because the presenter is small and low, overlays may use the upper two thirds freely. Keep captions in the bottom band and clear of the inset's corner.
- All ${totalPhotos} photos appear. With the photos on screen the whole time there is room for every one of them.

` : ""}${twinInset ? `UPRIGHT PRESENTER LAYOUT — B-ROLL FILLS THE FRAME (RULE #1)
- The presenter's footage is portrait (filmed upright). NEVER a split screen, and never the presenter side by side with footage or a panel.
- Full-screen LANDSCAPE b-roll fills the whole 16:9 canvas edge to edge for the entire runtime. Every clip is landscape; no portrait or square clips anywhere.
- The presenter is a PICTURE-IN-PICTURE inset in the BOTTOM-RIGHT corner: a rounded rectangle taller than it is wide, about 22% of the frame width, head to chest. Animated and lip-synced from first frame to last; never a static image, never full screen, never cropped at the head.
- The inset stays in the same corner for the whole video and holds ONLY the presenter. Never put b-roll, a photo or a graphic inside it.
- Overlays may use the upper two thirds freely. Keep captions in the bottom band, clear of the inset.

` : ""}${params.hasAvatar && !pipMode && !twinInset ? `TEXT SAFE ZONE — NOTHING MAY COVER THE PRESENTER'S FACE (RULE #1)
- EVERY text and graphic element — headlines, hooks, stats, charts, logos, badges, arrows — sits ENTIRELY inside the band from 12% to 25% up from the bottom of the canvas, on a full-width semi-transparent dark bar. The bottom 12% is kept empty for SparkReels' captions. The top 75% is a NO-OVERLAY ZONE: the presenter's head is there, and that holds even when they are only partly visible.
- A graphic too large for the band is SHRUNK to fit, or given a b-roll-only scene with the presenter off camera. Never enlarged into the face zone.
- The top 80% is NEVER empty. Behind every band of stats, charts or checklists, full-frame b-roll footage fills the canvas, not the presenter, and never a blank or plain-colour background.
- When in doubt, move it DOWN.

PRESENTER FRAMING (RULE #2)
- Head-and-shoulders to mid-chest, as a news anchor is framed: the head fills a QUARTER to a THIRD of the frame height, never more, with headroom above the hair.
- NEVER a face-only close-up; never crop the head, chin or ears. If the source is tighter, pull back and fill around them with a background.

AVATAR + B-ROLL INTERCUT (MANDATORY)
- When on camera the presenter is alone on a filled ${canvasLabel} canvas — no PiP, no corner bubble, no circular crop, no black bars — framed per RULE #2. Always the animated, lip-synced avatar; never a static image.
- If the presenter is ever shown in a circle or inset anyway, that shape holds ONLY the presenter, lip-synced, for as long as it is on screen. Never put a photo, b-roll or graphic inside it.
- Cut away to relevant b-roll every time the script mentions a property feature, neighborhood detail, statistic or lifestyle benefit, then cut back to the presenter. Never hold the presenter for the entire video.
${propertyPhotos
  ? `- SPLIT: roughly 30% presenter, 70% the attached photos. The property is the subject here and the presenter is the frame around it. All ${totalPhotos} photos must appear, and at an even split there is not enough screen time left to show them — half a short runtime divided by ${totalPhotos} photos is a fraction of a second each.`
  : "- SPLIT: roughly 30% presenter, 70% b-roll. The presenter opens, comes back for a few short moments, and closes; facts, figures and lists play over b-roll."}` : ""}${!params.hasAvatar ? `NO PRESENTER — VOICEOVER ONLY (RULE #1)
- This video has NO on-screen presenter. Do NOT place any person, avatar, host, narrator, spokesperson or talking head in any scene — not full screen, not in a corner, not in an inset, not for one frame. No avatar was supplied and none may be substituted.
- The narration is voiceover over visuals for the entire runtime. Every scene is imagery, footage or a text card.
- With no face to protect, overlays may use the frame freely — but keep captions in the lower third and leave the middle clear for the subject of the shot.` : ""}

${matchBlock}

${directionBlock}LOCATION ACCURACY —${locationOr}, ${monthName}
- Any establishing shot, aerial or street scene must be OF ${locationOr}, never another town or a generic stand-in, and must be believable there during ${monthName}: correct season, foliage, weather, daylight, architecture, materials and terrain. Nothing the area does not genuinely have.
- Unsure whether something fits? Use a neutral interior or an ordinary residential street — never invent dramatic or exotic scenery.

FAIR HOUSING + NAR COMPLIANCE (OVERRIDES EVERY OTHER INSTRUCTION)
- Never imply preference or limitation based on race, color, religion, sex, gender identity, sexual orientation, disability, familial status or national origin.
- No steering language ("perfect for a young family", "great for singles", "ideal for retirees", "safe neighborhood", "family-friendly", "exclusive community").
- Never cite crime rates, an area's demographic/religious makeup, religious institutions, or school quality as selling points.
- People shown in b-roll must be diverse and inclusive.
- Keep claims truthful (NAR Article 12) — never exaggerate or fabricate statistics.
- Render the script as written, but add no non-compliant visuals or overlays of your own.

SCENE 1 — TITLE CARD (this frame is also the thumbnail)
${pipMode
  ? `- The best exterior shot among the attached photos, full-screen, with the presenter already in their corner inset. The HOUSE is the thumbnail, not the presenter.`
  : twinInset
  ? `- A strong full-screen landscape establishing shot of ${locationOr}, with the presenter already in their bottom-right inset.`
  : params.hasAvatar
  ? `- The talking presenter alone on a filled ${canvasLabel} canvas, framed per RULE #2 — the avatar IS the thumbnail; no separate background photo.`
  : `- The strongest available visual, full-screen and filling the entire ${canvasLabel} canvas. No presenter, no person, no talking head.`}
- MANDATORY OVERLAY: a full-width dark semi-transparent bar in the band from 12% to 25% up from the bottom, containing this EXACT text in large bold white letters: ${params.hookText ? `"${params.hookText}"` : '"Your Local Real Estate Expert"'}. It must stay visible for all of Scene 1. Do not omit it or change the wording. Style it as a bold, scroll-stopping social hook.
- No other text on this card. Narration begins immediately on the first frame — never hold a silent intro.

${params.noContactCard ? NO_CONTACT_FINAL : `FINAL SCENE — CTA CONTACT CARD${params.logoUrl ? `
- Display the attached agent/brokerage logo LARGE and prominently (top-left or top-center): at least one fifth of the frame width, about one and a half times a typical logo size, never small or tucked into a corner.` : ""}
- On-screen only, never narrated: ${contactLine}
- Show phone numbers exactly as provided — no leading "1", no country code.
- Bold CTA headline: "${ctaText}"${params.isListing ? `
- In small white text along the bottom of the card, on-screen only and never spoken: "Equal Housing Opportunity"` : ""}
${pipMode
  ? "- A photo of the property fills the frame behind the card, presenter still in their corner inset. Never black bars."
  : twinInset
  ? "- Landscape b-roll fills the frame behind the card, presenter still in their bottom-right inset. Never black bars."
  : params.hasAvatar
  ? "- Presenter framed per RULE #2, or beside the card; fill the canvas with a background (blurred footage or b-roll) — never black bars."
  : "- Fill the whole canvas behind the card with imagery already used in this video — never black bars, and still no presenter."}

`}DURATION (CRITICAL)
- Maximum ${params.isLongForm
  ? "40 scenes; vary the visuals every 20–30 seconds to hold attention"
  // A flat 10 was the real photo cap, and a contradiction: the block above
  // asks for one scene per photo, so twelve photos against a ten-scene
  // ceiling meant two photos had nowhere to go — and with the presenter
  // taking scenes of their own, closer to five did. Room for every photo,
  // the title card, the contact card and the presenter's cutaways.
  : `${Math.max(10, totalPhotos + 4)} scenes`}.${params.isLongForm ? "" : `
- HARD CEILING: no longer than ${MAX_SHORT_MINUTES} minutes. Never pad: no extra, repeated or held shots, no places the script doesn't name, no stretched pauses.`}
- Speak 100% of the narration below, word for word, at a natural ~145 wpm. Never summarize, shorten or speed-read it; the video ends only after the final word.
- No intro music, countdown, silent title scene or gaps.

DETAILS
- Agent: ${params.agentName || "Local Real Estate Agent"}${params.brokerage ? ` · ${params.brokerage}` : ""} · Market: ${locationOr}
- Audience: ${params.audience || "Mixed"} · Style: ${params.tone || "Modern"}
${params.noContactCard ? "- Show no phone numbers, website or contact details anywhere in the video." : `- DISPLAY ONLY, never spoken:${params.phone1 ? ` Mobile ${params.phone1}` : ""}${params.phone2 ? ` · Office ${params.phone2}` : ""}${params.website ? ` · Web ${params.website}` : ""}`}

NARRATION SCRIPT — SPEAK THIS EXACTLY, ONCE, IN FULL
Speak the opening line only once. Never speak headline, title-card or overlay text, phone numbers, emails or URLs (display only), and add no contact details. Read every word as written; never spell out letters. The voiceover starts with the first words below:

${params.script}
`;

  /**
   * TAIL: sliced to whatever the head leaves, and sliced from the FRONT — so
   * this is ordered by how much each block matters, not by how a video is made.
   *
   * That ordering is the whole point. Head and tail share one 9,800-character
   * cap, and a realistic avatar short leaves a few hundred characters for a
   * ~3,100-character tail. Whatever sits at the bottom is not "trimmed on long
   * prompts" — it is absent from every render. Under the old order that was the
   * photo rules, the pronunciation rules and the caption request, which is why
   * HeyGen was never actually told not to invent property imagery.
   *
   * So: photos first (a house that is not this house misrepresents the
   * listing), then the rules that keep phone numbers out of the voiceover, then
   * the caption request — which was the last bullet of STYLE and so had been
   * falling off every render, which is why captions have to be burned in
   * afterwards. Style and the closing flourish last, where losing them costs
   * nothing.
   *
   * The PDF block is dead last for exactly the reason it must not be first: it
   * runs to 2,000 characters, so at the front it consumed the entire slice and
   * took every rule below it down with it.
   */
  // VISUAL SYNC moved into the head as RULE #3 (2026-10-24).
  const tail = `${photoBlock}${propertyPhotos ? "" : `

B-ROLL CONTENT — ${locationOr} aerials and establishing shots, residential streets and curb appeal, interiors, lifestyle scenes.
- MEDIUM: real places → stock footage; numbers and trends → motion graphics; abstract ideas → AI-generated.`}${audienceVisual ? `
- Audience (${params.audience}): ${audienceVisual}` : ""}${params.keywords.length > 0 ? `
- Emphasis: ${params.keywords.slice(0, 5).join(", ")}` : ""}

${params.pdfContent ? `

PDF REFERENCE (supplemental context for b-roll, on-screen stats and talking points)
${params.pdfContent}` : ""}`;

  return { head, tail };
}

export async function startRender(
  user: RenderCaller,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: Record<string, any>,
  /** Set when the waiting line is starting this, so it is not put back in line. */
  opts: { queueId?: string; lookRetried?: boolean } = {},
): Promise<NextResponse> {
  // When this attempt began, so a refusal can tidy up only what it made.
  const attemptStartedAt = new Date().toISOString();
  const { projectId, videoType = "blog_long", script, cta, lookId, hook: requestHook, musicUrl, pdfUrl, pdfText, extraPhotoUrls, engine, longForm, captions = true, pipLayout, renderMode, avatarStyle, twinBackground } = body;
  /** "full" | "chest": open a listing video with the agent in front of the home (2026-10-24). */
  const openerStyle = parseOpenerStyle(body.opener);

  /**
   * "Nobody on screen" is a decision, not an omission.
   *
   * This route used to read voice-only out of a missing lookId, which made the
   * absence of a field carry the whole meaning: any path that still had a look
   * in hand — a stale piece of state, a screen that forgot to clear it —
   * produced a face in a video that had asked for none, and there was nothing
   * here that could tell the difference. When the request says voice_only, the
   * look is dropped whatever else arrived with it.
   */
  const voiceOnly = renderMode === "voice_only";
  // Long AI videos (up to 8 min) were retired on 2026-11-13, the owner's call:
  // plans give more 2-minute videos instead. A request still asking for
  // longForm (an old tab, a saved link) renders as a standard video and uses
  // one ordinary video; the long branches below are left in place, unused.
  const isLongForm: boolean = false;
  // engine "direct" routes to HeyGen's v3 Direct Video API (single talking-head)
  // instead of the default Video Agent.
  //
  // Long-form ALWAYS uses Direct Video. The Video Agent carries the narration
  // inside its prompt, which caps out around 800 words (~5.5 min) — short of the
  // advertised 8-minute length, and the
  // overflow would be trimmed away. Direct Video takes the script as its own
  // field, so the full script is spoken; visuals come from the user's uploaded
  // photos, composited behind the avatar after rendering.
  const engineIsDirect = engine === "direct" || isLongForm;
  // Logged unconditionally, not just on the branch taken. A user who expects
  // Video Agent (chose a short format) and lands on Direct Video with no
  // explanation is currently unanswerable — the request body that decided it
  // is gone. This makes engine/longForm/videoType, exactly as submitted,
  // greppable by project id after the fact.
  console.log(
    `[create-blog] project=${projectId} videoType=${videoType} engine=${engine ?? "(none)"} ` +
    `longForm=${longForm ?? "(none)"} isLongForm=${isLongForm} → ${engineIsDirect ? "Direct Video" : "Video Agent (unless the project is verbatim)"}`,
  );
  /**
   * The Video Agent's photo budget, which is about render time rather than
   * screen time — more files means more scene planning, and the job auto-fails
   * at 30 minutes.
   *
   * The photo-led experiment raises it to the full 12, because fitting twelve
   * is the entire question it is asking. That is also the part of the
   * experiment with a cost: if a twelve-photo job is what pushes a render past
   * the half-hour mark, this is where it happens.
   */
  const agentPhotoCap = pipLayout === true ? DIRECT_PHOTO_LIMIT : AGENT_PHOTO_LIMIT;
  // Capped at the same figure the Video Agent is allowed below, so a user who
  // uploads that many gets all of them. The old cap of 3 silently dropped the
  // rest with nothing in the UI saying so.
  const safeExtraPhotos: string[] = Array.isArray(extraPhotoUrls)
    ? extraPhotoUrls.filter((u) => typeof u === "string").slice(0, agentPhotoCap)
    : [];
  if (!projectId) return NextResponse.json({ error: "projectId required" }, { status: 400 });

  const admin = createAdminClient();

  const { data: projectData } = await admin
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!projectData) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  /**
   * One video per draft (2026-10-24, the owner's ask after Daniel Okiro's Halo
   * draft was made twice and charged twice). A project written as an
   * AutoSparks, Halo or email draft gets one video: once one is finished or
   * being made, another is refused here, whichever screen asked (the editor
   * opened from Setup or Edit script, or Approve). A failed one doesn't count.
   */
  const { data: draftRow } = await admin
    .from("autopilot_drafts")
    .select("id")
    .eq("project_id", projectId)
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (draftRow) {
    const { data: madeRow } = await admin
      .from("generated_videos")
      .select("id, render_status")
      .eq("project_id", projectId)
      .eq("user_id", user.id)
      .neq("render_status", "failed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const made = madeRow as { id: string; render_status: string | null } | null;
    /**
     * A remake the user asked for (2026-10-29, the owner's ask): once the
     * first video has finished, a deliberate remake (the editor's confirm, or
     * the AutoSparks Remake button) makes a new one, charged like any video.
     * One still being made is always refused, so a double press can't charge twice.
     */
    const remakeAllowed = body.remake === true && made?.render_status === "completed";
    if (made && !remakeAllowed) {
      return NextResponse.json({
        error: made.render_status === "completed"
          ? "This video is already made. Find it in My Sparks. Nothing was charged."
          : "This video is already being made. Find it in My Sparks. Nothing was charged.",
        code: "already_made",
        videoId: made.id,
      }, { status: 409 });
    }
  }

  const project = projectData as {
    id: string;
    title: string;
    project_type: string | null;
    ai_script: Record<string, unknown> | null;
    seo_data: Record<string, unknown> | null;
    listing_data: Record<string, unknown> | null;
    // Parsed at creation from the listing address or the typed market. The
    // authority on where the video is — see the location note further down.
    location_city: string | null;
    location_state: string | null;
  };

  const aiScript = project.ai_script as Record<string, unknown> | null;

  /**
   * A pasted script is verbatim forever, not only on the visit that pasted it.
   *
   * The engine used to be decided by `engine: "direct"`, which the editor read
   * out of the URL — so it survived exactly one navigation. Reopening a draft
   * from Drafts or My Content (neither links with a query) sent the same script
   * through the summarising agent instead, and a 2,900-character story came
   * back as an eight-second teaser with nothing on screen saying so. The
   * project now carries the answer itself.
   */
  const isVerbatimProject = (aiScript as { verbatim?: boolean } | null)?.verbatim === true;
  /**
   * The Agent Intro (2026-10-23): a plain talking head, never b-roll or
   * scenes, on Avatar V when the presenter is a Digital Twin.
   */
  const isAgentIntro = (aiScript as { kind?: string } | null)?.kind === "agent_intro";
  /**
   * Never for a voice-only video.
   *
   * Direct Video is the talking-head renderer: below, it falls back to the
   * account's own avatar when no look was requested, which is exactly the
   * substitution voice-only exists to prevent. A verbatim project that asks
   * for no presenter is better served by the agent reading it over b-roll
   * than by a face nobody asked for.
   */
  /**
   * "Avatar in circle", chosen for a script the AI wrote.
   *
   * The same look a pasted script gets: the agent in a corner circle, with a
   * scene behind them for each sentence. It is this renderer that makes it;
   * the agent builds a different kind of video altogether. Read off the
   * project like verbatim is, so it holds whichever page asks for the render.
   */
  const savedStyle = (aiScript as { avatar_style?: string } | null)?.avatar_style;
  // What the setup screen asked for this time, or what the project last had.
  const styleAsked = avatarStyle === "full" || avatarStyle === "circle" ? avatarStyle : savedStyle;
  const isCircleProject = styleAsked === "circle";
  /**
   * "Avatar full video", asked for by name.
   *
   * It can be chosen for a pasted script now, which used to go to Direct
   * Video whatever was asked: the owner wanted their own script with the
   * agent doing the b-roll. The agent is told to speak a script word for
   * word and does at these lengths; the one that came back as a teaser was
   * several times longer than the script cap that applies here. A long video
   * is still Direct Video: the agent cannot carry a script that size.
   */
  const wantsFull = styleAsked === "full" && !isLongForm;
  let useDirectVideo = (isLongForm || (!wantsFull && (engineIsDirect || isVerbatimProject || isCircleProject))) && !voiceOnly;
  if (isAgentIntro && !voiceOnly) useDirectVideo = true;
  if (voiceOnly && (engineIsDirect || isVerbatimProject)) {
    console.log(`[create-blog] project=${projectId} asked for voice only — not using Direct Video, which would supply a face`);
  }
  if (isVerbatimProject && wantsFull) {
    console.log(`[create-blog] project=${projectId} is a pasted script sent to the Video Agent, as asked (Avatar full video)`);
  }
  if (isVerbatimProject && !engineIsDirect && !wantsFull) {
    console.log(`[create-blog] project=${projectId} is verbatim — Direct Video, whatever the request asked for`);
  }
  const seoData = project.seo_data as Record<string, unknown> | null;
  const listingData = project.listing_data as Record<string, unknown> | null;
  /**
   * The listing's own photos, minus anything the editor is already sending.
   *
   * The editor loads these into its photo grid so they can be seen, removed
   * and reordered — which means they arrive again in extraPhotoUrls. Merged
   * blindly, one photo counted twice, and against the Video Agent's five-photo
   * budget that meant five slots holding two or three pictures.
   *
   * The editor's copy wins where they overlap: it reflects what was actually
   * chosen, including a removal.
   */
  const sentByEditor = new Set(
    Array.isArray(extraPhotoUrls)
      ? extraPhotoUrls.filter((u): u is string => typeof u === "string")
      : [],
  );
  const listingPhotos = ((listingData?.photoUrls as string[] | undefined) ?? []).filter(
    (u) => typeof u === "string" && u.startsWith("http") && !sentByEditor.has(u),
  );

  const title =
    videoType === "youtube_16x9"
      ? ((seoData?.youtube_title as string) || (aiScript?.title as string) || project.title)
      : ((aiScript?.title as string) || project.title);

  // The opening line and the title are said once, never again further in
  // (2026-11-11). A pasted script is read word for word except that a line it
  // says twice is said once (2026-11-18, the owner's ask: no script, however
  // it is made, repeats).
  const scriptIn = script || (aiScript?.script as string) || project.title;
  const rawScript = isVerbatimProject ? dropRepeatedLines(scriptIn) : dropRepeatsOfOpening(scriptIn, title);

  const { data: profileData } = await admin
    .from("profiles")
    .select("heygen_voice_id, voice_sample_url, heygen_photo_id, heygen_digital_twin_look_id, avatar_url, logo_url, full_name, company_name, phone, company_phone, location_city, location_state, website, voice_clone_id, credits_remaining, long_credits_remaining, purchased_short_videos, purchased_long_videos, role, subscription_tier, plan_perks, heygen_brand_kit_id, first_video_generated_at, heygen_look_wide, heygen_look_tall, twin_wide_mode, twin_footage_layout, twin_default_bg,twin_consent_needed, twin_outfit_look_ids, twin_upright, heygen_twin2_look_id, twin2_upright, twin2_consent_needed, time_zone")
    .eq("id", user.id)
    .single();

  const profile = profileData as {
    twin_consent_needed: boolean | null;
    heygen_voice_id: string | null;
    voice_sample_url: string | null;
    heygen_photo_id: string | null;
    heygen_look_wide: string | null;
    heygen_look_tall: string | null;
    heygen_digital_twin_look_id: string | null;
    /** AI outfits made from the twin (2026-10-28); treated as the twin. */
    twin_outfit_look_ids: string[] | null;
    /** Measured from the training clip (2026-10-29); null = not known, treated as upright. */
    twin_upright: boolean | null;
    /** The second Digital Twin, the other shape (2026-10-29, paid plans). */
    heygen_twin2_look_id: string | null;
    twin2_upright: boolean | null;
    twin2_consent_needed: boolean | null;
    avatar_url: string | null;
    logo_url: string | null;
    heygen_brand_kit_id: string | null;
    full_name: string | null;
    company_name: string | null;
    phone: string | null;
    company_phone: string | null;
    location_city: string | null;
    location_state: string | null;
    website: string | null;
    voice_clone_id: string | null;
    credits_remaining: number;
    long_credits_remaining: number;
    purchased_short_videos: number;
    purchased_long_videos: number;
    role: string | null;
    subscription_tier: string | null;
    first_video_generated_at: string | null;
    /** Horizontal twin videos: on a background (new) or in the circle (2026-10-24). */
    twin_wide_mode: string | null;
    /** Where a see-through twin stands in front of the footage (2026-10-31). */
    twin_footage_layout: string | null;
    twin_default_bg: unknown;
    time_zone: string | null;
    /** Extras on top of the plan (migration 128). */
    plan_perks: string[] | null;
    /** A linked account's twin picked for this video; in memory only (2026-12-12). */
    borrowed_twin_look_ids?: string[] | null;
  } | null;

  /**
   * A linked account's approved Digital Twin (2026-12-12, the owner's ask):
   * treated as this account's own twin for this video. It is already
   * approved, so its approval flags are its own account's, never this one's.
   */
  let borrowedTwin: LinkedTwin | null = null;
  if (profile && lookId && !isTwinLook(lookId, profile)) {
    borrowedTwin = (await linkedTwins(admin, user.id).catch(() => [] as LinkedTwin[])).find((t) => t.lookId === lookId) ?? null;
    if (borrowedTwin) profile.borrowed_twin_look_ids = [borrowedTwin.lookId];
  }

  // Auto-register the headshot with HeyGen if avatar_url exists but heygen_photo_id is not yet set
  if (profile && !profile.heygen_photo_id && profile.avatar_url) {
    try {
      const photoId = await uploadTalkingPhoto(profile.avatar_url);
      await admin.from("profiles").update({ heygen_photo_id: photoId }).eq("id", user.id);
      profile.heygen_photo_id = photoId;
    } catch (err) {
      console.warn("[create-blog] HeyGen auto-register failed:", err);
    }
  }

  /**
   * No presenter at all (2026-10-23): setup can now be left for later, so
   * say it plainly before anything is charged, rather than failing the render.
   */
  if (profile && !voiceOnly && !lookId && !profile.heygen_photo_id && !profile.avatar_url && !profile.heygen_digital_twin_look_id) {
    return NextResponse.json(
      { error: "Add your headshot first. It's your on-screen presenter.", code: "no_headshot" },
      { status: 409 },
    );
  }

  // Backfill the two format looks for anyone whose avatar predates them. Same
  // shape as the auto-register above, and for the same reason: the alternative
  // is asking every existing user to re-upload a headshot they already gave us.
  if (profile?.heygen_photo_id && profile.avatar_url
      && (!profile.heygen_look_wide || !profile.heygen_look_tall)) {
    const ids = await registerFormatLooks(user.id, profile.heygen_photo_id, profile.avatar_url);
    if (ids.wide) profile.heygen_look_wide = ids.wide;
    if (ids.tall) profile.heygen_look_tall = ids.tall;
  }

  if (!profile?.heygen_photo_id) {
    return NextResponse.json(
      { error: "Avatar photo not set up. Go to Settings → Profile and upload your photo to generate videos." },
      { status: 400 },
    );
  }

  const isAdmin = hasAdminPerks(profile.role);

  // ── Script length by plan ─────────────────────────────────────────────────
  // Short videos: about 3 min on every plan (standardMaxWords is 400 words
  // regardless of tier). Long videos: 8 min.
  // on any plan. Word counts assume a natural ~145 wpm delivery. Short videos
  // also have a hard technical ceiling — they render on the Video Agent, whose
  // prompt carries the script, so past ~4 min the quality instructions get
  // squeezed out (see the head/tail budget below).
  const tier = profile.subscription_tier ?? "free";
  // Admins get the highest cap regardless of tier — otherwise an admin whose
  // tier is "free" is silently held to 3 minutes, which breaks the long-video
  // testing that being an admin is for. (canUseDigitalTwin already does this;
  // this cap was the one place still keyed on tier alone.)
  // Short form is 500 words on every plan now, admin included — the split
  // bought ~25 seconds of extra video and cost a second set of length rules.
  // Long form still varies: Direct Video takes the script as a separate field
  // with no prompt budget, so admins get HeyGen's ~15-minute ceiling for tests.
  const shortFormMaxWords = MAX_SHORT_WORDS;
  const longFormMaxWords = isAdmin ? MAX_LONG_FORM_SCRIPT_WORDS_ADMIN : MAX_LONG_FORM_SCRIPT_WORDS;
  // An Agent Intro is 30 seconds (the owner's call, 2026-10-23): about 80
  // words at most, however much the script was edited.
  const maxScriptWords = isAgentIntro ? 80 : isLongForm ? longFormMaxWords : shortFormMaxWords;

  /**
   * Whether the closing ask has to come out of the script's own budget.
   *
   * It does on the Video Agent, where script and instructions share one prompt:
   * every word of narration is a word the quality rules do not get.
   *
   * It does not on Direct Video. There the script is a separate field with no
   * prompt budget — the same reason long form is capped at 1,160 rather than
   * 400 — so the only thing a longer script costs is runtime. A pasted script
   * renders on Direct Video whatever format it is, and was still being held to
   * a limit that exists for a renderer it never touches: 400 words minus a
   * 111-word CTA left 289, and the user was told to cut a script they had
   * written to fit the number on screen.
   *
   * So the body keeps its full allowance and the CTA extends the video, capped
   * at the slot the plan already advertises — 400 words is ~2.8 minutes and
   * the standard slot is 4, so there is room for a closing ask without
   * promising anything new.
   */
  const ctaOnTop = engineIsDirect && !isLongForm;
  const slotWords = Math.round(standardMaxMinutes() * WPM);

  // The CTA arrives separately and is appended AFTER the body clamp. It lives
  // at the end of the spoken script, so a plain tail-clamp used to silently
  // delete it whenever the body ran long — the "missing CTA in video" bug.
  const ctaText = typeof cta === "string" && cta.trim() ? clampScript(normalizeScriptForTTS(cta.trim()), 200) : "";
  const ctaWordCount = ctaText ? ctaText.trim().split(/\s+/).length : 0;
  const bodyScript = clampScript(
    // The script's own closing line dropped when it IS the CTA, which on a
    // listing it reliably was — the script prompt asked for a closing ask and
    // the JSON asked for a separate cta field, so the model wrote both and the
    // append below said it twice. dropDuplicateHook has guarded the opening
    // for a while; this is the same guard at the other end, and it also
    // repairs drafts written before the prompt was fixed.
    normalizeScriptForTTS(dropDuplicateCta(ctaText, rawScript)),
    // On Direct Video the CTA rides on top of the script's own allowance
    // rather than eating into it — bounded by the advertised slot so a long
    // CTA cannot stretch a standard video past what the plan promises.
    ctaOnTop
      ? Math.max(50, Math.min(maxScriptWords, slotWords - ctaWordCount))
      : Math.max(50, maxScriptWords - ctaWordCount),
  );
  const safeScript = ctaText ? `${bodyScript}\n\n${ctaText}` : bodyScript;

  // Log the delivered script length so a short render can be diagnosed as
  // "script was short" vs "HeyGen under-delivered the full script".
  const scriptWordCount = safeScript.trim().split(/\s+/).filter(Boolean).length;
  console.log(`[create-blog] script sent: ${scriptWordCount} words (~${Math.round(scriptWordCount / 145 * 60)}s at 145wpm), tier=${tier}, cap=${maxScriptWords}, videoType=${videoType}`);

  // Short and long are separate allowances, and within each the monthly plan
  // balance is spent before purchased add-ons (the plan balance expires at the
  // end of the cycle; purchased videos never do).
  const videoKind: VideoKind = isLongForm ? "long" : "short";
  const charge = chargeFor(profile, videoKind);
  const creditCost = 1;
  /**
   * Producer and Influencer get one Agent Intro a calendar month free (the
   * owner's call, 2026-10-23); more that month use a short video. Creator
   * and free plans spend a video as usual. A failed one never counts.
   */
  let introFree = false;
  if (isAgentIntro && !voiceOnly && (tier === "agent" || tier === "pro")) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { count } = await admin
      .from("generated_videos")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .gte("created_at", monthStart.toISOString())
      .eq("metadata->>credit_source", "intro_free")
      .neq("render_status", "failed");
    introFree = (count ?? 0) === 0;
  }

  /**
   * A free remake (2026-11-15, the owner's approved plan): the video check
   * found a problem in this project's last render itself, so remaking it
   * doesn't use one of the agent's videos. Once per flagged video.
   */
  let remakeFree = false;
  let remakeOf: { id: string; metadata: Record<string, unknown> } | null = null;
  {
    const { data: flagged } = await admin
      .from("generated_videos")
      .select("id, metadata")
      .eq("project_id", projectId)
      .eq("user_id", user.id)
      .not("metadata->video_check->remake", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const f = flagged as { id: string; metadata: Record<string, unknown> | null } | null;
    const vc = (f?.metadata?.video_check ?? null) as { remake?: unknown; remake_used?: boolean } | null;
    if (f && vc?.remake && !vc.remake_used) {
      remakeFree = true;
      remakeOf = { id: f.id, metadata: f.metadata ?? {} };
    }
  }
  /**
   * Producer's unlimited AI Avatar in Circle (2026-11-22, the owner's approved
   * pricing): one a day uses none of their videos. Another that day uses a
   * monthly video like any other, the same way the free Agent Intro works, so
   * an automatic draft never fails just for being the day's second.
   */
  const circleVideo = useDirectVideo && !wantsFull && !isAgentIntro && !isLongForm && !voiceOnly;
  const circleOnPlan = circleVideo && !isAdmin && !remakeFree && hasUnlimitedCircle(tier, profile.plan_perks);
  const circleFree = circleOnPlan && await circleFreeToday(admin, user.id, tier, profile.time_zone, profile.plan_perks);
  /**
   * One free redo per project within 48 hours (2026-11-25, the owner's
   * approved plan; lib/utils/free-redo.ts). Asked last, so a video that's
   * free for another reason never spends the redo.
   */
  const redoFree = !isAdmin && !introFree && !remakeFree && !circleFree
    && await freeRedoFor(admin, user.id, projectId, tier);
  /** Free by any rule: nothing is taken from the plan. */
  const freeByRule = introFree || remakeFree || circleFree || redoFree;

  /** Marks the flagged video's free remake as used, once the new render has started. */
  const useFreeRemake = async () => {
    if (!remakeOf) return;
    const vc = { ...((remakeOf.metadata.video_check ?? {}) as Record<string, unknown>), remake_used: true };
    await admin.from("generated_videos").update({ metadata: { ...remakeOf.metadata, video_check: vc } }).eq("id", remakeOf.id);
  };

  // Starts the free-trial clock (camera recording, AI Tools — see
  // lib/utils/free-trial.ts) the moment a free-tier user's first video is
  // actually generated, not at signup. Set once; a null check means this
  // never overwrites a clock that's already running.
  const userId = user.id;
  async function startFreeTrialClockIfNeeded() {
    if (tier !== "free" || profile?.first_video_generated_at) return;
    await admin.from("profiles").update({ first_video_generated_at: new Date().toISOString() }).eq("id", userId);
  }

  // Staff accounts have a monthly cap instead of a plan (2026-10-23).
  const capMsg = await staffCapMessage(admin, user.id, profile.role);
  if (capMsg) return NextResponse.json({ error: capMsg, code: "staff_cap" }, { status: 402 });

  if (!isAdmin && !charge && !freeByRule) {
    // `code` and `kind` let the client open the plan picker instead of
    // string-matching the message. Someone who just watched their free video
    // render is the most likely person to buy — a dead-end toast wastes that.
    return NextResponse.json(
      {
        code: "out_of_videos",
        kind: videoKind,
        tier,
        error: isLongForm
          ? "You've used all your long videos. Buy another for $29 in Billing, upgrade your plan, or record one free with the camera teleprompter."
          : circleOnPlan
            ? "You've made today's AI Avatar in Circle video. Your next one is free tomorrow, or buy more in Billing."
            : "You've used all your short videos. Buy more in Billing or upgrade your plan.",
      },
      { status: 402 },
    );
  }

  /**
   * The waiting line: behind anyone already in it, not ahead of them.
   *
   * After every check that could refuse the video, so nobody waits in line
   * only to be told they are out of videos. A video already waiting is not
   * queued twice; pressing Spark Video again updates what it will render.
   */
  if (!opts.queueId) {
    const waiting = await joinLineIfBusy(admin, user.id, projectId, body);
    if (waiting) return NextResponse.json({ queued: true, ...waiting }, { status: 202 });
  }

  await admin.from("projects").update({ status: "generating" }).eq("id", projectId);

  /**
   * No balance reading here any more, and none in store-video either.
   *
   * The idea was a before-and-after on the HeyGen wallet as a cross-check on
   * the rate table. Measured on a real render it does not work: a 2:14 video
   * that cost $4.45 by duration read 19.97 before and 21.98 after — the
   * balance went UP $2.01 mid-render. Concurrency, trial top-ups and whatever
   * else moves that number all land in the same subtraction, so the answer was
   * discarded as meaningless (correctly) every time.
   *
   * What it did cost was a HeyGen round-trip on the critical path of every
   * render, before anything had been submitted, for a figure never once used.
   *
   * The cost that IS recorded is duration × the engine's rate, in store-video.
   * That one is confirmed against a real invoice: 133.8s × $0.0333 = $4.45.
   */
  /** Which twin's approval flag this render is about (2026-10-29, two twins). */
  let twinConsentColumn: "twin_consent_needed" | "twin2_consent_needed" = "twin_consent_needed";
  try {
    const isShortForm = videoType === "reel_9x16" || videoType === "short_1x1";
    const orientation = isShortForm ? "portrait" : "landscape";

    // avatarId is only set when the client explicitly selected a look (Avatar + Voice mode).
    // Voice Only mode sends no lookId, so no avatar is placed on screen.
    const requestedLook: string | undefined = lookId || undefined;

    /**
     * Use the look registered at this canvas's shape.
     *
     * The presenter is rendered at the aspect its photo was registered with,
     * not the one the render asks for, so the wrong look is barred down the
     * sides of a landscape video or across the top and bottom of a reel — and
     * the agent's repair is to zoom into the face. Both shapes are registered
     * at upload; this picks between them.
     *
     * Substituted only when the look chosen IS one of these two. A deliberately
     * picked look — a different outfit, a digital twin — is left exactly as
     * asked for, whatever its shape, and choosing nothing still means nobody
     * on screen.
     */
    const formatLook = orientation === "portrait"
      ? profile.heygen_look_tall
      : profile.heygen_look_wide;
    /**
     * The main photo counts too for a Full screen video (2026-12-13, the
     * owner's yes): the Video Agent can't remove a background and used the
     * upright headshot as-is, white down both sides of a 16:9 video. Its
     * wide or tall copy fills the frame instead.
     */
    const pickedAFormatVariant = !!requestedLook
      && (requestedLook === profile.heygen_look_wide || requestedLook === profile.heygen_look_tall
        || (wantsFull && requestedLook === profile.heygen_photo_id));
    // Only ever a substitution, never an addition. No requested look means
    // Voice Only, where the whole point is that nobody is on screen —
    // resolving a default here would put a presenter into a video that asked
    // for none.
    let avatarId: string | undefined = voiceOnly || !requestedLook
      ? undefined
      : pickedAFormatVariant
        ? (formatLook || requestedLook)
        : requestedLook;

    /**
     * Two Digital Twins (2026-10-29, the owner's mockup): one filmed upright,
     * one sideways. Picking "the twin" means the one that fits this video, the
     * same way the headshot's wide and tall copies are swapped in above. A
     * twin's shape is measured from its training clip; unknown counts as
     * upright. The second twin is a paid-plan feature: a free account (or one
     * that dropped to free) always gets its first twin.
     */
    const twin1 = profile.heygen_digital_twin_look_id;
    const twin2 = profile.heygen_twin2_look_id;
    if (avatarId && (avatarId === twin1 || avatarId === twin2)) {
      avatarId = pickTwin({
        asked: avatarId, twin1, twin2,
        twin1Upright: profile.twin_upright, twin2Upright: profile.twin2_upright,
        portraitVideo: orientation === "portrait",
        paid: isPaidLevel(getAccessLevel(profile)),
      });
    }
    if (avatarId && avatarId === twin2) twinConsentColumn = "twin2_consent_needed";

    /**
     * "On my background" for a wide Avatar video (2026-10-29, the owner's
     * pick). An upright twin in 16:9 is otherwise a corner inset over b-roll
     * (the Video Agent); when the editor's Background choice asks for a
     * background, the twin stands full height on it instead, made the way
     * the Agent Intro is (Direct Video with the backdrop, no b-roll). Paid
     * plans only, like any twin Avatar video.
     */
    const bgAsked = parseChoice(twinBackground);
    const uprightTwinPicked = !!avatarId
      && ((avatarId === twin1 && profile.twin_upright !== false) || (avatarId === twin2 && profile.twin2_upright !== false)
        || (avatarId === borrowedTwin?.lookId && !borrowedTwin.outfit && borrowedTwin.upright !== false));
    if (wantsFull && !useDirectVideo && orientation === "landscape" && uprightTwinPicked
        && bgAsked && bgAsked.type !== "circle" && canUseTwinInFullVideo(tier, profile.role, profile.plan_perks)) {
      useDirectVideo = true;
      console.log(`[create-blog] project=${projectId} wide Avatar video, twin on a ${bgAsked.type} background (asked in setup)`);
    }

    // A horizontal Digital Twin used to be switched to Avatar in circle here
    // (2026-10-22). Retired 2026-10-24 (the owner's call, final): "Avatar video" always
    // uses the Video Agent, vertical or horizontal, Digital Twin included.
    // A horizontal twin is no longer switched to Avatar in circle here.

    // A Digital Twin in Avatar video is for paid plans; on the free plan it
    // works in Avatar in circle (2026-10-20, the owner's call). The editor
    // locks the tile; this holds for any other way a render is asked for.
    // Before anything is charged or written.
    if (!useDirectVideo && isTwinLook(avatarId, profile)
        && !canUseTwinInFullVideo(tier, profile.role, profile.plan_perks)) {
      return NextResponse.json({ error: TWIN_FULL_VIDEO_MESSAGE, code: "twin_full_paid" }, { status: 403 });
    }

    // A twin outfit is paid plans only (2026-10-28, the owner's call): an
    // account that made one and then dropped to free can't render with it.
    if (avatarId && (profile.twin_outfit_look_ids ?? []).includes(avatarId)
        && !canAccessFeature(getAccessLevel(profile), "twin_outfits")) {
      return NextResponse.json(
        { error: "Outfits for your Digital Twin come with a SparkReels plan. Choose your twin or another look, or see plans in Billing.", code: "twin_outfit_paid" },
        { status: 403 },
      );
    }

    // Not approved yet (2026-10-24, the owner's ask): asked for here, before
    // anything is written or charged, instead of HeyGen refusing the render
    // and leaving a failed video. Approving clears it (Settings, the editor's
    // Approve now, or a render HeyGen accepts).
    if (isTwinLook(avatarId, profile) && avatarId !== borrowedTwin?.lookId && profile[twinConsentColumn]) {
      return NextResponse.json(
        {
          error: "Your Digital Twin needs your one-time approval. Approve it, then press Spark It again. Nothing was charged.",
          code: "twin_consent_required",
          // Which twin (2026-10-29: two twins), so Approve now opens the right one.
          slot: twinConsentColumn === "twin2_consent_needed" ? 2 : 1,
        },
        { status: 409 },
      );
    }

    /**
     * Whether the presenter actually matches the canvas.
     *
     * The prompt's aspect rules — fill the frame, never zoom to gain width,
     * black bars are a failed render — exist for the mismatch. Dropping them
     * because the looks *should* match would remove the protection on exactly
     * the paths where it is needed: a crop that failed, a look still pending at
     * HeyGen, an account from before any of this existed. So the prompt follows
     * what happened rather than what was intended.
     */
    /**
     * The presenter's real shape (2026-10-29), for the Video Agent only.
     *
     * The twin itself: profiles.twin_upright, measured from its training clip
     * (HeyGen reports every twin as 1280x720); unknown means upright, which is
     * how twins are filmed. Any other look, a twin's AI outfit included: the
     * shape HeyGen reports. The owner's video that morning used a WIDE outfit
     * and was still sent the "presenter doesn't fit" rules, because only the
     * headshot's own wide/tall copies counted as fitting.
     */
    const lookShape: "portrait" | "landscape" | null = !avatarId || useDirectVideo
      ? null
      : avatarId === profile.heygen_digital_twin_look_id
        ? (profile.twin_upright === false ? "landscape" : "portrait")
        : avatarId === profile.heygen_twin2_look_id
          ? (profile.twin2_upright === false ? "landscape" : "portrait")
          : avatarId === borrowedTwin?.lookId && !borrowedTwin.outfit
            ? (borrowedTwin.upright === false ? "landscape" : "portrait")
            : await lookOrientation(avatarId);
    const canvasShape = videoType === "short_1x1" ? null : orientation === "portrait" ? "portrait" : "landscape";
    const avatarMatchesCanvas = !!avatarId
      && ((!!formatLook && avatarId === formatLook) || (!!lookShape && lookShape === canvasShape));

    /**
     * An upright twin (or upright outfit) in a widescreen video (2026-10-29).
     *
     * Given portrait presenter footage for a 16:9 canvas, the Video Agent built
     * a split screen — the presenter on one side, b-roll squeezed into the
     * other in mixed shapes. HeyGen confirmed the cause and said to state the
     * layout, so it is told: full-screen landscape b-roll with the twin as a
     * corner inset. A twin filmed sideways, or a wide outfit, fits the frame
     * and stays full screen.
     */
    const uprightTwinInset = !useDirectVideo && canvasShape === "landscape"
      && isTwinLook(avatarId, profile) && lookShape !== "landscape";
    if (uprightTwinInset) console.log(`[create-blog] project=${projectId} upright Digital Twin in 16:9 → corner inset over full-screen b-roll`);
    if (avatarId && !avatarMatchesCanvas) {
      console.warn(
        `[create-blog] presenter may not match the canvas (${orientation}, look=${avatarId}, ` +
        `wide=${profile.heygen_look_wide ?? "none"}, tall=${profile.heygen_look_tall ?? "none"}) ` +
        `— keeping the full aspect rules in the prompt.`,
      );
    }

    const dimension = DIMENSIONS[videoType as VideoType] || DIMENSIONS.blog_long;

    /**
     * Where the video is, which the prompt below asks HeyGen for b-roll of.
     *
     * The project's own columns come first. For a listing they are the only
     * correct answer: ai_script.location is the FULL STREET ADDRESS, and this
     * used to read part [0] of it as the city — so "24 Shagbark Ct E,
     * Harleysville, PA 19438" became city "24 Shagbark Ct E", state
     * "Harleysville", and PA vanished. That pair is `locationOr`, which the
     * prompt hands over four times as the place to find establishing shots
     * for. A street address is not somewhere footage exists of, which is how a
     * Harleysville tour came back with b-roll of nowhere in particular.
     *
     * The listing route already parses the address properly into these
     * columns. Parsing the script's location is the fallback, for older rows
     * and for market scripts whose location genuinely is "City, ST"; the
     * profile is the last resort, being where the agent works rather than
     * where the video is.
     */
    const scriptLocation = aiScript?.location as string | undefined;
    const parsedLoc = parseScriptLocation(scriptLocation);
    const city = project.location_city?.trim() || parsedLoc.city || profile.location_city || "";
    const state = project.location_state?.trim() || parsedLoc.state || profile.location_state || "";
    const aiKeywords = (aiScript?.keywords as string[]) || [];

    const hookText = requestHook || (aiScript?.hook as string) || undefined;
    const audience = (aiScript?.audience as string) || undefined;
    const tone = (aiScript?.tone as string) || undefined;
    const ctaPreference = (aiScript?.cta_preference as string) || undefined;
    // Formatted here, at the last point before the prompt, because this is the
    // contact card a viewer reads in a few seconds. Profiles hold whatever was
    // typed, which is usually ten bare digits, and "6104578698" went onto the
    // card exactly like that. De-duplicated after formatting so the same
    // number entered two different ways collapses to one line.
    // Mobile and office each from its own field (2026-10-24): PA requires the
    // brokerage's office number in ads, and the first number found used to be
    // called "Mobile" whichever it was. Shown once if they are the same.
    const mobilePhone = formatPhone(profile.phone);
    const officePhone = formatPhone(profile.company_phone);
    const phones = [mobilePhone, officePhone !== mobilePhone ? officePhone : ""];

    const listingAddress = (listingData?.address as string | undefined) || undefined;

    // HeyGen's Video Agent caps the prompt at ~10,000 characters; we stay under
    // 8,500 for margin. buildVideoAgentPrompt() returns two parts:
    //   head — format rules, safe zone, compliance, title/CTA cards, and the FULL
    //          narration script. Never trimmed.
    //   tail — refinement (visual sync, pronunciation, location, b-roll, style).
    //          Trimmed from the end if we run out of budget.
    // A previous version concatenated everything and blind-sliced at the cap,
    // which silently cut the narration script and every rule after it.
    // 9,800 sits just under HeyGen's ~10k ceiling: at 8,500 a normal 500-word
    // script left room for only ~17% of the refinement rules.
    const HEYGEN_PROMPT_LIMIT = 9800;
    let visualDirectionUsed: string | null = null;
    let visualDirectionNote: "left_out" | "shortened" | null = null;
    const promptParams = {
      script: safeScript,
      city,
      state,
      agentName: profile.full_name || undefined,
      brokerage: profile.company_name || undefined,
      audience,
      tone,
      ctaPreference,
      phone1: phones[0] || undefined,
      phone2: phones[1] || undefined,
      website: profile.website || undefined,
      logoUrl: profile.logo_url || undefined,
      keywords: aiKeywords,
      isShortForm,
      isSquare: videoType === "short_1x1",
      isLongForm,
      // avatarId, not lookId. This is the value that actually becomes
      // avatar_id in the payload, so keying the prompt off the raw request
      // field left the two able to disagree — and when they did, the payload
      // said no avatar while the prompt demanded one on screen, and HeyGen
      // resolved the contradiction with a presenter of its own. Voice-only
      // clears avatarId, so the prompt now clears with it.
      hasAvatar: !!avatarId,
      avatarMatchesCanvas,
      burnCaptions: captions !== false,
      hookText,
      listingAddress,
      listingPhotoCount: listingPhotos.length,
      extraPhotoCount: safeExtraPhotos.length,
      // The project itself, not a count that the editor's own photo grid zeroes.
      isListing: project.project_type === "listing_video" || !!listingData?.address,
      pipLayout: pipLayout === true,
      uprightTwinInset,
      noContactCard: body.contactCard === false,
    };

    const fullPdf = pdfText ? String(pdfText) : undefined;
    const pdfForPrompt = fullPdf?.slice(0, 2000);

    // Music instruction is prepended so trimming can never cut it off. The track
    // itself is attached as a file where the files list is built.
    const musicPrefix = typeof musicUrl === "string" && musicUrl.trim() ? MUSIC_PROMPT_INSTRUCTION : "";

    const plainPrompt = buildVideoAgentPrompt({ ...promptParams, pdfContent: pdfForPrompt });
    // The script always comes first: on-screen direction gets only the room
    // left beside it and is never the reason a word gets cut. What didn't fit
    // is recorded, so video_status can say so.
    const asked = cleanVisualDirection(body.visualDirection);
    const hasPhotos = promptParams.listingPhotoCount + promptParams.extraPhotoCount > 0;
    const fitted = asked
      ? fitVisualDirection(asked, HEYGEN_PROMPT_LIMIT - musicPrefix.length - plainPrompt.head.length - visualDirectionBlock("", hasPhotos).length)
      : "";
    visualDirectionUsed = fitted || null;
    visualDirectionNote = !asked ? null : !fitted ? "left_out" : fitted !== asked ? "shortened" : null;
    if (visualDirectionNote) console.warn(`[create-blog] project=${projectId} on-screen direction ${visualDirectionNote}: the script needs the room`);
    let { head, tail } = fitted ? buildVideoAgentPrompt({ ...promptParams, pdfContent: pdfForPrompt, visualDirection: fitted }) : plainPrompt;

    // If the script is so long that the head alone blows the budget (long-form),
    // shorten the SCRIPT at a sentence boundary and rebuild. The agent carries the
    // script inside the prompt, so there is no way around the cap — but ending on
    // a complete sentence beats slicing the prompt mid-word (which used to drop
    // the script and every rule after it).
    if (musicPrefix.length + head.length > HEYGEN_PROMPT_LIMIT) {
      const overflow = musicPrefix.length + head.length - HEYGEN_PROMPT_LIMIT;
      const keep = Math.max(200, safeScript.length - overflow);
      const cut = safeScript.slice(0, keep);
      const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
      const trimmedScript = (lastStop > 200 ? cut.slice(0, lastStop + 1) : cut).trim();
      console.warn(
        `[create-blog] script too long for the Video Agent prompt ` +
        `(${scriptWordCount} words). Trimmed to ~${trimmedScript.split(/\s+/).length} words at a ` +
        `sentence boundary. Use engine="direct" to deliver long scripts in full.`,
      );
      ({ head, tail } = buildVideoAgentPrompt({ ...promptParams, script: trimmedScript, pdfContent: pdfForPrompt }));
    }

    const room = HEYGEN_PROMPT_LIMIT - musicPrefix.length - head.length;
    const prompt = musicPrefix + head + (room > 0 ? tail.slice(0, room) : "");

    console.log(
      `[create-blog] prompt ${prompt.length}/${HEYGEN_PROMPT_LIMIT} chars ` +
      `(head ${head.length}, tail ${Math.max(0, Math.min(room, tail.length))}/${tail.length} kept)`,
    );

    const callbackUrl = buildCallbackUrl();

    // ── Direct Video path (opt-in via engine="direct") ──────────────────────────
    // Experimental: HeyGen v3 Direct Video — a single talking-head from the
    // avatar look + a HeyGen voice + the full script. No photo/b-roll
    // composition (that's the Video Agent's job); used to compare raw avatar
    // output. Polled single-step via getVideoV3Status (render_provider tag).
    if (useDirectVideo) {
      // Resolve the avatar: explicit look → the user's digital twin → the
      // first completed look in their photo-avatar group. Direct Video always
      // needs an avatar, but paste-script users may not have picked one, so we
      // fall back to their default rather than erroring.
      // Digital twins are Agent/Pro only. Someone who trained one and then
      // downgraded still has the look id on their profile, so gate it here too
      // — the id is deliberately NOT cleared, so upgrading restores the twin
      // without retraining.
      const twinAllowed = canUseDigitalTwin(tier, profile.role, profile.plan_perks);
      const twinLookId = profile.heygen_digital_twin_look_id;
      if (!twinAllowed && twinLookId) {
        console.log(`[create-blog] Digital twin ignored — tier=${tier} is not Agent/Pro; using photo avatar.`);
      }

      // A client can pass any lookId, so drop an explicitly-requested twin too
      // — checking only the profile fallback would leave the gate bypassable.
      const requestedAvatar = !twinAllowed && isTwinLook(avatarId, profile) ? undefined : avatarId;

      let directAvatarId = requestedAvatar || (twinAllowed ? twinLookId : null) || undefined;
      if (!directAvatarId && profile.heygen_photo_id) {
        try {
          const looks = await getAvatarLooks(profile.heygen_photo_id);
          const ready = looks.find((l) => l.status === "completed") || looks[0];
          if (ready?.id) directAvatarId = ready.id;
        } catch (e) {
          console.warn("[create-blog] Direct avatar resolution failed:", e instanceof Error ? e.message : e);
        }
      }
      if (!directAvatarId) throw new Error("Set up your avatar in Settings → Brand Profile to generate a talking-head video.");
      console.log(`[create-blog] Direct Video path (engine=direct) — avatar ${directAvatarId}`);

      /**
       * A Digital Twin full size on a background (2026-10-24, the owner's
       * mockup). A twin is filmed upright, so a horizontal twin video was
       * made as Avatar in circle. HeyGen now removes the twin's own
       * background and puts the agent's chosen one behind them, full height.
       * For "Avatar video" and the Agent Intro, as the agent's Wide videos
       * setting says (on a background unless they chose the circle); for a
       * long video only when this video asked for a background, since long
       * videos lean on the agent's photos. No photos, clips or scenes go
       * behind it: the background is the picture.
       */
      const twinChoice = parseChoice(twinBackground);
      const twinOnBackground = isTwinLook(directAvatarId, profile)
        && orientation === "landscape" && !voiceOnly
        && (wantsFull || isAgentIntro || (isLongForm && !!twinChoice && twinChoice.type !== "circle"));
      /**
       * Or in front of this video's own photos and footage (2026-10-31, the
       * owner's mockup): HeyGen sends the twin see-through and store-video
       * lays them over the same b-roll a circle video gets, at the side or in
       * the corner. So the photos, stock and scenes below stay on.
       */
      const twinFootage = twinOnBackground
        ? twinFootageLayout(twinChoice, profile, { isLongForm, isAgentIntro })
        : null;
      const twinBackdrop = twinOnBackground && !twinFootage
        ? await resolveTwinBackdrop(admin, user.id, twinChoice, profile)
        : null;
      if (twinBackdrop) console.log(`[create-blog] project=${projectId} Digital Twin on a ${twinBackdrop.type} background`);
      if (twinFootage) console.log(`[create-blog] project=${projectId} Digital Twin see-through, in front of the footage (${twinFootage})`);
      /**
       * A photo look in a wide circle video (2026-12-13, the owner's pick after
       * test frames): no circle, see-through in the bottom-right corner over
       * the footage, the twin's "corner" layout. A tall photo had brought
       * white bars and its old backdrop into the circle. Vertical videos keep
       * the circle, on a plain colour (photoBackdrop below).
       */
      const photoCutout = !twinFootage && !twinBackdrop && isCircleProject && orientation === "landscape"
        && !voiceOnly && !isTwinLook(directAvatarId, profile) ? ("corner" as const) : null;
      const cutoutLayout = twinFootage ?? photoCutout;
      if (photoCutout) console.log(`[create-blog] project=${projectId} photo look see-through, in the corner`);

      // Direct Video needs a HeyGen voice_id. Only the user's OWN clone, or a
      // neutral public voice — never another account's private clone. See the
      // note on resolveVoiceId.
      const directVoiceId = await ensureVoiceForRender({
        id: user.id,
        heygen_voice_id: profile.heygen_voice_id,
        voice_sample_url: profile.voice_sample_url,
      });
      if (!directVoiceId) throw new Error("No voice found. Please set up your voice clone in Settings.");

      // Photos to composite as b-roll behind the avatar (up to DIRECT_PHOTO_LIMIT, 20) — uploaded
      // photos take priority, then any listing photos.
      const directPhotos = isAgentIntro || twinBackdrop ? [] : [
        ...(Array.isArray(extraPhotoUrls) ? extraPhotoUrls.filter((u): u is string => typeof u === "string") : []),
        ...listingPhotos,
      ].slice(0, DIRECT_PHOTO_LIMIT);

      // Direct Video renders a bare talking head and HeyGen adds no b-roll of
      // its own, so a pasted script with no photos was just a face for the
      // whole runtime. Fall back to stock footage — but only as a fallback:
      // the user's own photos are always the better b-roll, so this runs only
      // when they supplied none. Kept to 4 clips because the webhook has to
      // download and re-encode every one inside its time budget.
      //
      // Short videos only. Pass 2 re-encodes the entire runtime, and measured
      // locally a 3:33 clip composite takes ~39s against the ~5x-slower lambda
      // — roughly 200s, which fits. The same maths on a full 8-minute video is
      // ~325s and would time out. Long videos already tell the user their own
      // photos are the visuals, so that path stays photo-only.
      /**
       * What to search stock footage for.
       *
       * Deliberately not `aiKeywords`, which is two different problems. On a
       * pasted or summarised script there are none at all, so the only query
       * that went out was the town — one search, near-zero hits in a CC0
       * library that has never heard of Plymouth Meeting, and the same one or
       * two loose matches cycled over the whole runtime. On an AI-written
       * script there are five, but they are built from a template — "<city>
       * real estate", "homes for sale <city>" — so every video in a town
       * searched for the identical five things.
       *
       * Terms counted out of the script itself fix both: they differ per
       * script, and they name what the script is actually about. `aiKeywords`
       * follows as a backstop for a script too short to yield any.
       *
       * Left alone above at the Video Agent prompt, which uses `aiKeywords`
       * for emphasis rather than for search and is not what broke.
       */
      const brollKeywords = Array.from(
        new Set([...footageTerms(safeScript, 4), ...aiKeywords]),
      ).slice(0, 5);

      const stockClips = isAgentIntro || twinBackdrop ? [] : await stockBrollFor({
        userPhotoCount: directPhotos.length,
        // Long-form is capped by word count in the helper, so pass a figure
        // that trips that check rather than duplicating the rule here.
        scriptWords: isLongForm ? Number.MAX_SAFE_INTEGER : countWords(safeScript),
        keywords: brollKeywords,
        city,
        state,
        orientation: orientation === "portrait" ? "portrait" : "landscape",
        // Not the clips the agent's last videos used (2026-12-04).
        avoid: (await recentBroll(user.id)).stock,
      });

      const { data: videoRow, error: videoRowErr } = await admin
        .from("generated_videos")
        .insert({
          project_id: projectId,
          user_id: user.id,
          video_type: videoType,
          render_provider: "heygen_v3_direct",
          render_status: "rendering",
          metadata: {
            dimension, orientation, city, state, title,
            // The script it was made from, so a later edit shows on the card.
            ...(scriptPrint(aiScript) && { script_print: scriptPrint(aiScript) }),
            ...(typeof musicUrl === "string" && musicUrl.trim() && { music_url: musicUrl.trim() }),
            // Direct Video is a bare talking head — the webhook composites this
            // media as background b-roll behind the avatar PiP. Both can be set
            // now: the photos lead and stock tops up the sequence behind them,
            // because a handful of photos under a long script just looped.
            ...(directPhotos.length > 0 && { photo_urls: directPhotos }),
            // The listing script was written photo by photo (2026-12-16): which
            // photos go under which words, for store-video to follow.
            ...(directPhotos.length > 1 && Array.isArray(aiScript?.photo_plan) && { photo_plan: aiScript!.photo_plan }),
            ...(stockClips.length > 0 && { stock_clip_urls: stockClips }),
            // The background is made for this script when the render comes
            // back (store-video), and the stock clips above are what it falls
            // back to. The words are kept here because that step has the
            // video and not the project.
            //
            // With photos too, since 2026-10-13. It was only for a video with
            // none, so attaching a single photo switched the scenes off and
            // left a 2:18 video to that photo and four stock clips that had
            // nothing to do with what was being said. The store step decides:
            // a few photos take a sentence each among the scenes, and many
            // photos stay the background they always were.
            ...(!isLongForm && !isAgentIntro && !twinBackdrop && { scene_script: safeScript.slice(0, 2000) }),
            // AI Avatar in Circle with a new place each line, and Chest up
            // (2026-12-18, the owner's approved mockup). store-video reads them.
            ...(circleVideo && !isLongForm && !isAgentIntro && !twinBackdrop && placesOf(body.scenePlaces) && { scene_places: placesOf(body.scenePlaces) }),
            ...(circleVideo && body.circleFrame === "chest" && { circle_frame: "chest" }),
            ...(twinBackdrop && { twin_backdrop: twinBackdrop }),
            ...(cutoutLayout && { twin_cutout: cutoutLayout }),
            // HeyGen returns a sidecar SRT for this path; we burn it ourselves
            // at a readable size. Recorded so the store step knows to.
            captions_enabled: captions !== false,
          },
        })
        .select()
        .single();

      if (videoRowErr || !videoRow) {
        throw new Error(`Failed to create video record: ${videoRowErr?.message ?? "unknown"}`);
      }

      // Its outfits too: HeyGen animates them with the twin's motion (2026-10-28).
      const isDigitalTwin = isTwinLook(directAvatarId, profile);

      // Engine choice is a cost/quality trade (HeyGen bills per second):
      //   avatar_iii  digital twin $1.00/min · photo avatar $2.60/min
      //   (avatar_iv and avatar_v: retired by HeyGen 2027-01-31, never used)
      //
      // LONG videos run 8 minutes, so the per-minute rate dominates: Avatar III
      // keeps a 10-min twin render at ~$8 instead of ~$32, and the avatar shares
      // the screen with the user's photos rather than carrying it alone.
      // SHORT Direct Video renders are 1-4 min, where the delta is a few dollars
      // and the face fills the frame — so those keep the best engine available.
      //
      // IN A CIRCLE, the face does not fill the frame, and that changes the
      // sum for shorts too. With photos, stock clips or scenes behind them the
      // agent is a corner circle a third of the frame wide (composite-photos),
      // where the difference between the models is hard to see and the
      // difference in price is not: $2.60 a minute against $3.00 for a photo
      // avatar, $1.00 against $4.00 for a twin. The owner chose the cheaper
      // model for these (2026-10-10). A short video with nothing to put
      // behind the agent is the only one left where the face is the picture,
      // and that needs a long script with no photos, which is already III.
      // Always Avatar III since 2026-10-20, the owner's call after comparing
      // test renders of her twin: Avatar V ($7.20/min against $0.99) is not
      // offered, so nothing here may choose it. (The circle test this replaced
      // was true for every short and every long video already.)
      // An Agent Intro with a Digital Twin was Avatar V (2026-10-23); Avatar 6
      // since 2026-11-18, the owner's call after a test on her twin: $6/min
      // against $7.20, gestures that follow the script, and a faster render.
      // Avatar IV and V are gone from HeyGen on 2027-01-31; never ask for them.
      const preferredEngine: HeygenEngine = isAgentIntro && isDigitalTwin ? "heygen-avatar-6" : "avatar_iii";

      /**
       * Ask the look what it supports before asking it for anything.
       *
       * Not every look does every engine — Avatar V is twin-only — and an
       * unsupported request fails the render, which someone finds out fifteen
       * minutes after pressing the button. The look also reports how HeyGen
       * classifies it, and that is what the bill follows: this account's
       * "digital twin" comes back typed photo_avatar, so our own idea of which
       * it is would have priced it wrong.
       *
       * A lookup that fails changes nothing — the preference is used as before.
       * A render is not worth blocking on a question about a render.
       */
      const look = await getLookInfo(directAvatarId);
      let directEngine: HeygenEngine = preferredEngine;
      if (look.engines && !look.engines.includes(preferredEngine)) {
        // Cheapest supported first (2026-12-18, HeyGen retiring Avatar IV and
        // V): Avatar III, then Avatar 6 Turbo, then Avatar 6. A look that lists
        // none of them still gets Avatar 6 by name, which is what HeyGen would
        // pick anyway; an engine is always sent, so HeyGen never chooses one
        // we haven't priced.
        const order: HeygenEngine[] = ["avatar_iii", "heygen-avatar-6-turbo", "heygen-avatar-6"];
        directEngine = order.find((e) => look.engines!.includes(e)) ?? "heygen-avatar-6";
        console.warn(
          `[create-blog] Look ${directAvatarId} does not support ${preferredEngine} ` +
          `(supports ${look.engines.join(", ")}) — using ${directEngine}.`,
        );
      }

      // Same question on the Direct path, priced by the engine and look that
      // are only known here — the rate differs fourfold between them.
      const directPreflight = await preflightRenderBalance({
        renderProvider: "heygen_v3_direct",
        engine: directEngine,
        avatarType: look.avatarType,
        estimatedSeconds: Math.round((scriptWordCount / 145) * 60),
      });
      if (!directPreflight.ok) {
        console.error(
          `[create-blog] BLOCKED before submit (direct) — balance ` +
          `$${directPreflight.balanceUsd} < estimated $${directPreflight.estimatedUsd}.`,
        );
        notifyRenderBalanceLow({
          balanceUsd: directPreflight.balanceUsd,
          estimatedUsd: directPreflight.estimatedUsd,
          userEmail: user.email,
        }).catch(() => {});
        return NextResponse.json({ error: directPreflight.reason }, { status: 503 });
      }

      // A photo look in a vertical circle: on a plain colour, its own background gone (2026-12-13).
      const photoBackdrop = isCircleProject && !isDigitalTwin && !twinBackdrop && !cutoutLayout
        ? await photoCircleBackdrop(admin, user.id)
        : null;
      if (photoBackdrop) console.log(`[create-blog] project=${projectId} photo look in the circle, background removed`);

      const directVideoId = await generateVideoV3({
        avatarId: directAvatarId,
        voiceId: directVoiceId,
        scriptText: safeScript,
        dimension,
        title,
        callbackUrl,
        callbackId: videoRow.id,
        // Same id, second purpose: a retried submit returns the first render
        // rather than paying for a second one.
        idempotencyKey: videoRow.id,
        // The Video Agent asks for captions in its prompt; Direct Video has no
        // prompt, so the same flag has to be sent to HeyGen explicitly here.
        captions: captions !== false,
        engine: directEngine,
        ...((twinBackdrop ?? photoBackdrop) && { backdrop: (twinBackdrop ?? photoBackdrop)! }),
        ...(cutoutLayout && { transparent: true }),
      });

      // Accepted with the twin: any approval it was waiting for is done.
      if (isDigitalTwin && directAvatarId !== borrowedTwin?.lookId) {
        await admin.from("profiles").update({ [twinConsentColumn]: false }).eq("id", user.id).eq(twinConsentColumn, true);
      }

      await admin
        .from("generated_videos")
        // credit_cost enables an automatic refund if the render later fails
        .update({
          render_job_id: directVideoId,
          metadata: {
            ...(videoRow.metadata ?? {}),
            credit_cost: freeByRule ? 0 : creditCost,
            credit_kind: videoKind,
            credit_source: introFree ? "intro_free" : remakeFree ? "remake_free" : circleFree ? CIRCLE_CREDIT_SOURCE : redoFree ? REDO_CREDIT_SOURCE : (charge?.source ?? "plan"),
            // What it was actually rendered with. Both are needed to price it:
            // the engine and the avatar type each move the rate, by up to four
            // times between them. Recorded here because this is the only place
            // that knows, and store-video is where the cost gets worked out.
            heygen_engine: directEngine,
            heygen_avatar_type: look.avatarType,
            is_digital_twin: isDigitalTwin,
            // The contact card drawn over the last seconds (2026-10-24, the
            // owner's ask): what the Video Agent shows on its own card. Left
            // off when asked (2026-11-25, AI apps' "contact card off").
            ...(body.contactCard !== false && { contact_card: {
              // Both numbers, labelled (PA requires the office number in ads).
              lines: [
                profile.full_name,
                profile.company_name,
                formatPhone(profile.phone) ? `Mobile ${formatPhone(profile.phone)}` : "",
                formatPhone(profile.company_phone) && formatPhone(profile.company_phone) !== formatPhone(profile.phone)
                  ? `Office ${formatPhone(profile.company_phone)}` : "",
                (profile.website ?? "").replace(/^https?:\/\//i, "").replace(/\/$/, ""),
              ].filter((l): l is string => !!l && !!l.trim()).map((l) => l.trim().slice(0, 60)),
              logo_url: profile.logo_url || null,
              // Listing videos carry the Fair Housing notice in small print on
              // the card, not spoken (2026-12-17, the owner's ask).
              ...((project.project_type === "listing_video" || !!listingData?.address) && {
                notice: "Equal Housing Opportunity",
              }),
            } }),
            // The agent in front of the home, opening a listing video in the
            // circle (2026-10-24): made and put first when the video is finished.
            // Listing videos only: the front photo is the listing's own.
            ...(openerStyle && !isLongForm && !isAgentIntro && !twinBackdrop && directPhotos.length > 0
              && (project.project_type === "listing_video" || Array.isArray(listingData?.photoUrls)) && {
              opener: {
                style: openerStyle,
                // Their Digital Twin once approved, otherwise the look this video uses.
                look_id: (profile.heygen_digital_twin_look_id && !profile.twin_consent_needed)
                  ? profile.heygen_digital_twin_look_id
                  : directAvatarId,
                photo_url: listingPhotos[0] || directPhotos[0],
                // The twin says "Welcome to …" in its own voice (2026-11-03). Only a
                // twin has the agent's voice linked; a headshot look stays silent.
                // Asked of the look the opener uses, not the profile: a twin
                // borrowed from a linked account has no id on this profile, and
                // its opener stood there silent for six seconds (2026-12-15).
                ...(isTwinLook(
                  (profile.heygen_digital_twin_look_id && !profile.twin_consent_needed)
                    ? profile.heygen_digital_twin_look_id
                    : directAvatarId,
                  profile,
                )
                  && welcomeLine(listingData?.address as string | undefined)
                  && { line: welcomeLine(listingData?.address as string | undefined) }),
              },
            }),
          },
        })
        .eq("id", videoRow.id);

      // Admins are never charged. Previously only the REFUSAL was skipped for
      // them, so balances still drained to zero and had to be topped up by hand
      // (one admin account was manually set to 9999 short videos).
      // Conditional write — see chargeOneVideo. The absolute value computed
      // above was a lost update: two tabs both read the same balance and both
      // wrote the same lower number, so one video was free.
      if (charge && !isAdmin && !freeByRule) await chargeOneVideo(admin, user.id, videoKind);
      if (remakeFree) await useFreeRemake();
      await startFreeTrialClockIfNeeded();
      await admin.from("api_usage_log").insert({
        user_id: user.id,
        api_provider: "heygen",
        endpoint: "video-v3-direct",
        credits_used: circleFree || redoFree ? 0 : creditCost,
        response_status: 202,
      });

      console.log(`[create-blog] Direct Video ${directVideoId} submitted (avatar: ${avatarId}, voice: ${directVoiceId})`);
      return NextResponse.json({
        video: {
          ...videoRow,
          render_job_id: directVideoId,
          render_status: "rendering",
        },
      });
    }

    // ── Video Agent path (v3): the presenter + listing photos + b-roll are
    // composed by HeyGen's Video Agent using the user's cloned HeyGen voice. ───
    /**
     * Their own voice, rebuilt first if its slot was given up.
     *
     * A retired clone is a pause, not a loss — the sample is kept, and this is
     * the one place that knows how to bring the voice back. Falls through to a
     * neutral public voice if it cannot, because a video in the wrong voice
     * beats a video that never renders.
     */
    const voiceId = await ensureVoiceForRender({
      id: user.id,
      heygen_voice_id: profile.heygen_voice_id,
      voice_sample_url: profile.voice_sample_url,
    });

    if (!voiceId) throw new Error("No voice found. Please set up your voice clone in Settings.");

    const files: VideoAgentFile[] = [];
    if (profile.logo_url) {
      files.push({ type: "url", url: profile.logo_url });
    }
    // Attach user-uploaded photos + listing photos, capped at AGENT_PHOTO_LIMIT
    // total. Fewer files = faster Video Agent processing time, and the job
    // auto-fails at 30 minutes — so this is a render-time budget, not a cost
    // one. HeyGen bills on the finished video's length; the photos are free.
    //
    // Uploads come first because scraped listing photos used to fill the cap
    // and push every one of the user's own out — the Direct Video path already
    // orders it this way for the same reason: their photos are the better
    // b-roll, so they should never be the ones dropped.
    //
    // Cropped to the frame first: the Video Agent decides its own framing, so
    // a square photo otherwise renders with bars in a 16:9 video. The Direct
    // Video path doesn't need this — it composites through composite-photos.ts,
    // which already fills the frame. Failures return the original URL.
    const combinedPhotos = await cropPhotosToAspect(
      [...safeExtraPhotos, ...listingPhotos].slice(0, agentPhotoCap),
      dimension.width,
      dimension.height,
      user.id,
    );
    for (const url of combinedPhotos) {
      files.push({ type: "url", url });
    }
    // Background music is NOT attached here — the Video Agent rejects audio
    // files. The chosen track URL is stored in the row's metadata and mixed
    // under the voiceover by the webhook when the finished render is stored.
    // PDF content is already injected into the prompt via pdfText — don't pass
    // the PDF URL to HeyGen as a file since it rejects application/pdf content type.

    const { data: videoRow, error: videoRowErr } = await admin
      .from("generated_videos")
      .insert({
        project_id: projectId,
        user_id: user.id,
        video_type: videoType,
        render_provider: "heygen_agent",
        render_status: "rendering",
        metadata: {
          dimension, orientation, city, state, title,
          // The script it was made from, so a later edit shows on the card.
          ...(scriptPrint(aiScript) && { script_print: scriptPrint(aiScript) }),
          // The photos this video was actually built from, cropped to frame.
          // The Direct path has always recorded these; the agent path did not,
          // so the Share Kit had no idea a listing video even had photos and
          // fell back to the plain text card. Same key, so one reader serves
          // both paths.
          ...(combinedPhotos.length > 0 && { photo_urls: combinedPhotos }),
          // Mixed under the voiceover by the webhook at store time.
          ...(typeof musicUrl === "string" && musicUrl.trim() && { music_url: musicUrl.trim() }),
          // The Video Agent adds its own captions now (2026-10-16: the owner's
          // videos showed two sets, its and ours). captions_by_agent tells the
          // store step not to burn a second set; it still makes the SRT for
          // download. The prompt says "no captions" when they're unticked.
          captions_enabled: captions !== false,
          // SparkReels burns the captions now (2026-10-25): the agent's own
          // captions sat on its graphics. The store step makes the SRT and
          // burns it into the bottom strip.
          captions_by_agent: false,
          ...(visualDirectionUsed && { visual_direction: visualDirectionUsed }),
          ...(visualDirectionNote && { visual_direction_note: visualDirectionNote }),
        },
      })
      .select()
      .single();

    if (videoRowErr || !videoRow) {
      throw new Error(`Failed to create video record: ${videoRowErr?.message ?? "unknown"}`);
    }

    /**
     * NO STYLE PRESET. The Video Agent composes in its own default look.
     *
     * We used to pass HeyGen's "cinematic" style here, on the reasoning that a
     * house look beats whatever the agent settles on that run. It was enabled
     * on 27 Aug, and the first render with twelve photos came back with the
     * photos washed grey and the motion shaky. Both are what a cinematic
     * preset does: a desaturated teal-orange grade, and handheld camera
     * movement. Our own cropper touches no colour, and the grade arrived with
     * the style.
     *
     * It had already been removed once for the same kind of reason — see
     * "Speed up video generation by removing cinematic style composition" —
     * and restored without anyone looking at what it renders. Nobody here has
     * ever inspected style 349d91e1ad2444eabab2672a9057f298; it was taken on
     * the strength of the word "cinematic".
     *
     * The listing photos are the product on this path, and a grade that greys
     * them out is worse than no grade at all. The look we do want is stated in
     * the prompt instead, where it can be read and argued with.
     *
     * getCinematicStyleId stays exported for whoever wants to try a style
     * deliberately, with a render to look at.
     */
    const styleId: string | null = null;

    /**
     * Can the render account pay for this before anyone is charged for it?
     *
     * A job that dies for want of money dies at progress 0 with nothing
     * reported — indistinguishable, from the agent's side, from their video
     * being broken. They watched their allowance get spent and refunded for a
     * render that was never going to start. This is knowable up front, and
     * costs one lookup.
     *
     * Blocks only on a confident answer; see preflightRenderBalance.
     */
    const preflight = await preflightRenderBalance({
      renderProvider: "heygen_agent",
      estimatedSeconds: Math.round((scriptWordCount / 145) * 60),
    });
    if (!preflight.ok) {
      console.error(
        `[create-blog] BLOCKED before submit — render account balance ` +
        `$${preflight.balanceUsd} < estimated $${preflight.estimatedUsd}. ` +
        `Top up the render account.`,
      );
      notifyRenderBalanceLow({
        balanceUsd: preflight.balanceUsd,
        estimatedUsd: preflight.estimatedUsd,
        userEmail: user.email,
      }).catch(() => {});
      await admin.from("generated_videos").delete().eq("id", videoRow?.id ?? "");
      await admin.from("projects").update({ status: "draft" }).eq("id", projectId);
      return NextResponse.json({ error: preflight.reason }, { status: 503 });
    }

    const sessionId = await generateVideoAgent({
      prompt,
      avatarId,
      voiceId,
      orientation,
      styleId: styleId || undefined,
      files: files.length > 0 ? files : undefined,
      callbackUrl,
      callbackId: videoRow?.id,
      // Same id, second purpose: a retried submit returns the first render
      // rather than paying for a second one.
      idempotencyKey: videoRow?.id,
      // Colors, fonts and logo applied by HeyGen rather than requested in the
      // prompt. Null when the agent hasn't picked one — the render is then
      // exactly what it was before.
      brandKitId: profile.heygen_brand_kit_id || undefined,
    });

    await admin
      .from("generated_videos")
      // credit_cost enables an automatic refund if the render later fails
      // agent_session_id kept for scene fixes (2026-12-08): render_job_id is
      // replaced by the finished video's id when it completes.
      .update({ render_job_id: sessionId, metadata: { ...(videoRow?.metadata ?? {}), agent_session_id: sessionId, credit_cost: remakeFree || redoFree ? 0 : creditCost, credit_kind: videoKind, credit_source: remakeFree ? "remake_free" : redoFree ? REDO_CREDIT_SOURCE : (charge?.source ?? "plan") } })
      .eq("id", videoRow?.id);

    // Admins are never charged. Previously only the REFUSAL was skipped for
      // them, so balances still drained to zero and had to be topped up by hand
      // (one admin account was manually set to 9999 short videos).
      // Conditional write — see chargeOneVideo. The absolute value computed
      // above was a lost update: two tabs both read the same balance and both
      // wrote the same lower number, so one video was free.
      if (charge && !isAdmin && !introFree && !remakeFree && !redoFree) await chargeOneVideo(admin, user.id, videoKind);
      if (remakeFree) await useFreeRemake();
      await startFreeTrialClockIfNeeded();
    await admin.from("api_usage_log").insert({
      user_id: user.id,
      api_provider: "heygen",
      endpoint: "video-agent-v3",
      credits_used: redoFree ? 0 : creditCost,
      response_status: 202,
    });

    console.log(`[create-blog] Video Agent session ${sessionId} submitted (avatar: ${avatarId}, voice: ${voiceId})`);
    return NextResponse.json({
      video: {
        ...videoRow,
        render_job_id: sessionId,
        render_status: "rendering",
      },
    });

  } catch (err) {
    /**
     * HeyGen is running its ten jobs: wait in line instead of being sent away.
     *
     * The video row made for this attempt was never accepted, so it is not a
     * failed video and is taken away rather than marked failed. Nothing was
     * charged: the charge comes after HeyGen accepts. A start made by the
     * line goes back to the line, which tries again when a slot frees.
     */
    if (isCapacityError(err)) {
      const secs = capacityRetryAfterSeconds(err);
      await admin
        .from("generated_videos")
        .delete()
        .eq("project_id", projectId)
        .eq("user_id", user.id)
        .eq("render_status", "rendering")
        .is("render_job_id", null)
        .gte("created_at", attemptStartedAt);
      await admin.from("projects").update({ status: "draft" }).eq("id", projectId);
      if (opts.queueId) {
        return NextResponse.json({ code: "at_capacity", retryAfterSeconds: secs }, { status: 503 });
      }
      const place = await joinLine(admin, user.id, projectId, body);
      if (place) return NextResponse.json({ queued: true, ...place }, { status: 202 });
    }

    /**
     * A look HeyGen no longer has (2026-10-24, the owner's video): the wide
     * copy of her headshot the profile remembered was gone at HeyGen, so the
     * render failed with "avatar not found". The dead copy is forgotten (it is
     * made again on a later render) and the video tried once more with one of
     * her looks that still exists. Nothing was charged: the charge comes after
     * HeyGen accepts.
     */
    const failText = err instanceof Error ? err.message : String(err);
    if (/avatar_not_found/i.test(failText) && !opts.lookRetried) {
      const missing = failText.match(/Avatar not found:\s*([0-9a-f]{32})/i)?.[1] ?? null;
      const { data: pf } = await admin
        .from("profiles")
        .select("heygen_photo_id, heygen_look_wide, heygen_look_tall")
        .eq("id", user.id)
        .maybeSingle();
      const p = pf as { heygen_photo_id: string | null; heygen_look_wide: string | null; heygen_look_tall: string | null } | null;
      if (missing && p) {
        const forget: Record<string, null> = {};
        if (p.heygen_look_wide === missing) forget.heygen_look_wide = null;
        if (p.heygen_look_tall === missing) forget.heygen_look_tall = null;
        if (Object.keys(forget).length) await admin.from("profiles").update(forget).eq("id", user.id);
        const looks = p.heygen_photo_id ? await getAvatarLooks(p.heygen_photo_id).catch(() => []) : [];
        const other = [p.heygen_look_wide, p.heygen_look_tall].find((x) => x && x !== missing && looks.some((l) => l.id === x));
        const replacement = other
          ?? looks.find((l) => l.id !== missing && (!l.status || l.status === "completed" || l.status === "active"))?.id
          ?? null;
        if (replacement) {
          // This attempt's row was never accepted: taken away, not failed.
          await admin
            .from("generated_videos")
            .delete()
            .eq("project_id", projectId)
            .eq("user_id", user.id)
            .eq("render_status", "rendering")
            .is("render_job_id", null)
            .gte("created_at", attemptStartedAt);
          console.warn(`[create-blog] look ${missing} is gone at HeyGen — trying again with ${replacement}`);
          // Said in one line at the top of My Sparks (2026-10-26, sweep #12).
          await addSparkleeNote(admin, {
            userId: user.id, kind: "fixed",
            title: "One of your avatar looks was missing, so I made your video with another of yours.",
            body: "Nothing extra was charged. The missing one is rebuilt from your headshot on your next video.",
            projectId, dedupeKey: `look-gone-${missing}`,
          });
          return startRender(user, { ...body, lookId: replacement }, { ...opts, lookRetried: true });
        }
      }
    }

    await admin.from("projects").update({ status: "error" }).eq("id", projectId);
    await admin
      .from("generated_videos")
      .update({ render_status: "failed" })
      .eq("project_id", projectId)
      .eq("render_status", "rendering");

    const msg = err instanceof Error ? err.message : "Video generation failed";
    console.error("[create-blog] error:", msg);

    // Our own sentence, already written for the agent: their voice is gone
    // and has to be recorded again. Nothing was sent to render or charged.
    if (err instanceof VoiceGoneError) {
      return NextResponse.json({ error: msg, code: "voice_gone" }, { status: 409 });
    }

    /**
     * The account being busy is not the user's video being broken.
     *
     * HeyGen runs ten jobs at once across every kind of render, and an
     * eleventh gets a 429 telling us how long to wait. That is a queue
     * position. Passed through as a raw vendor error it reads to someone who
     * has just paid as a fault with their video — and sends them to support
     * rather than back in five minutes.
     *
     * Their allowance is genuinely untouched: it is charged only after HeyGen
     * accepts a render, so this path never reaches it. Saying so is the part
     * that stops the message being alarming.
     */
    if (isCapacityError(err)) {
      const secs = capacityRetryAfterSeconds(err);
      const wait = secs
        ? secs < 90
          ? `about ${Math.ceil(secs)} seconds`
          : `about ${Math.ceil(secs / 60)} minutes`
        : "a few minutes";
      return NextResponse.json(
        {
          error:
            `We're at capacity right now — too many videos rendering at once. ` +
            `Try again in ${wait}. Nothing has been charged and your video allowance is untouched.`,
          retryAfterSeconds: secs,
        },
        { status: 503 },
      );
    }

    /**
     * The Digital Twin still needs its owner's one-time approval at HeyGen
     * (2026-10-23). Its look reads "completed", so nothing said so until a
     * render was refused. Flag the profile so Settings shows the Approve card,
     * and tell the editor, which offers Approve now.
     */
    if (/avatar_consent_required/i.test(msg)) {
      // Not this account's twin to flag when it was a linked account's.
      if (!borrowedTwin) await admin.from("profiles").update({ [twinConsentColumn]: true }).eq("id", user.id);
      return NextResponse.json(
        {
          error: "Your Digital Twin needs your one-time approval. Approve it, then press Spark It again. Nothing was charged.",
          code: "twin_consent_required",
          // Which twin (2026-10-29: two twins), so Approve now opens the right one.
          slot: twinConsentColumn === "twin2_consent_needed" ? 2 : 1,
        },
        { status: 409 },
      );
    }

    // msg is the provider's own text — vendor name, endpoint and a JSON blob.
    // friendlyRenderError picks out the cases the agent can act on (an image we
    // couldn't load, a voice that isn't ready) and gives everything else the
    // generic sentence. The raw text stays in the log above.
    return NextResponse.json({ error: friendlyRenderError(msg) }, { status: 500 });
  }
}
