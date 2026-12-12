import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureProjectThumbnail, renderAndSaveThumbnail } from "@/lib/utils/thumbnail-render";

/**
 * Each video keeps its own thumbnail (2026-12-12, the owner's ask: three
 * remakes of one listing all showed the same picture in My Sparks).
 *
 * A project has one thumbnail. The first video of a project gets it, as
 * before. A remake gets a new one, made the usual way with Auto's layout
 * (never the agent's last 2) and a new picture, keeping the project's words,
 * person and style; the project then carries the newest, which Publish uses.
 * Every video stores its own on metadata.thumbnail_url, and the earlier
 * versions are given the one they had before it changes, so their cards keep
 * their own picture.
 *
 * Runs once per video, from announceVideoReady. Never throws.
 */
export async function giveVideoItsThumbnail(
  admin: SupabaseClient,
  video: { id: string; user_id: string; project_id: string | null },
): Promise<void> {
  if (!video.project_id) return;
  try {
    const { data: proj } = await admin
      .from("projects")
      .select("thumbnail_url, seo_data")
      .eq("id", video.project_id)
      .maybeSingle();
    const p = proj as { thumbnail_url: string | null; seo_data: Record<string, unknown> | null } | null;
    if (!p) return;

    const { data: others } = await admin
      .from("generated_videos")
      .select("id, metadata")
      .eq("project_id", video.project_id)
      .eq("render_status", "completed")
      .neq("id", video.id);
    const earlier = (others ?? []) as { id: string; metadata: Record<string, unknown> | null }[];

    let url = p.thumbnail_url;
    if (!url) {
      await ensureProjectThumbnail(video.project_id, video.user_id);
      const { data: again } = await admin.from("projects").select("thumbnail_url").eq("id", video.project_id).maybeSingle();
      url = (again as { thumbnail_url: string | null } | null)?.thumbnail_url ?? null;
    } else if (earlier.length > 0) {
      // The earlier versions keep the picture they had.
      for (const v of earlier) {
        if (typeof v.metadata?.thumbnail_url === "string") continue;
        await admin.from("generated_videos").update({ metadata: { ...(v.metadata ?? {}), thumbnail_url: url } }).eq("id", v.id);
      }
      const words = typeof p.seo_data?.thumbnail_headline === "string" ? (p.seo_data.thumbnail_headline as string) : undefined;
      const made = await renderAndSaveThumbnail({
        userId: video.user_id,
        projectId: video.project_id,
        headline: words,
        layout: "auto",
      });
      url = made.url;
    }
    if (!url) return;

    const { data: mine } = await admin.from("generated_videos").select("metadata").eq("id", video.id).maybeSingle();
    const meta = ((mine as { metadata: Record<string, unknown> | null } | null)?.metadata) ?? {};
    // Edited by hand while this was being made: theirs stands.
    if (typeof meta.thumbnail_url === "string" && meta.thumbnail_url) return;
    await admin.from("generated_videos").update({ metadata: { ...meta, thumbnail_url: url } }).eq("id", video.id);
  } catch (err) {
    console.error("[video-thumbnail] failed:", err instanceof Error ? err.message : err);
  }
}
