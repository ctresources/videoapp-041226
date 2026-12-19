import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { CONSENT_TEXT, CONSENT_VERSION } from "@/lib/community/consent";
import { getViewer, removePhotos } from "@/lib/community/store";

export const dynamic = "force-dynamic";

/**
 * POST /api/community/member { action }
 *   agree       — records the consent wording and the date (always the server's own wording)
 *   leave       — takes back consent; their posts, replies, likes and photos are deleted
 *   emails-on / emails-off — emails when someone replies
 *   block / unblock { userId } — the owner only
 */
export async function POST(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const admin = createAdminClient();
  const { action, userId, version } = (await req.json().catch(() => ({}))) as { action?: string; userId?: string; version?: string };
  const now = new Date().toISOString();
  const save = (fields: Record<string, unknown>, id = viewer.id) =>
    admin.from("community_members").upsert({ user_id: id, ...fields }, { onConflict: "user_id" });

  let error: { message: string } | null = null;
  switch (action) {
    case "agree":
      // An old tab may be showing older words than the ones that would be saved.
      if (version !== CONSENT_VERSION) return NextResponse.json({ error: "This page is out of date. Refresh it and try again." }, { status: 409 });
      ({ error } = await save({ consented_at: now, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT, left_at: null }));
      break;
    case "leave": {
      // Consent first, so nothing new can be posted while the rest is removed.
      ({ error } = await save({ consented_at: null, left_at: now }));
      if (error) break;
      const { data: posts } = await admin.from("community_posts").select("photos").eq("user_id", viewer.id);
      const gone = await Promise.all([
        admin.from("community_posts").delete().eq("user_id", viewer.id),
        admin.from("community_replies").delete().eq("user_id", viewer.id),
        admin.from("community_likes").delete().eq("user_id", viewer.id),
      ]);
      error = gone.find((g) => g.error)?.error ?? null;
      if (!error) await removePhotos(admin, ((posts ?? []) as { photos: string[] }[]).flatMap((p) => p.photos));
      break;
    }
    case "emails-on":
    case "emails-off":
      ({ error } = await save({ reply_emails: action === "emails-on" }));
      break;
    case "block":
    case "unblock": {
      if (!viewer.isOwner || !userId || !/^[0-9a-f-]{36}$/i.test(userId) || userId === viewer.id) {
        return NextResponse.json({ error: "You can't do that." }, { status: 403 });
      }
      ({ error } = await save({ blocked_at: action === "block" ? now : null }, userId));
      break;
    }
    default:
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }
  if (error) {
    console.error(`[community] member ${action} failed:`, error.message);
    return NextResponse.json({ error: "That didn't go through. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
