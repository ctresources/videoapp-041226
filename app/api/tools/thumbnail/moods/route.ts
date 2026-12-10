import { createClient } from "@/lib/supabase/server";
import { thumbnailMoodPictures } from "@/lib/utils/thumbnail-render";
import { freeTrialGateResponse } from "@/lib/utils/free-trial";
import { isThumbLayout } from "@/lib/utils/thumbnail-style";
import { NextRequest, NextResponse } from "next/server";

// Six pictures at once, about 15 seconds; a slow one gets longer.
export const maxDuration = 120;

/**
 * POST /api/tools/thumbnail/moods — { projectId?, scene?, topic?, layout?, fresh? }
 * This video's thumbnail picture in each mood, for the Mood tiles in Edit
 * thumbnail (2026-12-10). Kept on the project, so reopening costs nothing.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const gate = await freeTrialGateResponse(user.id);
  if (gate) return gate;

  const body = (await req.json().catch(() => ({}))) as { projectId?: string; scene?: string; topic?: string; layout?: string; fresh?: boolean };
  try {
    const out = await thumbnailMoodPictures({
      userId: user.id,
      projectId: body.projectId || undefined,
      scene: typeof body.scene === "string" ? body.scene.slice(0, 300) : undefined,
      topic: typeof body.topic === "string" ? body.topic.slice(0, 200) : undefined,
      layout: isThumbLayout(body.layout) ? body.layout : undefined,
      fresh: body.fresh === true,
    });
    return NextResponse.json(out);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Couldn't make the pictures";
    console.error("[thumbnail/moods]", msg);
    return NextResponse.json({ error: msg }, { status: /not found|Select a project/.test(msg) ? 400 : 500 });
  }
}
