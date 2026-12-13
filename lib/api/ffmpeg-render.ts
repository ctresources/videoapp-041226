/**
 * FFmpeg video rendering engine.
 * Replaces Creatomate — assembles stock b-roll, voiceover, captions, logo, PiP
 * into a final MP4 using FFmpeg with fluent-ffmpeg.
 *
 * Zero monthly cost. Runs server-side.
 */

import ffmpeg from "fluent-ffmpeg";
import ffmpegPath from "@ffmpeg-installer/ffmpeg";
import { promises as fs } from "fs";
import { join, dirname } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { generateASS, type WordTimestamp } from "./whisper";
import { ffmpegFitFilter, fitImageBuffer, probeVideoSize } from "@/lib/utils/fit-frame";
import type { RenderLook } from "@/lib/video/video-look";

// Point fluent-ffmpeg to the installed binary
ffmpeg.setFfmpegPath(ffmpegPath.path);

/** Each downloaded clip's size, by its temp path (2026-10-24, fit-frame.ts). */
const CLIP_SIZES = new Map<string, { width: number; height: number }>();

// ─── Types ────────────────────────────────────────────────────────────────────

export type VideoType = "blog_long" | "youtube_16x9" | "reel_9x16" | "short_1x1";

export interface RenderParams {
  title: string;
  audioUrl: string;                // Supabase public URL to voiceover MP3
  stockVideoUrls: string[];       // Pixabay MP4 URLs
  wordTimestamps: WordTimestamp[];
  logoUrl?: string;
  avatarUrl?: string;              // static headshot image (fallback)
  avatarVideoUrl?: string;         // HeyGen talking avatar MP4 (preferred)
  agentName?: string;
  primaryColor?: string;           // hex like "#3B82F6"
  captionColor?: string;           // hex like "#FFFFFF"
  captionHighlightColor?: string;  // hex like "#FACC15"
}

interface FormatConfig {
  width: number;
  height: number;
  titleFontSize: number;
  captionFontSize: number;
  captionYPercent: number;        // 0–1 from top
  logoSize: number;
  avatarSize: number;
  avatarX: number;                // pixels from left
  avatarY: number;                // pixels from top
  nameY: number;
  sceneDuration: number;          // seconds per b-roll clip
}

const FORMAT_CONFIGS: Record<VideoType, FormatConfig> = {
  blog_long: {
    width: 1920, height: 1080,
    titleFontSize: 64, captionFontSize: 42,
    captionYPercent: 0.88,
    logoSize: 130, avatarSize: 150,
    avatarX: 1690, avatarY: 885,
    nameY: 960, sceneDuration: 8,
  },
  youtube_16x9: {
    width: 1920, height: 1080,
    titleFontSize: 72, captionFontSize: 40,
    captionYPercent: 0.88,
    logoSize: 130, avatarSize: 150,
    avatarX: 1690, avatarY: 885,
    nameY: 960, sceneDuration: 8,
  },
  reel_9x16: {
    width: 1080, height: 1920,
    titleFontSize: 68, captionFontSize: 52,
    captionYPercent: 0.72,
    logoSize: 100, avatarSize: 200,
    avatarX: 540, avatarY: 1056,
    nameY: 1180, sceneDuration: 6,
  },
  short_1x1: {
    width: 1080, height: 1080,
    titleFontSize: 58, captionFontSize: 44,
    captionYPercent: 0.80,
    logoSize: 110, avatarSize: 160,
    avatarX: 950, avatarY: 885,
    nameY: 970, sceneDuration: 7,
  },
};

// ─── Utility functions ────────────────────────────────────────────────────────

async function downloadFile(url: string, dest: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(dest, buffer);
    return true;
  } catch (err) {
    console.warn(`[ffmpeg-render] Download failed (${url}): ${err}`);
    return false;
  }
}

/**
 * How long the audio is, without ffprobe.
 *
 * @ffmpeg-installer ships one binary — ffmpeg — and nothing in this project
 * installs ffprobe, so `ffmpeg.ffprobe()` fails with "Cannot find ffprobe" on
 * the first call. Every render here begins by measuring its audio, so that
 * alone was enough to stop this module ever producing a video, quite apart
 * from the missing xfade filter.
 *
 * FFmpeg reports the duration itself when asked to open a file with no output.
 * It exits non-zero doing so, which is expected rather than a failure — the
 * line we want is on stderr either way.
 */
async function probeAudioDuration(filePath: string): Promise<number> {
  const stderr = await new Promise<string>((resolve) => {
    let buf = "";
    ffmpeg(filePath)
      .on("stderr", (line: string) => { buf += line + "\n"; })
      .on("error", () => resolve(buf))
      .on("end", () => resolve(buf))
      // No output file: FFmpeg prints what it found and stops.
      .addOption("-f", "null")
      .save(process.platform === "win32" ? "NUL" : "/dev/null");
  });

  const m = stderr.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (m) {
    const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (Number.isFinite(seconds) && seconds > 0) return seconds;
  }

  // Better a usable default than a failed render: the caller's own -t bounds
  // the output, so an over-long guess costs a trim rather than a broken video.
  console.warn("[ffmpeg-render] Could not read audio duration; assuming 60s.");
  return 60;
}

/**
 * Break a title into lines that actually fit the frame, and pick a size for it.
 *
 * drawtext does not wrap. It draws one line at whatever size it is given, and
 * centring an over-long line with x=(w-text_w)/2 pushes the ends off BOTH
 * edges — a 43-character address at 68px is about 1,700px wide on a 1,080px
 * reel, so the viewer sees the middle third of it.
 *
 * Width is estimated rather than measured: FFmpeg will not tell us how wide a
 * string renders without rendering it. Montserrat's average advance is close
 * enough to 0.56em for this, and the 0.86 frame margin absorbs the error.
 */
function fitTitleLines(
  title: string,
  frameWidth: number,
  startSize: number,
  maxLines = 3,
): { lines: string[]; size: number } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const maxWidth = frameWidth * 0.86;
  const MIN_SIZE = Math.round(startSize * 0.5);

  for (let size = startSize; size >= MIN_SIZE; size -= 2) {
    const maxChars = Math.max(8, Math.floor(maxWidth / (size * 0.56)));
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (candidate.length <= maxChars) { line = candidate; continue; }
      if (line) lines.push(line);
      line = word;
    }
    if (line) lines.push(line);
    // A single word longer than the line is the one case shrinking cannot fix;
    // it is accepted at the smallest size rather than looped over forever.
    if (lines.length <= maxLines && lines.every((l) => l.length <= maxChars)) {
      return { lines, size };
    }
  }

  // Nothing fitted even at the smallest size, which means one unbroken word
  // longer than the line. Hard-split it rather than returning a line that will
  // run off the frame — the case this whole function exists to prevent.
  const maxChars = Math.max(8, Math.floor(maxWidth / (MIN_SIZE * 0.56)));
  const flat = words.join(" ");
  const hardLines: string[] = [];
  for (let i = 0; i < flat.length && hardLines.length < maxLines; i += maxChars) {
    hardLines.push(flat.slice(i, i + maxChars).trim());
  }
  return { lines: hardLines.length ? hardLines : [title], size: MIN_SIZE };
}

/** Escape text for FFmpeg drawtext filter (colons, backslashes, single quotes). */
export function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, "\\\\\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\u2019")   // replace smart apostrophe — avoids shell quoting issues
    .replace(/\n/g, " ");
}

/** Convert a filesystem path to FFmpeg-compatible forward-slash path.
 *  On Windows: C:\foo\bar → C\:/foo/bar  (colon in drive letter must be escaped)
 */
