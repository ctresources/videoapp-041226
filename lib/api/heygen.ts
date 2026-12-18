/**
 * HeyGen API integration — v3 throughout.
 *
 * Primary pipeline (v3 Video Agent):
 *   1. Create photo avatar → group_id via POST /v3/avatars (type "photo")
 *   2. Clone the user's voice via POST /v3/voices/clone
 *   3. Upload assets via POST /v3/assets
 *   4. Submit Video Agent job via POST /v3/video-agents → session_id
 *   5. Two-step poll: GET /v3/video-agents/{session_id} → video_id → GET /v3/videos/{video_id}
 *
 * Every call is v3. v1 and v2 are retired on 2026-10-31.
 *
 * Users never interact with HeyGen directly — everything goes through our app.
 * All generated content is Fair Housing compliant.
 */

import { spokenAddressWords } from "@/lib/utils/spoken-addresses";

const HEYGEN_API = "https://api.heygen.com";

function getApiKey(): string {
  const key = process.env.HEYGEN_API_KEY;
  if (!key) throw new Error("HEYGEN_API_KEY is not set. Add it in .env.local");
  return key;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type VideoType = "blog_long" | "youtube_16x9" | "reel_9x16" | "short_1x1";

export interface AvatarLook {
  id: string;
  name: string;
  avatar_type: string;
  group_id: string | null;
  gender: string | null;
  preview_image_url: string | null;
  preview_video_url: string | null;
  status: string | null;
}

export const DIMENSIONS: Record<VideoType, { width: number; height: number }> = {
  blog_long:    { width: 1920, height: 1080 },
  youtube_16x9: { width: 1920, height: 1080 },
  reel_9x16:    { width: 1080, height: 1920 },
  short_1x1:    { width: 1080, height: 1080 },
};


export interface VideoStatus {
  status: "pending" | "waiting" | "processing" | "completed" | "failed";
  videoUrl: string | null;
  thumbnailUrl: string | null;
  captionUrl: string | null;
  duration: number | null;
  error: string | null;
}

// ─── 1. Upload Talking Photo (one-time, from settings) ───────────────────────

/**
 * Create a photo avatar for the user's headshot via POST /v3/avatars (type "photo").
 * Passes the Supabase public image URL directly — no intermediate asset upload.
 * Omitting avatar_group_id creates a new group; we return its group_id, which is
 * stored in the user's profile as heygen_photo_id and later resolved to a look
 * via getAvatarLooks().
 *
 * The new look trains asynchronously (status "processing"); the group_id is
 * usable immediately for look resolution.
 */
export async function uploadTalkingPhoto(imageUrl: string): Promise<string> {
  const apiKey = getApiKey();

  console.log(`[heygen] Creating photo avatar from ${imageUrl.slice(0, 80)}...`);

  const res = await fetch(`${HEYGEN_API}/v3/avatars`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "photo",
      name: `Avatar ${Date.now()}`,
      file: { type: "url", url: imageUrl },
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen photo avatar creation failed (${res.status}): ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  console.log("[heygen] Photo avatar response:", JSON.stringify(data).slice(0, 300));

  const item = data.data?.avatar_item;
  // group_id may be named differently across API versions; try all known locations
  const groupId =
    item?.avatar_group_id ||
    item?.group_id ||
    data.data?.avatar_group_id ||
    data.data?.group_id;
  if (!groupId) {
    throw new Error(`HeyGen returned no group_id for photo avatar. Response: ${JSON.stringify(data).slice(0, 200)}`);
  }

  console.log(`[heygen] Talking photo avatar created: ${groupId}`);
  return groupId;
}

// ─── 1b. Add Look to Existing Avatar Group ───────────────────────────────────

/**
 * Add a new look (outfit/style) to an existing photo avatar group via POST /v3/avatars.
 * Passes the Supabase public URL directly — no intermediate asset upload needed.
 * Returns the new AvatarLookItem — status will be "processing" until training completes.
 */
export async function addAvatarLook(
  groupId: string,
  imageUrl: string,
  name: string,
): Promise<AvatarLook> {
  const apiKey = getApiKey();

  const createRes = await fetch(`${HEYGEN_API}/v3/avatars`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "photo",
      name,
      file: { type: "url", url: imageUrl },
      avatar_group_id: groupId,
    }),
  });
  if (!createRes.ok) {
    const err = await createRes.text().catch(() => "unknown");
    throw new Error(`HeyGen avatar creation failed (${createRes.status}): ${err.slice(0, 300)}`);
  }
  const createData = await createRes.json();
  const item = createData.data?.avatar_item;
  if (!item) throw new Error(`HeyGen returned no avatar_item. Response: ${JSON.stringify(createData).slice(0, 200)}`);

  console.log(`[heygen] New look created: ${item.id} (${item.status})`);
  return item as AvatarLook;
}

// ─── 2a. Upload Video Asset (for b-roll backgrounds) ────────────────────────

/**
 * Upload an MP4 video clip to HeyGen as an asset (v3 endpoint).
 * Returns the asset_id for use in v2 scene backgrounds or v3 file references.
 */
