import { HOLIDAYS, type Holiday } from "@/lib/templates/celebrations";

/**
 * Holiday reels on AutoSparks (2026-12-02, the owner's approved mockup,
 * docs/mockups/autosparks-holiday-drafts.html). The agent's choices and the
 * day each holiday posts. No server-only imports: the page uses this too.
 */

export interface HolidaySettings {
  on: boolean;
  /** Holiday ids from lib/templates/celebrations.ts. */
  holidays: string[];
  /** "HH:MM" in the agent's time zone. */
  time: string;
  platforms: string[];
  /** The look (outfit) on screen; null = their Digital Twin, else their headshot. */
  lookId: string | null;
  shape: "vertical" | "horizontal";
}

/** Ticked to start (the owner's call, 2026-12-02): five broad ones. */
export const DEFAULT_HOLIDAYS = ["happy_holidays", "new_year", "mothers_day", "july_4", "thanksgiving"];
export const DEFAULT_HOLIDAY_SETTINGS: HolidaySettings = {
  on: true, holidays: DEFAULT_HOLIDAYS, time: "09:00", platforms: ["facebook", "instagram", "linkedin"], lookId: null, shape: "vertical",
};
/** Drafted this many days before the day it posts. */
export const DRAFT_DAYS_AHEAD = 10;

const PLATFORMS = ["facebook", "instagram", "youtube", "google_business", "linkedin", "tiktok", "x", "threads"];

export function sanitizeHolidaySettings(raw: unknown, base: HolidaySettings = DEFAULT_HOLIDAY_SETTINGS): HolidaySettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = HOLIDAYS.map((h) => h.id);
  return {
    on: typeof r.on === "boolean" ? r.on : base.on,
    holidays: Array.isArray(r.holidays) ? Array.from(new Set(r.holidays.filter((h): h is string => ids.includes(h as string)))) : base.holidays,
    time: typeof r.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : base.time,
    platforms: Array.isArray(r.platforms) ? Array.from(new Set(r.platforms.filter((p): p is string => PLATFORMS.includes(p as string)))) : base.platforms,
    lookId: r.lookId === null ? null : typeof r.lookId === "string" && r.lookId.length < 200 ? r.lookId : base.lookId,
    shape: r.shape === "horizontal" || r.shape === "vertical" ? r.shape : base.shape,
  };
}

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plusDays = (k: string, n: number) => {
  const [y, m, d] = k.split("-").map(Number);
  return key(new Date(y, m - 1, d + n));
};

/**
 * The day a holiday's reel posts, as "YYYY-MM-DD", from today (also a key, in
 * the agent's own time zone): its first day; or, while it is already under way
 * (Happy Holidays runs all December), tomorrow, so there is time to make it.
 * Null when it isn't known.
 */
export function postDayOf(h: Holiday, today: string): { day: string; year: number } | null {
  const y = Number(today.slice(0, 4));
  for (const year of [y - 1, y, y + 1]) {
    const r = h.on(year);
    if (!r) continue;
    const start = key(r.start), end = key(r.end);
    if (start >= today) return { day: start, year };
    const tomorrow = plusDays(today, 1);
    if (end >= tomorrow) return { day: tomorrow, year };
  }
  return null;
}

/** Whether it is drafted now: it posts within the next DRAFT_DAYS_AHEAD days. */
export function dueForDraft(day: string, today: string): boolean {
  return day >= today && day <= plusDays(today, DRAFT_DAYS_AHEAD);
}
