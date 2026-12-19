import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { admit } from "@/lib/community/admit";
import { BLOCKED_MESSAGE, MAX_BODY, MAX_PHOTOS, type CommunityKind } from "@/lib/community/consent";
import { checkContent } from "@/lib/community/moderate";
import { afterPost } from "@/lib/community/notify";
import { PHOTO_BUCKET, getFeed, getPost, maySee, removePhotos, shapePosts, writeRefusal, type PostRow } from "@/lib/community/store";
import { lookUpVideo, type LinkedVideo } from "@/lib/community/youtube";
import type { CommunityFilter } from "@/lib/community/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FILTERS: CommunityFilter[] = ["all", "intro", "question", "win", "support", "mine", "review"];
const KINDS: CommunityKind[] = ["intro", "question", "win", "support"];

/** GET /api/community?filter=&before= → a page of posts; ?post=<id> → one post (the links in emails). */
export async function GET(req: NextRequest) {
  const { viewer, refused } = await admit("paid");
  if (refused) return refused;
  // Not approved yet: who they are and where their request stands, and no posts.
  if (viewer.me.membership !== "in") return NextResponse.json({ me: viewer.me, posts: [], next: null });
  const q = req.nextUrl.searchParams;

  const one = q.get("post");
  if (one) {
    const admin = createAdminClient();
    const row = await getPost(admin, one);
    const posts = row && maySee(viewer, row) ? await shapePosts(admin, viewer, [row]) : [];
    return NextResponse.json({ me: viewer.me, posts, next: null });
  }

  const filter = FILTERS.find((f) => f === q.get("filter")) ?? "all";
  try {
    return NextResponse.json(await getFeed(viewer, filter, q.get("before")));
  } catch (e) {
    console.error("[community] feed failed:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "The Community didn't load. Please try again." }, { status: 500 });
  }
}

/**
 * POST /api/community — a new post, as a form: kind, body, video (a YouTube
 * link, on a win), photo (up to four). Checked before it is saved; photos are
 * sent with the post, so one turned away leaves nothing behind.
 */
export async function POST(req: NextRequest) {
  const { viewer, refused } = await admit("member");
  if (refused) return refused;
  const admin = createAdminClient();
  const refusal = await writeRefusal(viewer, admin);
  if (refusal) return NextResponse.json({ error: refusal.error, code: refusal.code }, { status: refusal.status });

  let form: FormData;
  try { form = await req.formData(); } catch { return NextResponse.json({ error: "Your post didn't come through. Please try again." }, { status: 400 }); }
  const kind = KINDS.find((k) => k === form.get("kind"));
  const body = String(form.get("body") ?? "").replace(/\r\n/g, "\n").trim();
  if (!kind) return NextResponse.json({ error: "Choose what kind of post it is." }, { status: 400 });
  if (!body) return NextResponse.json({ error: "Write something first." }, { status: 400 });
  if (body.length > MAX_BODY) return NextResponse.json({ error: `Please keep it under ${MAX_BODY.toLocaleString("en-US")} characters.` }, { status: 400 });

  const link = String(form.get("video") ?? "").trim();
  let video: LinkedVideo | null = null;
  if (kind === "win" && link) {
    video = await lookUpVideo(link);
    if (!video) return NextResponse.json({ error: "We couldn't open that YouTube video. Check the link, and that the video isn't private." }, { status: 400 });
  }

  // Redrawn as plain JPEGs: smaller, and without the location a phone puts in a photo.
  const photos: Buffer[] = [];
  for (const f of form.getAll("photo").slice(0, MAX_PHOTOS)) {
    if (typeof f === "string" || !f.size) continue;
    try {
      photos.push(await sharp(Buffer.from(await f.arrayBuffer())).rotate()
        .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer());
    } catch {
      return NextResponse.json({ error: "One of those photos couldn't be read. Try a JPG or PNG." }, { status: 400 });
    }
  }

  // The owner posts as the SparkReels Team, unchecked.
  const verdict = viewer.isOwner
    ? { decision: "ok" as const, reason: null }
    : await checkContent({ text: video ? `${body}\n\nVideo title: ${video.title}` : body, photos });
  if (verdict.decision === "block") {
    console.log(`[community] post by ${viewer.id} turned away: ${verdict.reason}`);
    return NextResponse.json({ error: BLOCKED_MESSAGE, code: "blocked" }, { status: 422 });
  }

  const paths: string[] = [];
  for (const jpeg of photos) {
    const path = `posts/${randomUUID()}.jpg`; // no account id: the path is in the link members get
    const { error } = await admin.storage.from(PHOTO_BUCKET).upload(path, jpeg, { contentType: "image/jpeg" });
    if (error) {
      console.error("[community] photo upload failed:", error.message);
      await removePhotos(admin, paths);
      return NextResponse.json({ error: "Your photos didn't upload. Please try again." }, { status: 500 });
    }
    paths.push(path);
  }

  const { data, error } = await admin.from("community_posts").insert({
    user_id: viewer.id,
    as_team: viewer.isOwner,
    kind, body, photos: paths,
    video_id: video?.id ?? null, video_title: video?.title ?? null, video_channel: video?.channel ?? null, video_channel_url: video?.channelUrl ?? null,
    status: verdict.decision === "ok" ? "live" : "held",
    held_reason: verdict.reason,
  }).select("*").single();
  if (error || !data) {
    console.error("[community] post not saved:", error?.message);
    await removePhotos(admin, paths);
    return NextResponse.json({ error: "Your post didn't save. Please try again." }, { status: 500 });
  }
  const row = data as PostRow;
  waitUntil(afterPost(admin, row).catch((e) => console.error("[community] after post:", e instanceof Error ? e.message : e)));
  return NextResponse.json({ post: (await shapePosts(admin, viewer, [row]))[0] });
}