export async function uploadVideoAsset(videoBuffer: Buffer): Promise<string> {
  console.log(`[heygen] Uploading video asset (${(videoBuffer.length / 1024).toFixed(0)} KB)...`);

  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(videoBuffer)], { type: "video/mp4" }), "video.mp4");

  const res = await fetch(`${HEYGEN_API}/v3/assets`, {
    method: "POST",
    headers: { "x-api-key": getApiKey() },
    body: form,
  });

  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen video asset upload failed (${res.status}): ${err.slice(0, 300)}`);
  }

  const data = await res.json();
  const id = data.data?.asset_id || data.data?.id;
  if (!id) throw new Error(`HeyGen returned no video asset id. Response: ${JSON.stringify(data).slice(0, 200)}`);

  console.log(`[heygen] Video asset uploaded: ${id}`);
  return id;
}

// ─── 3. Poll for Completion ──────────────────────────────────────────────────

/**
 * Get video status via GET /v3/videos/{id}.
 * Replaces the deprecated GET /v1/video_status.get endpoint.
 * Used for both legacy v2-generated videos and v3 direct video jobs.
 */
/**
 * HeyGen's remaining credit balance, or null when it cannot be read.
 *
 * There is no per-render cost in the status payload, so what a video actually
 * cost has to be inferred from the balance either side of it. Taking a reading
 * at submit and another at completion gives that, and it is the only number in
 * this system that reflects what HeyGen charged rather than what we assumed:
 * `creditCost` in create-blog is the constant 1, meaning "one video off the
 * customer's plan", which says nothing about the 893 the vendor billed.
 *
 * The raw payload is returned alongside the number because the units are not
 * something to take on faith — v1 and v2 have differed, and a reading that
 * turns out to be seconds rather than credits is still useful as long as
 * nobody has quietly labelled it "credits" on the way past.
 */
/**
 * Dollars per credit, for the case where the balance is not already money.
 *
 * A wallet reports in USD and needs no conversion — the movement across a
 * render IS the cost. A subscription reports credits, and those need a rate.
 * Derived from the one confirmed pairing: 893 usage credits against
 * "approximately $4.40" for the same 2.2-minute Video Agent render.
 *
 * Overridable, because a rate card is not ours to control and a redeploy is a
 * poor way to track somebody else's pricing.
 */
const USD_PER_CREDIT = Number(process.env.HEYGEN_USD_PER_CREDIT || "") || 4.4 / 893;

/**
 * Dollars per minute, by the engine that rendered the video.
 *
 * HeyGen bills on the finished video's duration, so length times rate is the
 * charge — and unlike a balance reading it is arithmetic on one render's own
 * facts. That matters because the account allows ten concurrent jobs: the
 * moment two customers render at once, a before-and-after balance reading
 * attributes part of each to the other, and produces a wrong number that looks
 * entirely reasonable sitting in a column.
 *
 * Rates from HeyGen's card as of September 2026. Env-overridable because they
 * are HeyGen's to change and a redeploy is a poor way to track someone else's
 * pricing. render_provider is what the row already records, so no new column
 * is needed to choose between them.
 */
/**
 * Per SECOND, as HeyGen's card states it. A per-minute table rounds $0.0333 to
 * $2.00 and drifts; these are the numbers on the invoice.
 *
 * Keyed engine → avatar type, because both move the price and by a lot: the
 * same digital twin is $0.0167/sec on Avatar III and $0.0667/sec on Avatar IV,
 * four times over. A single Direct Video rate is right for exactly one of the
 * routes this app takes and badly wrong for the others.
 */
/**
 * Avatar III photo corrected 2026-10-19 from the owner's HeyGen usage page:
 * two 99-second "Avatar in circle" videos on Oct 16 were charged $1.65 each
 * ($0.0166/sec, HeyGen's $0.99/min), where this table recorded $4.29.
 */
const RATE_PER_SECOND_USD: Record<string, Record<string, number>> = {
  avatar_iii: { photo_avatar: 0.0165, digital_twin: 0.0167, studio: 0.0167 },
  avatar_iv:  { photo_avatar: 0.05,   digital_twin: 0.0667, studio: 0.0667 },
  // Avatar V is twin-only per the card; the photo entry mirrors it so an
  // unexpected pairing costs something rather than silently costing nothing.
  // $7.20/min on the owner's bills (2026-10-19), not the $4 once listed.
  avatar_v:   { photo_avatar: 0.12, digital_twin: 0.12, studio: 0.12 },
  // Avatar 6, measured 2026-11-18 on the owner's twin: 22.15 s charged $2.20
  // from the wallet ($0.099/sec, about $6/min). Twin rate copied across.
  "heygen-avatar-6": { photo_avatar: 0.099, digital_twin: 0.099, studio: 0.099 },
  // Avatar 6 Turbo, a backup engine since 2026-12-18: $0.05/sec at 1080p
  // (about $3/min) on HeyGen's API pricing page, read by the owner 2026-12-18.
  // One rate for every avatar kind there. (Avatar 6 itself is listed $0.10/sec.)
  "heygen-avatar-6-turbo": { photo_avatar: 0.05, digital_twin: 0.05, studio: 0.05 },
};

/**
 * The engines this app may ask for. Avatar IV and V are left out on purpose:
 * HeyGen refuses them from 2027-01-31. Their rate rows above stay, to price
 * videos already made with them.
 */
export type HeygenEngine = "avatar_iii" | "heygen-avatar-6" | "heygen-avatar-6-turbo";

/**
 * Video Agent ("Avatar video"), corrected 2026-10-19 from the owner's HeyGen
 * usage page: 156 s charged $14.37 (Oct 18) and 189 s charged $16.98 (Oct 16),
 * about $0.09/sec, where $0.0333 recorded $5.19 and $6.29. HeyGen support
 * quotes $0.097/sec flat, the same for a photo avatar or a twin. Set to that
 * on 2026-12-13: 107 s charged $10.38 on her usage page ($0.097/sec), where
 * $0.09 recorded $9.63.
 */
const AGENT_RATE_PER_SECOND = Number(process.env.HEYGEN_RATE_AGENT || "") || 0.097;
const TRANSLATE_RATE_PER_SECOND = Number(process.env.HEYGEN_RATE_TRANSLATE || "") || 0.0333;

/**
 * What a render cost, from its duration and what actually made it.
 *
 * Null rather than zero whenever the inputs are not there — which includes
 * every render made before these fields were recorded. A missing cost is
 * honest; a plausible-looking one that is three times out is worse than
 * nothing, because it will be believed.
 *
 * Duration is stored beside the result by the caller, so a rate corrected
 * later can be reapplied to old rows without re-rendering anything.
 */
export function estimateRenderCostUsd(params: {
  renderProvider: string | null | undefined;
  /** The engine recorded on the video. Absent means HeyGen's default, Avatar 6 since 2027-01-01. */
  engine?: string | null;
  /** HeyGen's own classification of the look, which is what it bills on. */
  avatarType?: string | null;
  durationSeconds: number | null | undefined;
}): number | null {
  const { renderProvider, engine, avatarType, durationSeconds: secs } = params;
  if (typeof secs !== "number" || !Number.isFinite(secs) || secs <= 0) return null;

  if (renderProvider === "heygen_agent") return round2(secs * AGENT_RATE_PER_SECOND);
  if (renderProvider === "heygen_v3_translate") return round2(secs * TRANSLATE_RATE_PER_SECOND);

  if (renderProvider === "heygen_v3_direct") {
    // Omitting the engine means HeyGen's default: Avatar 6 from 2027-01-01
    // (it was Avatar IV). Every render now sends one, so this is a backstop.
    const table = RATE_PER_SECOND_USD[engine || "heygen-avatar-6"];
    if (!table) return null;
    // Trust HeyGen's classification of the look over our own idea of it: their
    // "digital twin" look came back typed photo_avatar, and the bill follows
    // their word, not ours.
    const rate = table[avatarType || "photo_avatar"];
    return rate ? round2(secs * rate) : null;
  }

  return null;
}

export interface PreflightResult {
  /** False only when we are confident the account cannot pay for this render. */
  ok: boolean;
  balanceUsd: number | null;
  estimatedUsd: number | null;
  /** Set when ok is false. Plain English, no vendor name — it reaches a user. */
  reason?: string;
}

/**
 * Can the render account pay for this video before we charge anyone for it?
 *
 * The order of operations was the problem. A render was submitted, the
 * customer's allowance was charged, the job died at progress 0 with no reason
 * given, and the refund put things back — leaving the agent with a failure they
 * could neither explain nor fix. When the account is simply out of money that
 * whole round trip is avoidable: the answer is knowable up front.
 *
 * Deliberately conservative. It blocks ONLY on a wallet balance that is
 * genuinely short — a subscription, an unreadable balance, a lookup that times
 * out, or an unknown rate all return ok, because a diagnostic that cannot
 * answer must never be the thing that stops a render. False negatives cost a
 * failed job; false positives cost every job.
 */
export async function preflightRenderBalance(params: {
  renderProvider: string;
  engine?: string | null;
  avatarType?: string | null;
  /** Estimated finished length. HeyGen bills duration, so this sets the cost. */
  estimatedSeconds: number;
}): Promise<PreflightResult> {
  const estimatedUsd = estimateRenderCostUsd({
    renderProvider: params.renderProvider,
    engine: params.engine,
    avatarType: params.avatarType,
    durationSeconds: params.estimatedSeconds,
  });

  const account = await getAccountBalance();
  const balanceUsd = account.currency === "usd" ? account.balance : null;

  // Anything we cannot price, or cannot read, proceeds exactly as before.
  if (estimatedUsd === null || balanceUsd === null || account.billingType !== "wallet") {
    return { ok: true, balanceUsd, estimatedUsd };
  }

  if (balanceUsd >= estimatedUsd) {
    return { ok: true, balanceUsd, estimatedUsd };
  }

  return {
    ok: false,
    balanceUsd,
    estimatedUsd,
    reason:
      "We can't render this one right now. Nothing has been charged and your video allowance is untouched — please try again shortly.",
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Which render engines a look actually supports.
 *
 * Asked before requesting one, because the request is not always honourable:
 * Avatar V is twin-only, and a look that cannot do it would fail the render —
 * fifteen minutes after someone pressed the button. Returns null when the
 * question cannot be answered, and the caller then proceeds as before rather
 * than blocking a render on a lookup.
 */
/**
 * Marker for "the account is at its concurrency limit", carried on the error
 * message because that is what survives being thrown through three layers.
 *
 * HeyGen allows ten jobs at once — Video Agent sessions, avatar renders and
 * translations share the same ten — and an eleventh gets HTTP 429 with a
 * Retry-After header saying how long to wait. That is a queue position, not a
 * fault: nothing is wrong with the request and nothing has been charged.
 * Reported as a generic failure it reads to a paying customer as their video
 * being broken.
 */
const CAPACITY_MARKER = "HEYGEN_AT_CAPACITY";

/** Prefixes a thrown message when the response was a concurrency refusal. */
function capacityPrefix(status: number, retryAfter: string | null): string {
  if (status !== 429) return "";
  const secs = Number(retryAfter);
  return `${CAPACITY_MARKER}:${Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : ""}|`;
}

/** Whether a caught error is the concurrency limit rather than a real failure. */
export function isCapacityError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith(CAPACITY_MARKER);
}

/**
 * How long HeyGen asked us to wait, in seconds, or null if it did not say.
 * Callers phrase their own message from it rather than repeating the header.
 */
export function capacityRetryAfterSeconds(err: unknown): number | null {
  if (!isCapacityError(err)) return null;
  const raw = (err as Error).message.slice(CAPACITY_MARKER.length + 1).split("|")[0];
  const secs = Number(raw);
  return Number.isFinite(secs) && secs > 0 ? secs : null;
}

export async function getLookInfo(
  lookId: string,
): Promise<{ engines: string[] | null; avatarType: string | null }> {
  try {
    const res = await fetch(`${HEYGEN_API}/v3/avatars/looks/${lookId}`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { engines: null, avatarType: null };
    const json = await res.json();
    const list = json?.data?.supported_api_engines;
    return {
      engines: Array.isArray(list) && list.length ? list : null,
      // Both answers come from one call: the engines decide what can be asked
      // for, the type decides what it costs, and they are the same lookup.
      avatarType: typeof json?.data?.avatar_type === "string" ? json.data.avatar_type : null,
    };
  } catch {
    return { engines: null, avatarType: null };
  }
}

/**
 * A look's shape as HeyGen reports it (2026-10-29): "portrait" or
 * "landscape" from preferred_orientation, else from image_width/height.
 *
 * Right for photo looks, including a Digital Twin's AI outfits (the owner's
 * outfit came back 2752x1536, landscape). NOT for the twin itself: HeyGen
 * reports every digital_twin as 1280x720 landscape whatever it was filmed in,
 * so for those this returns null and the caller uses profiles.twin_upright.
 */
export async function lookOrientation(lookId: string): Promise<"portrait" | "landscape" | null> {
  try {
    const res = await fetch(`${HEYGEN_API}/v3/avatars/looks/${lookId}`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const d = (await res.json())?.data;
    if (!d || d.avatar_type === "digital_twin") return null;
    if (d.preferred_orientation === "portrait" || d.preferred_orientation === "landscape") return d.preferred_orientation;
    const w = Number(d.image_width), h = Number(d.image_height);
    if (w > 0 && h > 0) return h > w ? "portrait" : "landscape";
    return null;
  } catch {
    return null;
  }
}

/**
 * A spend in dollars, given what the account reports in.
 *
 * Returns the figure untouched when the API says "usd" — the mistake worth
 * avoiding here is converting money into money, which turns a $4.40 render
 * into two pence and looks entirely plausible in a database column.
 */
export function balanceToUsd(
  amount: number | null | undefined,
  currency: string | null | undefined,
): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
  const usd = currency === "usd" ? amount : amount * USD_PER_CREDIT;
  return Math.round(usd * 10000) / 10000;
}

export interface AccountBalance {
  /** Which billing object HeyGen populated: wallet, subscription, usage_based. */
  billingType: string | null;
  /** The figure that moves when a render is charged. */
  balance: number | null;
  /** "usd" or "credits", stated by the API rather than inferred by us. */
  currency: string | null;
  /**
   * Which way it moves. A wallet and a credit pool count DOWN as they are
   * spent; metered billing counts UP. Subtracting in the wrong direction turns
   * a $4.40 render into minus $4.40, which is the kind of number that looks
   * like a bug in the subtraction rather than in the assumption.
   */
  direction: "down" | "up";
  raw: unknown;
}

/**
 * The account's current balance, and — crucially — what it is denominated in.
 *
 * GET /v3/users/me answers the question this code previously had to guess at.
 * There is no per-render cost anywhere in the API, so a video's cost is the
 * movement in this figure across it; the whole difficulty was that "893" on
 * the usage page and "19.3" on the billing page are different units of the
 * same spend. `wallet.currency` settles it, so nothing here has to infer.
 *
 * Returns nulls rather than throwing. A balance reading is diagnostic, and
 * losing it should never cost a render.
 */
export async function getAccountBalance(): Promise<AccountBalance> {
  const empty: AccountBalance = {
    billingType: null, balance: null, currency: null, direction: "down", raw: null,
  };
  try {
    const res = await fetch(`${HEYGEN_API}/v3/users/me`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return empty;
    const json = await res.json();
    const d = json?.data ?? {};
    const type: string | null = d.billing_type ?? null;

    if (type === "wallet" && d.wallet) {
      return {
        billingType: type,
        balance: typeof d.wallet.remaining_balance === "number" ? d.wallet.remaining_balance : null,
        currency: d.wallet.currency ?? null,
        direction: "down",
        raw: json,
      };
    }
    if (type === "subscription" && d.subscription) {
      const remaining = d.subscription.credits?.premium_credits?.remaining;
      return {
        billingType: type,
        balance: typeof remaining === "number" ? remaining : null,
        currency: "credits",
        direction: "down",
        raw: json,
      };
    }
    if (type === "usage_based" && d.usage_based) {
      const spent = d.usage_based.spending_current_usd;
      return {
        billingType: type,
        balance: typeof spent === "number" ? spent : null,
        currency: "usd",
        // Spend accumulates, so this one grows across a render.
        direction: "up",
        raw: json,
      };
    }
    return { ...empty, billingType: type, raw: json };
  } catch {
    return empty;
  }
}

export async function getVideoStatus(videoId: string): Promise<VideoStatus> {
  const res = await fetch(
    `${HEYGEN_API}/v3/videos/${videoId}`,
    { headers: { "x-api-key": getApiKey() } },
  );

  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen status check failed (${res.status}): ${err.slice(0, 200)}`);
  }

  const json = await res.json();
  const d = json.data;

  // v3 uses failure_code + failure_message for render errors
  let errorMsg: string | null = null;
  if (d.failure_message) {
    errorMsg = `${d.failure_code || "error"}: ${d.failure_message}`;
  } else if (d.error) {
    errorMsg = typeof d.error === "string" ? d.error : JSON.stringify(d.error);
  }

  return {
    status: d.status,
    videoUrl: d.video_url || null,
    thumbnailUrl: d.thumbnail_url || null,
    // Docs call this subtitle_url; responses have used caption_url. Accept
    // either so the sidecar SRT is never missed.
    captionUrl: d.caption_url || d.subtitle_url || null,
    duration: d.duration || null,
    error: errorMsg,
  };
}

