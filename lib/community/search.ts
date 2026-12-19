import type { SupabaseClient } from "@supabase/supabase-js";
import { guideSections } from "@/lib/help/page-guide";
import { whatsNewItems } from "@/lib/data/whats-new";
import { getTrainings } from "@/lib/community/trainings";
import { shapePosts, type PostRow, type Viewer } from "@/lib/community/store";
import type { CommunityPost } from "@/lib/community/types";

/**
 * One search over How It Works, the Community and What's New (2026-12-19).
 * Plain word matching, best matches first. It reads the newest 500 posts,
 * which is every post for a long while; past that, move it into the database.
 */
export interface GuideHit { title: string; text: string; href: string }
export interface NewsHit { title: string; text: string; href: string }
export interface TrainingHit { title: string; at: string; live: boolean }
export interface SearchResults { guide: GuideHit[]; posts: CommunityPost[]; trainings: TrainingHit[]; news: NewsHit[] }

const SMALL = new Set(
  "a an the and or but if so to of in on at for from with by is are was be do does did can could how what when where why who i me my mine we our you your it its this that there get got not no t s m don cant wont please help need want change make add use find see put set".split(" "),
);

/** Letters of any alphabet and numbers are words; the rest separates them. */
const NOT_WORD = new RegExp("[^\\p{L}\\p{N}]+", "u");

export function searchWords(q: string): string[] {
  const all = q.toLowerCase().replace(/['’]/g, "").split(NOT_WORD).filter((w) => w.length > 1);
  const kept = all.filter((w) => !SMALL.has(w));
  return Array.from(new Set(kept.length ? kept : all)).slice(0, 12);
}

/** "videos" finds "video" and the other way round. */
const stem = (w: string) => (w.length > 4 ? w.replace(/(ings?|ed|es|s)$/, "") : w);

export function score(words: string[], title: string, text: string): number {
  const t = title.toLowerCase().replace(/['’]/g, "");
  const b = text.toLowerCase().replace(/['’]/g, "");
  let total = 0, found = 0;
  for (const w of words.map(stem)) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u");
    const inTitle = re.test(t), inBody = re.test(b);
    if (inTitle || inBody) found += 1;
    total += inTitle ? 4 : inBody ? 1 : 0;
  }
  // At least half of what they typed has to be there.
  return found * 2 >= words.length && found > 0 ? total + found * 3 : 0;
}

const best = <T,>(items: T[], rate: (x: T) => number, max: number): T[] =>
  items.map((x) => ({ x, s: rate(x) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map((r) => r.x);

/** The line or two of a long section that answers best, not the whole step. */
function bestLines(words: string[], text: string): string {
  const lines = text.split("\n").filter(Boolean);
  const top = lines.map((l, i) => ({ l, i, s: score(words, "", l) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 2);
  return top.sort((a, b) => a.i - b.i).map((x) => (x.l.length > 420 ? `${x.l.slice(0, 420).trimEnd()}…` : x.l)).join("\n\n");
}

export async function searchEverything(admin: SupabaseClient, viewer: Viewer, q: string): Promise<SearchResults> {
  const words = searchWords(q);
  if (!words.length) return { guide: [], posts: [], trainings: [], news: [] };

  const guide = best(guideSections(viewer.paid), (s) => score(words, s.title, s.text), 5)
    .map((s) => ({ title: s.title, text: bestLines(words, s.text), href: s.href }));

  // A paid feature shows a free account only its name, as on What's New.
  const news = best(whatsNewItems, (i) => score(words, i.title, !viewer.paid && i.paidOnlyDetails ? "" : i.description), 3)
    .map((i) => ({ title: i.title, text: !viewer.paid && i.paidOnlyDetails ? "" : i.description, href: "/whats-new" }));

  const { data } = await admin.from("community_posts").select("*").eq("status", "live").order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []) as PostRow[];
  const { data: replyData } = rows.length
    ? await admin.from("community_replies").select("post_id, body").eq("status", "live").order("created_at", { ascending: false }).limit(3000)
    : { data: [] };
  const replies = new Map<string, string>();
  for (const r of (replyData ?? []) as { post_id: string; body: string }[]) replies.set(r.post_id, `${replies.get(r.post_id) ?? ""} ${r.body}`);
  const top = best(rows, (r) => score(words, r.body, `${r.video_title ?? ""} ${r.video_channel ?? ""} ${replies.get(r.id) ?? ""}`), 10);

  // A training that can't be read leaves the rest of the search standing.
  const t = await getTrainings(admin, false).catch(() => ({ live: [], recordings: [] }));
  const trainings = best([
    ...t.live.map((x) => ({ title: x.title, at: x.next, live: true })),
    ...t.recordings.map((x) => ({ title: x.title, at: x.at, live: false })),
  ], (x) => score(words, x.title, "training recording"), 5);

  return { guide, posts: await shapePosts(admin, viewer, top), trainings, news };
}
