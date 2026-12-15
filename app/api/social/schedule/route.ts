/**
 * Spark Calendar's data — videos scheduled to publish and videos already
 * posted, and cancelling a scheduled one.
 *
 * This used to read the Blotato schedule and nothing else, and returned an
 * empty list to anyone without a Blotato key — which was everyone, so the
 * calendar was permanently blank while telling people to schedule a video to
 * fill it. Blotato is gone; these are our own social_posts rows.
 */
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { uploadPostConfigured } from "@/lib/api/upload-post";
import { cancelScheduledPost } from "@/lib/social/cancel-scheduled";
import { settleByRef } from "@/lib/api/social-settle";
import { partnerPlatform } from "@/lib/utils/social-platforms";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// GET — everything waiting to go out, and (since 2026-12-15) everything that
// already went out, so Spark Calendar shows posted videos too. It used to
// return scheduled rows only, and "Publish now" posts never have a schedule,
// so the calendar stayed empty for someone posting every day.
const POSTED_WINDOW_DAYS = 400;

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();

  /**
   * Retire the ones whose time has come.
   *
   * post_status was write-once: the publish route set "scheduled" and nothing
   * ever advanced it. So a post sat on the calendar forever under the words
   * "until YouTube makes it public", Analytics never counted it as published
   * while counting it as upcoming, and — the dangerous one — the cancel guard
   * below tested a status that could not change, so cancelling after the
   * publish date deleted a LIVE video and called it a cancellation.
   *
   * A cron would be tidier, but this is the only route that reads these rows,
   * so sweeping them here costs one write on a page nobody loads often and
   * needs no new infrastructure. YouTube has published anything whose
   * scheduled_at has passed.
   */
  await admin
    .from("social_posts")
    .update({ post_status: "posted", posted_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("platform", "youtube")
    .eq("post_status", "scheduled")
    .lte("scheduled_at", new Date().toISOString());

  /**
   * The other platforms are not swept, they are asked.
   *
   * YouTube holds a scheduled video and makes it public itself, so a passed
   * time means published. A post scheduled anywhere else is only SENT at its
   * time, and can be refused then. Marking those "posted" by the clock would
   * report a post that never went out. So whatever is due is settled from its
   * real result, the same way the Publish window and the webhook do it; a row
   * with no result yet simply stays as it is until the next look.
   */
  if (uploadPostConfigured()) {
    const { data: due } = await admin
      .from("social_posts")
      .select("upload_request_id")
      .eq("user_id", user.id)
      .neq("platform", "youtube")
      .eq("post_status", "scheduled")
      .not("upload_request_id", "is", null)
      .lte("scheduled_at", new Date().toISOString())
      .limit(40);
    const refs = Array.from(new Set(((due ?? []) as { upload_request_id: string }[]).map((r) => r.upload_request_id))).slice(0, 6);
    for (const ref of refs) {
      try { await settleByRef(admin, user.id, ref); }
      catch (err) { console.error("[social/schedule] could not check a due post:", err instanceof Error ? err.message : err); }
    }
  }

  const since = new Date(Date.now() - POSTED_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: rows } = await admin
    .from("social_posts")
    .select("id, video_id, platform, scheduled_at, posted_at, created_at, post_status, caption, platform_post_id, post_url, video_title, upload_request_id")
    .eq("user_id", user.id)
    .or(`post_status.eq.scheduled,and(post_status.eq.posted,created_at.gte."${since}")`)
    .order("created_at", { ascending: true })
    .limit(3000);

  type Row = {
    id: string; video_id: string | null; platform: string; scheduled_at: string | null;
    posted_at: string | null; created_at: string; post_status: string;
    caption: string | null; platform_post_id: string | null; post_url: string | null;
    video_title: string | null; upload_request_id: string | null;
  };
  const all = (rows ?? []) as Row[];
  const scheduled = all.filter((r) => r.post_status === "scheduled");
  const posts = all.flatMap((row) => {
    // A scheduled post sits on its scheduled time; a posted one on when it
    // actually went out.
    const when = row.post_status === "scheduled"
      ? row.scheduled_at
      : row.posted_at ?? row.scheduled_at ?? row.created_at;
    if (!when) return [];
    return [{
      id: row.id,
      videoId: row.video_id ?? undefined,
      platform: row.platform,
      scheduledAt: when,
      status: row.post_status,
      caption: row.caption ?? undefined,
      videoTitle: row.video_title ?? undefined,
      videoUrl: row.post_url
        ?? (row.platform === "youtube" && row.platform_post_id ? `https://youtu.be/${row.platform_post_id}` : undefined),
      // Platforms scheduled in the same publish are one job, and cancel
      // together. Named here so the Cancel button can say so before it is pressed.
      alsoCancels: row.post_status === "scheduled" && row.upload_request_id
        ? scheduled
            .filter((o) => o.id !== row.id && o.upload_request_id === row.upload_request_id)
            .map((o) => partnerPlatform(o.platform)?.label ?? o.platform)
        : [],
    }];
  });

  return NextResponse.json({ posts });
}

/**
 * DELETE — cancel a scheduled post.
 *
 * A scheduled upload already sits on YouTube as a private video waiting for
 * its publishAt, so cancelling means deleting it there, not just forgetting
 * the row. Removing only the row would leave a video that still goes public
 * at the appointed time with nothing in the app aware of it.
 */
export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const scheduleId = body.scheduleId ?? body.postId;
  if (!scheduleId) return NextResponse.json({ error: "scheduleId required" }, { status: 400 });

  // The steps live in lib/social/cancel-scheduled (2026-10-29), shared with
  // AutoSparks' Delete post.
  const r = await cancelScheduledPost(createAdminClient(), user.id, String(scheduleId));
  return NextResponse.json(r.body, { status: r.status });
}
