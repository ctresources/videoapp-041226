import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { toStateAbbr } from "@/lib/utils/us-states";
import { CONSENT_VERSION, type CommunityKind } from "@/lib/community/consent";
import type {
  CommunityAuthor, CommunityFeed, CommunityFilter, CommunityMe, CommunityPost, CommunityReply, PostStatus,
} from "@/lib/community/types";

/**
 * Community & Support on the server (2026-12-19). The tables have no browser
 * access at all, so who may see what is decided here and in app/api/community:
 * a held or hidden post goes only to its writer and the owner.
 */

export const PHOTO_BUCKET = "community";
const PAGE_SIZE = 20;
const PHOTO_LINK_SECONDS = 6 * 60 * 60;

export interface Viewer {
  id: string;
  email: string | null;
  isOwner: boolean;
  paid: boolean;
  me: CommunityMe;
}

export interface ProfileRow {
  id: string; full_name: string | null; avatar_url: string | null;
  location_city: string | null; location_state: string | null;
  email: string | null; role: string | null; subscription_tier: string | null;
}
export interface PostRow {
  id: string; user_id: string; as_team: boolean; kind: CommunityKind; body: string; photos: string[];
  video_id: string | null; video_title: string | null; video_channel: string | null; video_channel_url: string | null;
  status: PostStatus; held_reason: string | null; reviewed_at: string | null;
  answered_at: string | null; pinned_at: string | null; created_at: string;
}
export interface ReplyRow {
  id: string; post_id: string; user_id: string | null; author: "member" | "team" | "sparklee"; body: string;
  status: PostStatus; held_reason: string | null; reviewed_at: string | null; created_at: string;
}

export const PROFILE_COLS = "id, full_name, avatar_url, location_city, location_state, email, role, subscription_tier";

const TEAM: CommunityAuthor = { name: "SparkReels Team", town: "", photo: null, who: "team" };
const SPARKLEE: CommunityAuthor = { name: "Sparklee", town: "", photo: "/sparklee.webp", who: "sparklee" };

/** "Dana Rivera" → "Dana R." The whole last name is never shown. */
export function shortName(full: string | null | undefined): string {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts[0].includes("@")) return "SparkReels member";
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

export function memberAuthor(p: ProfileRow | undefined): CommunityAuthor {
  const city = p?.location_city?.trim();
  const state = p?.location_state?.trim();
  return {
    name: shortName(p?.full_name),
    town: [city, city && state ? toStateAbbr(state) : ""].filter(Boolean).join(", "),
    photo: p?.avatar_url || null,
    who: "member",
  };
}

/** The signed-in person, or null. */
export async function getViewer(): Promise<Viewer | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  const [{ data: profile }, { data: member }, { count: intros }] = await Promise.all([
    admin.from("profiles").select(PROFILE_COLS).eq("id", user.id).maybeSingle(),
    admin.from("community_members").select("consented_at, consent_version, blocked_at, reply_emails, requested_at, approved_at, declined_at").eq("user_id", user.id).maybeSingle(),
    admin.from("community_posts").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("kind", "intro"),
  ]);
  const p = profile as ProfileRow | null;
  const m = member as {
    consented_at: string | null; consent_version: string | null; blocked_at: string | null; reply_emails: boolean;
    requested_at: string | null; approved_at: string | null; declined_at: string | null;
  } | null;
  const isOwner = p?.role === "admin";
  return {
    id: user.id,
    email: user.email ?? null,
    isOwner,
    paid: isPaidLevel(getAccessLevel(p ?? {})),
    me: {
      author: isOwner ? TEAM : memberAuthor(p ?? undefined),
      isOwner,
      membership: isOwner ? "in" : m?.declined_at ? "declined" : !m?.consented_at ? "none" : m.approved_at ? "in" : m.requested_at ? "waiting" : "none",
      agreed: isOwner || (!!m?.consented_at && m.consent_version === CONSENT_VERSION),
      blocked: !isOwner && !!m?.blocked_at,
      replyEmails: m?.reply_emails ?? true,
      introduced: isOwner || !!intros,
    },
  };
}

