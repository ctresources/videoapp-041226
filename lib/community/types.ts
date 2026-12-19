import type { CommunityKind } from "@/lib/community/consent";

/** What the browser is given. Never a user id, except to the owner. */
export interface CommunityAuthor {
  name: string;
  town: string;
  photo: string | null;
  /** "team" is the SparkReels Team, "sparklee" the AI helper. */
  who: "member" | "team" | "sparklee";
}

export type PostStatus = "live" | "held" | "hidden";

/** Only the owner gets these: why something waits, and who to block. */
export interface OwnerDetails {
  reason: string | null;
  userId: string | null;
  blocked: boolean;
}

export interface CommunityReply {
  id: string;
  author: CommunityAuthor;
  body: string;
  at: string;
  mine: boolean;
  status: PostStatus;
  owner?: OwnerDetails;
}

export interface CommunityPost {
  id: string;
  kind: CommunityKind;
  author: CommunityAuthor;
  body: string;
  at: string;
  mine: boolean;
  status: PostStatus;
  answered: boolean;
  pinned: boolean;
  likes: number;
  liked: boolean;
  photos: string[];
  video: { id: string; title: string; channel: string; channelUrl: string | null } | null;
  replies: CommunityReply[];
  owner?: OwnerDetails;
}

export interface CommunityMe {
  author: CommunityAuthor;
  /** The owner: posts as the team, approves, pins, hides and blocks. */
  isOwner: boolean;
  /** Agreed to the current consent wording. The owner posts as the team and isn't asked. */
  agreed: boolean;
  blocked: boolean;
  replyEmails: boolean;
  /** Has an introduction up (or waiting). Until then the box asks for one. */
  introduced: boolean;
}

export type CommunityFilter = "all" | "intro" | "question" | "win" | "support" | "mine" | "review";

export interface CommunityFeed {
  me: CommunityMe;
  posts: CommunityPost[];
  /** Pass back as `before` for the next page; null at the end. */
  next: string | null;
  /** The owner only: how many posts and replies wait, and who is blocked. */
  waiting?: number;
  blockedMembers?: { userId: string; name: string }[];
}
