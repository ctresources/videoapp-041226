import { withoutCameraNotes } from "@/lib/utils/camera-notes";

/**
 * The Share Kit's Meta Description and URL Slug (2026-11-29, the owner's ask).
 *
 * A pasted script saved its first sentence as the meta description, camera
 * notes and all ("**[Open: smile, look at camera]** Hi, it's Carmella
 * Thompson!"), and named the slug after the project ("untitled-video").
 * These tell such a placeholder from wording someone wrote, and give the
 * better value: the article's opening, the way sparkreels.ai/blog describes
 * a post, and a slug that follows the title.
 */

/** "Get AI Search by ChatGPT" → "get-ai-search-by-chatgpt". */
export const slugOf = (t: string) =>
  t.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

/** True for an empty meta description, or the placeholder a pasted script left. */
export function weakMeta(meta: string | null | undefined, ai: { hook?: string | null; script?: string | null } | null | undefined): boolean {
  const m = (meta ?? "").trim();
  if (!m) return true;
  if (withoutCameraNotes(m) !== m) return true;
  const clean = (s: string | null | undefined) => withoutCameraNotes(s ?? "").replace(/\s+/g, " ").trim();
  const flat = clean(m);
  const hook = clean(ai?.hook);
  if (hook && flat === hook) return true;
  const first = clean(ai?.script).split(/(?<=[.!?])\s+/)[0] ?? "";
  return !!first && flat === first;
}

/** The article's first paragraph, under 160 characters: what the blog uses. */
export function metaFromArticle(intro: string | null | undefined): string {
  const firstPara = (intro ?? "").split(/\n\s*\n/)[0]?.replace(/^H[23]:.*$/gm, "").replace(/\s+/g, " ").trim() ?? "";
  return firstPara.length > 160 ? `${firstPara.slice(0, 157).replace(/\s+\S*$/, "")}…` : firstPara;
}

/** True for a slug nobody chose: empty, or named after an untitled project. */
export function placeholderSlug(slug: string | null | undefined, projectTitle?: string | null): boolean {
  const s = (slug ?? "").trim();
  if (!s || s === "untitled-video") return true;
  return !!projectTitle && /^untitled/i.test(projectTitle.trim()) && s === slugOf(projectTitle);
}
