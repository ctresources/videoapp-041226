import type { SupabaseClient } from "@supabase/supabase-js";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { sendCommunityAlert, sendCommunityApprovedEmail, sendCommunityReplyEmail } from "@/lib/email";
import { KIND_LABEL } from "@/lib/community/consent";
import { answerAsSparklee } from "@/lib/community/sparklee";
import { shortName, type PostRow, type ReplyRow } from "@/lib/community/store";

/** What happens after something is saved: emails, and Sparklee's first answer. Run with waitUntil. */
const APP = "https://www.sparkreels.ai";
export const postUrl = (id: string) => `${APP}/community?post=${id}`;

async function person(admin: SupabaseClient, id: string) {
  const { data } = await admin.from("profiles").select("full_name, email, role, subscription_tier").eq("id", id).maybeSingle();
  return data as { full_name: string | null; email: string | null; role: string | null; subscription_tier: string | null } | null;
}

/** A reply reached everyone: tell whoever posted, unless it's their own or they turned it off. */
async function emailPoster(admin: SupabaseClient, post: PostRow, from: string, reply: string): Promise<void> {
  if (post.as_team) return;
  const [p, { data: member }] = await Promise.all([
    person(admin, post.user_id),
    admin.from("community_members").select("reply_emails, email_token, approved_at, declined_at").eq("user_id", post.user_id).maybeSingle(),
  ]);
  const m = member as { reply_emails: boolean; email_token: string; approved_at: string | null; declined_at: string | null } | null;
  if (!p?.email || !m?.reply_emails) return;
  // Removed, or their plan ended: the link would only open a locked page.
  if (!m.approved_at || m.declined_at || !isPaidLevel(getAccessLevel(p))) return;
  await sendCommunityReplyEmail({
    email: p.email, name: p.full_name, from, reply, post: post.body, url: postUrl(post.id),
    unsubscribeUrl: `${APP}/api/public/unsubscribe?t=${m.email_token}&list=community`,
  });
}

/** Someone asked to join: tell the owner. */
export async function afterJoinRequest(admin: SupabaseClient, userId: string, note: string): Promise<void> {
  const p = await person(admin, userId);
  await sendCommunityAlert({
    subject: `${shortName(p?.full_name)} asked to join the Community`,
    intro: `${p?.full_name || "Someone"}${p?.email ? ` (${p.email})` : ""} asked to join. They can't see any posts until you approve them.`,
    quote: note || "They didn't add a note.", url: `${APP}/community`, button: "Approve or decline",
  });
}

export async function afterApproval(admin: SupabaseClient, userId: string): Promise<void> {
  const p = await person(admin, userId);
  if (p?.email) await sendCommunityApprovedEmail({ email: p.email, name: p.full_name, url: `${APP}/community` });
}

/** Sparklee's first answer, and the email about it. */
export async function sparkleeFirst(admin: SupabaseClient, post: PostRow): Promise<void> {
  if (post.kind !== "support" || post.as_team || post.status !== "live") return;
  const p = await person(admin, post.user_id);
  const answer = await answerAsSparklee(admin, post, isPaidLevel(getAccessLevel(p ?? {})));
  if (answer) await emailPoster(admin, post, "Sparklee", answer);
}

export async function afterPost(admin: SupabaseClient, post: PostRow): Promise<void> {
  if (post.as_team) return;
  const p = await person(admin, post.user_id);
  const who = `${p?.full_name || "Someone"}${p?.email ? ` (${p.email})` : ""}`;
  const held = post.status !== "live";
  const extras = [post.photos.length ? `${post.photos.length} photo${post.photos.length === 1 ? "" : "s"}` : "", post.video_title ? `Video: ${post.video_title}` : ""].filter(Boolean);
  await Promise.all([
    sendCommunityAlert({
      subject: held ? `Waiting for your OK: ${KIND_LABEL[post.kind].toLowerCase()} from ${shortName(p?.full_name)}`
        : post.kind === "support" ? `Support question from ${shortName(p?.full_name)}`
        : `New ${KIND_LABEL[post.kind].toLowerCase()} from ${shortName(p?.full_name)}`,
      intro: held
        ? `${who} posted this in the Community. Nobody else can see it until you approve it. Why it was held: ${post.held_reason ?? "not sure"}.`
        : `${who} posted this in the Community.`,
      quote: [post.body, ...extras].join("\n"),
      url: postUrl(post.id),
      button: held ? "Approve or delete" : post.kind === "support" ? "Reply" : "See the post",
    }),
    sparkleeFirst(admin, post),
  ]);
}

export async function afterReply(admin: SupabaseClient, post: PostRow, reply: ReplyRow): Promise<void> {
  const p = reply.user_id ? await person(admin, reply.user_id) : null;
  const who = `${p?.full_name || "Someone"}${p?.email ? ` (${p.email})` : ""}`;
  if (reply.status !== "live") {
    await sendCommunityAlert({
      subject: `Waiting for your OK: reply from ${shortName(p?.full_name)}`,
      intro: `${who} wrote this reply in the Community. Nobody else can see it until you approve it. Why it was held: ${reply.held_reason ?? "not sure"}.`,
      quote: reply.body, url: postUrl(post.id), button: "Approve or delete",
    });
    return;
  }
  const own = reply.user_id === post.user_id;
  const jobs: Promise<unknown>[] = [];
  if (!own) jobs.push(emailPoster(admin, post, reply.author === "team" ? "The SparkReels Team" : shortName(p?.full_name), reply.body));
  // Still stuck after the first answer, or someone answering the team's own post.
  if (reply.author === "member" && ((own && post.kind === "support") || post.as_team)) {
    jobs.push(sendCommunityAlert({
      subject: own ? `${shortName(p?.full_name)} replied on their support question` : `${shortName(p?.full_name)} replied to your Community post`,
      intro: `${who} wrote:`, quote: reply.body, url: postUrl(post.id), button: "Reply",
    }));
  }
  await Promise.all(jobs);
}

export async function afterReport(
  admin: SupabaseClient,
  { postId, body, authorId, reporterId, hidden }: { postId: string; body: string; authorId: string | null; reporterId: string; hidden: boolean },
): Promise<void> {
  const [author, reporter] = await Promise.all([authorId ? person(admin, authorId) : null, person(admin, reporterId)]);
  await sendCommunityAlert({
    subject: `Reported in the Community: ${author ? shortName(author.full_name) : "Sparklee"}`,
    intro: `${reporter?.full_name || "A member"} reported this, written by ${author?.full_name || "Sparklee"}. ${hidden ? "It's hidden until you decide." : "It's still showing, because you approved it before or it's from SparkReels."}`,
    quote: body, url: postUrl(postId), button: hidden ? "Approve or delete" : "See it",
  });
}
