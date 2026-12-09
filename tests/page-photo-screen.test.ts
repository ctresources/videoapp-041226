import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import sharp from "sharp";

const geminiJson = vi.fn();
vi.mock("@/lib/api/gemini", () => ({
  geminiKey: () => "test",
  countGemini: vi.fn(async () => 1),
  geminiJson: (...a: unknown[]) => geminiJson(...a),
}));

import { screenPagePhotos } from "@/lib/utils/photo-sort";

let png: Buffer;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).png().toBuffer();
  geminiJson.mockReset();
  globalThis.fetch = vi.fn(async (url: string | URL | Request) =>
    String(url).includes("broken")
      ? new Response("no", { status: 404 })
      : new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } }),
  ) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("screenPagePhotos", () => {
  it("keeps only pictures marked keep, and drops ones it couldn't look at", async () => {
    geminiJson.mockResolvedValue({ pictures: [
      { n: 1, keep: true },
      { n: 2, keep: false, why: "thumbnail" },
      { n: 3, keep: false, why: "person" },
    ] });
    const out = await screenPagePhotos(["https://x/a.jpg", "https://x/b.jpg", "https://x/broken.jpg", "https://x/c.jpg"]);
    expect(out?.urls).toEqual(["https://x/a.jpg"]);
    expect(out?.removed.map((r) => r.why)).toEqual(["thumbnail", "person"]);
  });

  it("drops a picture the reply leaves out", async () => {
    geminiJson.mockResolvedValue({ pictures: [{ n: 1, keep: true }] });
    const out = await screenPagePhotos(["https://x/a.jpg", "https://x/b.jpg"]);
    expect(out?.urls).toEqual(["https://x/a.jpg"]);
    expect(out?.removed).toHaveLength(1);
  });

  it("returns null when the check gives no answer, so the caller keeps its pictures", async () => {
    geminiJson.mockResolvedValue(null);
    expect(await screenPagePhotos(["https://x/a.jpg"])).toBeNull();
  });
});
