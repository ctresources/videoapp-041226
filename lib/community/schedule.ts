import { addDays, dayKey, weekdayOf, ymd, zonedParts, zonedToUtc } from "@/lib/utils/time-zone";

/** When a training happens (2026-12-19). Dates only: no database, so the browser can use it too. */
export type Repeats = "once" | "weekly" | "monthly";
export interface Series { startsAt: Date; minutes: number; repeats: Repeats; timeZone: string }

const DAY = 86_400_000;
const BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Which week of its month a day is in: 1–4, or 5 for the last one. */
const weekOf = (key: string) => Math.ceil(Number(key.slice(8)) / 7);

/**
 * The nth time it happens, 0 being the first. Always the same clock time where
 * it was set, so a noon training stays at noon when the clocks change. Monthly
 * is the same weekday (the third Wednesday), not the same date.
 */
export function occurrence(s: Series, n: number): Date {
  if (n === 0 || s.repeats === "once") return s.startsAt;
  const first = dayKey(s.startsAt, s.timeZone);
  const p = zonedParts(s.startsAt, s.timeZone);
  const time = `${p.hour}:${p.minute}`;
  if (s.repeats === "weekly") return zonedToUtc(addDays(first, 7 * n), time, s.timeZone);
  const month = new Date(Date.UTC(p.year, p.month - 1 + n, 1));
  const y = month.getUTCFullYear(), m = month.getUTCMonth() + 1;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let day = 1 + ((weekdayOf(first) - month.getUTCDay() + 7) % 7) + (weekOf(first) - 1) * 7;
  if (day > days) day -= 7;
  return zonedToUtc(ymd(y, m, day), time, s.timeZone);
}

const ends = (s: Series, at: Date) => at.getTime() + s.minutes * 60_000;
/** A number at or before the one happening around `t`, to start counting from. */
const near = (s: Series, t: number) =>
  Math.max(0, Math.floor((t - s.startsAt.getTime()) / ((s.repeats === "weekly" ? 7 : 31) * DAY)) - 1);

/** The one on now or coming up; null when it was a single date that has passed. */
export function nextOccurrence(s: Series, now = new Date()): Date | null {
  if (s.repeats === "once") return ends(s, s.startsAt) > now.getTime() ? s.startsAt : null;
  for (let n = near(s, now.getTime()); ; n++) {
    const at = occurrence(s, n);
    if (ends(s, at) > now.getTime()) return at;
  }
}

/** Those that finished in the last `days` days, newest first. */
export function pastOccurrences(s: Series, days: number, now = new Date()): Date[] {
  const since = now.getTime() - days * DAY;
  const out: Date[] = [];
  for (let n = s.repeats === "once" ? 0 : near(s, since); ; n++) {
    const at = occurrence(s, n);
    if (ends(s, at) > now.getTime()) break;
    if (at.getTime() >= since) out.unshift(at);
    if (s.repeats === "once") break;
  }
  return out;
}

/** "RRULE:FREQ=MONTHLY;BYDAY=3WE", as calendars write it. */
export function recurrenceRule(s: Series): string | null {
  const key = dayKey(s.startsAt, s.timeZone);
  const day = BYDAY[weekdayOf(key)];
  if (s.repeats === "weekly") return `RRULE:FREQ=WEEKLY;BYDAY=${day}`;
  if (s.repeats === "monthly") return `RRULE:FREQ=MONTHLY;BYDAY=${weekOf(key) === 5 ? -1 : weekOf(key)}${day}`;
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "20270106T120000", the clock time where the training was set. */
export function localStamp(at: Date, tz: string): string {
  const p = zonedParts(at, tz);
  return `${p.year}${pad(p.month)}${pad(p.day)}T${pad(p.hour)}${pad(p.minute)}00`;
}
export const utcStamp = (at: Date) => at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/**
 * A link out of whatever was pasted. Zoom copies a recording as "https://…
 * Passcode: abc123", and without the passcode nobody can open it.
 */
export function readLink(pasted: string): { url: string; passcode: string | null } | null {
  const found = pasted.match(/https:\/\/[^\s<>"']+/i)?.[0];
  if (!found) return null;
  let url: URL;
  try { url = new URL(found); } catch { return null; }
  if (!url.hostname.includes(".") || url.username || url.password) return null;
  const passcode = pasted.replace(found, " ").match(/pass(?:code|word)\s*[:=]?\s*(\S{1,60})/i)?.[1] ?? null;
  return { url: url.toString(), passcode };
}
