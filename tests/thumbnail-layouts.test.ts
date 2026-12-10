import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { drawLayout } from "@/lib/utils/thumbnail-render";
import { DEFAULT_THUMB_STYLE, THUMB_LAYOUTS, headlineNumber } from "@/lib/utils/thumbnail-style";

// The six thumbnail layouts (2026-12-10, the owner's mockup). Each draws its
// words and places the person inside the 1280×720 frame.
//
// With THUMB_SAMPLES=<folder> holding bg-*.png and orig.webp, also cuts the
// person out with Nano Banana 3 (live, needs .env.local) and writes a sample
// PNG per layout there, to look at.

const W = 1280;
const H = 720;

async function fakePerson(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 900, channels: 4, background: { r: 200, g: 120, b: 90, alpha: 1 } } }).png().toBuffer();
}

describe("thumbnail layouts", () => {
  it("finds the number for Big number", () => {
    expect(headlineNumber("6.2% WHAT IT MEANS")).toBe("6.2%");
    expect(headlineNumber("$450K HOMES NOW")).toBe("$450K");
    expect(headlineNumber("WORTH THE WAIT?")).toBeNull();
  });

  it.each(THUMB_LAYOUTS.map((l) => l.id))("%s draws inside the frame", async (layout) => {
    const out = await drawLayout({
      layout,
      headline: layout === "number" ? "6.2% WHAT IT MEANS" : "MORE HIKES COMING?",
      market: "BLUE BELL, PA",
      style: DEFAULT_THUMB_STYLE,
      brandColors: ["#0f3d4c"],
      person: await fakePerson(),
    });
    expect(out.svg).toContain("<path");
    expect(out.svg).not.toContain("NaN");
    if (layout === "nophoto") expect(out.person).toBeNull();
    else {
      expect(out.person).not.toBeNull();
      const m = await sharp(out.person!.input).metadata();
      expect(out.person!.left).toBeGreaterThanOrEqual(0);
      expect(out.person!.left + (m.width ?? 0)).toBeLessThanOrEqual(W);
      expect(out.person!.top + (m.height ?? 0)).toBe(H);
    }
  });

  const dir = process.env.THUMB_SAMPLES;
  it.skipIf(!dir)("renders samples with a real cut-out", async () => {
    for (const line of fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
      const i = line.indexOf("=");
      if (i > 0 && !line.startsWith("#")) process.env[line.slice(0, i)] ??= line.slice(i + 1).replace(/^"|"$/g, "");
    }
    const { removeImageBackground } = await import("@/lib/utils/remove-background");
    const cut = await removeImageBackground(fs.readFileSync(path.join(dir!, "orig.webp")));
    expect(cut).not.toBeNull();
    const person = await sharp(cut!).trim().png().toBuffer();
    fs.writeFileSync(path.join(dir!, "sample-cutout.png"), person);
    const bgs: Record<string, string> = { classic: "bg-day.png", mirror: "bg-dusk.png", panel: "bg-chart.png", bar: "bg-aerial.png", number: "bg-cozy.png", nophoto: "bg-detail.png" };
    const words: Record<string, string> = { classic: "MORE HIKES COMING?", mirror: "WORTH THE WAIT?", panel: "RATES JUST MOVED", bar: "BEST TOWN FOR FALL", number: "6.2% WHAT IT MEANS", nophoto: "KEYS IN 30 DAYS?" };
    for (const { id } of THUMB_LAYOUTS) {
      const base = await sharp(path.join(dir!, bgs[id])).resize(W, H, { fit: "cover" }).png().toBuffer();
      const d = await drawLayout({ layout: id, headline: words[id], market: "BLUE BELL, PA", style: DEFAULT_THUMB_STYLE, brandColors: ["#0f3d4c"], person });
      await sharp(base)
        .composite([{ input: Buffer.from(d.svg), left: 0, top: 0 }, ...(d.person ? [d.person] : [])])
        .jpeg({ quality: 80 })
        .toFile(path.join(dir!, `sample-${id}.jpg`));
    }
  }, 120_000);
});
