import { geminiImage, NANO_BANANA_3 } from "@/lib/api/gemini";

/**
 * Cuts the person out of a photo, returning a transparent PNG buffer, or null
 * when it could not be done, so callers fall back to the original photo.
 *
 * Nano Banana 3 since 2026-12-10: remove.bg retired its API (403 api_sunset)
 * and every thumbnail came out with a square photo on it. remove.bg is still
 * tried after it, in case a key that works is ever set again.
 */
export async function removeImageBackground(photoBuffer: Buffer): Promise<Buffer | null> {
  return (await nanoBananaCutout(photoBuffer)) ?? (await removeBg(photoBuffer));
}

const CUTOUT_PROMPT =
  "Remove the background from this photo and return only the person on a fully transparent background. " +
  "Keep the person pixel-identical: same face, hair, expression, clothing, skin tone, lighting and framing. " +
  "Do not redraw, retouch, beautify or change anything about the person. Clean hair edges.";

async function nanoBananaCutout(photo: Buffer): Promise<Buffer | null> {
  try {
    const sharp = (await import("sharp")).default;
    // Upright and at most 1536 px: smaller to send, and the model returns its own size anyway.
    const input = await sharp(photo).rotate()
      .resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
      .png().toBuffer();
    const out = await geminiImage({
      prompt: CUTOUT_PROMPT,
      images: [{ inlineData: { mimeType: "image/png", data: input.toString("base64") } }],
      model: NANO_BANANA_3,
      transparent: true,
      label: "cutout",
    });
    if (!out) return null;
    // Only a cut-out if part of it is actually see-through. An opaque picture
    // back is the square photo again, and the caller should know.
    const png = await sharp(out.buf).ensureAlpha().png().toBuffer();
    const { channels } = await sharp(png).stats();
    const alpha = channels[3];
    if (!alpha || alpha.min > 10) {
      console.warn("[remove-background] Nano Banana 3 returned no transparent area");
      return null;
    }
    return png;
  } catch (err) {
    console.warn("[remove-background] Nano Banana 3 error:", err instanceof Error ? err.message : err);
    return null;
  }
}

async function removeBg(photoBuffer: Buffer): Promise<Buffer | null> {
  const key = process.env.REMOVEBG_API_KEY;
  if (!key) return null;
  try {
    const form = new FormData();
    form.append("image_file", new Blob([new Uint8Array(photoBuffer)]), "photo.png");
    form.append("size", "auto");
    form.append("format", "png");
    const res = await fetch("https://api.remove.bg/v1.0/removebg", {
      method: "POST",
      headers: { "X-Api-Key": key },
      body: form,
    });
    if (!res.ok) {
      console.warn(`[remove-background] remove.bg failed (${res.status}):`, (await res.text()).slice(0, 200));
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.warn("[remove-background] remove.bg error:", err instanceof Error ? err.message : err);
    return null;
  }
}
