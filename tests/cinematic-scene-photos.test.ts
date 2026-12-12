import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/utils/photo-rooms", async (orig) => {
  const real = await orig<typeof import("@/lib/utils/photo-rooms")>();
  return {
    ...real,
    labelPhotoRooms: vi.fn(async (urls: string[]) => urls.map((u) => u.split("/").pop()!.replace(".jpg", ""))),
  };
});

import { matchScenePhotos } from "@/lib/video/cinematic-avatar";

const photos = ["https://x/exterior.jpg", "https://x/kitchen.jpg", "https://x/bedroom.jpg", "https://x/pool.jpg"];

describe("matchScenePhotos", () => {
  it("gives rooms their photos, opens on the front and keeps the sign-off made up", async () => {
    const lines = [
      "I'm excited to share my newest listing at $425,000.",
      "This home has two bedrooms and a two-car garage.",
      "The kitchen was just redone.",
      "I'd love to tell you more about it.",
      "I'm Carmella Thompson with eXp Realty. Call or message me for more info.",
    ];
    const out = await matchScenePhotos(lines, photos);
    expect(out.map((o) => o.photo)).toEqual([
      "https://x/exterior.jpg",
      "https://x/bedroom.jpg",
      "https://x/kitchen.jpg",
      "https://x/pool.jpg",
      null,
    ]);
    expect(out[2].place).toBe("Kitchen");
  });

  it("does nothing without photos", async () => {
    const out = await matchScenePhotos(["One line here."], []);
    expect(out).toEqual([{ photo: null, place: null }]);
  });
});
