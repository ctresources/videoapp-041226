/**
 * Fresh search results, the same for Perplexity and Gemini (2026-12-04, the
 * owner: "I want current up to date data used all the time, not old info").
 *
 * - Every Perplexity call that searches gets the past month unless it set its
 *   own window (market updates and events set theirs).
 * - Gemini, standing in for Perplexity or searching on its own, gets the same
 *   window through Google Search's time-range filter (tested live 2026-12-04:
 *   it takes whole-second RFC 3339 times; milliseconds are refused).
 * - Both are told today's date, so nothing older is passed off as current.
 *
 * Left out on purpose: AI Visibility, which asks Perplexity, ChatGPT and
 * Gemini exactly what a buyer would see, and the listing lookups, which find
 * one property's page by its address whatever its age.
 */

export interface SearchWindow { start: Date; end: Date }

const DAY = 86_400_000;
const RECENCY_DAYS: Record<string, number> = { hour: 1 / 24, day: 1, week: 7, month: 31, year: 366 };

/** Perplexity's default window for any search that didn't choose one. */
export const DEFAULT_RECENCY = "month";

/** The extra request options with the past month added, unless search is off or a window is already set. */
export function withFreshSearch(extra: Record<string, unknown> = {}): Record<string, unknown> {
  if (extra.disable_search === true) return extra;
  if (extra.search_recency_filter || extra.search_after_date_filter || extra.search_before_date_filter) return extra;
  return { ...extra, search_recency_filter: DEFAULT_RECENCY };
}

/** Perplexity's MM/DD/YYYY. */
function parseUsDate(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The window a Perplexity request asked for, as dates for Gemini. Recency and
 * after/before narrow each other, as they do at Perplexity. Pages can't come
 * from the future, so the end is never later than now. A window that comes
 * out empty falls back to the past month.
 */
export function windowFromPerplexity(extra: Record<string, unknown> = {}): SearchWindow {
  const now = new Date();
  const recency = typeof extra.search_recency_filter === "string" ? extra.search_recency_filter : DEFAULT_RECENCY;
  let start = new Date(now.getTime() - (RECENCY_DAYS[recency] ?? RECENCY_DAYS.month) * DAY);
  let end = now;
  const after = parseUsDate(extra.search_after_date_filter);
  const before = parseUsDate(extra.search_before_date_filter);
  if (after && after > start) start = after;
  if (before && before < end) end = before;
  if (end.getTime() - start.getTime() < DAY) return pastMonth();
  return { start, end };
}

export function pastMonth(): SearchWindow {
  const end = new Date();
  return { start: new Date(end.getTime() - RECENCY_DAYS.month * DAY), end };
}

/** Google Search's time-range filter. Whole seconds: Gemini refuses milliseconds. */
export function googleTimeRange(w: SearchWindow): { startTime: string; endTime: string } {
  const sec = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
  return { startTime: sec(w.start), endTime: sec(w.end) };
}

/** Said to the model on every search, so it knows what "current" means. */
export function todayLine(): string {
  const today = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  return `Today's date is ${today}. Use the newest information you can find. Never present an older figure or event as current; if the latest you can find is older, say when it is from.`;
}

/** Adds today's date to the first system message, or as one of its own. */
export function withToday<T extends { role: string; content: unknown }>(messages: T[]): T[] {
  const line = todayLine();
  const i = messages.findIndex((m) => m.role === "system" && typeof m.content === "string");
  if (i >= 0) return messages.map((m, n) => (n === i ? { ...m, content: `${m.content as string}\n\n${line}` } : m));
  return [{ role: "system", content: line } as T, ...messages];
}
