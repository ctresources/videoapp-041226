import { US_TIME_ZONES, zonedParts } from "@/lib/utils/time-zone";
import { localStamp, recurrenceRule, utcStamp, type Series } from "@/lib/community/schedule";

/** A training as an .ics file, which Apple Calendar and Outlook open (2026-12-19). */

function offset(at: Date, tz: string): string {
  const p = zonedParts(at, tz);
  const mins = Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at.getTime()) / 60_000);
  const abs = Math.abs(mins);
  return `${mins < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}${String(abs % 60).padStart(2, "0")}`;
}

/** The zone's own rules, which a repeating event needs to stay at noon all year. Null for a zone we can't describe. */
function zoneBlock(tz: string, year: number): string[] | null {
  const winter = offset(new Date(Date.UTC(year, 0, 5, 18)), tz);
  const summer = offset(new Date(Date.UTC(year, 6, 5, 18)), tz);
  const open = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  if (winter === summer) {
    return [...open, "BEGIN:STANDARD", "DTSTART:19700101T000000", `TZOFFSETFROM:${winter}`, `TZOFFSETTO:${winter}`, "END:STANDARD", "END:VTIMEZONE"];
  }
  if (!US_TIME_ZONES.some((z) => z.value === tz)) return null;
  return [
    ...open,
    "BEGIN:DAYLIGHT", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", `TZOFFSETFROM:${winter}`, `TZOFFSETTO:${summer}`, "END:DAYLIGHT",
    "BEGIN:STANDARD", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", `TZOFFSETFROM:${summer}`, `TZOFFSETTO:${winter}`, "END:STANDARD",
    "END:VTIMEZONE",
  ];
}

const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines over 75 bytes have to be folded. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  for (const ch of Array.from(line)) {
    if (Buffer.byteLength(cur + ch) > 73) { out.push(cur); cur = ch; } else cur += ch;
  }
  return [...out, cur].join("\r\n ");
}

export function calendarFile({ id, title, link, passcode, next, series }: {
  id: string; title: string; link: string; passcode: string | null; next: Date; series: Series;
}): string {
  const end = new Date(next.getTime() + series.minutes * 60_000);
  const rule = recurrenceRule(series);
  const zone = rule ? zoneBlock(series.timeZone, next.getUTCFullYear()) : null;
  const when = zone
    ? [`DTSTART;TZID=${series.timeZone}:${localStamp(next, series.timeZone)}`, `DTEND;TZID=${series.timeZone}:${localStamp(end, series.timeZone)}`, rule!]
    : [`DTSTART:${utcStamp(next)}`, `DTEND:${utcStamp(end)}`];
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SparkReels//Trainings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    ...(zone ?? []),
    "BEGIN:VEVENT", `UID:training-${id}@sparkreels.ai`, `DTSTAMP:${utcStamp(new Date())}`,
    ...when,
    `SUMMARY:${text(`SparkReels: ${title}`)}`,
    `DESCRIPTION:${text(`Join: ${link}${passcode ? `\nPasscode: ${passcode}` : ""}`)}`,
    `LOCATION:${text(link)}`, `URL:${link}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text(title)}`, "TRIGGER:-PT15M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
