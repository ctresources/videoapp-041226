import { createAdminClient } from "@/lib/supabase/admin";

/**
 * What an agent's last few videos showed behind them (2026-12-04, the owner:
 * "my last 10 videos are all the same b-roll"). Read before a new video's
 * scenes are planned and its stock clips chosen, so neither repeats what the
 * agent's viewers have just seen.
 *
 * scene_plan is written by store-video from 2026-12-04 on; older videos have
 * none, so the scene side starts empty and fills as videos are made. Stock
 * clips were always kept (stock_clip_urls).
 */
export const RECENT_VIDEOS = 5;

export interface RecentBroll {
  scenes: string[];
  stock: string[];
}

export async function recentBroll(userId: string, excludeVideoId?: string): Promise<RecentBroll> {
  try {
    const admin = createAdminClient();
    let q = admin
      .from("generated_videos")
      .select("id, metadata")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(RECENT_VIDEOS + 1);
    if (excludeVideoId) q = q.neq("id", excludeVideoId);
    const { data } = await q;
    const rows = ((data ?? []) as { id: string; metadata: Record<string, unknown> | null }[]).slice(0, RECENT_VIDEOS);
    const scenes: string[] = [];
    const stock: string[] = [];
    for (const r of rows) {
      const m = r.metadata ?? {};
      if (Array.isArray(m.scene_plan)) for (const s of m.scene_plan) if (typeof s === "string" && s.trim()) scenes.push(s.trim());
      if (Array.isArray(m.stock_clip_urls)) for (const u of m.stock_clip_urls) if (typeof u === "string") stock.push(u);
    }
    return { scenes: Array.from(new Set(scenes)).slice(0, 60), stock: Array.from(new Set(stock)) };
  } catch (err) {
    console.warn("[recent-broll] lookup failed:", err instanceof Error ? err.message : err);
    return { scenes: [], stock: [] };
  }
}
