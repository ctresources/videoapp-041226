import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/utils/store-video", () => ({ storeVideoDetailed: vi.fn() }));
vi.mock("@/lib/utils/store-options", () => ({ buildStoreOptions: vi.fn() }));

import { fixInstruction, narrationShareAt, sceneAtShare, secondsOf, srtCues } from "@/lib/video/scene-fix";

const SRT = `1
00:00:00,000 --> 00:00:04,000
one two three four

2
00:00:04,000 --> 00:00:08,000
five six seven eight

3
00:00:08,000 --> 00:00:12,000
nine ten eleven twelve
`;

describe("scene fix mapping", () => {
  it("reads times", () => {
    expect(secondsOf("01:25")).toBe(85);
    expect(secondsOf("1:05")).toBe(65);
    expect(secondsOf("soon")).toBeNull();
  });

  it("reads SRT cues", () => {
    const cues = srtCues(SRT);
    expect(cues).toHaveLength(3);
    expect(cues[1]).toEqual({ start: 4, end: 8, words: 4 });
  });

  it("counts words spoken before a moment, minus the opener", () => {
    expect(narrationShareAt(6, { srt: SRT })).toBeCloseTo(0.5);
    // A 4-second opener in front: 10 s on the video is 6 s into the narration.
    expect(narrationShareAt(10, { srt: SRT, openerSeconds: 4 })).toBeCloseTo(0.5);
    expect(narrationShareAt(99, { srt: SRT })).toBe(1);
  });

  it("falls back to time over length with no captions", () => {
    expect(narrationShareAt(30, { duration: 60 })).toBeCloseTo(0.5);
  });

  it("picks the scene speaking at that point", () => {
    const scenes = [{ words: 10 }, { words: 0 }, { words: 20 }, { words: 10 }];
    expect(sceneAtShare(scenes, 0)).toBe(0);
    expect(sceneAtShare(scenes, 0.2)).toBe(0);
    expect(sceneAtShare(scenes, 0.5)).toBe(2);
    expect(sceneAtShare(scenes, 0.9)).toBe(3);
    expect(sceneAtShare(scenes, 1)).toBe(3);
    expect(sceneAtShare([], 0.5)).toBe(-1);
  });

  it("asks for the presenter speaking and nothing in the circle", () => {
    const t = fixInstruction({ at: "01:25", what: "presenter lips not moving" });
    expect(t).toContain("presenter lips not moving");
    expect(t).toContain("lip-synced");
    expect(t).toContain("never a photo");
  });
});
