import { describe, expect, it } from "vitest";
import { spokenAddressWords as say } from "@/lib/utils/spoken-addresses";

describe("spokenAddressWords", () => {
  it("says street short forms in full", () => {
    expect(say("1006 Arbour Ln Quakertown PA")).toBe("1006 Arbour Lane Quakertown PA");
    expect(say("on Skippack Pike Rd. and Main St, near the Blvd.")).toBe("on Skippack Pike Road and Main Street, near the Boulevard.");
    expect(say("Whitpain Twp is growing.")).toBe("Whitpain Township is growing.");
  });

  it("keeps a street after its name, Saint and Doctor before a name", () => {
    expect(say("123 Main St Philadelphia")).toBe("123 Main Street Philadelphia");
    expect(say("5th St Blue Bell")).toBe("5th Street Blue Bell");
    expect(say("Homes in St. Davids sell fast.")).toBe("Homes in Saint Davids sell fast.");
    expect(say("St. Louis is far.")).toBe("Saint Louis is far.");
    expect(say("I spoke with Dr. Smith today.")).toBe("I spoke with Doctor Smith today.");
    expect(say("It sits on Valley Forge Dr.")).toBe("It sits on Valley Forge Drive.");
    expect(say("Views of Mt Airy.")).toBe("Views of Mount Airy.");
  });

  it("says square feet and directions", () => {
    expect(say("2,100 sq ft of living space")).toBe("2,100 square feet of living space");
    expect(say("2,100 sq. ft. home")).toBe("2,100 square feet home");
    expect(say("123 N Oak Ave")).toBe("123 North Oak Avenue");
  });

  it("leaves ordinary words alone", () => {
    const s = "Stuart stopped at the 1st stop. Dream homes, Plenty of space.";
    expect(say(s)).toBe(s);
  });
});
