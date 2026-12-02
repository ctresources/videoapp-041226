import { celebrationScript, celebrationWords } from "@/lib/templates/celebrations";

/**
 * Birthdays and home anniversaries (2026-12-02, the owner's approved mockup,
 * docs/mockups/boldtrail-reminders.html): the agent's choices and the dates.
 * No server-only imports: the page uses this too.
 */

export type ReminderMode = "same" | "personal" | "email";
export type ReminderKind = "birthday" | "spouse_birthday" | "home";

export interface ReminderSettings {
  on: boolean;
  /** BoldTrail statuses: 1 Client, 2 Closed, 3 Sphere. */
  statuses: number[];
  /** What each new card starts with; changeable on any card. */
  mode: ReminderMode;
  /** "HH:MM" in the agent's time zone. */
  time: string;
  /** Also a one-line text through BoldTrail after the email. */
  text: boolean;
}

export const REMINDER_STATUSES: { id: number; label: string }[] = [
  { id: 2, label: "Closed" }, { id: 1, label: "Client" }, { id: 3, label: "Sphere" },
];
export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = { on: true, statuses: [2, 1, 3], mode: "same", time: "09:00", text: false };
/** A card shows up this many days before the day. */
export const REMINDER_DAYS_AHEAD = 7;

export function sanitizeReminderSettings(raw: unknown, base: ReminderSettings = DEFAULT_REMINDER_SETTINGS): ReminderSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    on: typeof r.on === "boolean" ? r.on : base.on,
    statuses: Array.isArray(r.statuses) ? Array.from(new Set(r.statuses.map(Number).filter((n) => [1, 2, 3].includes(n)))) : base.statuses,
    mode: r.mode === "same" || r.mode === "personal" || r.mode === "email" ? r.mode : base.mode,
    time: typeof r.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : base.time,
    text: typeof r.text === "boolean" ? r.text : base.text,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** A real date "YYYY-MM-DD" from what BoldTrail gives ("1969-09-29", "09/29/1969", "1969-09-29 00:00:00"), or null. */
export function cleanDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  let y = 0, m = 0, d = 0;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (hit) { y = +hit[1]; m = +hit[2]; d = +hit[3]; }
  else if ((hit = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) { m = +hit[1]; d = +hit[2]; y = +hit[3]; }
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1 || y > 2100) return null;
  return keyOf(y, m, d);
}

/**
 * The next time a date comes round, from today ("YYYY-MM-DD" in the agent's
 * zone), within `ahead` days: the day and how many years since. A Feb 29 date
 * falls on Feb 28 in other years. Null when it isn't coming up.
 */
export function nextOccurrence(date: string, today: string, ahead = REMINDER_DAYS_AHEAD): { day: string; years: number } | null {
  const [y0, m, d] = date.split("-").map(Number);
  const ty = Number(today.slice(0, 4));
  const [a, b, c] = today.split("-").map(Number);
  const last = new Date(a, b - 1, c + ahead);
  const lastKey = keyOf(last.getFullYear(), last.getMonth() + 1, last.getDate());
  for (const y of [ty, ty + 1]) {
    const day = keyOf(y, m, m === 2 && d === 29 && !leap(y) ? 28 : d);
    if (day >= today && day <= lastKey) return { day, years: y - y0 };
  }
  return null;
}

/** The words that start each card; {first name} is filled in when it's sent. */
export function defaultNote(kind: ReminderKind, mode: ReminderMode, years: number | null): { subject: string; note: string } {
  if (kind === "home") {
    const ago = years && years > 1 ? `${years} years ago` : years === 1 ? "A year ago" : "Around this time";
    return {
      subject: "Happy home anniversary!",
      note: mode === "email"
        ? `Hi {first name},\n\n${ago} you got the keys to your home. I hope it has been full of good memories. If you ever need anything for the house, I'm just a call away.`
        : `Hi {first name},\n\n${ago} you got the keys to your home. I made you a little video. I hope it has been full of good memories.`,
    };
  }
  return {
    subject: "Happy birthday, {first name}!",
    note: mode === "email"
      ? "Hi {first name},\n\nHappy birthday! I hope your day is full of people you love. Wishing you a wonderful year ahead."
      : "Hi {first name},\n\nI made you a little video. Wishing you a wonderful year ahead!",
  };
}

/**
 * The Celebrations words and greeting for a card's video: with the person's
 * first name and years (a personal video), or for everyone (first = "").
 */
export function reelWords(kind: "birthday" | "home", first: string, years: number | null, variant = 0) {
  if (kind === "home" && !first) {
    return {
      words: { headline: "Thinking of You", title: "Happy Home Anniversary", line2: "Wishing you many more happy years" },
      script: "Happy home anniversary! I hope your home has been full of good memories. Thank you for letting me be part of such a big day. If you ever need anything for the house, I'm just a call away.",
    };
  }
  const choice = { occ: kind, hol: "", first, years: String(years ?? 1) };
  return { words: celebrationWords(choice), script: celebrationScript(choice, variant) };
}

/** The pill on the card. */
export function kindLabel(kind: ReminderKind, years: number | null): string {
  if (kind === "home") return years && years > 0 ? `${years} year${years === 1 ? "" : "s"} home` : "Home anniversary";
  return kind === "spouse_birthday" ? "Spouse's birthday" : "Birthday";
}
