import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { admit } from "@/lib/community/admit";

export const dynamic = "force-dynamic";

/** GET /api/community/videos → the caller's newest videos that are out on YouTube, to pick from on a win. */
export async function GET() {
  const { viewer, refused } = await admit("member");
  if (refused) return refused;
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
