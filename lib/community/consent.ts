/**
 * The group rules (2026-12-19, the owner's ask and approved wording). Shown to
 * whoever asks to join and saved with their request. Change the words and the
 * version together.
 */
export const RULES_VERSION = "2026-12-19";
export const GROUP_RULES: { title: string; text: string }[] = [
  { title: "Be kind and respectful", text: "We're all here to help each other grow. It's fine to disagree. Do it politely." },
  { title: "No bullying or hate speech", text: "Everyone should feel safe here. No bullying of any kind, and no put-downs about race, religion, culture, sex, orientation, gender, disability, age or family." },
  { title: "No promotions or spam", text: "Give more than you take. No selling, recruiting, or links that don't help the group. Sharing your own video as a win is welcome." },
  { title: "Respect everyone's privacy", text: "What's shared here stays here. Don't repost it elsewhere, and never post clients' details." },
  { title: "Keep it fair and professional", text: "Follow Fair Housing in everything you post, and don't run down other agents or brokerages." },
];
export const MAX_JOIN_NOTE = 500;

/**
 * What someone agrees to when they ask to join the Community
 * (2026-12-19, the owner's words: "they need to give consent for their names
 * and questions to be seen by everyone"; wording approved by the owner).
 *
 * Shown by the browser and saved by the server (community_members) with the
 * date. Change the words and the version together: anyone who agreed to an
 * older version is asked again before their next post.
 */
export const CONSENT_VERSION = "2026-12-19-members";
export const CONSENT_TEXT =
  "I agree that my name, photo, town, videos, and everything I post or reply, including support questions, " +
  "can be seen by everyone in the Community.";

/** Shown when the filter turns a post away. */
export const BLOCKED_MESSAGE = "This doesn't fit our Community. Please reword it.";

export const MAX_BODY = 2000;
export const MAX_PHOTOS = 4;

export type CommunityKind = "intro" | "question" | "win" | "support";
export const KIND_LABEL: Record<CommunityKind, string> = { intro: "Introduction", question: "Question", win: "Win", support: "Support" };

/**
 * Beside the box on a review (2026-12-19, approved by the owner). Separate from
 * the Community's own agreement, which covers only people with an account.
 * Saved word for word with the review.
 */
export const REVIEW_CONSENT_TEXT =
  "SparkReels can show my review, name, photo and town on its website and in its marketing.";
export const MAX_REVIEW = 1000;
