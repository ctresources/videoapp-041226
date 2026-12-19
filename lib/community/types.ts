import type { CommunityKind } from "@/lib/community/consent";
import type { Repeats } from "@/lib/community/schedule";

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

/** none: hasn't asked to join. Only "in" can read or write posts. */
export type Membership = "none" | "waiting" | "declined" | "in";

export interface CommunityMe {
  author: CommunityAuthor;
  membership: Membership;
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

/** Someone who asked to join, as the owner sees them. */
export interface MemberPerson {
  userId: string;
  name: string;
  email: string;
  town: string;
  photo: string | null;
  plan: string;
  videos: number;
  lastHere: string | null;
  note: string;
}
export interface MembersList { asking: MemberPerson[]; members: MemberPerson[]; out: MemberPerson[] }

export interface LiveTraining {
  id: string;
  title: string;
  /** The first one: a series is counted from it. */
  startsAt: string;
  /** The one on now or coming up. */
  next: string;
  minutes: number;
  repeats: Repeats;
  timeZone: string;
  link: string;
  passcode: string | null;
}
export interface Recording { id: string; title: string; at: string; link: string; passcode: string | null }
/** The owner only: a training that finished and has no recording yet. */
export interface TrainingToRecord { trainingId: string; title: string; at: string }

export interface MyReview { stars: number; body: string; mayShow: boolean; onSite: boolean }
/** A review as the website shows it. */
export interface SiteReview { id: string; name: string; town: string; photo: string | null; stars: number; body: string }
/** The owner's list: who agreed to have theirs shown, and which are up. */
export interface OwnerReview extends SiteReview { mayShow: boolean; onSite: boolean; at: string }
