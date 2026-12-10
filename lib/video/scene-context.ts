import { createAdminClient } from "@/lib/supabase/admin";
import { recentBroll } from "@/lib/video/recent-broll";

/**
 * What the scene planner should know about whose video this is (2026-12-10,
 * the owner: AI scenes "are all the same for every user").
 *
 * - town: the agent's home market, so a part about the area can show a real
 *   public place there. The narration's own town still wins (see the planner).
 * - avoid: what this agent's last videos showed, AND what other agents' recent
 *   videos showed, so two agents' sets stop looking alike.
 *
 * Never throws: a failed lookup only means a less informed plan.
 */
export interface SceneContext {
  town: string;
  /** The agent's state, for the season (mild winters in the south). */
  state?: string;
  avoid: string[];
}

/** Recent videos of other agents read for their scenes. */
const OTHERS_VIDEOS = 15;
const OTHERS_SCENES = 40;

export async function sceneContext(userId: string, excludeVideoId?: string): Promise<SceneContext> {
  const admin = createAdminClient();
  const [own, prof, others] = await Promise.all([
    recentBroll(userId, excludeVideoId),
    admin.from("profiles").select("location_city, location_state").eq("id", userId).maybeSingle()
      .then((r) => r.data as { location_city: string | null; location_state: string | null } | null, () => null),
    admin
      .from("generated_videos")
      .select("metadata")
      .neq("user_id", userId)
      .not("metadata->scene_plan", "is", null)
      .order("created_at", { ascending: false })
      .limit(OTHERS_VIDEOS)
      .then((r) => (r.data ?? []) as { metadata: Record<string, unknown> | null }[], () => []),
  ]);
  const fromOthers: string[] = [];
  for (const row of others) {
    const plan = row.metadata?.scene_plan;
    if (Array.isArray(plan)) for (const s of plan) if (typeof s === "string" && s.trim()) fromOthers.push(s.trim());
  }
  const town = [prof?.location_city, prof?.location_state].filter(Boolean).join(", ");
  return {
    town,
    state: prof?.location_state ?? undefined,
    avoid: Array.from(new Set([...own.scenes, ...fromOthers.slice(0, OTHERS_SCENES)])),
  };
}
