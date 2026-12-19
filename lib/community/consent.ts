/**
 * What someone agrees to before a first post or reply in Community & Support
 * (2026-12-19, the owner's words: "they need to give consent for their names
 * and questions to be seen by everyone"; wording approved by the owner).
 *
 * Shown by the browser and saved by the server (community_members) with the
 * date. Change the words and the version together: anyone who agreed to an
 * older version is asked again before their next post.
 */
export const CONSENT_VERSION = "2026-12-19";
export const CONSENT_TEXT =
  "I agree that my name, photo, town, videos, and everything I post or reply, including support questions, " +
  "can be seen by everyone with a SparkReels account.";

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
