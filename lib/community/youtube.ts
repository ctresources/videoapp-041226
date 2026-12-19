import { youtubeWatchUrl } from "@/lib/video/like-video";

/**
 * A member's YouTube video on a win. Only its id, title and channel are kept:
 * the video plays from YouTube, so it takes no storage here.
 */
export interface LinkedVideo { id: string; title: string; channel: string; channelUrl: string | null }

/** Null when it isn't a YouTube link, or the video is private, removed or not out yet. */
export async function lookUpVideo(link: string): Promise<LinkedVideo | null> {
  const watch = youtubeWatchUrl(link);
  if (!watch) return null;
  const id = new URL(watch).searchParams.get("v")!;
  try {
    // YouTube's own public lookup: no key, and it refuses a private video.
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { title?: string; author_name?: string; author_url?: string };
    const url = j.author_url && /^https:\/\/www\.youtube\.com\//.test(j.author_url) ? j.author_url : null;
    return { id, title: (j.title ?? "YouTube video").slice(0, 200), channel: (j.author_name ?? "").slice(0, 120), channelUrl: url };
  } catch {
    return null;
  }
}
