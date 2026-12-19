import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { afterReport, sparkleeFirst } from "@/lib/community/notify";
import { getPost, getViewer, maySee, removePhotos, shapePosts, type PostRow } from "@/lib/community/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Action = "like" | "unlike" | "answered" | "unanswered" | "report" | "pin" | "unpin" | "approve" | "hide";
const OWNER_ONLY: Action[] = ["pin", "unpin", "approve", "hide"];
const NOT_FOUND = () => NextResponse.json({ error: "That post isn't here anymore." }, { status: 404 });

/** PATCH /api/community/<post> { action } → the post as it is now. */
export async function PATCH(req: NextRequest, { params }: { params: { postId: string } }) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const admin = createAdminClient();
  const row = await getPost(admin, params.postId);
  if (!row || !maySee(viewer, row)) return NOT_FOUND();
  const { action } = (await req.json().catch(() => ({}))) as { action?: Action };
  if (!action || (OWNER_ONLY.includes(action) && !viewer.isOwner)) return NextResponse.json({ error: "You can't do that." }, { status: 403 });

  const now = new Date().toISOString();
  const update = async (fields: Partial<PostRow>) => {
    const { error } = await admin.from("community_posts").update(fields).eq("id", row.id);
    if (error) throw new Error(error.message);
    Object.assign(row, fields);
  };

  try {
    switch (action) {
      case "like": {
        const { error } = await admin.from("community_likes").upsert({ post_id: row.id, user_id: viewer.id }, { onConflict: "post_id,user_id", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
        break;
      }
      case "unlike": {
        const { error } = await admin.from("community_likes").delete().eq("post_id", row.id).eq("user_id", viewer.id);
        if (error) throw new Error(error.message);
        break;
      }
      case "answered":
      case "unanswered":
        if (row.user_id !== viewer.id && !viewer.isOwner) return NextResponse.json({ error: "You can't do that." }, { status: 403 });
        await update({ answered_at: action === "answered" ? now : null });
        break;
      case "pin": await update({ pinned_at: now }); break;
      case "unpin": await update({ pinned_at: null }); break;
      case "hide": await update({ status: "hidden", held_reason: "Hidden by you", pinned_at: null }); break;
      case "approve": {
        // One that waited goes up as new; one hidden by a report keeps its date.
        const waited = row.status === "held";
        await update({ status: "live", reviewed_at: now, held_reason: null, ...(waited && { created_at: now }) });
        if (waited) waitUntil(sparkleeFirst(admin, row).catch((e) => console.error("[community] after approval:", e instanceof Error ? e.message : e)));
        break;
      }
      case "report": {
        if (row.user_id === viewer.id || viewer.isOwner) return NextResponse.json({ error: "You can't report this post." }, { status: 400 });
        const { data: first, error } = await admin.from("community_reports")
          .upsert({ post_id: row.id, user_id: viewer.id }, { onConflict: "post_id,user_id", ignoreDuplicates: true }).select("id");
        if (error) throw new Error(error.message);
        const hidden = !row.as_team && !row.reviewed_at;
        if (hidden) await update({ status: "hidden", held_reason: "Reported by a member", pinned_at: null });
        if (first?.length) {
          waitUntil(afterReport(admin, { postId: row.id, body: row.body, authorId: row.user_id, reporterId: viewer.id, hidden })
            .catch((e) => console.error("[community] after report:", e instanceof Error ? e.message : e)));
        }
        return NextResponse.json({ ok: true, hidden });
      }
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (e) {
    console.error(`[community] ${action} failed:`, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "That didn't go through. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ post: (await shapePosts(admin, viewer, [row]))[0] });
}

/** DELETE — the writer's own post, or any post for the owner. Its replies and photos go with it. */
export async function DELETE(_req: NextRequest, { params }: { params: { postId: string } }) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const admin = createAdminClient();
  const row = await getPost(admin, params.postId);
  if (!row || (row.user_id !== viewer.id && !viewer.isOwner)) return NOT_FOUND();
  const { error } = await admin.from("community_posts").delete().eq("id", row.id);
  if (error) {
    console.error("[community] delete failed:", error.message);
    return NextResponse.json({ error: "It wasn't deleted. Please try again." }, { status: 500 });
  }
  await removePhotos(admin, row.photos);
  return NextResponse.json({ ok: true });
}