/** Post rows as the browser sees them: names, replies, likes and signed photo links. */
export async function shapePosts(admin: SupabaseClient, viewer: Viewer, rows: PostRow[]): Promise<CommunityPost[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [{ data: replyData }, { data: likeData }] = await Promise.all([
    admin.from("community_replies").select("*").in("post_id", ids).order("created_at").limit(1000),
    admin.from("community_likes").select("post_id, user_id").in("post_id", ids).limit(5000),
  ]);
  const replies = ((replyData ?? []) as ReplyRow[]).filter((r) => r.status === "live" || r.user_id === viewer.id || viewer.isOwner);
  const likes = (likeData ?? []) as { post_id: string; user_id: string }[];

  const people = Array.from(new Set([...rows.map((r) => r.user_id), ...replies.map((r) => r.user_id)].filter(Boolean))) as string[];
  const paths = rows.flatMap((r) => r.photos);
  const [{ data: profileData }, { data: blockedData }, signed] = await Promise.all([
    admin.from("profiles").select(PROFILE_COLS).in("id", people),
    viewer.isOwner
      ? admin.from("community_members").select("user_id").in("user_id", people).not("blocked_at", "is", null)
      : Promise.resolve({ data: [] as { user_id: string }[] }),
    paths.length ? admin.storage.from(PHOTO_BUCKET).createSignedUrls(paths, PHOTO_LINK_SECONDS) : Promise.resolve({ data: [] }),
  ]);
  const profiles = new Map(((profileData ?? []) as ProfileRow[]).map((p) => [p.id, p]));
  const blocked = new Set(((blockedData ?? []) as { user_id: string }[]).map((b) => b.user_id));
  const links = new Map(((signed.data ?? []) as { path: string | null; signedUrl: string }[]).map((s) => [s.path ?? "", s.signedUrl]));

  const ownerDetails = (userId: string | null, reason: string | null, member: boolean) =>
    viewer.isOwner ? { owner: { reason, userId: member ? userId : null, blocked: !!userId && blocked.has(userId) } } : {};

  return rows.map((r): CommunityPost => ({
    id: r.id,
    kind: r.kind,
    author: r.as_team ? TEAM : memberAuthor(profiles.get(r.user_id)),
    body: r.body,
    at: r.created_at,
    mine: r.user_id === viewer.id,
    status: r.status,
    answered: !!r.answered_at,
    pinned: !!r.pinned_at,
    likes: likes.filter((l) => l.post_id === r.id).length,
    liked: likes.some((l) => l.post_id === r.id && l.user_id === viewer.id),
    photos: r.photos.map((p) => links.get(p)).filter((u): u is string => !!u),
    video: r.video_id ? { id: r.video_id, title: r.video_title ?? "", channel: r.video_channel ?? "", channelUrl: r.video_channel_url } : null,
    replies: replies.filter((x) => x.post_id === r.id).map((x): CommunityReply => ({
      id: x.id,
      author: x.author === "sparklee" ? SPARKLEE : x.author === "team" ? TEAM : memberAuthor(profiles.get(x.user_id ?? "")),
      body: x.body,
      at: x.created_at,
      mine: !!x.user_id && x.user_id === viewer.id,
      status: x.status,
      ...ownerDetails(x.user_id, x.held_reason, x.author === "member"),
    })),
    ...ownerDetails(r.user_id, r.held_reason, !r.as_team),
  }));
}

export async function getPost(admin: SupabaseClient, id: string): Promise<PostRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await admin.from("community_posts").select("*").eq("id", id).maybeSingle();
  return data as PostRow | null;
}

export const maySee = (viewer: Viewer, row: { status: PostStatus; user_id: string | null }) =>
  row.status === "live" || viewer.isOwner || row.user_id === viewer.id;