// ─── V3 Voice Clone ───────────────────────────────────────────────────────────

/**
 * Create a HeyGen voice clone from the user's recorded audio.
 *
 * Flow (HeyGen v3):
 *   1. Upload audio buffer to POST /v3/assets → asset_id
 *   2. POST /v3/voices/clone with { audio: { type: "asset_id", asset_id } } → voice_clone_id
 *   3. Poll GET /v3/voices/{voice_clone_id} until status === "complete"
 *
 * Returns the user's own cloned voice_id, stored in the profile as heygen_voice_id
 * and passed as voice_id to the Video Agent so their real voice is used.
 *
 * Requires a paid HeyGen plan. Every user clones into the SAME HeyGen account
 * (one shared API key), so whatever per-account clone limit that plan carries
 * is a ceiling on total users, not per user. The limit is not documented in
 * HeyGen's help centre and has not been confirmed for this account — if clones
 * start failing at scale, check the error text from /v3/voices/clone, which
 * surfaces HeyGen's own message (see the throw below).
 */
export async function cloneVoice(
  audioBuffer: Buffer,
  name: string,
  contentType = "audio/mpeg",
): Promise<string> {
  const apiKey = getApiKey();

  // Step 1 — upload audio as asset
  // Normalise content type: strip codec params and map webm/ogg → mpeg for HeyGen compatibility
  const normalizedType = contentType.startsWith("audio/webm") || contentType.startsWith("audio/ogg")
    ? "audio/mpeg"
    : contentType.split(";")[0].trim();

  console.log(`[heygen] Uploading voice sample (${(audioBuffer.length / 1024).toFixed(0)} KB, type: ${normalizedType})...`);

  // Manually construct multipart/form-data — more reliable than FormData+Blob in Node.js server envs
  const boundary = `----HeyGenBoundary${Date.now().toString(36)}`;
  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.mp3"\r\nContent-Type: ${normalizedType}\r\n\r\n`
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--\r\n`);
  const audioBytes = new Uint8Array(audioBuffer);
  const multipartBody = new Uint8Array(preamble.length + audioBytes.length + epilogue.length);
  multipartBody.set(preamble, 0);
  multipartBody.set(audioBytes, preamble.length);
  multipartBody.set(epilogue, preamble.length + audioBytes.length);

  const uploadRes = await fetch(`${HEYGEN_API}/v3/assets`, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!uploadRes.ok) {
    const err = await uploadRes.text().catch(() => "unknown");
    throw new Error(`HeyGen voice asset upload failed (${uploadRes.status}): ${err.slice(0, 300)}`);
  }

  const uploadData = await uploadRes.json();
  const assetId = uploadData.data?.asset_id || uploadData.data?.id;
  if (!assetId) {
    throw new Error(`HeyGen returned no asset_id for voice upload. Response: ${JSON.stringify(uploadData).slice(0, 200)}`);
  }
  console.log(`[heygen] Voice asset uploaded: ${assetId}`);

  // Step 2 — create the voice clone from the uploaded asset
  const cloneRes = await fetch(`${HEYGEN_API}/v3/voices/clone`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      audio: { type: "asset_id", asset_id: assetId },
      voice_name: name.slice(0, 100),
      language: "en",
    }),
  });

  if (!cloneRes.ok) {
    const err = await cloneRes.text().catch(() => "unknown");
    // Surface HeyGen's own message (e.g. clone limit reached, plan upgrade required)
    throw new Error(`HeyGen voice clone failed (${cloneRes.status}): ${err.slice(0, 300)}`);
  }

  const cloneData = await cloneRes.json();
  const voiceCloneId: string | undefined =
    cloneData.data?.voice_clone_id || cloneData.data?.voice_id || cloneData.data?.id;
  if (!voiceCloneId) {
    throw new Error(`HeyGen returned no voice_clone_id. Response: ${JSON.stringify(cloneData).slice(0, 200)}`);
  }
  console.log(`[heygen] Voice clone created: ${voiceCloneId} — polling until complete...`);

  // Step 3 — poll until the clone finishes training (usually well under a minute)
  const status = await waitForVoiceClone(voiceCloneId);
  if (status === "failed") {
    throw new Error("HeyGen voice clone failed during processing. Please re-record and try again.");
  }
  console.log(`[heygen] Voice clone ready: ${voiceCloneId} (status: ${status})`);
  return voiceCloneId;
}

/**
 * Poll GET /v3/voices/{voice_id} until the clone status is "complete" or "failed".
 * Returns the terminal status. Times out to "complete" optimistically so a slow
 * poll doesn't block the user — the voice_id is valid regardless.
 */
async function waitForVoiceClone(
  voiceId: string,
  timeoutMs = 90_000,
  intervalMs = 3_000,
): Promise<"complete" | "failed" | "processing"> {
  const apiKey = getApiKey();
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${HEYGEN_API}/v3/voices/${voiceId}`, {
      headers: { "x-api-key": apiKey },
    });
    if (res.ok) {
      const json = await res.json();
      // Status only present for cloned voices; a public voice has none.
      const status: string | undefined = json.data?.status;
      if (status === "complete") return "complete";
      if (status === "failed") return "failed";
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  console.warn(`[heygen] Voice clone ${voiceId} still processing after ${Math.round(timeoutMs / 1000)}s — proceeding.`);
  return "processing";
}

// ─── V3 Avatar Video Generation (POST /v3/videos) ────────────────────────────

