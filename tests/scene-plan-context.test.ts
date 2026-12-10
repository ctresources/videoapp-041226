import { describe, it, expect, vi } from "vitest";

// The planner's prompt carries the agent's town and other agents' recent
// scenes (2026-12-10, the owner: AI scenes looked "the same for every user").
const seen: { system: string; user: string }[] = [];
vi.mock("@/lib/api/openai-chat", () => ({
  openaiChatJson: vi.fn(async (system: string, turns: { content: string }[]) => {
    seen.push({ system, user: turns[0].content });
    return { scenes: ["[wide/midday] Main Street in Harleysville, PA on a bright day.", "[close/morning] Keys on a counter.", "[detail/golden] A fieldstone colonial porch light."] };
  }),
}));
vi.mock("@/lib/api/perplexity-chat", () => ({ chatJson: vi.fn(async () => null) }));
vi.mock("@/lib/video/scene-context", () => ({
  sceneContext: vi.fn(async () => ({ town: "Harleysville, PA", avoid: ["[close/dusk] A phone on a tripod beside a ring light."] })),
}));

import { planScenesForBeats } from "@/lib/api/scene-clips";

describe("planScenesForBeats with a user", () => {
  it("names the agent's town and lists other agents' scenes to avoid", async () => {
    const plan = await planScenesForBeats(["Living here is great.", "Pick up the keys.", "Look at the porch."], { userId: "u1" });
    expect(plan).toHaveLength(3);
    const { system, user } = seen[0];
    expect(user).toContain("THE AGENT'S TOWN: Harleysville, PA");
    expect(user).toContain("other agents' recent videos");
    expect(user).toContain("A phone on a tripod beside a ring light.");
    // The time of year (2026-12-10).
    expect(user).toContain("TIME OF YEAR");
    expect(system).toContain("What may appear:");
    expect(system).toContain("No two scenes alike.");
    expect(system).not.toContain("that is chosen for you");
  });

  it("works without a user, as before", async () => {
    seen.length = 0;
    await planScenesForBeats(["One.", "Two.", "Three."]);
    expect(seen[0].user).not.toContain("THE AGENT'S TOWN");
  });
});
