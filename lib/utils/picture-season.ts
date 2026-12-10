import { upcomingHolidays } from "@/lib/templates/celebrations";

/**
 * The time of year for a made picture (2026-12-10, the owner: the thumbnail
 * moods "should also be season and holiday specific"). A December thumbnail
 * was a green summer lawn.
 *
 * The season where the agent is, and the decorations of a holiday that is
 * close (the dates come from the Celebrations list). The video's own words
 * win: a script about spring keeps its spring.
 */

/** Where winter is mild and green: no snow, no bare trees. */
const MILD_WINTER = new Set(["FL", "HI", "AZ", "CA", "TX", "LA", "PR", "NM", "NV"]);

/** How a holiday shows on homes and streets, and how many days before it does. */
const DECOR: Record<string, { days: number; look: string }> = {
  happy_holidays: { days: 31, look: "tasteful festive holiday decorations: a wreath on the door, warm string lights, evergreen garland" },
  christmas: { days: 31, look: "tasteful festive holiday decorations: a wreath on the door, warm string lights, evergreen garland" },
  new_year: { days: 1, look: "a festive New Year feel: warm string lights and a little sparkle" },
  valentines: { days: 14, look: "a few tasteful Valentine's touches: red and pink flowers, a heart wreath" },
  st_patricks: { days: 7, look: "a few tasteful St. Patrick's Day touches: green accents and shamrocks" },
  easter: { days: 10, look: "spring Easter touches: pastel flowers, a spring wreath, tulips" },
  july_4: { days: 10, look: "Fourth of July touches: American flags and red, white and blue bunting" },
  halloween: { days: 31, look: "tasteful Halloween decorations: carved pumpkins on the steps, autumn mums" },
  thanksgiving: { days: 21, look: "Thanksgiving touches: pumpkins, autumn wreaths, harvest colors" },
};

function seasonOf(month: number, state?: string): string {
  const mild = !!state && MILD_WINTER.has(state.trim().toUpperCase().slice(0, 2));
  if (month === 12 || month <= 2) {
    return mild
      ? "Winter, but mild here: green and sunny, no snow."
      // Less snow (2026-12-10, the owner: "tone down the snow"): a full set
      // came back snow-covered.
      : "Winter: bare trees, crisp cold light, dormant tan or pale green lawns, clear dry paths and driveways. Mostly no snow: at most a little frost or a thin trace of snow in shaded corners. No snow-covered roofs, lawns or streets. No green summer lawns or full summer leaves.";
  }
  if (month <= 5) return "Spring: fresh green, blossoms and new leaves.";
  if (month <= 8) return "Summer: lush green trees and lawns, warm sun.";
  return mild ? "Autumn, mild here: warm light, mostly green." : "Autumn: fall leaf colors, golden light.";
}

/** One line for the picture prompt: the season, and a holiday's touches when one is near. */
export function pictureSeason(state?: string, now = new Date()): string {
  const season = seasonOf(now.getMonth() + 1, state);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let decor = "";
  for (const u of upcomingHolidays(now)) {
    const d = DECOR[u.holiday.id];
    const dates = u.holiday.on(u.year);
    if (!d || !dates) continue;
    const daysTo = Math.round((dates.start.getTime() - today) / 86_400_000);
    // Inside its window, or the holiday itself (a month-long one has started).
    if ((daysTo >= 0 && daysTo <= d.days) || (dates.start.getTime() <= today && dates.end.getTime() >= today)) {
      decor = d.look;
      break;
    }
  }
  return `TIME OF YEAR (unless the subject names another season or holiday): ${season}${decor ? ` HOLIDAY: where a home, door, window or street is seen, it clearly shows ${decor}; easy to notice, tasteful, not overdone.` : ""}`;
}
