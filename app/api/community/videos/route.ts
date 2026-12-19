import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getViewer } from "@/lib/community/store";

export const dynamic = "force-dynamic";

/** GET /api/community/videos → the caller's newest videos that are out on YouTube, to pick from on a win. */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { data } = await createAdminClient()
    .from("social_posts")
    .select("platform_post_id, video_title, posted_at")
    .eq("user_id", viewer.id).eq("platform", "youtube").eq("post_status", "posted")
    .not("platform_post_id", "is", null)
    .order("posted_at", { ascending: false, nullsFirst: false })
    .limit(12);
  const rows = (data ?? []) as { platform_post_id: string; video_title: string | null }[];
  const seen = new Set<string>();
  return NextResponse.json({
    videos: rows.filter((r) => !seen.has(r.platform_post_id) && seen.add(r.platform_post_id)).slice(0, 6)
      .map((r) => ({ id: r.platform_post_id, title: r.video_title || "Your video" })),
  });
}
