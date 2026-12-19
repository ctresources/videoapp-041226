import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { admit } from "@/lib/community/admit";
import { BLOCKED_MESSAGE, MAX_BODY } from "@/lib/community/consent";
import { checkContent } from "@/lib/community/moderate";
import { afterReply, afterReport } from "@/lib/community/notify";
import { getPost, maySee, shapePosts, writeRefusal, type PostRow, type ReplyRow, type Viewer } from "@/lib/community/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: { postId: string } };
const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, ...(code && { code }) }, { status });
const log = (what: string) => (e: unknown) => console.error(`[community] ${what}:`, e instanceof Error ? e.message : e);

/** POST /api/community/<post>/replies { body } → the post, with the reply on it. Checked before it is saved. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { viewer, refused } = await admit("member");
  if (refused) return refused;
  const admin = createAdminClient();
  const refusal = await writeRefusal(viewer, admin);
  if (refusal) return fail(refusal.error, refusal.status, refusal.code);
  const post = await getPost(admin, params.postId);
  if (!post || !maySee(viewer, post)) return fail("That post isn't here anymore.", 404);

  const raw = (await req.json().catch(() => ({}))) as { body?: string };
  const body = String(raw.body ?? "").replace(/\r\n/g, "\n").trim();
  if (!body) return fail("Write something first.", 400);
  if (body.length > MAX_BODY) return fail(`Please keep it under ${MAX_BODY.toLocaleString("en-US")} characters.`, 400);

  const verdict = viewer.isOwner ? { decision: "ok" as const, reason: null } : await checkContent({ text: body });
  if (verdict.decision === "block") {
    console.log(`[community] reply by ${viewer.id} turned away: ${verdict.reason}`);
    return fail(BLOCKED_MESSAGE, 422, "blocked");
  }
  const { data, error } = await admin.from("community_replies").insert({
    post_id: post.id, user_id: viewer.id, author: viewer.isOwner ? "team" : "member", body,
    status: verdict.decision === "ok" ? "live" : "held", held_reason: verdict.reason,
  }).select("*").single();
  if (error || !data) {
    log("reply not saved")(error?.message);
    return fail("Your reply didn't save. Please try again.", 500);
  }
  // A reply under a post nobody else can see yet tells nobody.
  if (post.status === "live") waitUntil(afterReply(admin, post, data as ReplyRow).catch(log("after reply")));
  return NextResponse.json({ post: (await shapePosts(admin, viewer, [post]))[0] });
}

async function load(req: NextRequest, viewer: Viewer, postId: string): Promise<{ admin: ReturnType<typeof createAdminClient>; post: PostRow; reply: ReplyRow; action: string } | null> {
  const admin = createAdminClient();
  const { id, action } = (await req.json().catch(() => ({}))) as { id?: string; action?: string };
  const post = await getPost(admin, postId);
  if (!post || !id || !/^[0-9a-f-]{36}$/i.test(id) || !maySee(viewer, post)) return null;
  const { data } = await admin.from("community_replies").select("*").eq("id", id).eq("post_id", post.id).maybeSingle();
  const reply = data as ReplyRow | null;
  return reply && maySee(viewer, reply) ? { admin, post, reply, action: action ?? "" } : null;
}

/** PATCH { id, action: "approve" | "report" } */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { viewer, refused } = await admit("member");
  if (refused) return refused;
  const got = await load(req, viewer, params.postId);
  if (!got) return fail("That reply isn't here anymore.", 404);
  const { admin, post, reply, action } = got;

  if (action === "approve" && viewer.isOwner) {
    const waited = reply.status === "held";
    const { error } = await admin.from("community_replies")
      .update({ status: "live", reviewed_at: new Date().toISOString(), held_reason: null }).eq("id", reply.id);
    if (error) { log("approve reply")(error.message); return fail("That didn't go through. Please try again.", 500); }
    if (waited && post.status === "live") waitUntil(afterReply(admin, post, { ...reply, status: "live" }).catch(log("after approval")));
  } else if (action === "report" && !viewer.isOwner && reply.user_id !== viewer.id) {
    const { data: first, error } = await admin.from("community_reports")
      .upsert({ reply_id: reply.id, user_id: viewer.id }, { onConflict: "reply_id,user_id", ignoreDuplicates: true }).select("id");
    if (error) { log("report reply")(error.message); return fail("That didn't go through. Please try again.", 500); }
    const hidden = reply.author === "member" && !reply.reviewed_at;
    if (hidden) await admin.from("community_replies").update({ status: "hidden", held_reason: "Reported by a member" }).eq("id", reply.id);
    if (first?.length) {
      waitUntil(afterReport(admin, { postId: post.id, body: reply.body, authorId: reply.user_id, reporterId: viewer.id, hidden }).catch(log("after report")));
    }
  } else return fail("You can't do that.", 403);
  return NextResponse.json({ post: (await shapePosts(admin, viewer, [post]))[0] });
}

/** DELETE { id } — the writer's own reply, or any reply for the owner. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { viewer, refused } = await admit("member");
  if (refused) return refused;
  const got = await load(req, viewer, params.postId);
  if (!got || (!viewer.isOwner && got.reply.user_id !== viewer.id)) return fail("That reply isn't here anymore.", 404);
  const { error } = await got.admin.from("community_replies").delete().eq("id", got.reply.id);
  if (error) { log("delete reply")(error.message); return fail("It wasn't deleted. Please try again.", 500); }
  return NextResponse.json({ post: (await shapePosts(got.admin, viewer, [got.post]))[0] });
}
