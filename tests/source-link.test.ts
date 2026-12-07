import { describe, it, expect } from "vitest";
import {
  OTHER_SITE_LINE,
  OWN_SITE_LINE,
  hostOf,
  sourceLinkFrom,
  withSourceLine,
  withSourceLinkDescription,
} from "@/lib/utils/source-link";
import { resolveSourceLink } from "@/lib/api/source-link";

const own = { url: "https://www.janesmith.com/blog/spring", own: true };
const other = { url: "https://news.example.org/story", own: false };

describe("source link line (2026-12-07)", () => {
  it("ends a script whose closing is added later", () => {
    expect(withSourceLine("Prices are up. Inventory is down.", own)).toBe(
      `Prices are up. Inventory is down.\n\n${OWN_SITE_LINE}`,
    );
  });

  it("goes just before the closing paragraph", () => {
    const s = withSourceLine("Body one.\n\nBody two.\n\nGive me a call today.", other, { beforeClosing: true });
    expect(s).toBe(`Body one.\n\nBody two.\n\n${OTHER_SITE_LINE}\n\nGive me a call today.`);
  });

  it("goes before the last sentence in a one-paragraph script", () => {
    const s = withSourceLine("Body one. Body two. Give me a call today!", own, { beforeClosing: true });
    expect(s).toBe(`Body one. Body two. ${OWN_SITE_LINE} Give me a call today!`);
  });

  it("is never added twice", () => {
    const s = `Body.\n\n${OWN_SITE_LINE}\n\nCall me.`;
    expect(withSourceLine(s, own, { beforeClosing: true })).toBe(s);
  });

  it("leaves the script alone with no link", () => {
    expect(withSourceLine("Body.", null)).toBe("Body.");
  });
});

describe("source link description", () => {
  it("puts the link first, worded by site", () => {
    expect(withSourceLinkDescription("About spring.", own)).toBe(`Read the full article: ${own.url}\n\nAbout spring.`);
    expect(withSourceLinkDescription("", other)).toBe(`Full article: ${other.url}`);
  });

  it("does not repeat a link already there", () => {
    const d = `See ${own.url} for more.`;
    expect(withSourceLinkDescription(d, own)).toBe(d);
  });

  it("reads the link saved on a project", () => {
    expect(sourceLinkFrom({ source_url: own.url, source_own: true })).toEqual(own);
    expect(sourceLinkFrom({ source_url: "not a link" })).toBeNull();
    expect(sourceLinkFrom(null)).toBeNull();
  });

  it("compares hosts without www", () => {
    expect(hostOf("https://WWW.JaneSmith.com/x")).toBe("janesmith.com");
    expect(hostOf("janesmith.com")).toBe("janesmith.com");
    expect(hostOf("")).toBe("");
  });
});

describe("resolveSourceLink", () => {
  const admin = (website: string | null, halo: string[]) => ({
    from: (table: string) => {
      const result = table === "profiles"
        ? { data: { website } }
        : { data: halo.map((url) => ({ url })) };
      const q = {
        select: () => q,
        eq: () => (table === "profiles" ? q : Promise.resolve(result)),
        maybeSingle: () => Promise.resolve(result),
      };
      return q;
    },
  });

  it("knows the agent's own website", async () => {
    expect(await resolveSourceLink(admin("janesmith.com", []), "u", own.url)).toEqual(own);
  });

  it("knows a Halo site", async () => {
    const url = "https://ambler-homes.halo.site/post";
    expect(await resolveSourceLink(admin(null, ["https://ambler-homes.halo.site"]), "u", url)).toEqual({ url, own: true });
  });

  it("treats anything else as another site", async () => {
    expect(await resolveSourceLink(admin("janesmith.com", []), "u", other.url)).toEqual(other);
  });

  it("ignores what isn't a web address", async () => {
    expect(await resolveSourceLink(admin("janesmith.com", []), "u", "email:123")).toBeNull();
    expect(await resolveSourceLink(admin("janesmith.com", []), "u", undefined)).toBeNull();
  });
});
