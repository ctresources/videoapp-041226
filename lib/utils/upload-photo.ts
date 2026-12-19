import { createClient } from "@/lib/supabase/client";

export interface UploadedPhoto {
  url: string;
  name: string;
}

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_DIM = 1600; // longest edge after downscale — plenty for b-roll

/**
 * Re-encode an image to a downscaled JPEG in the browser (via canvas).
 *
 * Why: phone photos are often HEIC, which uploads fine but can't render as an
 * <img> thumbnail (so it looks like nothing happened) and HeyGen can't use it
 * as b-roll. Re-encoding guarantees a browser-renderable, HeyGen-compatible
 * JPEG, and shrinks large photos so uploads are fast. If the browser can't
 * decode the source (e.g. HEIC in Chrome), we throw a clear, specific error
 * instead of silently uploading an unusable file.
 */
function loadBlobImage(blob: Blob): Promise<{ img: HTMLImageElement; done: () => void }> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve({ img: im, done: () => URL.revokeObjectURL(url) });
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable")); };
    im.src = url;
  });
}

/**
 * An iPhone photo (HEIC) turned into a JPEG, in any browser (2026-12-10).
 *
 * Safari reads HEIC itself, and its file picker usually hands over a JPEG
 * anyway. Chrome does neither: Abby's photos uploaded from Safari on her Mac
 * and not one did from Chrome. The converter is a large file, so it is only
 * fetched when a photo the browser could not read needs it.
 */
async function heicToJpeg(file: File): Promise<Blob> {
  const { heicTo } = await import("heic-to/next");
  return heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
}

export async function toDownscaledJpeg(file: File, maxDim = MAX_DIM, quality = 0.85): Promise<Blob> {
  const unreadable = new Error(`Couldn't read "${file.name}". Try a JPEG or PNG copy of it.`);
  let loaded: { img: HTMLImageElement; done: () => void };
  try {
    loaded = await loadBlobImage(file);
  } catch {
    // Not readable here: most often an iPhone photo in a browser other than Safari.
    try {
      loaded = await loadBlobImage(await heicToJpeg(file));
    } catch {
      throw unreadable;
    }
  }
  const { img, done } = loaded;
  try {
    let { width, height } = img;
    if (Math.max(width, height) > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser blocked image processing — try a different browser.");
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) throw new Error("Image conversion failed — please try a different photo.");
    return blob;
  } finally {
    done();
  }
}

/**
 * A batch of photos, keeping every one that worked (2026-12-10).
 *
 * The pages used Promise.all, so one photo that would not upload threw away
 * the whole batch, the good ones included. The sign-in check and the trial
 * gate run once for the batch, not once per photo.
 */
export async function uploadVideoPhotos(files: File[]): Promise<{ uploaded: UploadedPhoto[]; failed: { name: string; reason: string }[] }> {
  const uid = await currentUserId();
  await assertPhotoUploadAllowed();
  const settled = await Promise.allSettled(files.map((f) => uploadVideoPhoto(f, uid)));
  const uploaded: UploadedPhoto[] = [];
  const failed: { name: string; reason: string }[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") uploaded.push(r.value);
    else failed.push({ name: files[i].name, reason: r.reason instanceof Error ? r.reason.message : "Upload failed" });
  });
  return { uploaded, failed };
}

/** What to tell someone after a batch: how many worked, and which did not. */
export function photoBatchMessage(uploaded: number, failed: { name: string; reason: string }[]): { ok?: string; error?: string } {
  const ok = uploaded ? `${uploaded} photo${uploaded > 1 ? "s" : ""} uploaded!` : undefined;
  if (!failed.length) return { ok };
  const error = failed.length === 1
    ? failed[0].reason
    : `${failed.length} photos didn't upload: ${failed.slice(0, 3).map((f) => f.name).join(", ")}${failed.length > 3 ? "…" : ""}. Try JPEG or PNG copies.`;
  return { ok, error };
}

/**
 * Upload a listing/video photo straight to Supabase Storage from the browser.
 *
 * Direct upload (not via a Vercel function) so it bypasses Vercel's ~4.5MB
 * request-body limit — the same approach as the music and avatar uploads.
 *
 * The assets bucket's RLS INSERT policy requires the first path segment to be
 * the user's id, so the path is always `${user.id}/video-photos/...`.
 */
/**
 * Checks the free-trial gate once, for a whole batch of photos.
 *
 * This upload never passes through our own API — it goes straight to Supabase
 * Storage — so the gate has to be checked explicitly rather than at a route
 * boundary. See app/api/video/photo-upload-gate. Called once per batch: it was
 * being called once per FILE, so picking ten photos fired ten identical
 * requests that could only ever give the same answer.
 */
export async function assertPhotoUploadAllowed(): Promise<void> {
  const gateRes = await fetch("/api/video/photo-upload-gate");
  if (!gateRes.ok) {
    const body = await gateRes.json().catch(() => null);
    throw new Error(body?.error || "Photo uploads aren't available right now.");
  }
}

/** The signed-in user's id, resolved once before a batch of uploads. */
export async function currentUserId(): Promise<string> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Please sign in again.");
  return user.id;
}

/**
 * @param userId resolved by the caller, before the uploads start.
 *
 * Not looked up in here, and that is the point. Supabase's auth client guards
 * the stored token with a Web Lock, and this function used to take that lock
 * on every call — so ten photos uploading at once contended for it and one
 * request stole it from another: `Lock "lock:sb-…-auth-token" was released
 * because another request stole it`. It surfaced on phones, where a slower
 * connection keeps all ten uploads in flight together and a token refresh is
 * likely to land in the middle of them.
 */
export async function uploadVideoPhoto(file: File, userId?: string): Promise<UploadedPhoto> {
  if (file.size > MAX_BYTES) {
    throw new Error(`"${file.name}" is over 25MB — please use a smaller image.`);
  }

  // Optional so the callers that upload one photo at a time keep working
  // unchanged — they never contended for the lock. Batch callers pass it and
  // take the auth lookup out of the parallel path entirely.
  const uid = userId ?? await currentUserId();
  if (!userId) await assertPhotoUploadAllowed();

  // Re-encode to a small JPEG (renderable + HeyGen-compatible + fast to upload).
  const jpeg = await toDownscaledJpeg(file);

  const supabase = createClient();
  const path = `${uid}/video-photos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;

  const { error } = await supabase.storage
    .from("assets")
    .upload(path, jpeg, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(error.message);

  const { data: { publicUrl } } = supabase.storage.from("assets").getPublicUrl(path);
  return { url: publicUrl, name: file.name };
}
