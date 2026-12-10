import { createClient } from "@/lib/supabase/server";
import { renderAndSaveThumbnail } from "@/lib/utils/thumbnail-render";
import { freeTrialGateResponse } from "@/lib/utils/free-trial";
import { isThumbLayout, isThumbMood, type ThumbStyle } from "@/lib/utils/thumbnail-style";
import { NextRequest, NextResponse } from "next/server";
import { logActivity } from "@/lib/staff/staff";

// AI background generation can take up to a minute on its own.
export const maxDuration = 120;

/**
 * POST /api/tools/thumbnail — { headline?, topic?, projectId?, photoUrl?, scene? }
 * Renders an HD 1280×720 YouTube thumbnail (AI 3–4 word curiosity headline,
 * AI bright-sky background, chosen photo composited). When projectId is
 * given the result is saved to the project so Publish shows it.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Spark Tools use, for Admin → Staff activity (2026-10-30).
  await logActivity(user.id, "tool:thumbnail");

  const gate = await freeTrialGateResponse(user.id);
  if (gate) return gate;

  const { headline, topic, projectId, photoUrl, backgroundUrl, photoSide, city, state, scene, noMarket, style, layout, mood } = (await req.json()) as {
    headline?: string; topic?: string; projectId?: string; photoUrl?: string; backgroundUrl?: string; photoSide?: string;
    city?: string; state?: string; scene?: string; noMarket?: boolean; style?: Partial<ThumbStyle>;
    layout?: string; mood?: string;
  };

  try {
    const result = await renderAndSaveThumbnail({
      userId: user.id,
      projectId: projectId || undefined,
      headline: headline || undefined,
      topic: topic || undefined,
      photoUrl: photoUrl || undefined,
      backgroundUrl: backgroundUrl || undefined,
      photoSide: photoSide === "left" ? "left" : "right",
      city: city || undefined,
      state: state || undefined,
      // Only ever true or absent: absent leaves the project's own choice alone.
      noMarket: noMarket === true ? true : undefined,
      scene: scene || undefined,
      // The editor's font, size, colour and style (2026-10-25). Cleaned in the renderer.
      style: style && typeof style === "object" ? style : undefined,
      // Layout and mood chips (2026-12-10). Anything else: keep / pick.
      layout: layout === "auto" || isThumbLayout(layout) ? layout : undefined,
      mood: mood === "auto" || isThumbMood(mood) ? mood : undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[thumbnail] Error:", err);
    const msg = err instanceof Error ? err.message : "Thumbnail generation failed";
    const status = /Select a project|not found/.test(msg) ? 400 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
