import { describe, expect, it } from "vitest";
import { cleanDate, defaultNote, kindLabel, nextOccurrence, reelWords, sanitizeReminderSettings } from "@/lib/reminders/settings";

/** Birthdays and home anniversaries from BoldTrail (2026-12-02): dates, words, settings. */
describe("reminders", () => {
  it("reads the dates BoldTrail gives", () => {
    expect(cleanDate("1969-09-29")).toBe("1969-09-29");
    expect(cleanDate("09/29/1969")).toBe("1969-09-29");
    expect(cleanDate("2026-02-26 00:00:00")).toBe("2026-02-26");
    expect(cleanDate("")).toBeNull();
    expect(cleanDate(null)).toBeNull();
    expect(cleanDate("13/40/2020")).toBeNull();
  });
  it("finds the next week's birthdays and anniversaries", () => {
    expect(nextOccurrence("1969-12-05", "2026-12-02")).toEqual({ day: "2026-12-05", years: 57 });
    expect(nextOccurrence("1969-12-10", "2026-12-02")).toBeNull();
    expect(nextOccurrence("2023-01-03", "2026-12-29")).toEqual({ day: "2027-01-03", years: 4 });
    expect(nextOccurrence("2020-02-29", "2027-02-25")).toEqual({ day: "2027-02-28", years: 7 });
    expect(nextOccurrence("1990-12-02", "2026-12-02")).toEqual({ day: "2026-12-02", years: 36 });
  });
  it("starts each card with a fitting note", () => {
    expect(defaultNote("birthday", "same", null).subject).toBe("Happy birthday, {first name}!");
    expect(defaultNote("home", "personal", 3).note).toContain("3 years ago");
    expect(defaultNote("home", "email", 1).note).toContain("A year ago");
    expect(defaultNote("home", "email", 1).note).not.toContain("video");
    expect(kindLabel("home", 3)).toBe("3 years home");
    expect(kindLabel("spouse_birthday", null)).toBe("Spouse's birthday");
  });
  it("makes the shared video for everyone and the personal one with the name", () => {
    expect(reelWords("birthday", "", null).words.title).toBe("Happy Birthday");
    expect(reelWords("birthday", "Jane", null).words.title).toBe("Happy Birthday, Jane");
    expect(reelWords("home", "", null).words.title).toBe("Happy Home Anniversary");
    expect(reelWords("home", "Jane", 3).words.title).toBe("3 Years Home, Jane");
    expect(reelWords("home", "", null).script).not.toMatch(/\d/);
  });
  it("keeps settings clean", () => {
    const s = sanitizeReminderSettings({ statuses: [2, 9, "3"], mode: "loud", time: "7:00", text: true });
    expect(s.statuses).toEqual([2, 3]);
    expect(s.mode).toBe("same");
    expect(s.time).toBe("09:00");
    expect(s.text).toBe(true);
  });
});