function toFFmpegPath(p: string): string {
  // Normalize to forward slashes
  let fwd = p.replace(/\\/g, "/");
  // Escape the drive-letter colon on Windows (e.g. C: → C\:)
  fwd = fwd.replace(/^([A-Za-z]):\//, "$1\\:/");
  return fwd;
}

// Cache of which font files actually exist (checked once per process)
const _fontExists: Record<string, boolean> = {};

/** Get FFmpeg fontfile attribute — returns empty string if file is missing. */
/**
 * The `fontfile=` fragment for drawtext, or null when the font did not ship.
 *
 * Null rather than an empty string, and the difference is the whole bug: with
 * no fontfile, drawtext falls back to the font family "Sans" and asks
 * fontconfig to resolve it. A serverless container has no fonts and no
 * fontconfig — "Cannot load default config file", "Cannot find a valid font
 * for the family Sans" — so the filter fails to initialise and takes the
 * entire render with it. An empty string was never a fallback here; it was a
 * guaranteed crash wearing the shape of one. Callers must now skip the text
 * rather than draw it in a font that cannot exist.
 */
async function fontAttr(weight: string): Promise<string | null> {
  const key = weight;
  if (_fontExists[key] === undefined) {
    const p = join(process.cwd(), "public", "fonts", `Montserrat-${weight}.ttf`);
    try {
      await fs.access(p);
      _fontExists[key] = true;
    } catch {
      _fontExists[key] = false;
      console.warn(`[ffmpeg-render] Font not found: Montserrat-${weight}.ttf — using default font`);
    }
  }
  if (!_fontExists[key]) return null;
  const p = join(process.cwd(), "public", "fonts", `Montserrat-${weight}.ttf`);
  return `fontfile='${toFFmpegPath(p)}':`;
}

/**
 * Copy a font into the render's own temp directory and point FFmpeg at that.
 *
 * Because handing FFmpeg the path under the deployment root does not work, and
 * the logs are emphatic about it: Node's fs.access resolves
 * /var/task/public/fonts/Montserrat-ExtraBold.ttf happily, drawtext is handed
 * the identical string, and FFmpeg comes back with ENOENT. Whatever the
 * deployment does to that directory — an overlay, a lazily materialised
 * asset — a separate process spawned from ours cannot open what we can read.
 *
 * /tmp has no such argument about it. Photos, audio and the output all already
 * live there, so a font copied alongside them is a path both processes agree
 * exists. Reading it through Node is also the honest test of availability: an
 * access check that passes and a read that fails is exactly the trap above.
 *
 * Null when the font genuinely is not there, and the caller then draws no
 * text — see fontAttr for why an empty fontfile is worse than no text at all.
 */
/**
 * Is this actually a font, or something that merely ends in .ttf?
 *
 * Not a paranoid check — it is the bug. Three of the four Montserrat files in
 * this repo are HTML pages saved with a .ttf extension: 302 KB beginning
 * "\n\n\n\n<!DOCTYPE html>" rather than the four bytes every TrueType file
 * starts with. Someone saved a download page instead of the download.
 *
 * FreeType rejects them, drawtext falls back to asking fontconfig for the
 * family "Sans", and a serverless container has no fontconfig and no fonts —
 * so the filter fails to initialise and the whole render dies. A developer
 * machine hides this completely: it has system fonts, the fallback succeeds,
 * and the render passes locally while failing in production every time.
 */
function looksLikeFont(bytes: Buffer): boolean {
  if (bytes.length < 4) return false;
  const magic = bytes.subarray(0, 4).toString("hex");
  return (
    magic === "00010000" || // TrueType
    magic === "74727565" || // 'true'
    magic === "74746366" || // 'ttcf' — TrueType Collection
    magic === "4f54544f"    // 'OTTO' — OpenType/CFF
  );
}

/**
 * Copy a usable font into the render's own temp directory, and point FFmpeg
 * there.
 *
 * Two problems, one function. FFmpeg cannot open files under the deployment
 * root that Node reads happily — fs.access resolves
 * /var/task/public/fonts/..., the spawned process gets ENOENT — so the bytes
 * are staged into /tmp beside the photos and audio, which both processes agree
 * exists. And the file is checked for being a font at all before it is used.
 *
 * The weight is a preference rather than a requirement. A title set in
 * Montserrat Variable instead of Montserrat ExtraBold is a slightly lighter
 * title; a title in a font that will not load is no video.
 */
export async function stageFont(weight: string, dir: string): Promise<string | null> {
  const candidates = [
    join(process.cwd(), "public", "fonts", `Montserrat-${weight}.ttf`),
    join(process.cwd(), "public", "fonts", "Montserrat-Variable.ttf"),
    join(process.cwd(), "fonts", "ArchivoBlack-Regular.ttf"),
    join(process.cwd(), "fonts", "Anton-Regular.ttf"),
  ];

  for (const src of candidates) {
    try {
      const bytes = await fs.readFile(src);
      if (!looksLikeFont(bytes)) {
        console.warn(`[ffmpeg-render] ${src} is not a font file — skipping it.`);
        continue;
      }
      const dest = join(dir, `font-${weight}.ttf`);
      await fs.writeFile(dest, bytes);
      return `fontfile='${toFFmpegPath(dest)}':`;
    } catch {
      // Missing is ordinary — try the next one.
    }
  }

  console.warn(`[ffmpeg-render] No usable font for ${weight} — that text will be skipped.`);
  return null;
}

/** The folder, beside a reel's captions file, holding the captions' font. */
const CAPTION_FONTS_DIR = "capfonts";

// ─── Main render function ─────────────────────────────────────────────────────

/**
 * Render a video using FFmpeg. Downloads all assets, composes them, and returns
 * the final MP4 as a Buffer.
 */
export async function renderVideo(
  params: RenderParams,
  videoType: VideoType,
): Promise<Buffer> {
  const cfg = FORMAT_CONFIGS[videoType];
  // Use OS temp dir — works on both Linux (/tmp) and Windows
  const renderTmpDir = join(tmpdir(), `render-${randomUUID()}`);
  await fs.mkdir(renderTmpDir, { recursive: true });

  console.log(`[ffmpeg-render] Temp dir: ${renderTmpDir}`);
  console.log(`[ffmpeg-render] FFmpeg binary: ${ffmpegPath.path}`);

  try {
    // ── 1. Download assets ───────────────────────────────────────────────────
    const audioPath = join(renderTmpDir, "voiceover.mp3");
    const outputPath = join(renderTmpDir, "output.mp4");

    // Audio is required
    const audioOk = await downloadFile(params.audioUrl, audioPath);
    if (!audioOk) throw new Error("Failed to download voiceover audio");

    // Stock video clips (non-fatal individually)
    const clipPaths: string[] = [];
    for (let i = 0; i < params.stockVideoUrls.length; i++) {
      const p = join(renderTmpDir, `clip${i}.mp4`);
      const ok = await downloadFile(params.stockVideoUrls[i], p);
      if (ok) {
        clipPaths.push(p);
        // Its shape, so one of the other orientation is fitted whole over a
        // blurred copy rather than cropped (2026-10-24). Read in buildAndRun.
        CLIP_SIZES.set(p, await probeVideoSize(p).catch(() => ({ width: 0, height: 0 })));
      }
    }

    // Logo (non-fatal)
    let logoPath: string | null = null;
    if (params.logoUrl) {
      const lp = join(renderTmpDir, "logo.png");
      const ok = await downloadFile(params.logoUrl, lp);
      if (ok) logoPath = lp;
    }

    // Avatar — prefer talking video, fall back to static photo
    let avatarVideoPath: string | null = null;
    let avatarImagePath: string | null = null;
    if (params.avatarVideoUrl) {
      const ap = join(renderTmpDir, "avatar_talking.mp4");
      const ok = await downloadFile(params.avatarVideoUrl, ap);
      if (ok) avatarVideoPath = ap;
    }
    if (!avatarVideoPath && params.avatarUrl) {
      const ap = join(renderTmpDir, "avatar.jpg");
      const ok = await downloadFile(params.avatarUrl, ap);
      if (ok) avatarImagePath = ap;
    }

    console.log(`[ffmpeg-render] Assets ready — clips:${clipPaths.length} logo:${!!logoPath} avatarVideo:${!!avatarVideoPath} avatarImage:${!!avatarImagePath}`);

    // ── 2. Probe audio duration ─────────────────────────────────────────────
    const audioDuration = await probeAudioDuration(audioPath);
    console.log(`[ffmpeg-render] Audio duration: ${audioDuration.toFixed(1)}s`);

    // ── 3. Generate ASS subtitle file ───────────────────────────────────────
    const assPath = join(renderTmpDir, "captions.ass");
    const assContent = generateASS(params.wordTimestamps, {
      width: cfg.width,
      height: cfg.height,
      fontSize: cfg.captionFontSize,
      fontColor: (params.captionColor || "#FFFFFF").replace("#", ""),
      highlightColor: (params.captionHighlightColor || "#FACC15").replace("#", ""),
      yPosition: Math.round(cfg.height * cfg.captionYPercent),
    });
    await fs.writeFile(assPath, assContent, "utf8");

    // ── 4. Build + run FFmpeg ───────────────────────────────────────────────
    // Try with ASS subtitles first; if the binary lacks libass, retry without.
    try {
      await buildAndRun(
        renderTmpDir, outputPath, audioPath, clipPaths, assPath,
        logoPath, avatarVideoPath, avatarImagePath, params, cfg, audioDuration, videoType,
        true,
      );
    } catch (renderErr) {
      const msg = renderErr instanceof Error ? renderErr.message : String(renderErr);
      if (msg.toLowerCase().includes("ass") || msg.toLowerCase().includes("subtitle") || msg.toLowerCase().includes("libass")) {
        console.warn("[ffmpeg-render] ASS captions failed (libass not available?), retrying without captions...");
        await buildAndRun(
          renderTmpDir, outputPath, audioPath, clipPaths, assPath,
          logoPath, avatarVideoPath, avatarImagePath, params, cfg, audioDuration, videoType,
          false,
        );
      } else {
        throw renderErr;
      }
    }

    // ── 5. Read output ──────────────────────────────────────────────────────
    const result = await fs.readFile(outputPath);
    console.log(`[ffmpeg-render] Output: ${(result.length / 1024 / 1024).toFixed(1)} MB`);
    return result;

  } finally {
    await fs.rm(renderTmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ─── FFmpeg command builder ───────────────────────────────────────────────────

async function buildAndRun(
  tmpDir: string,
  outputPath: string,
  audioPath: string,
  clipPaths: string[],
  assPath: string,
  logoPath: string | null,
  avatarVideoPath: string | null,
  avatarImagePath: string | null,
  params: RenderParams,
  cfg: FormatConfig,
  audioDuration: number,
  videoType: VideoType,
  withCaptions = true,
): Promise<void> {
  const { width, height } = cfg;

  // If no stock clips, generate a solid color background
  if (clipPaths.length === 0) {
    const bgPath = join(tmpDir, "bg_color.mp4");
    await generateColorBackground(bgPath, width, height, audioDuration, params.primaryColor || "#0F172A");
    clipPaths = [bgPath];
  }

  const filterParts: string[] = [];
  const inputs: string[] = [];

  // Inputs 0..N-1: stock video clips
  for (const p of clipPaths) inputs.push(p);
  const audioInputIdx = inputs.length;
  inputs.push(audioPath);

  const logoInputIdx = audioInputIdx + 1;
  if (logoPath) inputs.push(logoPath);

  let avatarInputIdx = -1;
  if (avatarVideoPath) {
    avatarInputIdx = inputs.length;
    inputs.push(avatarVideoPath);
  } else if (avatarImagePath) {
    avatarInputIdx = inputs.length;
    inputs.push(avatarImagePath);
  }

  // ── Scale each clip ───────────────────────────────────────────────────────
  // Close in shape: cropped to fill. The other orientation: whole over a
  // blurred copy (fit-frame.ts, 2026-10-24).
  for (let i = 0; i < clipPaths.length; i++) {
    const dur = Math.min(cfg.sceneDuration, audioDuration);
    const size = CLIP_SIZES.get(clipPaths[i]) ?? { width: 0, height: 0 };
    filterParts.push(...ffmpegFitFilter({
      input: `[${i}:v]`, output: `[clip${i}]`, width, height,
      srcW: size.width, srcH: size.height,
      post: `setpts=PTS-STARTPTS,trim=duration=${dur},setpts=PTS-STARTPTS,fps=30`,
      tag: `s${i}`,
    }));
  }

  // ── Concatenate clips ─────────────────────────────────────────────────────
  let bgLabel: string;
  if (clipPaths.length === 1) {
    bgLabel = "clip0";
  } else {
    const concatInputs = clipPaths.map((_, i) => `[clip${i}]`).join("");
    filterParts.push(`${concatInputs}concat=n=${clipPaths.length}:v=1:a=0[bgconcat]`);
    bgLabel = "bgconcat";
  }

  // ── Loop to fill audio duration ───────────────────────────────────────────
  const totalClipDur = clipPaths.length * cfg.sceneDuration;
  if (totalClipDur < audioDuration) {
    const loopFrames = Math.ceil(audioDuration * 30);
    filterParts.push(
      `[${bgLabel}]loop=loop=-1:size=${loopFrames}:start=0,` +
      `trim=duration=${audioDuration},setpts=PTS-STARTPTS[bgloop]`
    );
    bgLabel = "bgloop";
  }

  /**
   * No dark overlay. The footage keeps its colour.
   *
   * This dimmed the ENTIRE video to half brightness for its whole length —
   * no time limit at all — so every frame of b-roll played through a black
   * sheet. It was there to keep the white title legible, which is a text
   * problem and is solved on the text below.
   */
  filterParts.push(`[${bgLabel}]copy[bgdark]`);

  // ── Preload font attributes (async) ──────────────────────────────────────
  //
  // Coerced to empty strings here, which keeps this function exactly as it was.
  // renderVideo has no callers, and the slideshow path is the one being brought
  // into use — but if this one ever is, its drawtext sites need the same
  // treatment as the slideshow's: skip the text when there is no font, because
  // falling back to the family "Sans" fails outright in a container that has no
  // fontconfig, and takes the render with it.
  const [titleFontRaw, nameFontRaw, ctaFontRaw] = await Promise.all([
    fontAttr("ExtraBold"),
    fontAttr("SemiBold"),
    fontAttr("Bold"),
  ]);
  const titleFontAttr = titleFontRaw ?? "";
  const nameFontAttr = nameFontRaw ?? "";
  const ctaFontAttr = ctaFontRaw ?? "";

  // ── Title card ────────────────────────────────────────────────────────────
  const escapedTitle = escapeDrawtext(params.title);
  const titleX = `(w-text_w)/2`;
  const titleY = videoType === "reel_9x16"
    ? `${Math.round(height * 0.12)}`
    : `(h-text_h)/2-40`;

  filterParts.push(
    `[bgdark]drawtext=` +
    `text='${escapedTitle}':` +
    `${titleFontAttr}` +
    `fontsize=${cfg.titleFontSize}:fontcolor=white:` +
    // Its own dark box, in place of the full-frame overlay that used to sit
    // behind it — as big as the words and no bigger.
    `box=1:boxcolor=black@0.5:boxborderw=${Math.round(cfg.titleFontSize * 0.32)}:` +
    `borderw=2:bordercolor=black:` +
    `x=${titleX}:y=${titleY}:` +
    `enable='between(t\\,0\\,4)'` +
    `[titled]`
  );

  // ── ASS Captions ─────────────────────────────────────────────────────────
  if (withCaptions) {
    const assFFmpegPath = toFFmpegPath(assPath);
    filterParts.push(`[titled]ass='${assFFmpegPath}'[captioned]`);
  } else {
    // No captions — pass through unchanged
    filterParts.push(`[titled]copy[captioned]`);
  }

  // ── Logo overlay ─────────────────────────────────────────────────────────
  let currentLabel = "captioned";
  if (logoPath) {
    filterParts.push(`[${logoInputIdx}:v]scale=${cfg.logoSize}:-1[logosc]`);
    // currentLabel, not [captioned]: the photo-reel renderer had this exact
    // line hardcoded, and adding a stage in front of it silently produced a
    // filtergraph that used one label twice. Nothing sits in front of it here
    // yet — this is so nothing breaks when something does.
    filterParts.push(`[${currentLabel}][logosc]overlay=x=20:y=20:format=auto[logoed]`);
    currentLabel = "logoed";
  }

  // ── Avatar PiP ───────────────────────────────────────────────────────────
  const aSize = cfg.avatarSize;
  const aRadius = Math.floor(aSize / 2);
  const avX = cfg.avatarX - aRadius;
  const avY = cfg.avatarY - aRadius;
  const borderSize = aSize + 8;
  const borderX = cfg.avatarX - Math.floor(borderSize / 2);
  const borderY = cfg.avatarY - Math.floor(borderSize / 2);

  if (avatarVideoPath && avatarInputIdx >= 0) {
    // Talking avatar: scale, circular mask, loop, overlay
    filterParts.push(
      `[${avatarInputIdx}:v]scale=${aSize}:${aSize},format=rgba,` +
      `geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':` +
      `a='if(lte(pow(X-${aRadius}\\,2)+pow(Y-${aRadius}\\,2)\\,pow(${aRadius - 2}\\,2))\\,255\\,0)',` +
      `loop=loop=-1:size=${Math.ceil(audioDuration * 25)}:start=0,` +
      `trim=duration=${audioDuration},setpts=PTS-STARTPTS` +
      `[avatarcirc]`
    );
    filterParts.push(
      `[${currentLabel}]drawbox=x=${borderX}:y=${borderY}:w=${borderSize}:h=${borderSize}:color=white@1:t=fill[bordered]`
    );
    filterParts.push(`[bordered][avatarcirc]overlay=x=${avX}:y=${avY}:format=auto:shortest=1[avatared]`);
    currentLabel = "avatared";

  } else if (avatarImagePath && avatarInputIdx >= 0) {
    // Static photo: scale, circular mask, overlay
    filterParts.push(
      `[${avatarInputIdx}:v]scale=${aSize}:${aSize},format=rgba,` +
      `geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':` +
      `a='if(lte(pow(X-${aRadius}\\,2)+pow(Y-${aRadius}\\,2)\\,pow(${aRadius - 2}\\,2))\\,255\\,0)'` +
      `[avatarcirc]`
    );
    filterParts.push(
      `[${currentLabel}]drawbox=x=${borderX}:y=${borderY}:w=${borderSize}:h=${borderSize}:color=white@1:t=fill[bordered]`
    );
    filterParts.push(`[bordered][avatarcirc]overlay=x=${avX}:y=${avY}:format=auto[avatared]`);
    currentLabel = "avatared";
  }

  // ── Agent name badge ──────────────────────────────────────────────────────
  if (params.agentName && (avatarVideoPath || avatarImagePath)) {
    const escapedName = escapeDrawtext(params.agentName);
    filterParts.push(
      `[${currentLabel}]drawtext=` +
      `text='${escapedName}':` +
      `${nameFontAttr}fontsize=20:fontcolor=white:` +
      `borderw=1:bordercolor=black@0.6:` +
      `box=1:boxcolor=black@0.45:boxborderw=6:` +
      `x=${cfg.avatarX}-text_w/2:y=${cfg.nameY}` +
      `[named]`
    );
    currentLabel = "named";
  }

  // ── YouTube end card ──────────────────────────────────────────────────────
  if (videoType === "youtube_16x9") {
    const ctaStart = Math.max(0, audioDuration - 4);
    filterParts.push(
      `[${currentLabel}]drawtext=` +
      `text='Like & Subscribe for more!':` +
      `${ctaFontAttr}fontsize=36:fontcolor=#FACC15:` +
      `box=1:boxcolor=black@0.6:boxborderw=10:` +
      `x=(w-text_w)/2:y=${Math.round(height * 0.14)}:` +
      `enable='between(t\\,${ctaStart}\\,${audioDuration})'` +
      `[ytfinal]`
    );
    currentLabel = "ytfinal";
  }

  // ── Run FFmpeg ────────────────────────────────────────────────────────────
  const filterGraph = filterParts.join(";\n");
  console.log(`[ffmpeg-render] ${filterParts.length} filter stages, output: ${outputPath}`);

  return new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg();
    for (const inp of inputs) cmd.input(inp);

    cmd
      .complexFilter(filterGraph)
      .outputOptions([
        `-map [${currentLabel}]`,
        `-map ${audioInputIdx}:a`,
        "-c:v libx264",
        "-preset fast",
        "-crf 23",
        "-pix_fmt yuv420p",
        "-c:a aac",
        "-b:a 128k",
        "-movflags +faststart",
        `-t ${audioDuration}`,
        "-y",
      ])
      .output(outputPath)
      .on("start", (cmdLine) => {
        console.log(`[ffmpeg-render] cmd: ${cmdLine.slice(0, 300)}...`);
      })
      .on("progress", (p) => {
        if (p.percent) console.log(`[ffmpeg-render] ${Math.round(p.percent)}%`);
      })
      .on("error", (err, _stdout, stderr) => {
        console.error(`[ffmpeg-render] FAILED:`, err.message);
        console.error(`[ffmpeg-render] stderr:`, stderr?.slice(-1000));
        reject(new Error(`FFmpeg failed: ${err.message}\n${stderr?.slice(-500) ?? ""}`));
      })
      .on("end", () => {
        console.log(`[ffmpeg-render] Done`);
        resolve();
      })
      .run();
  });
}

// ─── Photo Slideshow ──────────────────────────────────────────────────────────

/**
 * The colour looks (2026-12-12). Gentle on purpose: these are someone's
 * listing photos, and a heavy grade makes a white kitchen look wrong.
 * colorbalance and eq are both in the bundled FFmpeg 4.2.
 */
const COLOUR_GRADES: Record<string, string> = {
  warm: "colorbalance=rs=0.05:gs=0.01:bs=-0.05:rm=0.04:bm=-0.04,eq=saturation=1.06",
  bright: "eq=brightness=0.035:contrast=1.04:saturation=1.1",
  moody: "eq=brightness=-0.035:contrast=1.1:saturation=0.85,colorbalance=bs=0.03:bm=0.02",
  none: "",
};

export interface SlideshowParams {
  title: string;
  audioBuffer: Buffer;
  photoUrls: string[];
  wordTimestamps: WordTimestamp[];
  logoUrl?: string;
  avatarUrl?: string;        // static profile headshot for PiP
  agentName?: string;
  captionColor?: string;
  captionHighlightColor?: string;
  musicUrl?: string | null;  // background music (looped, mixed under voiceover)
  musicVolume?: number;      // 0–1, default 0.15
  /**
   * A line of text per photo, shown while that photo is on screen.
   *
   * Aligned to photoUrls by index, and sparse — most reels caption some photos
   * and not others, so an empty entry means "no card on this one" rather than
   * an empty card.
   */
  photoCaptions?: (string | null | undefined)[];
  /**
   * A moving clip to show in place of a photo, aligned to photoUrls by index.
   *
   * This is the Cinematic reel: the clip opens on the photo and pushes in.
   * Sparse on purpose. A photo with no clip, or whose clip will not download,
   * is shown the classic way, so the two can sit side by side in one reel and
   * a clip that failed to generate never costs the whole video.
   */
  clips?: ({ url: string; seconds: number; width?: number; height?: number } | null | undefined)[];
  /**
   * False to play every clip forwards. Every other Cinematic clip is reversed
   * for variety, which works because a push in on a photograph is as true
   * backwards as forwards. A generated scene is not: leaves fall upwards and
   * steam goes back into the kettle.
   */
  reverseAlternate?: boolean;
  /**
   * True to play every clip at its own speed, cut to its segment. A clip of
   * someone talking (a Cinematic AI Avatar scene, 2026-11-24) is lip-synced to
   * the soundtrack, so it is never slowed down or sped up to fill its time.
   */
  clipsAtOwnSpeed?: boolean;
  /**
   * When each segment comes on, in seconds, one per segment and rising; the
   * first is 0.
   *
   * Without it the segments share the time evenly, which is right for photos
   * and wrong for a picture chosen for a particular sentence: it would arrive
   * whenever its turn came, not when the sentence did.
   */
  segmentStarts?: number[];
  /**
   * Render at two thirds of the usual size: 720 wide where it is 1080.
   *
   * For a long Scenes Reel. Rendering takes about twice the reel's length on
   * the server, so a three minute reel at full size would spend most of the
   * function's allowance on the render alone. The scenes it is made of are
   * generated at 768 lines, so the larger frame was only ever an enlargement
   * of them; what is given up is a little sharpness in the type.
   */
  compact?: boolean;
  /**
   * The look picked or described (2026-12-12, lib/video/video-look.ts):
   * the camera on each photo, fade or straight cut, and a colour grade.
   * Absent: slow zoom, soft fade, colour as it is, as always.
   */
  look?: RenderLook;
  /**
   * A closing card over the last few seconds — the ask, once the pictures have
   * done their work. Omitted entirely when absent, rather than drawn empty.
   */
  endCard?: {
    headline?: string;
    address?: string;
    market?: string;
    phone?: string;
  } | null;
}

/** A segment that is a clip rather than a still: how long it runs, and its shape. */
interface SegmentClip {
  seconds: number;
  /** 0 when unknown, which is treated as already the frame's shape. */
  width: number;
  height: number;
}

/**
 * Longest clip that is played backwards. The reverse filter holds every frame
 * of the clip in memory at once, about 28 MB a second at this size, and the
 * function has 2 GB for everything.
 */
const REVERSE_MAX_SECONDS = 8;

/**
 * A clip, played backwards, as a file of its own.
 *
 * A push-in reversed is a pull-back that ends on the true photograph, which is
 * the only honest way to get one: asking the model to pull back means asking it
 * to draw what was outside the frame. Done as a separate pass, one clip at a
 * time, so only one clip's frames are ever in memory.
 */
function reverseClip(src: string, dest: string): Promise<boolean> {
  return new Promise((resolve) => {
    ffmpeg(src)
      .noAudio()
      .videoFilters("reverse")
      .outputOptions(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p"])
      .on("error", (err) => {
        console.warn(`[ffmpeg-slideshow] could not reverse a clip, playing it forwards: ${err.message}`);
        resolve(false);
      })
      .on("end", () => resolve(true))
      .save(dest);
  });
}

/**
 * How long a piece of audio runs, from its bytes.
 *
 * The reel's length is its audio's length, and a Cinematic reel has to know
 * that before it renders: the clips are asked for at the length each photo
 * will be on screen.
 */
export async function audioBufferSeconds(buffer: Buffer): Promise<number> {
  const dir = join(tmpdir(), `probe-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const p = join(dir, "audio.bin");
    await fs.writeFile(p, buffer);
    return await probeAudioDuration(p);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Render a Ken Burns photo slideshow using FFmpeg.
 * Accepts listing photos, ElevenLabs audio, and word timestamps.
 * Returns the final MP4 as a Buffer. Zero HeyGen cost.
 */
export async function renderPhotoSlideshow(
  params: SlideshowParams,
  videoType: VideoType,
): Promise<Buffer> {
  const full = FORMAT_CONFIGS[videoType];
  // Every measurement in a format is in pixels, so a smaller frame is the
  // same layout with each of them scaled. Width and height stay even: the
  // encoder refuses odd ones.
  const k = 2 / 3;
  const even = (v: number) => Math.round((v * k) / 2) * 2;
  const cfg: FormatConfig = params.compact
    ? {
        ...full,
        width: even(full.width), height: even(full.height),
        titleFontSize: Math.round(full.titleFontSize * k), captionFontSize: Math.round(full.captionFontSize * k),
        logoSize: even(full.logoSize), avatarSize: even(full.avatarSize),
        avatarX: Math.round(full.avatarX * k), avatarY: Math.round(full.avatarY * k),
        nameY: Math.round(full.nameY * k),
      }
    : full;
  const renderTmpDir = join(tmpdir(), `slideshow-${randomUUID()}`);
  await fs.mkdir(renderTmpDir, { recursive: true });

  console.log(`[ffmpeg-slideshow] Temp dir: ${renderTmpDir}`);

  /**
   * How long this took, reported on the way out.
   *
   * The function's ceiling is 300 seconds and a full twelve-photo, sixty-second
   * reel is the largest thing the form can ask for — so the number that
   * matters is not whether a render succeeded but how close to the ceiling it
   * came. A run that finishes in 290 seconds looks identical to one that
   * finishes in 120 until it fails on a slower cold start.
   */
  const startedAt = Date.now();

  try {
    // ── 1. Write audio buffer ────────────────────────────────────────────────
    const audioPath = join(renderTmpDir, "voiceover.mp3");
    await fs.writeFile(audioPath, params.audioBuffer);

    // ── 2. Download listing photos ───────────────────────────────────────────
    // One entry per segment, in order. `clipInfos` runs alongside photoPaths:
    // a clip where that segment moves, null where it is a still.
    const photoPaths: string[] = [];
    const clipInfos: (SegmentClip | null)[] = [];
    let moving = 0;
    for (let i = 0; i < params.photoUrls.length; i++) {
      const clip = params.clips?.[i];
      if (clip?.url) {
        const cp = join(renderTmpDir, `clip${i}.mp4`);
        if (await downloadFile(clip.url, cp)) {
          const seconds = (await probeAudioDuration(cp)) || clip.seconds;
          let path = cp;
          // Every other moving segment plays backwards: in, out, in, out.
          if (params.reverseAlternate !== false && moving % 2 === 1 && seconds <= REVERSE_MAX_SECONDS) {
            const rp = join(renderTmpDir, `clip${i}-reversed.mp4`);
            if (await reverseClip(cp, rp)) path = rp;
          }
          photoPaths.push(path);
          clipInfos.push({ seconds, width: clip.width ?? 0, height: clip.height ?? 0 });
          moving++;
          continue;
        }
        // The clip was made but could not be fetched: the photo, the classic way.
      }
      const p = join(renderTmpDir, `photo${i}.jpg`);
      if (await downloadFile(params.photoUrls[i], p)) {
        // Fitted to the reel's shape first (2026-10-24): a photo of the other
        // orientation is shown whole over a blurred copy, not cropped to a
        // strip. Close in shape it is cropped to fill, as before.
        try { await fs.writeFile(p, await fitImageBuffer(await fs.readFile(p), cfg.width, cfg.height)); }
        catch (err) { console.warn(`[ffmpeg-slideshow] photo ${i} not fitted: ${err instanceof Error ? err.message : err}`); }
        photoPaths.push(p);
        clipInfos.push(null);
      }
    }
    if (photoPaths.length === 0) throw new Error("No listing photos could be downloaded");

    // ── 3. Download logo and avatar ──────────────────────────────────────────
    let logoPath: string | null = null;
    if (params.logoUrl) {
      const p = join(renderTmpDir, "logo.png");
      if (await downloadFile(params.logoUrl, p)) logoPath = p;
    }

    let avatarPath: string | null = null;
    if (params.avatarUrl) {
      const p = join(renderTmpDir, "avatar.jpg");
      if (await downloadFile(params.avatarUrl, p)) avatarPath = p;
    }

    // ── 4. Download background music (optional) ──────────────────────────────
    let musicPath: string | null = null;
    if (params.musicUrl) {
      const ext = params.musicUrl.split(".").pop()?.split("?")[0] || "mp3";
      const mp = join(renderTmpDir, `music.${ext}`);
      if (await downloadFile(params.musicUrl, mp)) musicPath = mp;
    }

    // ── 5. Probe audio duration ──────────────────────────────────────────────
    const audioDuration = await probeAudioDuration(audioPath);
    console.log(`[ffmpeg-slideshow] ${photoPaths.length} photos (${moving} moving), audio: ${audioDuration.toFixed(1)}s, music: ${!!musicPath}`);

    // ── 6. Generate ASS captions ─────────────────────────────────────────────
    const assPath = join(renderTmpDir, "captions.ass");
    const assContent = generateASS(params.wordTimestamps, {
      width: cfg.width,
      height: cfg.height,
      fontSize: cfg.captionFontSize,
      fontColor: (params.captionColor || "#FFFFFF").replace("#", ""),
      highlightColor: (params.captionHighlightColor || "#FACC15").replace("#", ""),
      yPosition: Math.round(cfg.height * cfg.captionYPercent),
    });
    await fs.writeFile(assPath, assContent, "utf8");
    /**
     * The captions' font, beside them (2026-12-12). The captions name
     * Montserrat, and the server has no fonts of its own to find it in, so
     * every caption on a reel came out invisible, with no error. Read from
     * this folder instead (the ass filter's fontsdir).
     */
    await fs.mkdir(join(renderTmpDir, CAPTION_FONTS_DIR), { recursive: true });
    await stageFont("Bold", join(renderTmpDir, CAPTION_FONTS_DIR));

    const outputPath = join(renderTmpDir, "output.mp4");

    // ── 7. Render (retry without captions if libass is missing) ─────────────
    const runWith = async (p: SlideshowParams) => {
      try {
        await buildSlideshowAndRun(
          photoPaths, audioPath, assPath, logoPath, avatarPath, musicPath,
          outputPath, p, cfg, audioDuration, videoType, true, clipInfos,
        );
      } catch (renderErr) {
        const msg = renderErr instanceof Error ? renderErr.message : String(renderErr);
        if (msg.toLowerCase().includes("ass") || msg.toLowerCase().includes("libass") || msg.toLowerCase().includes("subtitle")) {
          console.warn("[ffmpeg-slideshow] ASS captions unavailable, retrying without...");
          await buildSlideshowAndRun(
            photoPaths, audioPath, assPath, logoPath, avatarPath, musicPath,
            outputPath, p, cfg, audioDuration, videoType, false, clipInfos,
          );
        } else {
          throw renderErr;
        }
      }
    };
    /**
     * The Spark Studio effects (2026-12-12) are new to this renderer. If one
     * of them stops a render, the reel is made again without them rather than
     * lost: the plain moves, a straight cut, no stamp or price.
     */
    try {
      await runWith(params);
    } catch (renderErr) {
      const l = params.look;
      const fancy = !!l && (l.camera === "punch" || l.camera === "crash" || l.between === "glitch" || !!l.reveal || !!l.price || !!l.stamp);
      if (!fancy) throw renderErr;
      console.warn("[ffmpeg-slideshow] Effects failed, retrying plain:", renderErr instanceof Error ? renderErr.message.slice(0, 300) : renderErr);
      await runWith({
        ...params,
        look: {
          camera: l!.camera === "punch" || l!.camera === "crash" ? "zoom" : l!.camera,
          between: l!.between === "glitch" ? "cut" : l!.between,
          colour: l!.colour,
        },
      });
    }

    // ── 7. Return output buffer ──────────────────────────────────────────────
    const result = await fs.readFile(outputPath);
    const elapsed = (Date.now() - startedAt) / 1000;
    const headroom = Math.round((1 - elapsed / 300) * 100);
    console.log(
      `[ffmpeg-slideshow] Output: ${(result.length / 1024 / 1024).toFixed(1)} MB · ` +
      `took ${elapsed.toFixed(1)}s of the 300s budget (${headroom}% spare)`,
    );
    // Loud while it is still only a warning, so the first reel to come close
    // says so before one goes over.
    if (elapsed > 210) {
      console.warn(
        `[ffmpeg-slideshow] SLOW: ${elapsed.toFixed(1)}s is within 90s of the timeout — ` +
        `this render shape is close to the ceiling.`,
      );
    }
    return result;

  } finally {
    await fs.rm(renderTmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function buildSlideshowAndRun(
  photoPaths: string[],
  audioPath: string,
  assPath: string,
  logoPath: string | null,
  avatarPath: string | null,
  musicPath: string | null,
  outputPath: string,
  params: SlideshowParams,
  cfg: FormatConfig,
  audioDuration: number,
  videoType: VideoType,
  withCaptions: boolean,
  /** Alongside photoPaths: set where that input is a moving clip, not a still. */
  clips: (SegmentClip | null)[] = [],
): Promise<void> {
  const { width, height } = cfg;
  const N = photoPaths.length;

  /**
   * The dissolve is a fraction of the hold, not a fixed half-second.
   *
   * Twelve photos in twelve seconds gives each one a second on screen, and a
   * half-second dissolve would then be half of every photo's life spent
   * half-transparent — the reel reads as permanently mid-transition. A quarter
   * of the hold keeps the same feel whether a photo holds for five seconds or
   * for one, and the half-second ceiling stops a long hold drifting into a
   * languid dissolve nobody asked for.
   */
  const roughSeg = audioDuration / Math.max(1, N);
  const FADE_DUR = Math.max(0.12, Math.min(0.5, roughSeg * 0.25));
  // Per-photo duration accounting for crossfade overlap
  const segDur = N > 1 ? (audioDuration + (N - 1) * FADE_DUR) / N : audioDuration;
  // Where each segment starts and how long its picture has to run. Even
  // shares unless the caller timed them (see segmentStarts). A timed segment
  // runs until the next has finished dissolving in over it.
  const timed = Array.isArray(params.segmentStarts) && params.segmentStarts.length === N && N > 1;
  const segStart = (i: number): number =>
    timed ? (i === 0 ? 0 : Math.max(0, Math.min(audioDuration - 0.5, params.segmentStarts![i]))) : i * (segDur - FADE_DUR);
  const segLen = (i: number): number =>
    timed
      ? Math.max(0.5, (i === N - 1 ? audioDuration : segStart(i + 1) + FADE_DUR) - segStart(i))
      : segDur;

  const filterParts: string[] = [];

  // How long the title and the closing card stay up. See the note at the title.
  const clampDim = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  let titleDur = clampDim(audioDuration * 0.25, 1.2, 4);
  let ctaDurPlanned = clampDim(audioDuration * 0.22, 1.5, 4);
  const dimBudget = audioDuration * 0.6;
  if (titleDur + ctaDurPlanned > dimBudget) {
    const shrink = dimBudget / (titleDur + ctaDurPlanned);
    titleDur *= shrink;
    ctaDurPlanned *= shrink;
  }

  // ── Fonts, staged first ───────────────────────────────────────────────────
  // Copied into the render's temp directory rather than referenced where they
  // live — see stageFont. Every other input to this graph is already a file in
  // that directory; the fonts were the one exception and the one thing FFmpeg
  // could not open. Done up here because the caption cards below need to know
  // whether there is a font before deciding to exist.
  const stageDir = dirname(outputPath);
  const [titleFontAttr, nameFontAttr] = await Promise.all([
    stageFont("ExtraBold", stageDir),
    stageFont("SemiBold", stageDir),
  ]);

  // ── Input index bookkeeping ───────────────────────────────────────────────
  // Inputs: 0..N-1 = photos, N = audio, then optional logo, avatar, music, and
  // last the generated black ground the dissolves are built on. Declared up
  // here because the dissolve chain below needs the ground's index, and the
  // order these are added to the command has to match this exactly.
  const audioInputIdx = N;
  let nextInputIdx = N + 1;
  const logoInputIdx = logoPath ? nextInputIdx++ : -1;
  const avatarInputIdx = avatarPath ? nextInputIdx++ : -1;
  const musicInputIdx = musicPath ? nextInputIdx++ : -1;
  const bgInputIdx = nextInputIdx++;

  /**
   * Per-photo caption cards.
   *
   * Each photo can carry a line that shows only while it is on screen — the
   * "AFTER · Kitchen" card that turns a slideshow into a before-and-after.
   * Timed off the same segment arithmetic the dissolves use, so a card appears
   * with its photo and leaves with it rather than drifting a half-second out.
   */
  const captions = (params.photoCaptions ?? []).slice(0, N).map((c) => (c ?? "").trim());
  const captionWindows = captions
    .map((text, i) => {
      if (!text) return null;
      // Held from the moment this photo starts arriving to the moment the next
      // one has finished covering it, matching the overlay windows exactly.
      const from = segStart(i);
      const to = i === N - 1 ? audioDuration : segStart(i + 1) + FADE_DUR;
      return { text, from, to };
    })
    .filter((c): c is { text: string; from: number; to: number } => c !== null);

  const panelW = Math.round(width * 0.86);
  const panelH = Math.round(Math.min(width, height) * 0.115);
  const panelX = Math.round((width - panelW) / 2);
  const panelY = Math.round(height * 0.055);
  const capFontSize = Math.round(Math.min(width, height) * 0.05);

  // One panel for all of them, shown across the union of their windows —
  // FFmpeg's expression parser treats a sum of between() as "any of these".
  const panelPath = join(dirname(outputPath), "caption-panel.png");
  const hasPanel = captionWindows.length > 0 && titleFontAttr
    ? await captionPanel(panelW, panelH, panelPath)
    : false;
  const panelInputIdx = hasPanel ? nextInputIdx++ : -1;

  /**
   * ── Spark Studio effects (2026-12-12, part 3) ──────────────────────────
   *
   * Price reveal: the price comes up big just before the closing card (or at
   * the very end without one), and the photo under it stutters for the half
   * second before. SOLD stamp: lands on the first photo. Both need the font;
   * without it they are left out rather than drawn in one we don't have.
   */
  const fx = params.look ?? {};
  const priceText = (fx.price ?? "").trim();
  const endCardOn = !!titleFontAttr && !!params.endCard &&
    [params.endCard.headline, params.endCard.address, params.endCard.market, params.endCard.phone].some((l) => !!l?.trim());
  const priceEnd = endCardOn ? audioDuration - ctaDurPlanned : audioDuration;
  const priceAt = Math.max(titleDur + 0.6, priceEnd - Math.min(3, Math.max(1.6, audioDuration * 0.15)));
  const showPrice = !!priceText && !!titleFontAttr && priceEnd - priceAt >= 1;
  // The photo on screen as the stutter starts, and where in it that falls.
  const STUTTER = 0.6;
  let stutterPhoto = -1;
  if (showPrice) {
    for (let i = 0; i < N; i++) if (segStart(i) <= priceAt - STUTTER / 2) stutterPhoto = i;
    if (stutterPhoto >= 0 && clips[stutterPhoto]) stutterPhoto = -1;
  }

  const stampText = (fx.stamp ?? "").trim().slice(0, 12);
  const stampSide = Math.round((Math.min(width, height) * 0.9) / 2) * 2;
  const stampDir = join(dirname(outputPath), "stamp");
  const hasStamp = !!stampText && await stampFrames(stampText, stampSide, stampDir);
  const stampInputIdx = hasStamp ? nextInputIdx++ : -1;

  /**
   * ── Ken Burns (zoompan) per photo ────────────────────────────────────────
   *
   * The working canvas is 1.4× the output, not 2×, and that is the difference
   * between a 60-second twelve-photo reel finishing and timing out.
   *
   * zoompan does its work at INPUT resolution, so a 2× canvas meant every
   * frame of every photo was composed at 2160×3840 — 8.3 megapixels, thirty
   * times a second — before being scaled back down to 1080×1920. The zoom only
   * ever reaches 1.15, so anything above about 1.2× is headroom that is
   * rendered and then thrown away. 1.4× keeps a comfortable margin over the
   * crop and cuts the pixels pushed per frame by roughly half.
   *
   * Measured against the 504 this replaced: 12 photos at 60s exceeded the
   * 300-second function ceiling; 10 photos at 30s took about three minutes.
   */
  const kbW = Math.round((width * 1.4) / 2) * 2;
  const kbH = Math.round((height * 1.4) / 2) * 2;
  for (let i = 0; i < N; i++) {
    const clip = clips[i];
    if (clip) {
      /**
       * A moving clip already has its camera move, so it skips zoompan and is
       * only fitted: to the frame, to 30 frames a second, and to the time this
       * segment has.
       *
       * Retimed to fill its segment so the whole move plays, but only within
       * reason. The clip was asked for at about this length, so the factor is
       * normally close to one; where it is not (many photos in a short reel),
       * a push-in sped up two and a half times reads as a lurch, so the speed
       * is held near normal and the move is cut short instead. Past the top
       * of the range the last frame simply holds.
       */
      const factor = params.clipsAtOwnSpeed ? 1 : Math.min(1.6, Math.max(0.8, segLen(i) / Math.max(0.5, clip.seconds)));
      const timing = `setpts=${factor.toFixed(4)}*(PTS-STARTPTS),fps=30`;
      const tail = `setsar=1,trim=duration=${segLen(i).toFixed(3)},setpts=PTS-STARTPTS[photo${i}]`;

      /**
       * A clip is made in its photo's own shape, never cut to the reel's
       * first, because a clip started from a narrow strip of a photo is the
       * one that invented a room. So a wide clip often arrives in a tall reel.
       *
       * Filling the frame with it would throw away more than half the picture
       * and blow the rest up two and a half times. Instead the whole clip is
       * shown at its own size over a blurred, dimmed copy of itself, which is
       * how a wide video is normally carried in a tall one, and nothing the
       * photograph showed is lost. The copy is blurred small and scaled up:
       * blurring at full size costs more time than the rest of the segment.
       *
       * Where the shapes are close, it simply fills the frame.
       */
      const clipAspect = clip.width > 0 && clip.height > 0 ? clip.width / clip.height : width / height;
      const mismatch = clipAspect / (width / height);
      if (mismatch > 1.3 || mismatch < 0.77) {
        const bw = Math.round(width / 8) * 2;
        const bh = Math.round(height / 8) * 2;
        filterParts.push(
          `[${i}:v]${timing},split=2[cfg${i}][cbg${i}]`,
          `[cbg${i}]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},` +
          `boxblur=10:2,scale=${width}:${height},eq=brightness=-0.06[cbb${i}]`,
          `[cfg${i}]scale=${width}:${height}:force_original_aspect_ratio=decrease[cfs${i}]`,
          `[cbb${i}][cfs${i}]overlay=(W-w)/2:(H-h)/2,${tail}`,
        );
      } else {
        filterParts.push(
          `[${i}:v]${timing},` +
          `scale=${width}:${height}:force_original_aspect_ratio=increase,` +
          `crop=${width}:${height},${tail}`,
        );
      }
      continue;
    }
    const frames = Math.ceil(segLen(i) * 30);
    const camera = params.look?.camera ?? "zoom";
    const stutters = i === stutterPhoto;
    if (camera === "still" && !stutters) {
      // No move at all (2026-12-12): the photo fitted and held.
      filterParts.push(
        `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,` +
        `crop=${width}:${height},setsar=1,fps=30,` +
        `trim=duration=${segLen(i).toFixed(3)},setpts=PTS-STARTPTS[photo${i}]`,
      );
      continue;
    }
    // A slow pan (2026-12-12): held at the zoom's far end and moved across,
    // left to right then right to left, so neighbours don't move alike.
    let zoomBody = camera === "pan" ? `1.15`
      : camera === "still" ? `1.0`
      // Punch-in (2026-12-12): a quick push in over the first 0.3 s, then held.
      : camera === "punch" ? `if(lt(on\\,9)\\,1+0.12*on/9\\,min(1.12+0.0003*(on-9)\\,1.15))`
      // Crash zoom: fast and deep, easing out over 0.4 s, then a slow creep.
      // The working canvas is 1.4x, so 1.36 is still never an enlargement.
      : camera === "crash" ? `if(lt(on\\,12)\\,1+0.32*(1-pow(1-on/12\\,3))\\,min(1.32+0.0004*(on-12)\\,1.36))`
      : i % 2 === 0
        ? `min(zoom+0.0004,1.15)`                                       // zoom in
        : `if(lte(zoom,1.0),1.15,max(1.0,zoom-0.0004))`;               // zoom out
    if (stutters) {
      // The price reveal's stutter: three quick jolts, then held pushed in.
      const a = Math.max(0, Math.round((priceAt - STUTTER - segStart(i)) * 30));
      const b = Math.max(a + 1, Math.round((priceAt - segStart(i)) * 30));
      zoomBody = `if(lt(on\\,${a})\\,${zoomBody}\\,if(lt(on\\,${b})\\,1.05+0.07*lt(mod(on-${a}\\,6)\\,3)\\,1.14))`;
    }
    // The original expressions are written with bare commas inside quotes;
    // the new ones escape theirs. Both read the same to FFmpeg.
    const zoomExpr = `'${zoomBody}'`;
    const xExpr = camera === "pan"
      ? (i % 2 === 0 ? `'(iw-iw/zoom)*on/${frames}'` : `'(iw-iw/zoom)*(1-on/${frames})'`)
      : `'iw/2-(iw/zoom/2)'`;
    filterParts.push(
      `[${i}:v]scale=${kbW}:${kbH}:force_original_aspect_ratio=increase,` +
      `crop=${kbW}:${kbH},` +
      `zoompan=z=${zoomExpr}:x=${xExpr}:y='ih/2-(ih/zoom/2)':` +
      `d=${frames}:s=${width}x${height}:fps=30[photo${i}]`,
    );
  }

  /**
   * ── Dissolves, without xfade ───────────────────────────────────────────
   *
   * This is the reason a finished renderer has never had a caller: the
   * bundled FFmpeg is 4.2, xfade arrived in 4.3, and a probe against
   * production confirms it — `No such filter: 'xfade'`, and the filter list
   * comes back with 340 entries and none of them that one. Any multi-photo
   * render would have failed on the first transition.
   *
   * So the dissolve is built the way everyone built them before 4.3: give
   * each photo an alpha channel, fade that alpha up, shift it to start where
   * the one before it is ending, and overlay them.
   *
   * The base is a black canvas spanning the whole reel rather than the first
   * photo. Overlay takes its output length from its base, so chaining onto
   * photo 0 would end the video when photo 0 ended — the alternative is
   * making photo 0 run the full duration, which means its Ken Burns move
   * renders for thirty seconds to be visible for five. A solid colour costs
   * almost nothing to generate and every photo then renders only its own
   * segment.
   */
  const dissolveBase = `[${bgInputIdx}:v]`;
  let overlayChain = dissolveBase;
  for (let i = 0; i < N; i++) {
    const start = segStart(i);
    // Photo 0 is already on the black ground, so it needs no fade — the reel
    // opens on the picture rather than dissolving up out of nothing.
    // A straight cut (2026-12-12) skips the fade: the next shot simply covers it.
    const between = params.look?.between ?? "fade";
    const alphaFade = i === 0 || between === "cut" || between === "glitch" ? "" : `fade=t=in:st=0:d=${FADE_DUR}:alpha=1,`;
    let src = `photo${i}`;
    /**
     * Blur reveal (2026-12-12): the photo comes on blurred and sharpens over
     * about a second. A blurred copy of only that first second, blurred small
     * and scaled up (cheap), fades out over the sharp photo.
     */
    if (params.look?.reveal === "blur") {
      const rd = Math.max(0.6, Math.min(1.4, segLen(i) * 0.6));
      const bw = Math.round(width / 16) * 2;
      const bh = Math.round(height / 16) * 2;
      filterParts.push(
        `[${src}]split=2[rva${i}][rvb${i}]`,
        `[rvb${i}]trim=duration=${rd.toFixed(3)},setpts=PTS-STARTPTS,scale=${bw}:${bh},boxblur=6:2,` +
        `scale=${width}:${height},format=yuva420p,fade=t=out:st=0.2:d=${(rd - 0.2).toFixed(3)}:alpha=1[rvc${i}]`,
        `[rva${i}][rvc${i}]overlay=format=auto:eof_action=pass[rvd${i}]`,
      );
      src = `rvd${i}`;
    }
    /**
     * Glitch (2026-12-12): a straight cut with a fifth of a second of colour
     * split and grain on the photo coming in. Never on the first photo.
     * Done on a plain frame first: given one with an alpha channel, these
     * filters left it empty, and the photo before showed through instead.
     */
    const glitch = between === "glitch" && i > 0
      ? `format=yuv420p,chromashift=cbh=-26:crh=26:cbv=8:enable='lt(t\\,0.1)',` +
        `chromashift=cbh=22:crh=-22:crv=-6:enable='between(t\\,0.1\\,0.2)',` +
        `noise=alls=36:allf=t:enable='lt(t\\,0.2)',`
      : "";
    filterParts.push(
      `[${src}]${glitch}format=yuva420p,${alphaFade}setpts=PTS-STARTPTS+${start.toFixed(3)}/TB[ph${i}]`,
    );

    /**
     * Each layer is switched off once the next one has finished covering it.
     *
     * Without this the graph is quadratic and it shows: twelve photos over a
     * minute took more than ten minutes to render locally, because every one
     * of 1,800 output frames was dragged through all twelve overlay stages
     * whether or not anything was visible in them. FFmpeg's timeline support
     * makes a disabled filter pass its input straight through, so bounding
     * each overlay to its own span turns that back into linear work — every
     * frame now passes through the one or two layers actually on screen.
     *
     * The window runs to the end of the NEXT photo's dissolve, not to the end
     * of this photo's slot: until that dissolve completes, this photo is still
     * partly what you are looking at.
     */
    const end = i === N - 1
      ? audioDuration
      : segStart(i + 1) + FADE_DUR;
    const window = `:enable=between(t\\,${start.toFixed(3)}\\,${end.toFixed(3)})`;

    const outLabel = i === N - 1 ? "slideshow" : `ov${i}`;
    filterParts.push(
      `${overlayChain}[ph${i}]overlay=format=auto:eof_action=repeat${window}[${outLabel}]`,
    );
    overlayChain = `[${outLabel}]`;
  }
  // Back to a plain plane before anything is drawn on top: the overlays leave
  // an alpha channel behind, and drawbox/drawtext on yuva reads differently.
  // The colour picked (2026-12-12), over every shot, before any words go on.
  const grade = COLOUR_GRADES[params.look?.colour ?? "none"] ?? "";
  filterParts.push(`[slideshow]format=yuv420p${grade ? `,${grade}` : ""}[slideshowflat]`);
  const slideshowLabel = "slideshowflat";

  /**
   * ── Dark wash, only under the title ────────────────────────────────────
   *
   * This used to cover the whole reel for its whole length: 40% black over
   * every frame, which is right for stock footage carrying captions and
   * ruinous for somebody's listing photos. A grey wash over a white kitchen
   * reads as a black-and-white video, and the photos are the entire point of
   * this format.
   *
   * The title still needs something to sit on, so the wash is kept and
   * confined to the four seconds the title is up. Everything after that is the
   * photograph as it was taken.
   */
  /**
   * Both washes are a share of the reel, not four fixed seconds.
   *
   * The title scrim ran 0–4s and the closing card had a 2.5s floor. That is
   * fine over thirty seconds and ruinous over seven: four seconds dimmed at
   * the top plus two and a half at the end left half a second of a 7-second
   * reel showing the photographs at full strength. It read as a grey video
   * with no colour in it, which is precisely what it was.
   *
   * Capped so the two together never take more than 60% of the reel, however
   * short it is.
   */
  // titleDur and ctaDurPlanned are worked out above the Ken Burns loop: the
  // price reveal's stutter needs to know when the closing card starts.
  const titleTo = titleDur.toFixed(3);

  /**
   * No wash. The photographs are the video.
   *
   * A full-frame scrim was how the white title was kept legible over a bright
   * shot, and it worked — at the cost of every photograph underneath it. The
   * legibility problem is a text problem, so it is solved on the text: each
   * line carries its own dark box, which is the same device the name bar has
   * always used, and the picture around it stays exactly as it was taken.
   */
  /**
   * The SOLD stamp (2026-12-12): eight frames of it landing, then the last
   * held (overlay repeats its final frame), over the first photo only. Lower
   * on a wide video, where the title sits in the middle.
   */
  let groundLabel = slideshowLabel;
  if (hasStamp && stampInputIdx >= 0) {
    const landAt = Math.min(0.5, audioDuration / 4);
    // Gone as the next photo arrives: at once on a cut, halfway through a fade.
    const cutIn = params.look?.between === "cut" || params.look?.between === "glitch";
    const stampEnd = N > 1 ? segStart(1) + (cutIn ? 0 : FADE_DUR / 2) : audioDuration;
    const cy = videoType === "reel_9x16" ? height * 0.45 : height * 0.66;
    const sy = Math.round(cy - stampSide / 2);
    filterParts.push(
      `[${stampInputIdx}:v]format=yuva420p,setpts=PTS-STARTPTS+${landAt.toFixed(3)}/TB[stampv]`,
      `[${groundLabel}][stampv]overlay=x=(W-w)/2:y=${sy}:format=auto:eof_action=repeat:` +
      `enable='between(t\\,${landAt.toFixed(3)}\\,${stampEnd.toFixed(3)})'[stamped]`,
    );
    groundLabel = "stamped";
  }
  filterParts.push(`[${groundLabel}]copy[bgdark]`);

  // ── Title card (first 4 seconds) ─────────────────────────────────────────
  // Skipped outright without a font, rather than drawn in one the container
  // does not have. A reel with no title over the opening shot is a small loss;
  // a filter graph that will not initialise is the whole video.
  if (titleFontAttr && params.title.trim()) {
    /**
     * Wrapped and stacked, one drawtext per line.
     *
     * A single centred drawtext ran a long title off both edges — an address
     * like "Welcome to 24 Shagbark CT E Harleysville PA" is about 1,700px at
     * 68px, on a frame 1,080px wide, so only its middle was ever on screen.
     * drawtext cannot wrap, so the wrapping happens here and each line gets
     * its own filter — the same way the closing card already stacks its lines.
     */
    const { lines: titleLines, size: titleSize } = fitTitleLines(
      params.title,
      width,
      cfg.titleFontSize,
    );
    const lineStep = Math.round(titleSize * 1.22);
    const blockHeight = lineStep * titleLines.length;
    const topY = videoType === "reel_9x16"
      ? Math.round(height * 0.12)
      : Math.round((height - blockHeight) / 2) - 40;

    let titleLabel = "bgdark";
    titleLines.forEach((line, i) => {
      const out = i === titleLines.length - 1 ? "titled" : `title${i}`;
      filterParts.push(
        `[${titleLabel}]drawtext=text='${escapeDrawtext(line)}':` +
        `${titleFontAttr}fontsize=${titleSize}:fontcolor=white:` +
        // The box replaces the scrim: dark enough to read against any photo,
        // and only as big as the words.
        `box=1:boxcolor=black@0.5:boxborderw=${Math.round(titleSize * 0.32)}:` +
        `borderw=2:bordercolor=black:x=(w-text_w)/2:y=${topY + i * lineStep}:` +
        `enable='between(t\\,0\\,${titleTo})'[${out}]`,
      );
      titleLabel = out;
    });
  } else {
    if (!titleFontAttr) console.warn("[ffmpeg-slideshow] No title font available — rendering without a title card.");
    filterParts.push(`[bgdark]copy[titled]`);
  }

  /**
   * ── Per-photo caption cards ────────────────────────────────────────────
   *
   * The panel first, then a line of text per captioned photo. Each is switched
   * on for its own photo's window, so a card belongs to a picture rather than
   * to a moment in the reel — reorder the photos and the words follow them.
   *
   * The panel is a single overlay across the union of those windows. FFmpeg's
   * expression parser reads a sum of between() as "any of these", which keeps
   * twelve possible cards down to one overlay rather than twelve.
   */
  let cardLabel = "titled";
  if (hasPanel && panelInputIdx >= 0) {
    const anyWindow = captionWindows
      .map((c) => `between(t\\,${c.from.toFixed(3)}\\,${c.to.toFixed(3)})`)
      .join("+");
    filterParts.push(
      `[titled][${panelInputIdx}:v]overlay=x=${panelX}:y=${panelY}:format=auto:` +
      `enable='${anyWindow}'[panelled]`,
    );
    cardLabel = "panelled";

    captionWindows.forEach((c, i) => {
      const out = i === captionWindows.length - 1 ? "carded" : `card${i}`;
      filterParts.push(
        `[${cardLabel}]drawtext=text='${escapeDrawtext(c.text)}':` +
        `${titleFontAttr}fontsize=${capFontSize}:fontcolor=white:` +
        `x=(w-text_w)/2:y=${panelY}+${Math.round(panelH / 2)}-text_h/2:` +
        `enable='between(t\\,${c.from.toFixed(3)}\\,${c.to.toFixed(3)})'[${out}]`,
      );
      cardLabel = out;
    });
  }

  // ── Captions ─────────────────────────────────────────────────────────────
  if (withCaptions && params.wordTimestamps.length > 0) {
    const fontsDir = toFFmpegPath(join(dirname(assPath), CAPTION_FONTS_DIR));
    filterParts.push(`[${cardLabel}]ass='${toFFmpegPath(assPath)}':fontsdir='${fontsDir}'[captioned]`);
  } else {
    filterParts.push(`[${cardLabel}]copy[captioned]`);
  }

  /**
   * ── Closing card ───────────────────────────────────────────────────────
   *
   * The ask, held over the last few seconds once the photographs have done
   * their work. It dims the final shot rather than cutting to a colour: the
   * picture is what earned the attention, and throwing it away to show a phone
   * number is how a reel loses people in its last second.
   *
   * Drawn after the burned-in captions so the wash covers those too — a
   * caption still legible under the closing card reads as two videos at once —
   * and before the logo and badge, which stay on top where the branding
   * belongs.
   */
  let currentLabel = "captioned";

  /**
   * ── Price reveal (2026-12-12) ──────────────────────────────────────────
   * Big, in ink on gold, faded up over a fifth of a second once the stutter
   * above has played, and held until the closing card.
   */
  if (showPrice && titleFontAttr) {
    const S = Math.min(width, height);
    const size = Math.round(S * 0.12);
    const labelSize = Math.round(S * 0.042);
    const y = Math.round(height * (videoType === "reel_9x16" ? 0.4 : 0.36));
    const when = `enable='between(t\\,${priceAt.toFixed(3)}\\,${priceEnd.toFixed(3)})'`;
    const alpha = `alpha='min(1\\,(t-${priceAt.toFixed(3)})/0.2)'`;
    filterParts.push(
      `[${currentLabel}]drawtext=text='${escapeDrawtext("LISTED AT")}':` +
      `${nameFontAttr ?? titleFontAttr}fontsize=${labelSize}:fontcolor=white:` +
      `box=1:boxcolor=black@0.55:boxborderw=${Math.round(labelSize * 0.45)}:` +
      `x=(w-text_w)/2:y=${y - Math.round(labelSize * 2.2)}:${alpha}:${when}[pricelabel]`,
      `[pricelabel]drawtext=text='${escapeDrawtext(priceText)}':` +
      `${titleFontAttr}fontsize=${size}:fontcolor=0x151517:` +
      `box=1:boxcolor=0xD4A24C@0.95:boxborderw=${Math.round(size * 0.3)}:` +
      `x=(w-text_w)/2:y=${y}:${alpha}:${when}[priced]`,
    );
    currentLabel = "priced";
  }

  const end = params.endCard;
  const endLines = end
    ? [end.headline, end.address, end.market, end.phone].filter((l): l is string => !!l?.trim())
    : [];
  if (endLines.length > 0 && titleFontAttr) {
    // Long enough to read a phone number aloud, short enough not to be the
    // video — and never more than a third of a very short reel.
    // Shares the dim budget with the title scrim — see titleDur. Its own 2.5s
    // floor was 36% of a 7-second reel, on top of the 4s wash at the other end.
    const ctaDur = ctaDurPlanned;
    const from = Math.max(0, audioDuration - ctaDur).toFixed(3);
    const to = audioDuration.toFixed(3);
    const when = `enable='between(t\\,${from}\\,${to})'`;

    /**
     * No wash behind the ask either.
     *
     * This dimmed the whole frame to 32% for the closing seconds — the last
     * thing a viewer sees of the property, and the shot most likely to be the
     * best one. Each line carries its own dark box instead: readable over any
     * photograph, and the photograph survives.
     */
    // Stacked from a third of the way down, with the headline given twice the
    // room of the lines under it.
    const S = Math.min(width, height);
    const headSize = Math.round(S * 0.062);
    const bodySize = Math.round(S * 0.042);
    let y = Math.round(height * 0.34);
    let label = currentLabel;

    endLines.forEach((line, i) => {
      const isHead = i === 0 && !!end?.headline?.trim();
      const size = isHead ? headSize : bodySize;
      const out = i === endLines.length - 1 ? "ctad" : `cta${i}`;
      filterParts.push(
        `[${label}]drawtext=text='${escapeDrawtext(line)}':` +
        `${isHead ? titleFontAttr : nameFontAttr ?? titleFontAttr}fontsize=${size}:` +
        `fontcolor=white:borderw=2:bordercolor=black@0.5:` +
        `box=1:boxcolor=black@0.55:boxborderw=${Math.round(size * 0.34)}:` +
        `x=(w-text_w)/2:y=${y}:${when}[${out}]`,
      );
      label = out;
      y += Math.round(size * (isHead ? 1.9 : 1.55));
    });
    currentLabel = label;
  }
  /**
   * ── Bottom-left brand stack ──────────────────────────────────────────────
   *
   * The headshot badge and the agent's name sit on one line, and the logo goes
   * under them. Both need the same margin, and the badge needs to know how
   * tall the logo band is so it can sit clear of it — so the numbers are
   * settled once, here, rather than each block inventing its own.
   */
  const brandS = Math.min(width, height);
  const brandMargin = Math.round(brandS * 0.06);
  /**
   * Sized off the frame, not off cfg.logoSize.
   *
   * cfg.logoSize is 130, which on a 1920-wide frame is under 7% of the width —
   * legible full screen and invisible on a phone. A share of the short edge
   * gives the logo the same presence in all three shapes.
   */
  const brandLogoW = Math.round(brandS * 0.24);
  const brandBandH = Math.round(brandS * 0.09);
  const brandGap = Math.round(brandS * 0.018);
  const brandAvatarSize = Math.round(brandS * 0.11);
  const hasBrandLogo = !!logoPath && logoInputIdx >= 0;
  // Only reserved when there is a logo to put there.
  const logoReserve = hasBrandLogo ? brandBandH + brandGap : 0;
  const brandAvatarY = height - brandMargin - logoReserve - brandAvatarSize;
  /**
   * Directly under the name, rather than pinned to the bottom margin.
   *
   * Anchoring it with y=H-h-margin put it on the bottom edge, so a short wide
   * logo — which is most agency logos — floated a long way below the name
   * with a band of empty picture between them. They are one piece of
   * branding; they should read as one.
   */
  const brandLogoY = brandAvatarY + brandAvatarSize + brandGap;

  if (logoPath && logoInputIdx >= 0) {
    /**
     * Reads currentLabel, like every other stage in this chain.
     *
     * It used to hardcode [captioned], which was correct until the closing
     * card was added in front of it. After that, a reel with BOTH a logo and
     * an end card built a filtergraph that used [captioned] twice — once by
     * the end card's drawbox, once here — and left the end card's own output
     * connected to nothing. FFmpeg refuses both, so the render died with exit
     * code 1 and a wall of filtergraph in the error.
     *
     * It only ever failed on that combination, which is why it survived: a
     * reel with no logo, or with the closing card switched off, renders fine.
     */
    /**
     * Bottom left, beneath the name — not the top corner it used to sit in.
     *
     * Scaled to FIT a box rather than to a fixed width, so its height is known
     * and the badge above can be lifted by exactly that much. A logo scaled
     * with :-1 has whatever height its aspect ratio gives it, which is no basis
     * for stacking anything on top of it.
     *
     * Placed with y=H-h-margin so it sits on the bottom margin whatever height
     * it ends up — FFmpeg resolves h at overlay time, we do not have to guess.
     */
    filterParts.push(
      `[${logoInputIdx}:v]scale=${brandLogoW}:${brandBandH}:` +
      `force_original_aspect_ratio=decrease[logosc]`,
    );
    filterParts.push(
      `[${currentLabel}][logosc]overlay=x=${brandMargin}:y=${brandLogoY}:format=auto[logoed]`,
    );
    currentLabel = "logoed";
  }

  /**
   * ── Headshot badge, bottom left ────────────────────────────────────────
   *
   * Not cfg.avatarX/avatarY. Those put it at 540 across a 1080-wide reel —
   * dead centre — because they were laid out for the avatar video, where the
   * presenter IS the picture. On a photo reel the presenter is a credit, and a
   * two-hundred-pixel square of somebody's face in the middle of the frame
   * covers the kitchen the video is about.
   *
   * Sized and placed off the short edge so all three shapes agree, and low
   * enough to stay clear of the captions above it.
   */
  if (avatarPath && avatarInputIdx >= 0) {
    const S = brandS;
    const aSize = brandAvatarSize;
    const aRadius = Math.floor(aSize / 2);
    const margin = brandMargin;
    const avX = margin;
    // Settled with the rest of the brand stack, so the logo can be placed
    // directly beneath this rather than guessing where it ended up.
    const avY = brandAvatarY;
    // The ring is drawn inside the same pass that crops the circle: a filled
    // white square behind it used to stand in for a border, and on a photo it
    // read as exactly that — a white square with a face in it.
    const ring = aRadius - Math.max(2, Math.round(aSize * 0.03));
    const dist = `pow(X-${aRadius}\\,2)+pow(Y-${aRadius}\\,2)`;
    const white = `if(gte(${dist}\\,pow(${ring}\\,2))\\,255\\,`;
    filterParts.push(
      `[${avatarInputIdx}:v]scale=${aSize}:${aSize},format=rgba,` +
      `geq=r='${white}r(X\\,Y))':g='${white}g(X\\,Y))':b='${white}b(X\\,Y))':` +
      `a='if(lte(${dist}\\,pow(${aRadius - 1}\\,2))\\,255\\,0)'` +
      `[avatarcirc]`,
    );
    filterParts.push(`[${currentLabel}][avatarcirc]overlay=x=${avX}:y=${avY}:format=auto[avatared]`);
    currentLabel = "avatared";

    // ── Agent name, beside the badge ────────────────────────────────────────
    // To the right of the circle rather than under it: under it would sit
    // below the frame edge now the badge is in the corner.
    if (params.agentName && nameFontAttr) {
      const escapedName = escapeDrawtext(params.agentName);
      filterParts.push(
        `[${currentLabel}]drawtext=text='${escapedName}':` +
        `${nameFontAttr}fontsize=${Math.round(S * 0.026)}:fontcolor=white:` +
        `borderw=1:bordercolor=black@0.6:` +
        `box=1:boxcolor=black@0.45:boxborderw=8:` +
        `x=${avX + aSize + Math.round(S * 0.015)}:y=${avY + aRadius}-text_h/2[named]`,
      );
      currentLabel = "named";
    }
  }

  // ── Background music mix ─────────────────────────────────────────────────
  // Default 0.10 since 2026-12-10 (was 0.15; the owner found music too loud).
  const musicVol = (params.musicVolume ?? 0.1).toFixed(2);
  let audioMapFlag = `${audioInputIdx}:a`;
  if (musicPath && musicInputIdx >= 0) {
    filterParts.push(
      `[${audioInputIdx}:a]volume=1.0[voice]`,
      `[${musicInputIdx}:a]volume=${musicVol},aloop=loop=-1:size=2000000000,atrim=duration=${audioDuration}[musictrack]`,
      `[voice][musictrack]amix=inputs=2:duration=first:dropout_transition=2[mixaudio]`,
    );
    audioMapFlag = "[mixaudio]";
  }

  // ── Run FFmpeg ────────────────────────────────────────────────────────────
  const filterGraph = filterParts.join(";\n");
  console.log(`[ffmpeg-slideshow] ${filterParts.length} filter stages`);

  return new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg();

    // Photo inputs — loop each still image for slightly longer than segDur
    photoPaths.forEach((photoPath, i) => {
      // A clip is a video already: it is read once, not looped like a still.
      if (clips[i]) cmd.input(photoPath);
      else cmd.input(photoPath).inputOptions(["-loop", "1", "-t", `${Math.ceil(segLen(i)) + 2}`]);
    });
    cmd.input(audioPath);
    if (logoPath) cmd.input(logoPath);
    if (avatarPath) cmd.input(avatarPath);
    if (musicPath) cmd.input(musicPath);
    // The ground the dissolves sit on. Added last so the indices above stay
    // put, and generated rather than loaded — a solid colour costs nothing.
    cmd
      .input(`color=c=black:s=${width}x${height}:d=${audioDuration.toFixed(3)}:r=30`)
      .inputFormat("lavfi");
    // Last of all, matching panelInputIdx above. A still image looped for the
    // whole reel, shown only where its enable expression says so.
    if (hasPanel) cmd.input(panelPath).inputOptions(["-loop", "1", "-t", `${Math.ceil(audioDuration) + 1}`]);
    // Then the stamp's eight landing frames, matching stampInputIdx.
    if (hasStamp) cmd.input(join(stampDir, "stamp-%02d.png")).inputOptions(["-framerate", "30"]);

    cmd
      .complexFilter(filterGraph)
      .outputOptions([
        `-map [${currentLabel}]`,
        `-map ${audioMapFlag}`,
        "-c:v libx264",
        // veryfast, not fast: a slideshow is mostly slow pans over still
        // images, which x264 handles cheaply at any preset, and the time
        // saved is the margin between finishing and a 300-second timeout.
        "-preset veryfast",
        "-crf 22",
        "-pix_fmt yuv420p",
        "-c:a aac",
        "-b:a 128k",
        "-movflags +faststart",
        `-t ${audioDuration}`,
        "-y",
      ])
      .output(outputPath)
      .on("start", (cmdLine) => console.log(`[ffmpeg-slideshow] cmd: ${cmdLine.slice(0, 300)}...`))
      .on("progress", (p) => {
        if (p.percent) console.log(`[ffmpeg-slideshow] ${Math.round(p.percent)}%`);
      })
      .on("error", (err, _stdout, stderr) => {
        console.error("[ffmpeg-slideshow] FAILED:", err.message);
        console.error("[ffmpeg-slideshow] stderr:", stderr?.slice(-1000));
        reject(new Error(`FFmpeg slideshow failed: ${err.message}\n${stderr?.slice(-500) ?? ""}`));
      })
      .on("end", () => {
        console.log("[ffmpeg-slideshow] Done");
        resolve();
      })
      .run();
  });
}

/**
 * A silent MP3 of an exact length.
 *
 * The renderer takes the audio's duration as the video's duration, which is
 * right when someone is talking over the pictures and useless when they are
 * not: a music track is however long it is, and the reel is not. Silence of a
 * chosen length is how a music-only reel gets to be thirty seconds rather than
 * however long the bed happens to run.
 */
/**
 * The rounded panel a caption sits on.
 *
 * Shape only — no text in the SVG. Sharp renders text through the system's
 * font stack, which is the fontconfig dependency that has already cost this
 * feature an afternoon; a rectangle with rounded corners needs none of it, and
 * FFmpeg draws the words on top afterwards.
 *
 * One panel serves every caption. It is a fixed size rather than fitted to
 * each line, which is what makes that possible: measuring text to size a box
 * would mean predicting what FFmpeg is about to do, and a consistent card in
 * the same place every time reads better anyway.
 */
async function captionPanel(width: number, height: number, dest: string): Promise<boolean> {
  try {
    const sharp = (await import("sharp")).default;
    const r = Math.round(height * 0.22);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect x="0" y="0" width="${width}" height="${height}" rx="${r}" ry="${r}" ` +
      `fill="rgb(18,22,30)" fill-opacity="0.72"/></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(dest);
    return true;
  } catch (err) {
    // Captions fall back to FFmpeg's own square box below, which is the same
    // information in a plainer frame.
    console.warn(`[ffmpeg-render] Caption panel unavailable: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

/**
 * The SOLD stamp's landing (2026-12-12): eight square frames, the stamp
 * dropping from big and faint to its size, with a small bounce. Red, tilted,
 * the word drawn from the font's own outlines (no system fonts on the server;
 * see glyphPathData). False when it could not be made: the reel goes without.
 */
async function stampFrames(text: string, side: number, dir: string): Promise<boolean> {
  try {
    const sharp = (await import("sharp")).default;
    const opentypeNs = await import("opentype.js");
    const opentype = ((opentypeNs as unknown as { default?: typeof opentypeNs }).default ?? opentypeNs);
    const { glyphPathData } = await import("@/lib/utils/glyph-path-data");
    const buf = await fs.readFile(join(process.cwd(), "public", "fonts", "Montserrat-ExtraBold.ttf"));
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    await fs.mkdir(dir, { recursive: true });

    const w = side * 0.62;
    const h = w * 0.4;
    const stroke = h * 0.07;
    let size = h * 0.62;
    const adv = font.getAdvanceWidth(text, size);
    if (adv > w * 0.82) size *= (w * 0.82) / adv;
    const tw = font.getAdvanceWidth(text, size);
    const d = glyphPathData(font.getPath(text, (w - tw) / 2, h / 2 + size * 0.36, size));
    const red = "#D7262B";
    const scales = [1.55, 1.38, 1.22, 1.08, 0.97, 0.94, 0.98, 1];
    const opacity = [0.3, 0.5, 0.7, 0.88, 1, 1, 1, 1];
    for (let f = 0; f < scales.length; f++) {
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}">` +
        `<g opacity="${opacity[f]}" transform="translate(${side / 2} ${side / 2}) rotate(-12) scale(${scales[f]}) translate(${-w / 2} ${-h / 2})">` +
        `<rect x="${stroke / 2}" y="${stroke / 2}" width="${w - stroke}" height="${h - stroke}" rx="${h * 0.12}" ` +
        `fill="#ffffff" fill-opacity="0.18" stroke="${red}" stroke-width="${stroke}"/>` +
        `<rect x="${stroke * 1.6}" y="${stroke * 1.6}" width="${w - stroke * 3.2}" height="${h - stroke * 3.2}" rx="${h * 0.08}" ` +
        `fill="none" stroke="${red}" stroke-width="${stroke * 0.35}"/>` +
        `<path d="${d}" fill="${red}"/></g></svg>`;
      await sharp(Buffer.from(svg)).png().toFile(join(dir, `stamp-${String(f + 1).padStart(2, "0")}.png`));
    }
    return true;
  } catch (err) {
    console.warn(`[ffmpeg-render] Stamp unavailable: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

export async function generateSilentAudio(seconds: number): Promise<Buffer> {
  const dir = join(tmpdir(), `silence-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  const out = join(dir, "silence.mp3");
  try {
    await new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input("anullsrc=r=44100:cl=stereo")
        .inputFormat("lavfi")
        .outputOptions([`-t ${seconds.toFixed(3)}`, "-c:a libmp3lame", "-b:a 64k", "-y"])
        .output(out)
        .on("error", (err) => reject(new Error(`Silent track failed: ${err.message}`)))
        .on("end", () => resolve())
        .run();
    });
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The sound of several clips, each cut to its first `keep` seconds, one after
 * another, as one MP3 (2026-11-24, for a Cinematic AI Avatar video: each scene
 * speaks its own line, and the soundtrack is those lines in order).
 *
 * Each part is exactly `keep` long, padded with silence if its sound ends
 * sooner, so the scenes laid over it at the running total stay lip-synced.
 */
export async function joinClipAudio(parts: { url: string; keep: number }[]): Promise<Buffer> {
  if (parts.length === 0) throw new Error("No clips to join");
  const dir = join(tmpdir(), `clip-audio-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  const out = join(dir, "joined.mp3");
  try {
    const paths: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const p = join(dir, `part${i}.mp4`);
      if (!(await downloadFile(parts[i].url, p))) throw new Error(`Scene ${i + 1} could not be downloaded`);
      paths.push(p);
    }
    const RATE = 44100;
    const filters = parts.map((part, i) => {
      const samples = Math.max(1, Math.round(part.keep * RATE));
      return `[${i}:a]aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=PTS-STARTPTS[a${i}]`;
    });
    filters.push(`${parts.map((_, i) => `[a${i}]`).join("")}concat=n=${parts.length}:v=0:a=1[out]`);
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg();
      paths.forEach((p) => cmd.input(p));
      cmd
        .complexFilter(filters)
        .outputOptions(["-map [out]", "-c:a libmp3lame", "-b:a 160k", "-y"])
        .output(out)
        .on("error", (err) => reject(new Error(`Joining the scenes' sound failed: ${err.message}`)))
        .on("end", () => resolve())
        .run();
    });
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Generate a solid color video background (used when no stock clips). */
async function generateColorBackground(
  outputPath: string,
  width: number,
  height: number,
  duration: number,
  color: string,
): Promise<void> {
  const hexColor = color.replace("#", "");

  return new Promise<void>((resolve, reject) => {
    ffmpeg()
      .input(`color=c=0x${hexColor}:s=${width}x${height}:d=${duration}:r=30`)
      .inputFormat("lavfi")
      .outputOptions([
        "-c:v libx264",
        "-preset ultrafast",
        "-crf 28",
        "-pix_fmt yuv420p",
        "-y",
      ])
      .output(outputPath)
      .on("error", (err, _stdout, stderr) => {
        console.error(`[ffmpeg-render] Color bg error:`, stderr?.slice(-300));
        reject(new Error(`Color bg failed: ${err.message}`));
      })
      .on("end", () => resolve())
      .run();
  });
}