export interface GenerateVideoV3Params {
  avatarId: string;
  voiceId: string;
  scriptText: string;
  dimension: { width: number; height: number };
  title?: string;
  callbackUrl?: string;
  callbackId?: string;
  backgroundColor?: string;
  /**
   * Avatar rendering engine. Always send one: left out, HeyGen picks its
   * default, which is Avatar 6 from 2027-01-01 (about $6/min).
   * avatar_iii = the cheap one (about $1/min), used for nearly everything.
   * heygen-avatar-6 = Avatar 6 (2026-11-18): gestures follow the script,
   * $0.099/sec on a twin, 22 s rendered in 2 min 22 s. 1080p or 2K only.
   * heygen-avatar-6-turbo = Avatar 6 Turbo, a backup only.
   * avatar_iv and avatar_v are not allowed: HeyGen refuses them from
   * 2027-01-31 (their notice, December 2026).
   */
  engine?: HeygenEngine;
  /**
   * Burn synchronized captions into the render.
   *
   * The Video Agent path gets captions by asking for them in its prompt, but
   * Direct Video has no prompt — so the burnCaptions flag was built, surfaced
   * as a checkbox, and then silently dropped for every pasted script. HeyGen
   * takes a `caption` object here; a sidecar SRT comes back on subtitle_url
   * either way, and `style` is what actually burns them in.
   */
  captions?: boolean;
  /**
   * Makes a retry of this exact submit return the first result instead of
   * starting a second render.
   *
   * This is the one call in the app that spends real money per attempt — a
   * short Video Agent render is around $5 — so a double-click that beats the
   * disabled button, or a platform-level retry after a timeout, buys two
   * videos and two charges for one intent. The video row's id is the right
   * key: it exists before the submit and is unique per render the user asked
   * for.
   */
  idempotencyKey?: string;
  /**
   * The presenter's own background removed and this one put behind them
   * (2026-10-24): how a Digital Twin, filmed upright, fills a horizontal video
   * full height. Tested on the owner's twin with a color and an image.
   */
  backdrop?: { type: "color"; value: string } | { type: "image"; url: string };
  /**
   * The presenter alone, everything else see-through (2026-10-31): a WebM
   * with an alpha channel, which store-video lays over the photos and
   * footage. HeyGen removes the background itself and refuses a `background`
   * with it, so this wins over `backdrop`. Tested on the owner's twin.
   */
  transparent?: boolean;
}

/** Map pixel dimensions to the aspect_ratio string the v3 Videos API expects. */
function dimensionToAspectRatio(d: { width: number; height: number }): "16:9" | "9:16" | "1:1" {
  if (d.width > d.height) return "16:9";
  if (d.width < d.height) return "9:16";
  return "1:1";
}

/**
 * Generate an avatar video using HeyGen's v3 Videos API (POST /v3/videos) —
 * the "Direct Video" path: a single talking-head from one avatar look + voice +
 * script. Unlike the Video Agent, it does NOT compose listing photos / b-roll.
 *
 * Request shape follows the published v3 docs: type "avatar" with avatar_id,
 * voice_id, script, aspect_ratio, and resolution. Returns video_id for polling
 * via GET /v3/videos/{id} (getVideoV3Status).
 */
