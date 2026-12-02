import { describe, expect, it } from "vitest";
import { holidayById } from "@/lib/templates/celebrations";
import { DEFAULT_HOLIDAY_SETTINGS, dueForDraft, postDayOf, sanitizeHolidaySettings } from "@/lib/holiday-reels/settings";

/** Holiday reels on AutoSparks (2026-12-02): which day each posts, and when it's drafted. */
const at = (id: string, today: string) => postDayOf(holidayById(id)!, today);

describe("holiday reels", () => {
  it("posts on the holiday's first day", () => {
    expect(at("christmas", "2026-12-02")).toEqual({ day: "2026-12-25", year: 2026 });
    expect(at("new_year", "2026-12-02")).toEqual({ day: "2027-01-01", year: 2027 });
    expect(at("thanksgiving", "2026-12-02")).toEqual({ day: "2027-11-25", year: 2027 });
    expect(at("hanukkah", "2026-12-02")).toEqual({ day: "2026-12-04", year: 2026 });
  });
  it("posts tomorrow while a holiday is under way, and not after it ends", () => {
    expect(at("happy_holidays", "2026-12-02")).toEqual({ day: "2026-12-03", year: 2026 });
    expect(at("happy_holidays", "2026-12-31")).toEqual({ day: "2027-12-01", year: 2027 });
    expect(at("kwanzaa", "2026-12-30")).toEqual({ day: "2026-12-31", year: 2026 });
  });
  it("is drafted ten days ahead", () => {
    expect(dueForDraft("2026-12-12", "2026-12-02")).toBe(true);
    expect(dueForDraft("2026-12-13", "2026-12-02")).toBe(false);
    expect(dueForDraft("2026-12-01", "2026-12-02")).toBe(false);
  });
  it("starts with five broad holidays and keeps settings clean", () => {
    expect(DEFAULT_HOLIDAY_SETTINGS.holidays).toEqual(["happy_holidays", "new_year", "mothers_day", "july_4", "thanksgiving"]);
    const s = sanitizeHolidaySettings({ holidays: ["christmas", "nope"], time: "25:00", platforms: ["facebook", "myspace"], shape: "square" });
    expect(s.holidays).toEqual(["christmas"]);
    expect(s.time).toBe("09:00");
    expect(s.platforms).toEqual(["facebook"]);
    expect(s.shape).toBe("vertical");
  });
});
