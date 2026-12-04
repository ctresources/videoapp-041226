import { describe, it, expect } from "vitest";
import { cleanCommunities, communityRule, languageRule, pickCommunity, writerRules } from "@/lib/api/writer-rules";
import { getLanguage, sttLanguage } from "@/lib/utils/languages";

describe("writer rules (Video Language + Community, 2026-12-04)", () => {
  it("adds nothing for English with no community", () => {
    expect(writerRules({ voiceNote: null, language: getLanguage("en"), communities: [] })).toBe("");
  });

  it("writes in the chosen language, keeping the format markers", () => {
    const r = languageRule(getLanguage("sw"));
    expect(r).toContain("Swahili as spoken in Kenya");
    expect(r).toContain('"H2: "');
  });

  it("uses the first saved community unless Create picked one or none", () => {
    const ctx = { voiceNote: null, language: getLanguage("en"), communities: ["Kenyan", "Haitian"] };
    expect(pickCommunity(ctx)).toBe("Kenyan");
    expect(pickCommunity(ctx, "Haitian")).toBe("Haitian");
    expect(pickCommunity(ctx, "")).toBe("");
    expect(pickCommunity(ctx, "none")).toBe("");
  });

  it("keeps fair housing in the community rule", () => {
    const r = communityRule("Kenyan");
    expect(r).toContain("Kenyan community");
    expect(r).toMatch(/steering is not/);
    expect(r).toMatch(/never describe any neighborhood/i);
  });

  it("cleans saved communities", () => {
    expect(cleanCommunities([" Kenyan ", "kenyan", "", 5, "A", "B", "C", "D", "E"])).toEqual(["Kenyan", "A", "B", "C", "D"]);
  });

  it("hears captions in the right language", () => {
    expect(sttLanguage("es-MX")).toBe("es");
    expect(sttLanguage("zh-HK")).toBe("yue");
    expect(sttLanguage("sw")).toBe("sw");
    expect(sttLanguage(null)).toBe("en");
  });
});
