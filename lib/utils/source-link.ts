/**
 * A script written from a link the agent added (2026-12-07, the owner's
 * wording): a line saying where the full article is, just before the closing
 * line, and the link at the top of the YouTube description.
 *
 * "own" is a link on the agent's own website or one of their Halo sites
 * (lib/api/source-link.ts decides): "go to my website" is only true then.
 * Any other site gets a line that is true for every link, because the link
 * really is in the description.
 *
 * Pure, so the browser (My Sparks) and the server share it.
 */
export type SourceLink = { url: string; own: boolean };

export const OWN_SITE_LINE = "For the full blog article, go to my website.";
export const OTHER_SITE_LINE = "I've put the link to the full article in the description.";

export const sourceLinkLine = (link: SourceLink): string => (link.own ? OWN_SITE_LINE : OTHER_SITE_LINE);

/** Words the line adds, for scripts written to a word budget. */
export const SOURCE_LINE_WORDS = Math.max(OWN_SITE_LINE.split(/\s+/).length, OTHER_SITE_LINE.split(/\s+/).length);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The script with the line in it, once.
 *
 * `beforeClosing`: the script already ends on its closing line (camera and
 * paste-tab scripts), so the line goes just before the last paragraph, or
 * the last sentence when there is one paragraph. Otherwise the closing line is
 * added later, at render, and the line simply ends the script.
 */
export function withSourceLine(script: string, link: SourceLink | null, opts: { beforeClosing?: boolean } = {}): string {
  const text = (script ?? "").trim();
  if (!link || !text) return text;
  const line = sourceLinkLine(link);
  if (norm(text).includes(norm(line))) return text;
  if (!opts.beforeClosing) return `${text}\n\n${line}`;
  const paras = text.split(/\n\s*\n/);
  if (paras.length >= 2) {
    return [...paras.slice(0, -1), line, paras[paras.length - 1]].join("\n\n");
  }
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  if (sentences.length < 2) return `${text}\n\n${line}`;
  const last = sentences.pop()!.trim();
  return `${sentences.join("").trim()} ${line} ${last}`;
}

/** The description's first line for this link. */
export const sourceLinkDescriptionLine = (link: SourceLink): string =>
  link.own ? `Read the full article: ${link.url}` : `Full article: ${link.url}`;

/** The description with the link at the top, once. */
export function withSourceLinkDescription(description: string, link: SourceLink | null): string {
  const text = (description ?? "").trim();
  if (!link) return text;
  if (text.includes(link.url)) return text;
  const first = sourceLinkDescriptionLine(link);
  return text ? `${first}\n\n${text}` : first;
}

/** The link saved on a project (ai_script.source_url / source_own), if any. */
export function sourceLinkFrom(ai: unknown): SourceLink | null {
  const a = (ai ?? {}) as { source_url?: unknown; source_own?: unknown };
  const url = typeof a.source_url === "string" ? a.source_url.trim() : "";
  if (!/^https?:\/\/\S+\.\S+/i.test(url)) return null;
  return { url, own: a.source_own === true };
}

/** A link's host without "www.", or "" when it isn't a web address. */
export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}
