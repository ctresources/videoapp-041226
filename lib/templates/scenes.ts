import { openaiChatJson } from "@/lib/api/openai-chat";
import { searchStockVideos } from "@/lib/api/stock-video";
import type { Shape } from "@/lib/templates/designs";

/**
 * Scenes behind Your Own when no photos were added (2026-11-30, the owner's
 * call: Avatar III plus our own scenes, not a video model). The script is cut
 * into parts, each part gets a short stock-footage search, and one free stock
 * clip plays under each part. Costs one small text call; the footage is free.
 *
 * Returns nothing when too little was found, so the caller falls back to a
 * picture rather than a video of two clips on repeat.
 */
export interface SceneClip { url: string; w: number; h: number }

export async function scenesFromScript(script: string, total: number, shape: Shape, label: string): Promise<{ clips: SceneClip[]; segment: number } | null> {
  const n = Math.min(8, Math.max(2, Math.round(total / 6)));
  const segment = Math.max(3, total / n);
  const system = `You pick stock footage for a short video narrated by a real estate agent. The narration below is cut into ${n} equal parts in order. For each part, write a stock-video search of 2 to 4 plain words for footage a viewer should see while hearing it (for example "family moving boxes", "christmas lights house", "coffee shop morning", "aerial suburb homes"). Ordinary, common footage that a free stock library would have: no brand names, no place names, no words on screen. Every search different. Return ONLY JSON: {"searches": ["...", "..."]} with exactly ${n} strings.`;
  const out = await openaiChatJson(system, [{ role: "user", content: script.slice(0, 2500) }], { label: "your-own-scenes", maxTokens: 400, timeoutMs: 45_000 }).catch(() => null);
  const searches = (Array.isArray(out?.searches) ? (out!.searches as unknown[]) : [])
    .filter((s): s is string => typeof s === "string" && !!s.trim())
    .map((s) => s.trim().slice(0, 60))
    .slice(0, n);
  if (searches.length < 2) return null;

  const orientation = shape === "vertical" ? "portrait" : "landscape";
  const seen = new Set<string>();
  const clips: SceneClip[] = [];
  for (const q of searches) {
    // Long enough to cover its part, with the fade into the next.
    const hits = (await searchStockVideos([q], orientation, 5).catch(() => [])).filter((c) => c.duration >= segment + 1 && !seen.has(c.url));
    const pick = hits[0];
    if (!pick) continue;
    seen.add(pick.url);
    clips.push({ url: pick.url, w: pick.width, h: pick.height });
  }
  console.log(`[templates] ${label} scenes: ${clips.length} of ${searches.length} found`);
  // The same part length the clips were chosen for; a missing one means a repeat, not a gap.
  return clips.length >= 2 ? { clips, segment } : null;
}
