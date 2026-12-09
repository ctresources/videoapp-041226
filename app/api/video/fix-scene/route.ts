import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { advanceSceneFix, startSceneFix } from "@/lib/video/scene-fix";

/**
 * Fix this part (2026-12-08): redo only the flagged scene of a Video Agent
 * video. POST starts it; GET reports on it and, once the draft is ready,
 * finishes it (which runs the captions, music and video check, hence 800 s).
 * See lib/video/scene-fix.ts. Admin accounts only for now.
 */
export const maxDuration = 800;
export const dynamic = "force-dynamic";

const COLUMNS = "id, user_id, project_id, render_provider, render_job_id, created_at, duration_seconds, metadata";

async function load(videoId: unknown) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (typeof videoId !== "string" || !videoId) return { error: NextResponse.json({ error: "videoId required" }, { status: 400 }) };
  const admin = createAdminClient();
  const { data: prof } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if ((prof as { role?: string | null } | null)?.role !== "admin") {
    return { error: NextResponse.json({ error: "Not available yet." }, { status: 403 }) };
  }
  const { data: row } = await admin.from("generated_videos").select(COLUMNS).eq("id", videoId).eq("user_id", user.id).maybeSingle();
  if (!row) return { error: NextResponse.json({ error: "Video not found" }, { status: 404 }) };
  return { admin, row: row as Parameters<typeof startSceneFix>[1] };
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const got = await load((body as { videoId?: unknown }).videoId);
  if ("error" in got) return got.error;
  const result = await startSceneFix(got.admin, got.row);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ status: result.fix.status, scene: result.fix.scene_index });
}

export async function GET(req: NextRequest) {
  const got = await load(req.nextUrl.searchParams.get("videoId"));
  if ("error" in got) return got.error;
  const fix = await advanceSceneFix(got.admin, got.row);
  if (!fix) return NextResponse.json({ status: "none" });
  const { data: now } = await got.admin.from("generated_videos").select("video_url").eq("id", got.row.id).single();
  return NextResponse.json({ status: fix.status, videoUrl: (now as { video_url: string | null } | null)?.video_url ?? null });
}
