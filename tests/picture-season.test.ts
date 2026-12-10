import { describe, it, expect } from "vitest";
import { pictureSeason } from "@/lib/utils/picture-season";

// Made pictures follow the time of year and a nearby holiday (2026-12-10, the owner).
describe("pictureSeason", () => {
  it("December in Pennsylvania: winter with holiday decorations", () => {
    const s = pictureSeason("PA", new Date(2026, 11, 10));
    expect(s).toContain("Winter: bare trees");
    expect(s).toContain("No snow-covered");
    expect(s).toContain("wreath");
  });
  it("December in Florida: mild winter, still festive", () => {
    const s = pictureSeason("FL", new Date(2026, 11, 10));
    expect(s).toContain("no snow");
    expect(s).toContain("string lights");
  });
  it("late October: autumn and Halloween", () => {
    const s = pictureSeason("PA", new Date(2026, 9, 25));
    expect(s).toContain("Autumn");
    expect(s).toContain("pumpkins");
  });
  it("mid June: summer, no holiday yet", () => {
    const s = pictureSeason("PA", new Date(2026, 5, 15));
    expect(s).toContain("Summer");
    expect(s).not.toContain("HOLIDAY:");
  });
  it("July 1: Fourth of July touches", () => {
    expect(pictureSeason("OH", new Date(2026, 6, 1))).toContain("flags");
  });
});
