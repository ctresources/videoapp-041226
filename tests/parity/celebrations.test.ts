import { describe, expect, it } from "vitest";
import { HOLIDAYS, MOVING, celebrationPost, celebrationScript, celebrationWords, holidayById, upcomingHolidays } from "@/lib/templates/celebrations";
import { layout } from "@/lib/templates/designs";

/** Celebrations (2026-12-01): dates, words and the drawn layout. */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const on = (id: string, y: number) => { const d = holidayById(id)!.on(y); return d ? iso(d.start) : null; };

describe("holiday dates", () => {
  it("knows the rule-based days", () => {
    expect(on("thanksgiving", 2026)).toBe("2026-11-26");
    expect(on("thanksgiving", 2027)).toBe("2027-11-25");
    expect(on("memorial_day", 2027)).toBe("2027-05-31");
    expect(on("mlk", 2027)).toBe("2027-01-18");
    expect(on("mothers_day", 2027)).toBe("2027-05-09");
    expect(on("fathers_day", 2027)).toBe("2027-06-20");
    expect(on("labor_day", 2027)).toBe("2027-09-06");
    expect(on("easter", 2027)).toBe("2027-03-28");
    expect(on("easter", 2028)).toBe("2028-04-16");
  });
  it("matches the Hebrew calendar and the published Lunar New Year dates", () => {
    const hebrew = new Intl.DateTimeFormat("en-u-ca-hebrew", { month: "long", day: "numeric" });
    const next = (y: number, m: number, d: number) => new Date(y, m - 1, d + 1);
    for (const y of Object.keys(MOVING.hanukkah).map(Number)) {
      // Each Jewish date is the evening before: the next day is the holiday's first day.
      const [hm, hd] = MOVING.hanukkah[y]; expect(hebrew.format(next(y, hm, hd))).toBe("25 Kislev");
      const [pm, pd] = MOVING.passover[y]; expect(hebrew.format(next(y, pm, pd))).toBe("15 Nisan");
      const [rm, rd] = MOVING.rosh[y]; expect(hebrew.format(next(y, rm, rd))).toBe("1 Tishri");
    }
    // The built-in Chinese calendar is a day off in 2027 and 2030; these are the published dates.
    expect(Object.values(MOVING.lunar).map(([m, d]) => `${m}/${d}`)).toEqual(["2/17", "2/6", "1/26", "2/13", "2/3", "1/23"]);
  });
  it("lists the next ones first", () => {
    const list = upcomingHolidays(new Date(2026, 11, 1));
    expect(list.map((u) => u.holiday.id).slice(0, 5)).toEqual(["happy_holidays", "hanukkah", "christmas", "kwanzaa", "new_year"]);
    expect(list.find((u) => u.holiday.id === "new_year")!.year).toBe(2027);
    expect(list).toHaveLength(HOLIDAYS.length);
  });
});

describe("words and scripts", () => {
  it("fills names and years", () => {
    expect(celebrationWords({ occ: "home", hol: "", first: "Maria", years: "3" }).title).toBe("3 Years Home, Maria");
    expect(celebrationWords({ occ: "birthday", hol: "", first: "", years: "" }).title).toBe("Happy Birthday");
    expect(celebrationWords({ occ: "holiday", hol: "new_year", first: "", years: "", year: 2027 }).line2).toBe("Here's to a wonderful 2027");
    expect(celebrationScript({ occ: "home", hol: "", first: "Dan", years: "1" })).toMatch(/^Hi Dan! Happy home anniversary! One year ago/);
  });
  it("keeps days of remembrance respectful", () => {
    for (const id of ["memorial_day", "veterans_day", "mlk"]) {
      const s = celebrationScript({ occ: "holiday", hol: id, first: "", years: "" }, 2);
      expect(s).not.toMatch(/happy|client/i);
    }
  });
  it("never puts a client's name in the tags", () => {
    const post = celebrationPost("Happy Birthday, Maria", "Happy birthday, Maria!", { occ: "birthday", agent: "Jane Smith" });
    expect(post.hashtags).toEqual(["#HappyBirthday"]);
  });
});

describe("layout", () => {
  it("draws every holiday in both shapes with the circle in a bottom corner", () => {
    for (const h of HOLIDAYS) for (const shape of ["vertical", "horizontal"] as const) for (const side of ["left", "right"]) {
      const w = celebrationWords({ occ: "holiday", hol: h.id, first: "", years: "" });
      const { svg, circle } = layout("celebration", shape, { ...w, occ: "holiday", hol: h.id, side, agent: "Jane Smith", phones: "(555) 010-2030" });
      expect(svg).not.toMatch(/NaN/);
      expect(circle.cy).toBeGreaterThan(shape === "vertical" ? 640 : 360);
      expect(side === "left" ? circle.cx < 640 : circle.cx > (shape === "vertical" ? 360 : 640)).toBe(true);
    }
  });
});
