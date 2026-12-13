import { openaiChatJson } from "@/lib/api/openai-chat";
import { DEFAULT_LOOK, sanitizeLook, type VideoLook } from "@/lib/video/video-look";

/**
 * "Describe the style" (2026-12-12): the agent's own words turned into a
 * look the makers can follow, and a plain sentence for anything they asked
 * for that can't be made, with the closest thing that can.
 */
export async function lookFromWords(
  words: string,
  base: VideoLook = DEFAULT_LOOK,
): Promise<{ look: VideoLook; cannot: string | null } | null> {
  const text = words.trim().slice(0, 500);
  if (!text) return null;
  const out = await openaiChatJson(
    `You turn a real estate agent's description of a video style into settings for a short social video maker.

What the maker CAN do:
- footage: "photos" (the agent's own photos), "video" (realistic generated scenes, one per sentence), "animated" (the same scenes drawn in an animated-film, illustrated look; no characters acting or talking)
- camera: "zoom" (slow zoom in and out), "pan" (slow pan across), "punch" (quick punch-in zoom on each photo), "crash" (fast, deep crash zoom into each photo), "moving" (moving shots made from photos), "still" (no movement)
- cuts: "fast" (a new shot every ~3 seconds), "medium" (every ~5), "slow" (every ~8 or more)
- between: "fade" (soft dissolve), "cut" (straight cut) or "glitch" (a quick colour-split glitch on each cut)
- colour: "warm", "bright", "moody", or "none"
- effect (photos only): "none", "blur" (each photo sharpens out of a blur), "price" (the price revealed big near the end), "sold" (a SOLD stamp lands on the first photo)

What it CANNOT do: 3D or drone fly-throughs, character animation or cartoon people talking, green screen, split screens, text animation effects other than the price reveal and SOLD stamp, copying a specific film, brand or person, slow motion of real footage it doesn't have.

Start from these current settings and change only what the words ask for:
${JSON.stringify(base)}

Return ONLY JSON:
{"footage": ..., "camera": ..., "cuts": ..., "between": ..., "colour": ..., "effect": ...,
 "cannot": null, or one short sentence under 22 words: what they asked for that can't be made, then "Closest:" and the nearest thing above}`,
    [{ role: "user", content: text }],
    { maxTokens: 300, label: "video-look-words", timeoutMs: 30_000 },
  );
  if (!out) return null;
  const cannot = typeof out.cannot === "string" && out.cannot.trim() ? out.cannot.trim().slice(0, 200) : null;
  return { look: sanitizeLook(out, base), cannot };
}