export async function generateVideoV3(params: GenerateVideoV3Params): Promise<string> {
  const body = {
    type: "avatar",
    avatar_id: params.avatarId,
    voice_id: params.voiceId,
    script: spokenAddressWords(params.scriptText),
    title: params.title || "Generated Video",
    aspect_ratio: dimensionToAspectRatio(params.dimension),
    resolution: "1080p",
    ...(params.engine && { engine: { type: params.engine } }),
    // `file_format` alone returns the sidecar SRT without burning anything in.
    // Adding `style` would make HeyGen burn its own, but the object supports no
    // font size — `style: "default"` is the only value, and it renders small
    // with no way to change it. We take the SRT and burn it ourselves at a
    // readable size in the webhook. See lib/utils/composite-photos.ts.
    ...(params.captions && { caption: { file_format: "srt" } }),
    ...(params.callbackUrl && { callback_url: params.callbackUrl }),
    ...(params.callbackId && { callback_id: params.callbackId }),
    ...(params.transparent
      ? { output_format: "webm" }
      : params.backdrop && { remove_background: true, background: params.backdrop }),
  };

  console.log(`[heygen] Submitting v3 avatar video (avatar: ${params.avatarId}, voice: ${params.voiceId}, engine: ${params.engine ?? "default"}, captions: ${params.captions ? "on" : "off"}${params.transparent ? ", see-through" : ""})...`);

  const res = await fetch(`${HEYGEN_API}/v3/videos`, {
    method: "POST",
    headers: {
      "x-api-key": getApiKey(),
      "Content-Type": "application/json",
      ...(params.idempotencyKey && { "Idempotency-Key": params.idempotencyKey }),
    },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  console.log(`[heygen] v3 videos response (${res.status}):`, rawText.slice(0, 400));

  if (!res.ok) {
    throw new Error(
      `${capacityPrefix(res.status, res.headers.get("retry-after"))}` +
      `HeyGen v3 Videos failed (${res.status}): ${rawText.slice(0, 400)}`,
    );
  }

  const data = JSON.parse(rawText);
  const videoId = data.data?.video_id;
  if (!videoId) throw new Error(`HeyGen v3 Videos returned no video_id. Response: ${rawText.slice(0, 300)}`);

  console.log(`[heygen] v3 video submitted: ${videoId}`);
  return videoId;
}

// ─── V3 Video Agent API ───────────────────────────────────────────────────────

export interface VideoAgentFile {
  type: "url";
  url: string;
}

export interface GenerateVideoAgentParams {
  prompt: string;
  avatarId?: string;
  voiceId?: string;
  orientation?: "landscape" | "portrait" | "square";
  files?: VideoAgentFile[];
  callbackUrl?: string;
  callbackId?: string;
  styleId?: string;
  /**
   * Makes a retry of this exact submit return the first result instead of
   * starting a second render.
   *
   * This is the one call in the app that spends real money per attempt — a
   * short Video Agent render is around $5 — so a double-click that beats the
   * disabled button, or a platform-level retry after a timeout, buys two
   * videos and two charges for one intent. The video row's id is the right
   * key: it exists before the submit and is unique per render the user asked
   * for.
   */
  idempotencyKey?: string;
  /**
   * Applies the account's brand kit — colors, fonts and logo — to everything
   * the agent builds. The prompt previously just asked for the logo to be
   * placed "prominently (top-left or top-center)", which a generative agent is
   * free to ignore; this is the deterministic version of that request.
   */
  brandKitId?: string;
}

export interface BrandKit {
  id: string;
  name: string;
}

export interface BrandKitDetail {
  id: string;
  name: string;
  status: "loading" | "completed" | "error";
  /** Hex colors HeyGen pulled from the site, e.g. ["#FF5733", ...]. */
  colors: string[];
  hasLogo: boolean;
}

export interface VideoAgentSession {
  sessionId: string;
  /** "generating" = storyboard phase; "thinking" = agent reasoning; "processing" = rendering */
  status: "pending" | "thinking" | "generating" | "processing" | "completed" | "failed";
  videoId: string | null;
  error: string | null;
  /**
   * 0-100. Zero on a failure means the job died before rendering started —
   * planning, not the script or the settings. Paired with an empty `error`
   * that is the signature of a fault on their side, not ours.
   */
  progress: number | null;
  /**
   * The last thing the agent said before it stopped. When the API returns no
   * error at all — which is what two real failures did — this is the only
   * clue there is. Internal diagnostics; never shown to a user.
   */
  lastMessage: string | null;
}

/**
 * The library's first cinematic style, cached for the life of the process.
 *
 * Only a successful lookup is cached — a null is a failed fetch, not an
 * answer, and caching it would leave every later render styleless until the
 * next deploy.
 */
let cachedCinematicStyleId: string | null = null;

/**
 * Fetch the first cinematic style ID from HeyGen's style library.
 * Used to apply a professional cinematic look to Video Agent renders.
 * Returns null on failure — the caller should proceed without a style_id.
 *
 * Worth being precise about what this costs, because the names collide:
 * style_id is a parameter on a Video Agent job, billed at the Video Agent
 * rate like any other. It is NOT HeyGen's separately-priced Cinematic Avatar
 * product. Passing it changes the look, not the bill.
 */
export async function getCinematicStyleId(): Promise<string | null> {
  if (cachedCinematicStyleId) return cachedCinematicStyleId;
  try {
    const res = await fetch(
      `${HEYGEN_API}/v3/video-agents/styles?tag=cinematic&limit=1`,
      { headers: { "x-api-key": getApiKey() } },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const styleId = data.data?.[0]?.style_id || null;
    if (styleId) {
      cachedCinematicStyleId = styleId;
      console.log(`[heygen] Using cinematic style: ${styleId}`);
    }
    return styleId;
  } catch {
    return null;
  }
}


/**
 * Fetch the account's brand kits (GET /v3/brand-kits).
 *
 * Returns [] on failure rather than throwing — a missing brand kit must never
 * be the reason a render doesn't happen; the video just isn't branded.
 */
export async function listBrandKits(): Promise<BrandKit[]> {
  const kits: BrandKit[] = [];
  // The endpoint pages at 20 and this account already returns has_more: true,
  // so a single fetch would silently hide brand kits the user has made.
  const MAX_PAGES = 10;
  let token: string | undefined;

  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const qs = token ? `?token=${encodeURIComponent(token)}` : "";
      const res = await fetch(`${HEYGEN_API}/v3/brand-kits${qs}`, {
        headers: { "x-api-key": getApiKey() },
      });
      if (!res.ok) {
        console.warn(`[heygen] brand kits ${res.status}`);
        break;
      }
      const json = await res.json();
      const rows = Array.isArray(json.data) ? json.data : (json.data?.brand_kits ?? []);
      for (const k of rows as Record<string, unknown>[]) {
        const id = String(k.brand_kit_id ?? k.id ?? "");
        if (id) kits.push({ id, name: String(k.name ?? "Untitled brand kit") });
      }
      if (!json.has_more || !json.next_token) break;
      token = String(json.next_token);
    }
  } catch (e) {
    // Whatever was collected before the failure is still usable.
    console.warn("[heygen] brand kits failed:", e);
  }
  return kits;
}

/**
 * Build a brand kit from a public website (POST /v3/brand-kits) — HeyGen
 * extracts colors, logo and fonts from the page itself, so the user never
 * has to open HeyGen or pick anything by hand. Returns immediately with
 * status "loading"; call getBrandKit to poll until it's "completed".
 */
export async function createBrandKit(url: string, name?: string): Promise<{ id: string; status: string }> {
  const res = await fetch(`${HEYGEN_API}/v3/brand-kits`, {
    method: "POST",
    headers: { "x-api-key": getApiKey(), "Content-Type": "application/json" },
    body: JSON.stringify({ url, ...(name ? { name } : {}) }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`HeyGen brand kit creation failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const json = await res.json();
  const id = String(json.data?.brand_kit_id ?? "");
  if (!id) throw new Error("HeyGen did not return a brand_kit_id");
  return { id, status: String(json.data?.status ?? "loading") };
}

/**
 * Poll a single brand kit's assembly status (GET /v3/brand-kits/{id}).
 * Returns null on failure rather than throwing — same reasoning as
 * listBrandKits: a lookup hiccup should never break the settings page.
 */
export async function getBrandKit(brandKitId: string): Promise<BrandKitDetail | null> {
  try {
    const res = await fetch(`${HEYGEN_API}/v3/brand-kits/${encodeURIComponent(brandKitId)}`, {
      headers: { "x-api-key": getApiKey() },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const d = json.data ?? {};
    return {
      id: String(d.brand_kit_id ?? brandKitId),
      name: String(d.name ?? "My brand kit"),
      status: d.status === "completed" || d.status === "error" ? d.status : "loading",
      colors: Array.isArray(d.colors) ? d.colors.filter((c: unknown) => typeof c === "string") : [],
      hasLogo: Array.isArray(d.logos) && d.logos.length > 0,
    };
  } catch (e) {
    console.warn("[heygen] get brand kit failed:", e);
    return null;
  }
}

/**
 * Fetch all completed looks for an avatar group (GET /v3/avatars/looks).
 * Pass a look's `id` as `avatar_id` when creating a video.
 */
export async function getAvatarLooks(groupId: string): Promise<AvatarLook[]> {
  const looks: AvatarLook[] = [];
  let token: string | undefined;

  do {
    const params = new URLSearchParams({
      group_id: groupId,
      ownership: "private",
      limit: "50",
      ...(token ? { token } : {}),
    });
    const res = await fetch(`${HEYGEN_API}/v3/avatars/looks?${params}`, {
      headers: { "x-api-key": getApiKey() },
    });
    if (!res.ok) break;
    const data = await res.json();
    const page: AvatarLook[] = data.data || [];
    looks.push(...page);
    token = data.has_more ? data.next_token : undefined;
  } while (token);

  console.log(`[heygen] getAvatarLooks(${groupId}): ${looks.length} looks`);
  return looks;
}

/**
 * Delete a photo avatar look. Returns true when HeyGen confirms deletion.
 */
export async function deleteAvatarLook(lookId: string): Promise<boolean> {
  // v3 since Sept 2026: v1 and v2 are retired on 2026-10-31, and this was the
  // last v2 call left in the render path.
  const res = await fetch(`${HEYGEN_API}/v3/avatars/looks/${encodeURIComponent(lookId)}`, {
    method: "DELETE",
    headers: { "x-api-key": getApiKey() },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[heygen] deleteAvatarLook(${lookId}) failed: ${res.status} ${text}`);
    return false;
  }
  console.log(`[heygen] deleteAvatarLook(${lookId}): deleted`);
  return true;
}

/**
 * Fetch all private looks across all groups (no group_id filter).
 * Used to recover a Digital Twin look when only the look_id is known.
 * Returns an empty array if HeyGen doesn't support this query.
 */
export async function getAllPrivateLooks(): Promise<AvatarLook[]> {
  const looks: AvatarLook[] = [];
  let token: string | undefined;

  do {
    const params = new URLSearchParams({
      ownership: "private",
      limit: "50",
      ...(token ? { token } : {}),
    });
    const res = await fetch(`${HEYGEN_API}/v3/avatars/looks?${params}`, {
      headers: { "x-api-key": getApiKey() },
    });
    if (!res.ok) break;
    const data = await res.json();
    const page: AvatarLook[] = data.data || [];
    looks.push(...page);
    token = data.has_more ? data.next_token : undefined;
  } while (token);

  console.log(`[heygen] getAllPrivateLooks: ${looks.length} total looks`);
  return looks;
}

/**
 * Initiate the HeyGen consent flow for an avatar group.
 * Returns the URL the user must visit to approve their avatar.
 * Only needed when a look has status "pending_consent".
 */
export async function getAvatarConsentUrl(
  groupId: string,
  rerouteUrl?: string,
): Promise<string> {
  const res = await fetch(`${HEYGEN_API}/v3/avatars/${groupId}/consent`, {
    method: "POST",
    headers: { "x-api-key": getApiKey(), "Content-Type": "application/json" },
    body: JSON.stringify(rerouteUrl ? { reroute_url: rerouteUrl } : {}),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen consent initiation failed (${res.status}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  const url = data.data?.url;
  if (!url) throw new Error("HeyGen returned no consent URL");
  console.log(`[heygen] Consent URL for group ${groupId}: ${url}`);
  return url;
}

/**
 * The avatar group's approval at HeyGen: "accepted" once the person finished
 * the approval page, otherwise "pending" or another word (2026-11-25, after
 * Abby Vellucci's twin was marked approved in the app but was still pending
 * at HeyGen, and Cinematic AI Avatar refused every scene). Null when HeyGen
 * couldn't be asked or doesn't say, so callers never block on a lookup.
 */
export async function getAvatarGroupConsent(groupId: string): Promise<string | null> {
  return (await getAvatarGroupState(groupId))?.consent ?? null;
}

/**
 * The group as HeyGen sees it. A group can fail after it was accepted
 * (2026-11-28, Daniel Okiro's two twins: status "failed", consent
 * "rejected", "moderation_failed: This video can't be read from the link it
 * was submitted with.") while its look still reads "completed".
 */
export async function getAvatarGroupState(
  groupId: string,
): Promise<{ consent: string | null; status: string | null; failed: boolean; reason: string | null } | null> {
  try {
    const res = await fetch(`${HEYGEN_API}/v3/avatars/${encodeURIComponent(groupId)}`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const g = (data?.data ?? data) as { consent_status?: unknown; status?: unknown; error?: { code?: unknown; message?: unknown } } | null;
    const consent = typeof g?.consent_status === "string" ? g.consent_status : null;
    const status = typeof g?.status === "string" ? g.status : null;
    const reason = g?.error ? [g.error.code, g.error.message].filter((x) => typeof x === "string" && x).join(": ") || null : null;
    return { consent, status, failed: status === "failed" || consent === "rejected", reason };
  } catch {
    return null;
  }
}

/** False only when HeyGen says the approval isn't finished; null when unknown. */
export async function twinApprovedAtHeyGen(groupId: string | null | undefined): Promise<boolean | null> {
  if (!groupId) return null;
  const status = await getAvatarGroupConsent(groupId);
  return status === null ? null : status === "accepted";
}

export interface BackgroundMusicTrack {
  id: string;
  name: string;
  description: string | null;
  audio_url: string;
  duration: number | null;
}

/**
 * Search HeyGen's licensed background-music catalog (GET /v3/audio/sounds).
 * Returned audio_url values are pre-signed and valid for ~7 days — resolve at
 * selection time, never hardcode them.
 */
export async function searchBackgroundMusic(
  query: string,
  limit = 3,
): Promise<BackgroundMusicTrack[]> {
  const params = new URLSearchParams({
    query,
    limit: String(limit),
    type: "music",
  });
  const res = await fetch(`${HEYGEN_API}/v3/audio/sounds?${params}`, {
    headers: { "x-api-key": getApiKey() },
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen music search failed (${res.status}): ${err.slice(0, 200)}`);
  }
  const json = await res.json();
  const tracks: BackgroundMusicTrack[] = (json.data?.sounds || json.data || [])
    .filter((t: BackgroundMusicTrack) => !!t?.audio_url);
  console.log(`[heygen] Music search "${query}": ${tracks.length} track(s)`);
  return tracks;
}

/**
 * Resolve the HeyGen voice for a render: the user's OWN cloned voice, or a
 * neutral voice from HeyGen's public library. Those are the only two
 * legitimate outcomes.
 *
 * There was previously a step in between — getPrivateVoiceId(), which listed
 * the private voices on our HeyGen account and returned the first one. Every
 * user renders through a single shared API key, so that list is *other
 * people's* voice clones. An agent who had not recorded a clone would be
 * narrated by a real stranger's voice, and the id was then written to their
 * profile, permanently claiming someone else's voice as their own.
 *
 * Do not reintroduce that fallback. A private clone belongs solely to the
 * person who recorded it; anyone without one gets a public voice until they
 * record their own.
 */
/**
 * Delete a cloned voice, freeing the slot it occupies.
 *
 * This endpoint exists and always has — the app believed otherwise. "Remove
 * voice clone" cleared the id from the profile and left the clone on the
 * account, so seven dead voices accumulated against an allowance of two, and
 * the next agent to record was told the plan was full. Forgetting a voice is
 * not the same as deleting it.
 *
 * A 404 is success: the voice is gone, which is the whole point, and a delete
 * that has already happened must not read as a failure to the caller.
 */
/**
 * Whether a voice we have on record no longer exists on the account.
 *
 * True only when the service says so in as many words. A timeout, a 500 or
 * anything else unreadable is "don't know", and don't know is treated as
 * still there: the cost of being wrong that way is one refused render, and
 * the cost of being wrong the other way is throwing away a working voice.
 */
export async function voiceIsGone(voiceId: string): Promise<boolean> {
  if (!voiceId) return false;
  try {
    const res = await fetch(`${HEYGEN_API}/v3/voices/${encodeURIComponent(voiceId)}`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) return true;
    if (res.ok) return false;
    const body = await res.text().catch(() => "");
    return /voice_not_found/i.test(body);
  } catch {
    return false;
  }
}

export async function deleteVoice(voiceId: string): Promise<boolean> {
  if (!voiceId) return true;
  try {
    const res = await fetch(`${HEYGEN_API}/v3/voices/${encodeURIComponent(voiceId)}`, {
      method: "DELETE",
      headers: { "x-api-key": getApiKey() },
    });
    if (res.ok || res.status === 404) return true;
    const body = await res.text().catch(() => "");
    console.error(`[heygen] voice delete ${voiceId} failed (${res.status}): ${body.slice(0, 200)}`);
    return false;
  } catch (err) {
    console.error("[heygen] voice delete threw:", err instanceof Error ? err.message : err);
    return false;
  }
}

/**
 * A script read aloud in one of the account's voices, as audio, with the time
 * of every word.
 *
 * For the photo reel, which builds its own video and only needs the voice.
 * The reel used to say the cloned voice "only speaks inside a render", and so
 * read every script in a stock voice from another provider, while the page
 * promised "your cloned voice". This endpoint is what makes the promise true:
 * the same clone the avatar videos use, speaking without a render.
 *
 * Throws on any failure, so the caller can fall back and say that it did.
 */
export async function speakInVoice(
  text: string,
  voiceId: string,
  /** How long to wait for the speech. It is made at about speaking pace. */
  timeoutMs = 60_000,
): Promise<{ audioBuffer: Buffer; wordTimestamps: { word: string; start: number; end: number }[] }> {
  const res = await fetch(`${HEYGEN_API}/v3/voices/speech`, {
    method: "POST",
    headers: { "x-api-key": getApiKey(), "Content-Type": "application/json" },
    // The limit is 5,000 characters; a reel's script is a few sentences.
    body: JSON.stringify({ text: spokenAddressWords(text).slice(0, 5000), voice_id: voiceId }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.json().catch(() => null) as {
    data?: { audio_url?: string; word_timestamps?: { word: string; start: number; end: number }[] | null };
    error?: { code?: string; message?: string };
  } | null;
  const url = body?.data?.audio_url;
  if (!res.ok || !url) {
    throw new Error(`speech not made (HTTP ${res.status}) ${body?.error?.code ?? ""} ${String(body?.error?.message ?? "").slice(0, 160)}`.trim());
  }
  const audio = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!audio.ok) throw new Error(`speech audio not readable (HTTP ${audio.status})`);
  return {
    audioBuffer: Buffer.from(await audio.arrayBuffer()),
    // The timings come with markers such as "<start>" and "<end>" as if they
    // were words. They are not, and a caption track would print them.
    wordTimestamps: (body?.data?.word_timestamps ?? []).filter(
      (w) => typeof w?.word === "string" && w.word.trim() !== "" && !/^<[^>]*>$/.test(w.word.trim())
        && Number.isFinite(w.start) && Number.isFinite(w.end),
    ),
  };
}

export async function resolveVoiceId(
  userVoiceId: string | null | undefined,
): Promise<string | null> {
  if (userVoiceId) return userVoiceId;
  const fallback = await getDefaultEnglishVoiceId().catch(() => null);
  if (fallback) console.log(`[heygen] No user voice clone — using public voice ${fallback}`);
  return fallback;
}

/**
 * Fetch a default English voice ID from HeyGen's public voice library (v3).
 * Used as last-resort fallback when no private voice clone exists.
 * No module-level caching — avoids stale null across serverless instances.
 */
export async function getDefaultEnglishVoiceId(): Promise<string | null> {
  try {
    const params = new URLSearchParams({ type: "public", language: "English", limit: "1" });
    const res = await fetch(`${HEYGEN_API}/v3/voices?${params}`, {
      headers: { "x-api-key": getApiKey() },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const voices: Array<{ voice_id: string; language?: string }> =
      data.data?.voices || data.data || [];
    // Prefer an explicit English match; fall back to the first returned voice.
    const voice =
      voices.find((v) => (v.language || "").toLowerCase().startsWith("en")) || voices[0];
    const voiceId = voice?.voice_id || null;
    if (voiceId) console.log(`[heygen] Default voice: ${voiceId}`);
    return voiceId;
  } catch {
    return null;
  }
}


/**
 * Generate a video using the HeyGen Video Agent v3 API.
 *
 * The agent autonomously generates b-roll, scene layout, pacing, and
 * visual composition from the prompt. Returns a session_id for polling.
 *
 * NOTE: voice_id here must be a HeyGen native voice ID; ElevenLabs
 * cloned voices require pre-generating audio and attaching as a file.
 */
export async function generateVideoAgent(
  params: GenerateVideoAgentParams,
): Promise<string> {
  const body: Record<string, unknown> = {
    prompt: params.prompt,
    ...(params.avatarId && { avatar_id: params.avatarId }),
    ...(params.voiceId && { voice_id: params.voiceId }),
    ...(params.orientation && { orientation: params.orientation }),
    ...(params.files?.length && { files: params.files }),
    ...(params.callbackUrl && { callback_url: params.callbackUrl }),
    ...(params.callbackId && { callback_id: params.callbackId }),
    ...(params.styleId && { style_id: params.styleId }),
    ...(params.brandKitId && { brand_kit_id: params.brandKitId }),
  };

  console.log(
    `[heygen] Submitting Video Agent v3 (${params.prompt.length} chars, ` +
    `orientation=${params.orientation ?? "auto"}, avatar=${params.avatarId ?? "none"}, ` +
    `voice=${params.voiceId ?? "none"}, files=${params.files?.length ?? 0}, ` +
    `brandKit=${params.brandKitId ?? "none"})`,
  );

  const res = await fetch(`${HEYGEN_API}/v3/video-agents`, {
    method: "POST",
    headers: {
      "x-api-key": getApiKey(),
      "Content-Type": "application/json",
      ...(params.idempotencyKey && { "Idempotency-Key": params.idempotencyKey }),
    },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  console.log(`[heygen] Video Agent response (${res.status}):`, rawText.slice(0, 400));

  if (!res.ok) {
    throw new Error(
      `${capacityPrefix(res.status, res.headers.get("retry-after"))}` +
      `HeyGen Video Agent v3 failed (${res.status}): ${rawText.slice(0, 400)}`,
    );
  }

  const data = JSON.parse(rawText);
  const sessionId = data.data?.session_id;
  if (!sessionId) {
    throw new Error(`HeyGen Video Agent returned no session_id. Response: ${rawText.slice(0, 300)}`);
  }

  console.log(`[heygen] Video Agent session created: ${sessionId}`);
  return sessionId;
}

export interface VideoSceneSummary {
  index: number;
  /** "color" / "image" / "video" — a solid colour behind a talking head is
   *  what "black bars" and "flat backgrounds" look like from the API side. */
  background: string;
  /** Element types placed on the scene: avatar, image, video, motion_graphics. */
  elements: string[];
  /** The narration over this scene, in playback order. */
  text: string;
}

/**
 * Read back a finished video's scene-by-scene composition
 * (GET /v3/videos/{video_id}/scenes, added Aug 2026).
 *
 * The finished MP4 shows what went wrong; this shows what was *composed* —
 * whether the presenter was actually placed, what filled the frame behind
 * them, and which words landed on which scene. Diagnostics only: nothing in
 * the product reads it, and it is never shown to a user.
 *
 * Returns null rather than throwing — a diagnostic that breaks the page it is
 * diagnosing is worse than no diagnostic.
 */
export async function getVideoScenes(videoId: string): Promise<VideoSceneSummary[] | null> {
  try {
    const res = await fetch(
      `${HEYGEN_API}/v3/videos/${encodeURIComponent(videoId)}/scenes`,
      { headers: { "x-api-key": getApiKey() } },
    );
    if (!res.ok) {
      console.warn(`[heygen] getVideoScenes(${videoId}) ${res.status}`);
      return null;
    }
    const json = await res.json();
    const scenes = json.data?.scenes;
    if (!Array.isArray(scenes)) return null;

    return scenes.map((sc: Record<string, unknown>, i: number) => {
      const bg = sc.background as { type?: string; color?: string } | undefined;
      const els = Array.isArray(sc.elements) ? sc.elements : [];
      const script = Array.isArray(sc.script) ? sc.script : [];
      return {
        index: i + 1,
        background: bg?.type === "color" ? `color ${bg.color ?? ""}`.trim() : (bg?.type ?? "none"),
        // Element types are an open set — unknown ones arrive as placeholders,
        // so read the type and don't assume the shape underneath it.
        elements: els.map((e: Record<string, unknown>) => String(e.type ?? "unknown")),
        text: script
          .map((p: Record<string, unknown>) => String(p.text ?? ""))
          .join(" ")
          .trim(),
      };
    });
  } catch (err) {
    console.warn(`[heygen] getVideoScenes(${videoId}) failed:`, err);
    return null;
  }
}

// ─── Scene fixes on a finished Video Agent video (2026-12-08) ────────────────

/** A finished video's scenes, as the scene editor needs them. */
export interface SceneDoc {
  videoId: string;
  /** 64-hex version of the whole document; sent back with every edit. */
  editVersion: string;
  scenes: { id: string; text: string; words: number }[];
}

/**
 * GET /v3/videos/{video_id}/scenes, kept with the ids and edit_version a scene
 * edit needs (getVideoScenes above is the diagnostic summary and drops them).
 * Null on any failure, including 409 resource_not_ready.
 */
export async function getSceneDoc(videoId: string): Promise<SceneDoc | null> {
  try {
    const res = await fetch(`${HEYGEN_API}/v3/videos/${encodeURIComponent(videoId)}/scenes`, {
      headers: { "x-api-key": getApiKey() },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.warn(`[heygen] getSceneDoc(${videoId}) ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return null;
    }
    const d = (await res.json())?.data;
    if (!d || typeof d.edit_version !== "string" || !Array.isArray(d.scenes)) return null;
    return {
      videoId: String(d.video_id || videoId),
      editVersion: d.edit_version,
      scenes: d.scenes
        .filter((s: Record<string, unknown>) => typeof s.id === "string")
        .map((s: Record<string, unknown>) => {
          const text = (Array.isArray(s.script) ? s.script : [])
            .map((p: Record<string, unknown>) => (typeof p.text === "string" ? p.text : ""))
            .join(" ").replace(/\s+/g, " ").trim();
          return { id: s.id as string, text, words: text ? text.split(" ").length : 0 };
        }),
    };
  } catch (err) {
    console.warn(`[heygen] getSceneDoc(${videoId}) failed:`, err instanceof Error ? err.message : err);
    return null;
  }
}

export interface SceneEdit {
  scene_id: string;
  /** A plain-language change for that scene. */
  text: string;
  scene_snapshot_video_id: string;
  edit_version: string;
}

/**
 * Redo only the named scenes of a Video Agent video
 * (POST /v3/video-agents/{session_id} with edit_plan). The rest keep their
 * script and visuals. Returns the new draft's video id; poll it with
 * getVideoV3Status. Throws with HeyGen's status and message on refusal.
 */
export async function editAgentScenes(sessionId: string, edits: SceneEdit[], idempotencyKey?: string): Promise<string> {
  const res = await fetch(`${HEYGEN_API}/v3/video-agents/${encodeURIComponent(sessionId)}`, {
    method: "POST",
    headers: {
      "x-api-key": getApiKey(),
      "Content-Type": "application/json",
      ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
    },
    body: JSON.stringify({ edit_plan: edits }),
    signal: AbortSignal.timeout(30_000),
  });
  const raw = await res.text();
  console.log(`[heygen] scene edit ${sessionId} (${res.status}): ${raw.slice(0, 300)}`);
  if (!res.ok) throw new Error(`HeyGen scene edit failed (${res.status}): ${raw.slice(0, 300)}`);
  const draft = JSON.parse(raw)?.data?.video_id;
  if (!draft) throw new Error(`HeyGen scene edit returned no draft video: ${raw.slice(0, 200)}`);
  return String(draft);
}

/**
 * The Video Agent session that made a video.
 *
 * Saved on the row as agent_session_id since 2026-12-08; for older videos the
 * row only has the finished video id (render_job_id is overwritten on
 * completion). Sessions are listed newest first without their videos, so this
 * checks the ones started within 20 minutes of the row and asks each for its
 * videos. Null when none matches.
 */
export async function findAgentSessionForVideo(videoId: string, rowCreatedAt: Date): Promise<string | null> {
  const headers = { "x-api-key": getApiKey() };
  const target = rowCreatedAt.getTime() / 1000;
  let token: string | null = null;
  try {
    for (let page = 0; page < 5; page++) {
      const url = `${HEYGEN_API}/v3/video-agents?limit=100${token ? `&token=${encodeURIComponent(token)}` : ""}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return null;
      const json = await res.json() as { data?: { session_id?: string; created_at?: number }[]; has_more?: boolean; next_token?: string | null };
      const items = Array.isArray(json.data) ? json.data : [];
      const near = items.filter((s) => s.session_id && typeof s.created_at === "number" && Math.abs(s.created_at - target) < 20 * 60);
      for (const s of near) {
        const v = await fetch(`${HEYGEN_API}/v3/video-agents/${encodeURIComponent(s.session_id!)}/videos`, { headers, signal: AbortSignal.timeout(20_000) })
          .then((r) => (r.ok ? r.json() : null)).catch(() => null) as { data?: { id?: string }[] } | null;
        if (v?.data?.some((x) => x.id === videoId)) return s.session_id!;
      }
      // Newest first: once this page reaches sessions older than the row, stop.
      const oldest = items.reduce((m, s) => Math.min(m, typeof s.created_at === "number" ? s.created_at : m), Infinity);
      if (!json.has_more || !json.next_token || oldest < target - 20 * 60) return null;
      token = json.next_token;
    }
  } catch (err) {
    console.warn(`[heygen] findAgentSessionForVideo(${videoId}) failed:`, err instanceof Error ? err.message : err);
  }
  return null;
}

/**
 * Poll the Video Agent session status.
 * Returns status and video_id once the agent has finished compositing.
 * Follows the two-step flow: session → video_id → GET /v3/videos/{id}
 */
export async function getVideoAgentSession(
  sessionId: string,
): Promise<VideoAgentSession> {
  const res = await fetch(
    `${HEYGEN_API}/v3/video-agents/${sessionId}`,
    { headers: { "x-api-key": getApiKey() } },
  );

  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen session poll failed (${res.status}): ${err.slice(0, 200)}`);
  }

  const json = await res.json();
  const d = json.data;

  const messages = Array.isArray(d.messages) ? d.messages : [];
  const lastModel = messages
    .filter((m: { role?: string }) => m.role && m.role !== "user")
    .sort((a: { created_at?: number }, b: { created_at?: number }) => (a.created_at ?? 0) - (b.created_at ?? 0))
    .slice(-1)[0];

  return {
    sessionId: d.session_id || sessionId,
    status: d.status,
    videoId: d.video_id || null,
    error: d.error
      ? (typeof d.error === "string" ? d.error : JSON.stringify(d.error))
      : null,
    progress: typeof d.progress === "number" ? d.progress : null,
    lastMessage: lastModel?.content ? String(lastModel.content).slice(0, 500) : null,
  };
}

/**
 * Get final video details from the v3 videos endpoint.
 * Called after getVideoAgentSession() returns a video_id.
 */
export async function getVideoV3Status(videoId: string): Promise<VideoStatus> {
  const res = await fetch(
    `${HEYGEN_API}/v3/videos/${videoId}`,
    { headers: { "x-api-key": getApiKey() } },
  );

  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen v3 video status failed (${res.status}): ${err.slice(0, 200)}`);
  }

  const json = await res.json();
  const d = json.data;

  // v3 videos use failure_code + failure_message for render errors
  let errorMsg: string | null = null;
  if (d.failure_message) {
    errorMsg = `${d.failure_code || "error"}: ${d.failure_message}`;
  } else if (d.error) {
    errorMsg = typeof d.error === "string" ? d.error : JSON.stringify(d.error);
  }

  return {
    status: d.status,
    videoUrl: d.video_url || null,
    thumbnailUrl: d.thumbnail_url || null,
    // Docs call this subtitle_url; responses have used caption_url. Accept
    // either so the sidecar SRT is never missed.
    captionUrl: d.caption_url || d.subtitle_url || null,
    duration: d.duration || null,
    error: errorMsg,
  };
}

// ─── Generate New Look for Existing Avatar ───────────────────────────────────

/**
 * Generate a new look (outfit/setting/style) for an existing avatar via prompt.
 * Uses POST /v3/avatars with type "prompt" and avatar_id as the visual reference.
 * The new look is saved to the same group as the referenced avatar automatically.
 * Cost: $1.00 per generated look.
 */
export async function generateAvatarLook(
  avatarId: string,
  prompt: string,
  name: string,
): Promise<AvatarLook> {
  const res = await fetch(`${HEYGEN_API}/v3/avatars`, {
    method: "POST",
    headers: { "x-api-key": getApiKey(), "Content-Type": "application/json" },
    body: JSON.stringify({ type: "prompt", name, prompt, avatar_id: avatarId }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen generate look failed (${res.status}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  console.log(`[heygen] generateAvatarLook response: ${JSON.stringify(data).slice(0, 400)}`);
  const item = data.data?.avatar_item;
  if (!item) throw new Error(`HeyGen returned no avatar_item: ${JSON.stringify(data).slice(0, 200)}`);
  console.log(`[heygen] New look generated: ${item.id} (status: ${item.status})`);
  return item as AvatarLook;
}

// ─── Video Translation (dubbing) ─────────────────────────────────────────────

let cachedTranslationLanguages: string[] | null = null;

/**
 * Fetch HeyGen's supported target-language list (GET /v3/video-translations/languages).
 * The exact strings HeyGen returns are what output_languages expects back —
 * the API docs don't commit to a fixed format (code vs. display name), so
 * these are resolved from HeyGen rather than hardcoded, and stored verbatim
 * on the row (translation_language) for reuse.
 *
 * Cached in-memory for the life of the server instance — this list changes
 * rarely, and it's asked for every time the translate modal opens.
 */
export async function getSupportedTranslationLanguages(): Promise<string[]> {
  if (cachedTranslationLanguages) return cachedTranslationLanguages;

  const res = await fetch(`${HEYGEN_API}/v3/video-translations/languages`, {
    headers: { "x-api-key": getApiKey() },
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen translation languages fetch failed (${res.status}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  const languages: string[] = data.data?.languages || [];
  cachedTranslationLanguages = languages;
  console.log(`[heygen] Loaded ${languages.length} supported translation languages`);
  return languages;
}

export interface CreateVideoTranslationParams {
  videoUrl: string;
  outputLanguage: string;
  title?: string;
  callbackUrl?: string;
  callbackId?: string;
}

/**
 * Dub an existing video into another language via POST /v3/video-translations
 * — HeyGen re-voices the narration (cloning the original speaker) and
 * lip-syncs the avatar to match, returning a translated_video-translation_id
 * to poll or await via webhook.
 *
 * One language per call by design: output_languages accepts an array (HeyGen
 * batches multiple dubs from one source in a single request), but this app
 * keeps a strict 1:1 row-per-render mapping everywhere else (see the webhook's
 * callback_id matching), so each language is submitted — and tracked — as its
 * own generated_videos row instead.
 */
export async function createVideoTranslation(params: CreateVideoTranslationParams): Promise<string> {
  const body = {
    video: { type: "url", url: params.videoUrl },
    output_languages: [params.outputLanguage],
    ...(params.title && { title: params.title }),
    ...(params.callbackUrl && { callback_url: params.callbackUrl }),
    ...(params.callbackId && { callback_id: params.callbackId }),
  };

  console.log(`[heygen] Submitting video translation → ${params.outputLanguage}...`);

  const res = await fetch(`${HEYGEN_API}/v3/video-translations`, {
    method: "POST",
    headers: { "x-api-key": getApiKey(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`HeyGen video translation failed (${res.status}): ${rawText.slice(0, 400)}`);
  }

  const data = JSON.parse(rawText);
  const translationId: string | undefined = data.data?.video_translation_ids?.[0];
  if (!translationId) {
    throw new Error(`HeyGen returned no video_translation_ids. Response: ${rawText.slice(0, 300)}`);
  }

  console.log(`[heygen] Video translation submitted: ${translationId}`);
  return translationId;
}

/**
 * Get translation job status via GET /v3/video-translations/{id}.
 * Maps HeyGen's "running" to this app's "processing" so callers can treat it
 * identically to every other render status (see VideoStatus).
 */
export async function getVideoTranslationStatus(translationId: string): Promise<VideoStatus> {
  const res = await fetch(`${HEYGEN_API}/v3/video-translations/${translationId}`, {
    headers: { "x-api-key": getApiKey() },
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    throw new Error(`HeyGen translation status check failed (${res.status}): ${err.slice(0, 200)}`);
  }
  const json = await res.json();
  const d = json.data;

  return {
    status: d.status === "running" ? "processing" : d.status,
    videoUrl: d.video_url || null,
    thumbnailUrl: null,
    captionUrl: d.srt_caption_url || null,
    duration: d.duration || null,
    error: d.failure_message || null,
  };
}

// ─── Digital Twin Creation ────────────────────────────────────────────────────

export interface DigitalTwinResult {
  lookId: string;
  groupId: string;
  status: string;
}

/**
 * Upload a video to HeyGen via the direct-upload flow (POST
 * /v3/assets/direct-uploads → PUT to S3 → complete). Handles files up to
 * ~200 MB, unlike the plain URL input which HeyGen caps at 32 MB. Returns the
 * asset_id to reference when creating the avatar.
 */
async function uploadVideoToHeygenDirect(buffer: Buffer, contentType: string): Promise<string> {
  const apiKey = getApiKey();
  const ct = contentType.split(";")[0].trim() || "video/mp4";
  const ext = ct.includes("webm") ? "webm" : ct.includes("quicktime") || ct.includes("mov") ? "mov" : "mp4";

  // Step 1 — initiate: get a presigned S3 slot + asset_id.
  const initRes = await fetch(`${HEYGEN_API}/v3/assets/direct-uploads`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: `twin.${ext}`, content_type: ct, size_bytes: buffer.length }),
  });
  if (!initRes.ok) {
    throw new Error(`HeyGen upload init failed (${initRes.status}): ${(await initRes.text().catch(() => "")).slice(0, 200)}`);
  }
  const init = (await initRes.json()).data;
  const assetId: string = init.asset_id;
  if (init.max_bytes && buffer.length > init.max_bytes) {
    throw new Error(`Video is ${(buffer.length / 1024 / 1024).toFixed(0)} MB — HeyGen's limit is ${Math.floor(init.max_bytes / 1024 / 1024)} MB. Please record a shorter clip.`);
  }

  // Step 2 — PUT the raw bytes to S3 with the required headers verbatim.
  const putRes = await fetch(init.upload_url, {
    method: "PUT",
    headers: (init.upload_headers as Record<string, string>) || {},
    body: new Uint8Array(buffer),
  });
  if (!putRes.ok) throw new Error(`HeyGen file upload failed (${putRes.status})`);

  // Step 3 — complete: makes the asset usable.
  const completeRes = await fetch(`${HEYGEN_API}/v3/assets/${assetId}/complete`, {
    method: "POST",
    headers: { "x-api-key": apiKey },
  });
  if (!completeRes.ok) throw new Error(`HeyGen upload completion failed (${completeRes.status})`);

  console.log(`[heygen] Direct-uploaded video asset ${assetId} (${(buffer.length / 1024 / 1024).toFixed(0)} MB)`);
  return assetId;
}

/**
 * Create a Digital Twin avatar from a video via POST /v3/avatars.
 * The video is uploaded to HeyGen via the direct-upload flow first (the plain
 * URL input is capped at 32 MB; recordings are usually larger).
 * Returns the look ID and group ID for consent + polling.
 * Training takes 15–30 minutes; poll via getAvatarLooks(groupId).
 */
export async function createDigitalTwin(
  videoUrl: string,
  name: string,
  /**
   * Turns the recording into a format HeyGen trains from (toTwinVideo in
   * lib/utils/twin-video.ts). Passed in rather than imported, so the FFmpeg
   * binary only ships with the route that uses it.
   */
  prepare?: (buffer: Buffer, contentType: string) => Promise<{ buffer: Buffer; contentType: string }>,
): Promise<DigitalTwinResult> {
  const apiKey = getApiKey();

  // Download the recording, then upload it to HeyGen directly (handles large files).
  const vres = await fetch(videoUrl);
  if (!vres.ok) throw new Error(`Couldn't read the recording (${vres.status}). Please re-upload and try again.`);
  const contentType = vres.headers.get("content-type") ||
    (videoUrl.includes(".webm") ? "video/webm" : videoUrl.includes(".mov") ? "video/quicktime" : "video/mp4");
  const downloaded = Buffer.from(await vres.arrayBuffer());
  const { buffer, contentType: finalType } = prepare
    ? await prepare(downloaded, contentType)
    : { buffer: downloaded, contentType };
  const assetId = await uploadVideoToHeygenDirect(buffer, finalType);

  const res = await fetch(`${HEYGEN_API}/v3/avatars`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "digital_twin",
      name,
      file: { type: "asset_id", asset_id: assetId },
    }),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "unknown");
    // HeyGen limits verified avatar groups (often 1 on lower plans). There's no
    // API to delete an old twin, so tell the user to remove it in the dashboard.
    if (/resource_limit_reached|verified avatar group/i.test(err)) {
      // The exact reply rides along (2026-11-27): the alert used to show only
      // this rewrite, so nobody knew what the refusal actually said.
      throw Object.assign(
        new Error(
          "You already have a Digital Twin and your HeyGen plan allows only one. " +
          "Delete the existing twin at app.heygen.com → Avatars, then create your new one here.",
        ),
        { providerReply: `${res.status}: ${err.slice(0, 1000)}` },
      );
    }
    throw new Error(`HeyGen Digital Twin creation failed (${res.status}): ${err.slice(0, 300)}`);
  }
  const data = await res.json();
  console.log(`[heygen] Digital Twin raw response: ${JSON.stringify(data).slice(0, 500)}`);
  const item = data.data?.avatar_item;
  if (!item) throw new Error(`HeyGen returned no avatar_item: ${JSON.stringify(data).slice(0, 200)}`);
  // group_id may be named differently across API versions; try all known locations
  const groupId =
    (item.avatar_group_id as string | undefined) ||
    (item.group_id as string | undefined) ||
    (data.data?.avatar_group_id as string | undefined) ||
    (data.data?.group_id as string | undefined) ||
    "";
  console.log(`[heygen] Digital Twin: look=${item.id}, group=${groupId}, status=${item.status}`);
  return { lookId: item.id, groupId, status: item.status };
}

// ─── 6. Poll V3 Agent Until Complete ─────────────────────────────────────────

/**
 * Poll a Video Agent session until the video is completed or fails.
 * Handles the two-step flow automatically: session → video_id → final status.
 * Default: 10-minute timeout (agent renders take longer), poll every 15 seconds.
 */
export async function waitForVideoAgent(
  sessionId: string,
  timeoutMs = 600_000,
  intervalMs = 15_000,
): Promise<VideoStatus & { videoId: string }> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const session = await getVideoAgentSession(sessionId);
    console.log(`[heygen] Agent session ${sessionId}: ${session.status}`);

    if (session.status === "failed") {
      throw new Error(`HeyGen Video Agent failed: ${session.error || "unknown error"}`);
    }

    // "generating" = storyboard phase; "processing" = rendering; both are in-progress
    if (session.videoId) {
      const videoStatus = await getVideoV3Status(session.videoId);
      console.log(`[heygen] Video ${session.videoId}: ${videoStatus.status}`);

      if (videoStatus.status === "completed") {
        return { ...videoStatus, videoId: session.videoId };
      }
      if (videoStatus.status === "failed") {
        throw new Error(`HeyGen v3 video failed: ${videoStatus.error || "unknown error"}`);
      }
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`HeyGen Video Agent timed out after ${Math.round(timeoutMs / 1000)}s`);
}

/**
 * Poll HeyGen until the video is completed or fails.
 * Default: 5-minute timeout, poll every 10 seconds.
 */
export async function waitForVideo(
  videoId: string,
  timeoutMs = 300_000,
  intervalMs = 10_000,
): Promise<VideoStatus> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const status = await getVideoStatus(videoId);
    console.log(`[heygen] Video ${videoId}: ${status.status}${status.duration ? ` (${status.duration}s)` : ""}`);

    if (status.status === "completed") return status;
    if (status.status === "failed") {
      throw new Error(`HeyGen video failed: ${status.error || "unknown error"}`);
    }

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  throw new Error(`HeyGen video timed out after ${Math.round(timeoutMs / 1000)}s`);
}
