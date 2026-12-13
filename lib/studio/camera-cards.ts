/**
 * Cards and charts on a camera take (2026-12-13, the owner's ask: "build for
 * camera too").
 *
 * A camera take is put together in the browser and saved as it is, so it
 * never meets the store step that adds cards to a made video. This is that
 * step for a take: after the save has replied, the take is transcribed for
 * the timing (the same captions My Content serves, kept on the video), the
 * idea's card is laid over it by the same code as a made video
 * (lib/studio/cards.ts), and the video is pointed at the new file. The
 * original stays where it was. Anything that fails leaves the take as saved.
 *
 * Server only.
 */
import { promises as fs } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import { transcribeToSrt } from "@/lib/utils/srt";
import { captionLanguageFor } from "@/lib/api/writer-rules";
import { probeVideoSize } from "@/lib/utils/fit-frame";
import { addStudioCards, cardOfIdea } from "@/lib/studio/cards";

type Admin = ReturnType<typeof createAdminClient>;

/** Past this the take is too long to re-encode inside the save's time. */
const MAX_BYTES = 150 * 1024 * 1024;
const MAX_SECONDS = 240;

export async function addCameraCards(
  admin: Admin,
  videoId: string,
  fileUrl: string,
  storagePath: string,
  backdrop: boolean,
): Promise<void> {
  const tag = `[camera-cards] ${videoId}`;
  try {
    const { data } = await admin.from("generated_videos").select("user_id, metadata").eq("id", videoId).maybeSingle();
    const row = data as { user_id: string; metadata: Record<string, unknown> | null } | null;
    const meta = row?.metadata ?? {};
    if (!row || !cardOfIdea(meta.studio_idea as string | undefined)) return;

    const res = await fetch(fileUrl);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      console.warn(`${tag}: ${Math.round(buf.length / 1048576)} MB is too large for cards; left as recorded`);
      return;
    }

    const dir = join(tmpdir(), `camcards-${randomUUID()}`);
    await fs.mkdir(dir, { recursive: true });
    let dim: { width: number; height: number; seconds: number };
    try {
      const p = join(dir, "take");
      await fs.writeFile(p, buf);
      dim = await probeVideoSize(p);
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    if (!dim.width || !dim.height) throw new Error("no picture size");
    if (dim.seconds > MAX_SECONDS) {
      console.warn(`${tag}: ${Math.round(dim.seconds)} s is too long for cards; left as recorded`);
      return;
    }

    // The captions are kept, so My Content's caption file doesn't transcribe it again.
    let srt = typeof meta.srt === "string" && meta.srt ? meta.srt : null;
    if (!srt) {
      srt = await transcribeToSrt(buf, res.headers.get("content-type") || "video/mp4", await captionLanguageFor(admin, row.user_id));
      if (srt) await mergeMeta(admin, videoId, { srt });
    }
    if (!srt) return;

    const carded = await addStudioCards(admin, videoId, buf, srt, { width: dim.width, height: dim.height }, backdrop, true);
    if (!carded) return;

    const outPath = `${storagePath.replace(/\.[a-z0-9]+$/i, "")}-cards.mp4`;
    const { error } = await admin.storage.from("assets").upload(outPath, carded.buf, { contentType: "video/mp4", upsert: true });
    if (error) throw new Error(`upload: ${error.message}`);
    const { data: { publicUrl } } = admin.storage.from("assets").getPublicUrl(outPath);
    await admin.from("generated_videos").update({ video_url: `${publicUrl}?v=${Date.now()}` }).eq("id", videoId);
    await mergeMeta(admin, videoId, { studio_cards: { kind: carded.kind, states: carded.cards }, recorded_url: fileUrl });
  } catch (err) {
    console.error(`${tag}: cards skipped:`, err instanceof Error ? err.message : err);
  }
}

/** Read just before writing, so take tips written meanwhile are kept. */
async function mergeMeta(admin: Admin, videoId: string, patch: Record<string, unknown>): Promise<void> {
  const { data } = await admin.from("generated_videos").select("metadata").eq("id", videoId).maybeSingle();
  const meta = ((data as { metadata: Record<string, unknown> | null } | null)?.metadata) ?? {};
  await admin.from("generated_videos").update({ metadata: { ...meta, ...patch } }).eq("id", videoId);
}
