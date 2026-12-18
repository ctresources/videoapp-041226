import { hasAdminPerks } from "@/lib/utils/roles";

/**
 * The platforms a video can be published to besides YouTube, and the rules
 * each one imposes.
 *
 * YouTube is not here: it is connected natively through our own OAuth and
 * never passes through the publishing partner. Everything in this file is
 * pure, so the settings page, the Publish window and the post route all read
 * one definition of what a platform is, what it needs and what fits on it.
 */

export type PartnerPlatform =
  | "instagram" | "facebook" | "linkedin" | "tiktok" | "x" | "threads" | "google_business";

export interface PartnerPlatformSpec {
  id: PartnerPlatform;
  label: string;
  /** Longest video the platform takes through the API, in seconds. */
  maxVideoSeconds: number;
  /** What the agent's account has to be, in one plain sentence, shown before they connect. */
  needs: string;
}

export const PARTNER_PLATFORMS: readonly PartnerPlatformSpec[] = [
  { id: "instagram", label: "Instagram", maxVideoSeconds: 900,
    needs: "A Business or Creator account linked to a Facebook Page. A personal Instagram account can't be posted to." },
  { id: "facebook", label: "Facebook", maxVideoSeconds: 14400,
    needs: "A Facebook Page. Personal profiles can't be posted to." },
  { id: "linkedin", label: "LinkedIn", maxVideoSeconds: 1800,
    needs: "Your personal profile or a company page." },
  { id: "tiktok", label: "TikTok", maxVideoSeconds: 600,
    needs: "Any TikTok account. Most accounts take videos up to 3 minutes." },
  { id: "x", label: "X", maxVideoSeconds: 1200,
    needs: "Any X account." },
  { id: "threads", label: "Threads", maxVideoSeconds: 300,
    needs: "Any Threads account. Videos up to 5 minutes." },
  { id: "google_business", label: "Google Business", maxVideoSeconds: 30,
    needs: "A verified Google Business Profile. Videos over 30 seconds go up as a photo post with a Learn more button." },
];

export function partnerPlatform(id: string): PartnerPlatformSpec | undefined {
  return PARTNER_PLATFORMS.find((p) => p.id === id);
}

/**
 * Where a first comment is posted under the video.
 *
 * Not X: links are removed from posts there, and a link is what this comment
 * is for. Not Google Business, which has no comments on a post.
 */
export const FIRST_COMMENT_PLATFORMS: readonly PartnerPlatform[] = [
  "instagram", "facebook", "linkedin", "threads", "tiktok",
];

/**
 * Where photos can be posted as they are: one, or several to swipe through.
 *
 * Not Google Business. A photo post there is one picture with a button, which
 * is what a long video already becomes; a set of photos has no equivalent.
 */
export const PHOTO_PLATFORMS: readonly PartnerPlatform[] = [
  "instagram", "facebook", "linkedin", "threads", "x", "tiktok",
];

/**
 * The most photos Instagram takes in one post through its API. The others
 * take at least the twelve the photo forms allow, so only Instagram is trimmed.
 */
export const INSTAGRAM_MAX_PHOTOS = 10;

/** The id the Publish window and the post route use for one of these accounts. */
export const partnerAccountId = (p: PartnerPlatform) => `social_${p}`;

export function platformFromAccountId(accountId: string): PartnerPlatform | null {
  // "social_facebook:<page id>" is one Facebook Page (2026-12-12).
  const id = accountId.startsWith("social_") ? accountId.slice("social_".length).split(":")[0] : "";
  return partnerPlatform(id)?.id ?? null;
}

/**
 * How many of these platforms one video may be posted to, by plan.
 *
 * The publishing partner charges per connected customer, not per platform, so
 * this is packaging rather than cost: Creator posts to YouTube plus three
 * more, and "every platform" is one of the reasons to move up. A plan with no
 * entry gets none, which keeps unpaid accounts from holding a paid slot.
 * Infinity for unlimited, so callers can compare without a special case.
 */
export function partnerPlatformLimit(tier: string | null | undefined, role?: string | null, perks?: string[] | null): number {
  if (hasAdminPerks(role)) return Infinity;
  if (tier === "agent" || tier === "pro") return Infinity;
  // 'extra_platform' (profiles.plan_perks, 2026-12-18, the owner's gift to
  // Abby Vellucci): one more than the plan gives.
  const extra = Array.isArray(perks) && perks.includes("extra_platform") ? 1 : 0;
  if (tier === "starter") return 3 + extra;
  return 0;
}

export type Delivery =
  | { kind: "video" }
  /** A still image with the caption and a button, for a video the platform won't take. */
  | { kind: "photo" }
  | { kind: "skip"; reason: string };

/**
 * What to send a platform for a video of this length.
 *
 * The length is often unknown (most rows have no duration recorded), and an
 * unknown length is sent as a video and left to the platform to accept or
 * refuse, with one exception. Google Business rejects anything over 30
 * seconds, so there a video goes only when it is KNOWN to fit, and everything
 * else becomes a photo post: a refusal there would be the common case, not
 * the rare one.
 */
export function deliveryFor(platform: PartnerPlatform, durationSeconds: number | null | undefined): Delivery {
  const spec = partnerPlatform(platform)!;
  const known = typeof durationSeconds === "number" && durationSeconds > 0;

  if (platform === "google_business") {
    return known && durationSeconds! <= spec.maxVideoSeconds ? { kind: "video" } : { kind: "photo" };
  }
  if (known && durationSeconds! > spec.maxVideoSeconds) {
    const mins = Math.floor(spec.maxVideoSeconds / 60);
    return { kind: "skip", reason: `This video is longer than ${spec.label} allows (${mins} minutes).` };
  }
  return { kind: "video" };
}

/**
 * How long a text is as a platform counts it.
 *
 * A line break is two characters by the time it arrives: text goes out in a
 * form, and a form sends every line break as a carriage return and a line
 * feed. A Google Business caption trimmed to 1,493 characters with sixteen
 * line breaks in it was refused as 1,509 against a limit of 1,500.
 */
function sentLength(text: string): number {
  return text.length + (text.match(/\n/g)?.length ?? 0);
}

/** Cut to a platform's text limit at a word, never mid-word. */
export function fitCaption(text: string, max: number): string {
  const t = text.trim();
  if (sentLength(t) <= max) return t;
  // Room for the ellipsis, then back off by however much the line breaks add.
  let end = max - 1;
  let cut = t.slice(0, end);
  while (end > 0 && sentLength(cut) > max - 1) {
    end -= sentLength(cut) - (max - 1);
    cut = t.slice(0, end);
  }
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Drops any sentence that carries a phone number.
 *
 * Google Business rejects posts with a phone number in the text, and the
 * agent's sign-off usually has one. The whole sentence goes rather than just
 * the digits, because "Call me at ." is worse than saying nothing; the post's
 * Learn more button is the ask there instead.
 */
export function withoutPhoneNumbers(text: string): string {
  const phone = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
  return text
    .split(/\n/)
    .map((line) => line.split(/(?<=[.!?])\s+/).filter((sentence) => !phone.test(sentence)).join(" "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