export async function getFeed(viewer: Viewer, filter: CommunityFilter, before: string | null): Promise<CommunityFeed> {
  const admin = createAdminClient();
  if (filter === "review" && !viewer.isOwner) filter = "all";

  let rows: PostRow[] = [];
  let next: string | null = null;

  if (filter === "review") {
    // Everything waiting on the owner: held or reported posts, and the posts
    // whose replies are.
    const { data: waitingReplies } = await admin.from("community_replies").select("post_id").neq("status", "live").limit(200);
    const postIds = Array.from(new Set(((waitingReplies ?? []) as { post_id: string }[]).map((r) => r.post_id)));
    const [{ data: own }, { data: parents }] = await Promise.all([
      admin.from("community_posts").select("*").neq("status", "live").order("created_at", { ascending: false }).limit(100),
      postIds.length ? admin.from("community_posts").select("*").in("id", postIds) : Promise.resolve({ data: [] }),
    ]);
    const all = new Map([...((own ?? []) as PostRow[]), ...((parents ?? []) as PostRow[])].map((r) => [r.id, r]));
    rows = Array.from(all.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
  } else {
    let q = admin.from("community_posts").select("*").order("created_at", { ascending: false }).limit(PAGE_SIZE + 1);
    if (filter === "mine") q = q.eq("user_id", viewer.id);
    // The owner's waiting posts are under To review, not mixed into the feed.
    else q = viewer.isOwner ? q.eq("status", "live") : q.or(`status.eq.live,user_id.eq.${viewer.id}`);
    if (filter === "intro" || filter === "question" || filter === "win" || filter === "support") q = q.eq("kind", filter);
    if (filter === "all") q = q.is("pinned_at", null);
    if (before && !Number.isNaN(Date.parse(before))) q = q.lt("created_at", before);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    rows = (data ?? []) as PostRow[];
    if (rows.length > PAGE_SIZE) {
      rows = rows.slice(0, PAGE_SIZE);
      next = rows[rows.length - 1].created_at;
    }
    if (filter === "all" && !before) {
      const { data: pinned } = await admin.from("community_posts").select("*")
        .eq("status", "live").not("pinned_at", "is", null).order("pinned_at", { ascending: false }).limit(5);
      rows = [...((pinned ?? []) as PostRow[]), ...rows];
    }
  }

  const feed: CommunityFeed = { me: viewer.me, posts: await shapePosts(admin, viewer, rows), next };
  if (viewer.isOwner) {
    const [{ count: posts }, { count: replies }, { data: blocked }] = await Promise.all([
      admin.from("community_posts").select("id", { count: "exact", head: true }).neq("status", "live"),
      admin.from("community_replies").select("id", { count: "exact", head: true }).neq("status", "live"),
      admin.from("community_members").select("user_id").not("blocked_at", "is", null),
    ]);
    feed.waiting = (posts ?? 0) + (replies ?? 0);
    const ids = ((blocked ?? []) as { user_id: string }[]).map((b) => b.user_id);
    if (ids.length) {
      const { data: names } = await admin.from("profiles").select("id, full_name").in("id", ids);
      feed.blockedMembers = ((names ?? []) as { id: string; full_name: string | null }[]).map((n) => ({ userId: n.id, name: n.full_name || "Member" }));
    }
  }
  return feed;
}

/**
 * Why this person can't write right now, or null. Checked by the server on
 * every post and reply, whatever the page showed.
 */
export async function writeRefusal(viewer: Viewer, admin: SupabaseClient): Promise<{ status: number; code: string; error: string } | null> {
  if (viewer.isOwner) return null;
  if (viewer.me.blocked) {
    return { status: 403, code: "blocked_member", error: "You can't post in the Community right now. Email support@sparkreels.ai if you think this is a mistake." };
  }
  if (!viewer.me.agreed) return { status: 403, code: "consent", error: "Please agree before you post." };
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const [{ count: posts }, { count: replies }] = await Promise.all([
    admin.from("community_posts").select("id", { count: "exact", head: true }).eq("user_id", viewer.id).gte("created_at", since),
    admin.from("community_replies").select("id", { count: "exact", head: true }).eq("user_id", viewer.id).gte("created_at", since),
  ]);
  if ((posts ?? 0) + (replies ?? 0) >= 20) return { status: 429, code: "limit", error: "That's a lot of posts in an hour. Please try again a little later." };
  return null;
}

export async function removePhotos(admin: SupabaseClient, paths: string[]): Promise<void> {
  if (!paths.length) return;
  const { error } = await admin.storage.from(PHOTO_BUCKET).remove(paths);
  if (error) console.error("[community] could not remove photos:", error.message);
}
