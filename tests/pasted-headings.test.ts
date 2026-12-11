import { describe, expect, it } from "vitest";
import { dropDuplicateHook, joinHookAndScript, splitLeadingHeadings, titleFromHeading } from "@/lib/utils/script-assembly";

const BODY =
  "Hi there! I hope you're having a wonderful Holiday Season. One of my favorite things about the holiday season is driving around with my family, listening to Christmas music, and enjoying all the beautiful holiday lights.";

describe("pasted script headings", () => {
  it("takes a document's heading lines off the top", () => {
    const { headings, body } = splitLeadingHeadings(
      `Holiday Lights in Montgomery County\nVIDEO SCRIPT | ABBY VELLUCCI\n\n${BODY}`,
    );
    expect(headings).toEqual(["Holiday Lights in Montgomery County", "VIDEO SCRIPT | ABBY VELLUCCI"]);
    expect(body.startsWith("Hi there!")).toBe(true);
    expect(titleFromHeading(headings[0])).toBe("Holiday Lights in Montgomery County");
    expect(titleFromHeading("VIDEO SCRIPT | ABBY VELLUCCI")).toBe("");
  });

  it("leaves a plain opening line alone", () => {
    for (const first of ["Hey everyone", "Hi there!", "So here's the thing about Blue Bell right now"]) {
      const { headings, body } = splitLeadingHeadings(`${first}\n${BODY}`);
      expect(headings).toEqual([]);
      expect(body.startsWith(first)).toBe(true);
    }
  });

  it("keeps a heading when nothing much follows it", () => {
    expect(splitLeadingHeadings("Holiday Lights\nShort one.").headings).toEqual([]);
  });
});

describe("opening said once", () => {
  it("drops the script's first sentence when the hook ends with it", () => {
    const hook = "Holiday Lights in Montgomery County VIDEO SCRIPT | ABBY VELLUCCI Hi there!";
    expect(dropDuplicateHook(hook, BODY).startsWith("I hope you're")).toBe(true);
    const joined = joinHookAndScript(hook, BODY);
    expect(joined.match(/Hi there!/g)?.length).toBe(1);
  });

  it("keeps a first sentence that only shares a word", () => {
    expect(dropDuplicateHook("Prices are up. Hello", "Hello there. Rest of it.")).toBe("Hello there. Rest of it.");
  });
});
