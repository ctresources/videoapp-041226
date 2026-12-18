/**
 * Composite user-uploaded photos into a finished avatar video.
 *
 * HeyGen's Direct Video renders the avatar full-frame with no b-roll, so for
 * the paste-your-script flow (which renders verbatim via Direct Video) we add
 * the user's photos ourselves: the photos become a full-frame background
 * slideshow and the avatar is shrunk to a picture-in-picture in the corner —
 * the same look as the app's other videos. Runs in the webhook at store time,
 * before the video is uploaded to Supabase.
 *
 * No ffprobe dependency: the caller passes the target width/height (known from
 * the video type), and the avatar's own length drives the final duration — the
 * background slideshow is looped and clipped to the avatar via overlay
 * shortest=1, so we never need to read the avatar's duration.
 *
 * This runs inside a 300-second serverless function, and pass 2 re-encodes the
 * WHOLE avatar video — so encode speed, not quality, is the binding constraint.
 * An 8-minute 1080p render is ~12,000 frames, which libx264 cannot finish in
 * the budget on a single vCPU: it timed out, and because the timeout killed the
 * function before the upload step, the video was never stored permanently
 * either. Hence the 720p cap and ultrafast preset below — a resolution drop is
 * a far better outcome than a lost render.
 */
import ffmpeg from "fluent-ffmpeg";
import ffmpegPath from "@ffmpeg-installer/ffmpeg";
import { ffmpegFitFilter, fitImageBuffer, probeVideoSize } from "@/lib/utils/fit-frame";
import { followCropX, trackSubjectX } from "@/lib/utils/subject-track";
import { escapeDrawtext, stageFont } from "@/lib/api/ffmpeg-render";

/** How long the contact card stays up at the end (2026-10-24). */
const CARD_SECONDS = 5;
import { promises as fs } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";

ffmpeg.setFfmpegPath(ffmpegPath.path);

/** Ceiling on background sources — photos and stock clips combined. */
const MAX_SOURCES = 24; // 20 photos (DIRECT_PHOTO_LIMIT) plus a few clips
const SECONDS_PER_PHOTO = 4;
/**
 * How long each stock clip runs.
 *
 * Was 5s, to stop one long take dominating a mix that was mostly photos. That
 * reasoning holds when the user supplied photos; it is backwards when stock is
 * all there is. Four clips at 5s is 20 seconds of footage under a 3-minute
 * video — the same 20 seconds nine times over, which is what "the b-roll just
 * alternated" actually is.
 *
 * 20s costs nothing extra to encode: pass 2 re-encodes the full runtime of the
 * avatar either way, and pass 1 only builds the short background track. The
 * clip count is the expensive axis, because every clip is a separate download
 * inside the same 300s budget. Length is the free one, so it is the one to
 * spend: four clips now make 80 seconds, and a 3-minute video loops them twice
 * instead of nine times.
 */
const SECONDS_PER_CLIP = 20;

/**
 * Longest edge of the composited output. The avatar arrives from HeyGen at
 * 1080p; compositing at that size cannot finish inside the function's time
 * budget for a long video, so the output is capped at 720p.
 */
const MAX_LONG_EDGE = 1280;

/**
 * Caption height as a fraction of the frame's SHORT edge.
 *
 * HeyGen can burn captions itself, but its caption object exposes no font size
 * — `style: "default"` is the only value and it renders too small to read on a
 * phone. So we take the sidecar SRT and burn it here instead, which is also
 * what makes caption colour controllable later.
 *
 * Measuring against the short edge keeps captions the same visual size in
 * landscape and portrait; using height would make them huge in a 9:16 frame.
 */
const CAPTION_SCALE = 0.065;

/**
 * How far captions sit above the bottom edge, as a fraction of height. Larger
 * when an avatar PiP is present so lines clear the corner inset.
 */
// 3.5% (was 8%, 2026-10-25): with the Video Agent's graphics now starting at
// 12% up, a caption line sits in the empty strip below them.
const CAPTION_MARGIN = 0.035;

/**
 * Escape a path for use inside a filter-graph argument.
 *
 * ffmpeg splits filter options on `:`, so any colon in the path has to be
 * escaped, and backslashes must become forward slashes. The result is then
 * wrapped in single quotes by the caller.
 *
 * Exactly one backslash. fluent-ffmpeg passes the graph straight to execFile
 * with no shell in between, so shell-style double escaping produces a literal
 * `\\:` and ffmpeg fails with "Error initializing complex filters". Verified
 * against all five escaping forms; only quoted-single-backslash works.
 */
function escapeForFilter(p: string): string {
  return p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

/**
 * The font captions are drawn in, and where it is.
 *
 * The style used to ask for Arial and nothing else. On a laptop that is a
 * font the system has. The server has no fonts and no fontconfig, so the
 * caption filter found nothing to draw with, drew nothing, and reported
 * success: every video through this path came back with no captions and
 * nothing in the log to say why. A font shipped with the app and named to
 * the filter by directory needs neither.
 *
 * The name is the font's own family name, which is what the filter matches
 * on; "Montserrat" alone does not find this file.
 */
const CAPTION_FONT_FILE = "Montserrat-SemiBold.ttf";
const CAPTION_FONT_NAME = "Montserrat SemiBold";

/** Copies the caption font beside the job and returns that directory, or null if it did not ship. */
async function captionFontDir(workDir: string): Promise<string | null> {
  for (const base of [join(process.cwd(), "fonts"), join(process.cwd(), "public", "fonts")]) {
    try {
      const dest = join(workDir, "capfonts");
      await fs.mkdir(dest, { recursive: true });
      await fs.copyFile(join(base, CAPTION_FONT_FILE), join(dest, CAPTION_FONT_FILE));
      return dest;
    } catch { /* not there; try the next */ }
  }
  console.error(`[composite-photos] ${CAPTION_FONT_FILE} is not in this function's bundle — captions will not be drawn`);
  return null;
}

/** The caption filter, pointed at the font. */
function subtitlesFilter(srtPath: string, fontsDir: string | null, style: string): string {
  return `subtitles='${escapeForFilter(srtPath)}'` +
    (fontsDir ? `:fontsdir='${escapeForFilter(fontsDir)}'` : "") +
    `:force_style='${style}'`;
}

/**
 * Which font the filter actually chose, from its own output.
 *
 * Logged on every captioned render, because the failure this guards against
 * is silent: the encode succeeds either way.
 */
function fontReport(stderr: string[]): string {
  const line = stderr.filter((l) => /fontselect/i.test(l)).pop();
  return line ? line.replace(/^\[[^\]]*\]\s*/, "").slice(0, 160) : "the filter did not say which font it used";
}

/**
 * Where a see-through twin stands (2026-10-31), as fractions of the frame.
 * The twin arrives centred in a full 16:9 frame of their own, body across
 * roughly 27–76% of its width (measured on the owner's twin), so the frame
 * is moved, not cropped: "side" is full height with the body ending near the
 * right edge; "corner" is 58% size in the bottom right. `clearRight` is how
 * much of the right edge captions keep clear of.
 */
const CUTOUT = {
  side: { scale: 1, x: 0.22, clearRight: 0.52, cardWidth: 0.48 },
  corner: { scale: 0.58, x: 0.54, clearRight: 0.33, cardWidth: 0.64 },
} as const;

/**
 * Chest up in the circle (2026-12-18): the share of the picture's height the
 * circle shows, and how far below the top edge it starts. A presenter is
 * filmed with a little room above the head.
 */
const CHEST_UP = 0.62;
const CHEST_TOP = 0.03;
/** Chest up for a see-through speaker: this much bigger, the same height on screen. */
const CUTOUT_CHEST_GROW = 1.4;

/** The studio color a see-through twin is put on when there is nothing else. */
const CUTOUT_FALLBACK_COLOR = "E9E3D6"; // DEFAULT_TWIN_COLOR in lib/twin-backgrounds.ts

/**
 * The twin's edge softened by a pixel: HeyGen's cut-out leaves a faint grey
 * line round the hair, which shows over bright footage. Shrinking the
 * see-through mask by one pixel and blurring it by one hides it (tested
 * 2026-10-31 on the owner's twin).
 */
function softenedCutout(input: string, w: number, h: number, output: string): string[] {
  return [
    `${input}format=rgba,scale=${w}:${h},split[tc][ta]`,
    `[ta]alphaextract,erosion,boxblur=1:1[tm]`,
    `[tc][tm]alphamerge${output}`,
  ];
}

/** ASS style string for burned captions at a readable size. */
function captionStyle(outW: number, outH: number, hasPip: boolean, clearRight?: number): string {
  /**
   * Sizes are worked out in pixels and then converted, because the filter
   * does not take pixels.
   *
   * An .srt has no canvas of its own, so the filter lays it out on a nominal
   * 384x288 one and scales that to the video. Every number in this style is
   * read on that canvas. Given as pixels they came out two and a half times
   * too large on a 720p frame: text a seventh of the picture high, sitting a
   * third of the way up it. Nobody saw it, because on the server the captions
   * were not drawing at all.
   */
  const y = 288 / outH;
  const x = 384 / outW;
  const fontPx = Math.min(outW, outH) * CAPTION_SCALE;
  const sidePx = outW * 0.04;
  let bottomPx = outH * CAPTION_MARGIN;
  let rightPx = sidePx;
  if (clearRight !== undefined) {
    // A see-through twin standing on the right: captions on the open side.
    rightPx = outW * clearRight;
  } else if (hasPip) {
    // The speaker's circle is in the bottom right corner: 30% of the width,
    // 3% in from the edges (see pass 2). On a wide frame the captions sit
    // beside it; on a tall one there is no room beside, so they sit above.
    const inset = outW * 0.3 + outW * 0.03 * 2;
    if (outW >= outH) rightPx = inset;
    else bottomPx = inset + outH * 0.02;
  }
  return [
    `FontName=${CAPTION_FONT_NAME}`,
    `FontSize=${Math.max(8, Math.round(fontPx * y))}`,
    `Bold=1`,
    `PrimaryColour=&H00FFFFFF`,   // white text
    `OutlineColour=&H00000000`,   // black outline, for legibility over footage
    `BorderStyle=1`,
    `Outline=${Math.max(1, Math.round(fontPx * 0.09 * y))}`,
    `Shadow=1`,
    `Alignment=2`,                // bottom-centre, between the side margins
    `MarginL=${Math.round(sidePx * x)}`,
    `MarginR=${Math.round(rightPx * x)}`,
    `MarginV=${Math.round(bottomPx * y)}`,
  ].join(",");
}

/** Scale a render size down to MAX_LONG_EDGE, keeping both edges even for x264. */
function outputSize(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(width, height));
  return {
    w: Math.round((width * scale) / 2) * 2,
    h: Math.round((height * scale) / 2) * 2,
  };
}

/**
 * What the background is built from.
 *
 * "photo" — still images, each held for SECONDS_PER_PHOTO, or for `seconds`
 *           when it has been given a stretch of the narration.
 * "clip"  — stock MP4 footage, played at its own length.
 *
 * Only the pass-1 inputs differ; both produce a background track that pass 2
 * loops under the avatar, so the two share everything downstream.
 */
export type BackgroundKind = "photo" | "clip";

/** One entry in the background track. */
export interface BackgroundItem {
  url: string;
  kind: BackgroundKind;
  /**
   * Exactly how long this one is on screen, for a clip chosen for a
   * particular stretch of the narration. Without it a photo holds for
   * SECONDS_PER_PHOTO and a clip plays up to SECONDS_PER_CLIP.
   */
  seconds?: number;
  /** The clip is shorter than `seconds` and has to run again to fill it. */
  loop?: boolean;
  /**
   * Play the clip this many times slower (1.0–1.4) so it fills `seconds`
   * without running again (2026-10-24): a scene restarting from its first
   * frame read as the same picture popping in and out.
   */
  slow?: number;
  /** A still that pans slowly across its stretch (2026-12-13, AI scene pictures). */
  pan?: boolean;
}

/**
 * Returns a new MP4 buffer with the media as background b-roll and the avatar
 * as a corner PiP, or null on any failure — callers must fall back to the
 * original avatar video so a compositing problem never loses a render.
 */
export async function compositePhotos(
  videoBuffer: Buffer,
  /**
   * The background track, in order. Photos and clips can be mixed: six photos
   * against a three-minute script looped every 24 seconds, so stock footage is
   * appended to lengthen and vary the sequence.
   */
  items: BackgroundItem[],
  width: number,
  height: number,
  /**
   * Local .srt path to burn in during pass 2. Cheap rather than free: measured
   * on a 3:33 render, pass 2 went 22.3s -> 31.4s. Still far better than a
   * separate pass, which costs a whole extra encode.
   */
  srtPath?: string | null,
  /** A Digital Twin: the circle follows the speaker (2026-10-24). */
  opts: {
    followSubject?: boolean;
    /** The contact card over the last seconds: headline first (2026-10-24). */
    endCard?: { lines: string[]; logoUrl?: string | null; notice?: string | null } | null;
    /**
     * The video is a see-through WebM of the twin (2026-10-31): laid over
     * the background where they stand, not cut into a circle.
     */
    cutout?: "side" | "corner" | null;
    /**
     * Chest up (2026-12-18, the owner's approved mockup): the speaker is
     * shown from the chest up, the top CHEST_UP of the picture, instead of
     * the whole height as filmed.
     */
    chestUp?: boolean;
  } = {},
): Promise<Buffer | null> {
  const sources = items.filter((it) => it?.url).slice(0, MAX_SOURCES);
  if (sources.length === 0) return null;

  const { w: outW, h: outH } = outputSize(width, height);

  const startedAt = Date.now();
  const dir = join(tmpdir(), `broll-${randomUUID()}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    const cut = opts.cutout ? CUTOUT[opts.cutout] : null;
    const videoPath = join(dir, cut ? "avatar.webm" : "avatar.mp4");
    const slidePath = join(dir, "slideshow.mp4");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(videoPath, videoBuffer);

    // Download the media. A source that will not download is skipped rather
    // than failing the render — the rest still make a background.
    //
    // Photos are re-encoded to baseline JPEG rather than written through as
    // they arrive. Scraped listing photos are frequently WebP (and phone
    // uploads can be HEIC), formats whose ffmpeg support depends on how the
    // bundled build was compiled — and they were previously all saved under a
    // generic ".img" name, leaving ffmpeg to sniff a format it may not decode.
    // One undecodable input fails the whole concat, which silently costs the
    // user their b-roll AND their captions. sharp decodes all of these
    // reliably, so normalising here removes the entire class of failure.
    // .rotate() with no argument applies EXIF orientation, which also stops
    // phone photos coming out sideways.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sharp = ((await import("sharp")) as any).default;
    const downloaded: { path: string; kind: BackgroundKind; seconds?: number; loop?: boolean; slow?: number; w?: number; h?: number; pan?: boolean }[] = [];
    // A pan travels across a picture 10% larger than the frame, made that size once here.
    const panW = Math.round((outW * 1.1) / 2) * 2;
    const panH = Math.round((outH * 1.1) / 2) * 2;
    /**
     * Time owed by a timed clip that would not download.
     *
     * A timed sequence is cut to the narration, so dropping one clip would
     * pull every later picture early. Its time goes to the clip before it,
     * which then runs on, or to the next one if it was the first.
     */
    let owed = 0;
    const lost = (i: number) => {
      const t = sources[i].seconds;
      if (!t) return;
      const before = downloaded[downloaded.length - 1];
      if (before?.seconds) { before.seconds += t; before.loop = true; }
      else owed += t;
    };
    for (let i = 0; i < sources.length; i++) {
      const { url, kind } = sources[i];
      try {
        const res = await fetch(url);
        if (!res.ok) { lost(i); continue; }
        const raw = Buffer.from(await res.arrayBuffer());
        if (kind === "clip") {
          const p = join(dir, `clip-${i}.mp4`);
          await fs.writeFile(p, raw);
          // Its shape, so one of the other orientation can be fitted whole
          // over a blurred copy rather than cropped (2026-10-24).
          const { width: w, height: h } = await probeVideoSize(p).catch(() => ({ width: 0, height: 0 }));
          const timed = sources[i].seconds;
          const slow = sources[i].slow && sources[i].slow! > 1.001 ? Math.min(1.4, sources[i].slow!) : undefined;
          downloaded.push(timed
            // Time owed by a lost clip can't be met by slowing further, so it loops.
            ? { path: p, kind, seconds: timed + owed, loop: sources[i].loop || owed > 0, slow: owed > 0 ? undefined : slow, w, h }
            : { path: p, kind, w, h });
          if (timed) owed = 0;
        } else {
          const p = join(dir, `photo-${i}.jpg`);
          const timed = sources[i].seconds;
          const pan = !!sources[i].pan && !!timed;
          // Fitted to the frame first (2026-10-24): a photo of the other
          // orientation is shown whole over a blurred copy, not cropped to a
          // strip. Close in shape it is cropped to fill, as before. A panning
          // still is fitted 10% larger, the room it moves across.
          const [fw, fh] = pan ? [panW, panH] : [outW, outH];
          await fs.writeFile(p, await fitImageBuffer(raw, fw, fh).catch(async () => sharp(raw).rotate().resize(fw, fh, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer()));
          // A photo given a sentence of its own is held for that sentence,
          // and picks up time owed exactly as a timed clip does.
          downloaded.push(timed ? { path: p, kind, seconds: timed + owed, ...(pan && { pan }) } : { path: p, kind });
          if (timed) owed = 0;
        }
      } catch (err) {
        // Named so a systematically failing format is visible in the logs
        // instead of showing up as a bare avatar video nobody can explain.
        console.warn(`[composite-photos] skipped ${kind} ${i} (${sources[i].url.slice(-40)}): ${err instanceof Error ? err.message : err}`);
        lost(i);
      }
    }
    if (downloaded.length === 0) throw new Error("No b-roll sources could be downloaded");
    const n = downloaded.length;

    // ── Pass 1: build the background track (video only) ──────────────────────
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg();
      for (const { path: p, kind, seconds: timed, loop, slow } of downloaded) {
        if (kind === "clip" && timed && slow) {
          // Slowed to fill its stretch: read only as much of the clip as that
          // takes (the setpts in the filter below stretches it).
          cmd.input(p).inputOptions(["-t", (timed / slow).toFixed(3)]);
        } else if (kind === "clip" && timed) {
          // On screen for exactly its stretch of the narration. Run again
          // only when it is shorter than that, which is the rare case.
          cmd.input(p).inputOptions([...(loop ? ["-stream_loop", "-1"] : []), "-t", timed.toFixed(3)]);
        } else if (kind === "photo") {
          // A still needs -loop/-t to occupy time.
          cmd.input(p).inputOptions(["-loop", "1", "-t", timed ? timed.toFixed(3) : String(SECONDS_PER_PHOTO)]);
        } else {
          // A clip has its own duration, but stock footage runs to 20s+ and one
          // long clip would dominate the sequence — and every extra second is
          // re-encoded twice. Capped so the mix stays balanced and predictable.
          cmd.input(p).inputOptions(["-t", String(SECONDS_PER_CLIP)]);
        }
      }
      const parts: string[] = [];
      let pans = 0;
      for (let i = 0; i < n; i++) {
        // Photos arrive already fitted; a clip is fitted here by the same rule.
        const d = downloaded[i];
        if (d.kind === "photo" && d.pan && d.seconds) {
          // Left to right, then right to left, in turn: a plain crop moving
          // with time, far cheaper than zoompan on one CPU.
          const D = (d.seconds + 0.05).toFixed(3);
          const x = pans++ % 2 === 0 ? `(iw-ow)*t/${D}` : `(iw-ow)*(1-t/${D})`;
          parts.push(`[${i}:v]fps=25,crop=${outW}:${outH}:x='${x}':y='(ih-oh)/2',setsar=1,format=yuv420p[p${i}]`);
          continue;
        }
        parts.push(...ffmpegFitFilter({
          input: `[${i}:v]`, output: `[p${i}]`, width: outW, height: outH,
          srcW: d.kind === "clip" ? d.w ?? 0 : outW, srcH: d.kind === "clip" ? d.h ?? 0 : outH,
          ...(d.kind === "clip" && d.seconds && d.slow && { pre: `setpts=${d.slow.toFixed(4)}*(PTS-STARTPTS)` }),
          post: d.kind === "clip" && d.seconds && d.slow
            // Exactly its stretch after slowing, so every later cut stays on its word.
            ? `setsar=1,format=yuv420p,fps=25,trim=duration=${d.seconds.toFixed(3)},setpts=PTS-STARTPTS`
            : "setsar=1,format=yuv420p,fps=25",
          tag: `c${i}`,
        }));
      }
      parts.push(`${downloaded.map((_, i) => `[p${i}]`).join("")}concat=n=${n}:v=1:a=0[bg]`);
      cmd
        .complexFilter(parts, "bg")
        // Intermediate only — pass 2 re-encodes it, so spend nothing here.
        .outputOptions(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-pix_fmt", "yuv420p", "-threads", "0"])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(slidePath);
    });

    // ── Pass 2: loop the slideshow under the avatar PiP; avatar drives length ─
    const pipW = Math.round((outW * 0.3) / 2) * 2;
    const margin = Math.round(outW * 0.03);

    // Circular mask for the avatar inset, generated once as a still and then
    // alphamerged each frame. Drawing the circle with geq directly on the video
    // would evaluate an expression per pixel per plane for the entire runtime —
    // on a 3:33 render that is billions of evaluations. As a single frame it is
    // free, and alphamerge is a cheap per-frame composite.
    const maskPath = join(dir, "pip-mask.png");
    const radius = pipW / 2;
    await new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input(`color=c=black:s=${pipW}x${pipW}`)
        .inputFormat("lavfi")
        .complexFilter(
          [`[0:v]format=gray,geq=lum='if(lte(hypot(X-${radius},Y-${radius}),${radius}),255,0)'[m]`],
          "m",
        )
        .outputOptions(["-frames:v", "1"])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(maskPath);
    });
    const fontsDir = srtPath ? await captionFontDir(dir) : null;
    const pass2Log: string[] = [];

    /**
     * The square cut for the circle. The middle of the picture, as always —
     * except on a Digital Twin, which is real footage of someone who moves:
     * there the square follows them across the frame (2026-10-24, the owner's
     * "not in circle most of the time"). Anything it can't read keeps the middle.
     */
    let squareCut = `[0:v]scale=${pipW}:${pipW}:force_original_aspect_ratio=increase,crop=${pipW}:${pipW},format=rgba[sq]`;
    /**
     * Chest up (2026-12-18): the picture is scaled so its top CHEST_UP fills
     * the circle, and the square is taken from just under the top edge.
     */
    const chest = opts.chestUp && !cut;
    const chestH = Math.round(pipW / CHEST_UP / 2) * 2;
    const chestTop = Math.round(chestH * CHEST_TOP);
    if (chest) {
      try {
        const { width: sw, height: sh } = await probeVideoSize(videoPath);
        if (sw > 0 && sh > 0) {
          const scaledW = Math.max(pipW, Math.round((chestH * sw) / sh / 2) * 2);
          squareCut = `[0:v]scale=${scaledW}:${chestH},crop=${pipW}:${pipW}:(iw-${pipW})/2:${chestTop},format=rgba[sq]`;
        }
      } catch (err) {
        console.warn("[composite-photos] chest-up framing skipped:", err instanceof Error ? err.message : err);
      }
    }
    if (opts.followSubject && !cut) {
      try {
        const { width: sw, height: sh } = await probeVideoSize(videoPath);
        const centres = sw > sh * 1.05 ? await trackSubjectX(videoPath) : null;
        if (centres && sh > 0) {
          // Chest up, the picture is scaled bigger, so the square is taken from it.
          const tall = chest ? chestH : pipW;
          const scaledW = Math.round((tall * sw) / sh / 2) * 2;
          squareCut = `[0:v]scale=${scaledW}:${tall},crop=${pipW}:${pipW}:${followCropX(centres, scaledW, pipW)}:${chest ? chestTop : 0},format=rgba[sq]`;
          console.log(`[composite-photos] circle follows the speaker (${centres.length} points, ${Math.round(Math.min(...centres) * 100)}–${Math.round(Math.max(...centres) * 100)}% across)`);
        }
      } catch (err) {
        console.warn("[composite-photos] speaker tracking skipped:", err instanceof Error ? err.message : err);
      }
    }
    /**
     * The contact card (2026-10-24, the owner's ask): the agent's name,
     * company, phone and website, and their logo, over the last few seconds
     * while the closing line is spoken, as the Video Agent's own card does.
     * Drawn here, in the pass that already re-encodes every frame, so it costs
     * nothing extra; in the left two thirds, clear of the circle. Skipped
     * whole if no font will load (drawtext without one fails the render).
     */
    const cardParts: string[] = [];
    let cardLogoPath: string | null = null;
    if (opts.endCard && opts.endCard.lines.length > 0) {
      try {
        const total = (await probeVideoSize(videoPath)).seconds;
        const headFont = await stageFont("ExtraBold", dir);
        const bodyFont = (await stageFont("SemiBold", dir)) ?? headFont;
        if (total > 8 && headFont) {
          const from = Math.max(0, total - CARD_SECONDS).toFixed(3);
          const when = `enable='between(t\\,${from}\\,${total.toFixed(3)})'`;
          const S = Math.min(outW, outH);
          const areaW = Math.round(outW * (cut?.cardWidth ?? 0.64));
          const headSize = Math.round(S * 0.062);
          const bodySize = Math.round(S * 0.042);
          let y = Math.round(outH * 0.3);
          if (opts.endCard.logoUrl) {
            const res = await fetch(opts.endCard.logoUrl, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
            if (res?.ok) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const sharp = ((await import("sharp")) as any).default;
              cardLogoPath = join(dir, "card-logo.png");
              // 1.5x since 2026-11-06 (the owner's ask); the words move down under it.
              const logoH = Math.round(S * 0.18);
              await fs.writeFile(cardLogoPath, await sharp(Buffer.from(await res.arrayBuffer()))
                .resize({ height: logoH, width: Math.round(areaW * 0.9), fit: "inside" }).png().toBuffer());
              y = Math.round(outH * 0.16) + logoH + Math.round(S * 0.04);
            }
          }
          let label = "base";
          opts.endCard.lines.forEach((line, i) => {
            const size = i === 0 ? headSize : bodySize;
            const font = i === 0 ? headFont : bodyFont;
            const out = `card${i}`;
            cardParts.push(
              `[${label}]drawtext=text='${escapeDrawtext(line)}':${font}fontsize=${size}:` +
              `fontcolor=white:borderw=2:bordercolor=black@0.5:box=1:boxcolor=black@0.55:boxborderw=${Math.round(size * 0.34)}:` +
              `x=(${areaW}-text_w)/2:y=${y}:${when}[${out}]`,
            );
            label = out;
            y += Math.round(size * (i === 0 ? 1.9 : 1.55));
          });
          // Small print under the contact lines: the Fair Housing notice on
          // listing videos, shown rather than spoken (2026-12-17).
          if (opts.endCard.notice) {
            const size = Math.round(S * 0.03);
            y += Math.round(S * 0.02);
            cardParts.push(
              `[${label}]drawtext=text='${escapeDrawtext(opts.endCard.notice)}':${bodyFont}fontsize=${size}:` +
              `fontcolor=white:borderw=1:bordercolor=black@0.5:box=1:boxcolor=black@0.55:boxborderw=${Math.round(size * 0.34)}:` +
              `x=(${areaW}-text_w)/2:y=${y}:${when}[cardnotice]`,
            );
            label = "cardnotice";
          }
          if (cardLogoPath) {
            cardParts.push(`[${label}][3:v]overlay=x=(${areaW}-overlay_w)/2:y=${Math.round(outH * 0.16)}:${when}:shortest=1[cardlogo]`);
            label = "cardlogo";
          }
          cardParts.push(`[${label}]null[outv]`);
          console.log(`[composite-photos] contact card over the last ${CARD_SECONDS}s (${opts.endCard.lines.length} lines${cardLogoPath ? " + logo" : ""})`);
        }
      } catch (err) {
        console.warn("[composite-photos] contact card skipped:", err instanceof Error ? err.message : err);
        cardParts.length = 0;
        cardLogoPath = null;
      }
    }
    const afterCaptions = cardParts.length ? "[base]" : "[outv]";

    /**
     * The speaker: a circle cut from the video, or a see-through twin where
     * they stand (2026-10-31). The WebM's see-through layer is only read by
     * the libvpx decoder; ffmpeg's own VP9 decoder drops it and the twin
     * would arrive on black.
     */
    let speaker: string[];
    let placed: string;
    if (cut) {
      // Chest up (2026-12-18): the see-through speaker made bigger, the lower
      // part below the frame's bottom edge, the body's right side where it was
      // (the body spans about 27–76% of the twin's own frame, see CUTOUT).
      const grow = opts.chestUp ? CUTOUT_CHEST_GROW : 1;
      const tw = Math.round((outW * cut.scale * grow) / 2) * 2;
      const th = Math.round((outH * cut.scale * grow) / 2) * 2;
      speaker = softenedCutout("[0:v]", tw, th, "[av]");
      const bodyRight = outW * cut.x + outW * cut.scale * 0.76;
      const x = opts.chestUp ? Math.round(bodyRight - tw * 0.76) : Math.round(outW * cut.x);
      const shown = opts.chestUp ? Math.round(th / grow) : th;
      placed = `${x}:${outH - shown}`;
    } else {
      // Square-crop the avatar, then punch it to a circle with the mask.
      speaker = [squareCut, `[sq][2:v]alphamerge[av]`];
      placed = `main_w-overlay_w-${margin}:main_h-overlay_h-${margin}`;
    }

    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg().input(videoPath);
      if (cut) cmd.inputOptions(["-c:v", "libvpx-vp9"]);
      cmd
        .input(slidePath)
        .inputOptions(["-stream_loop", "-1"]) // applies to slidePath (2nd input)
        .input(maskPath)
        .inputOptions(["-loop", "1"]); // still image — overlay's shortest=1 ends it
      // The card's logo, when there is one, is input 3.
      if (cardLogoPath) cmd.input(cardLogoPath).inputOptions(["-loop", "1"]);
      cmd
        .complexFilter([
          ...speaker,
          // Captions burn last so they sit over the avatar inset, not under it.
          `[1:v][av]overlay=${placed}:shortest=1` +
            (srtPath
              ? `[comp];[comp]${subtitlesFilter(srtPath, fontsDir, captionStyle(outW, outH, true, cut?.clearRight))}${afterCaptions}`
              : afterCaptions),
          ...cardParts,
        ])
        .on("stderr", (line: string) => { if (/fontselect|font provider/i.test(line)) pass2Log.push(line); })
        // This encodes the full length of the avatar video — the one step that
        // has to stay inside the function's time budget.
        //
        // The preset depends on what is behind the avatar, because the two
        // compress nothing alike. A photo slideshow is nearly static, so
        // ultrafast already lands ~7MB. Real stock footage is all motion:
        // measured on a 3:33 render, ultrafast/crf26 produced 125MB while
        // veryfast/crf28 produced 32.6MB for two extra seconds. Paying those
        // seconds is obviously right — the alternative is uploading and then
        // serving a 125MB file.
        .outputOptions([
          "-map", "[outv]",
          "-map", "0:a?",
          "-c:v", "libx264",
          // Any moving footage in the mix pushes the output size up, so the
          // tighter setting applies as soon as one clip is present.
          ...(downloaded.some((d) => d.kind === "clip")
            ? ["-preset", "veryfast", "-crf", "28"]
            : ["-preset", "ultrafast", "-crf", "26"]),
          "-pix_fmt", "yuv420p",
          "-threads", "0",
          "-c:a", "aac",
          "-b:a", "192k",
        ])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(outPath);
    });

    const out = await fs.readFile(outPath);
    const photoCount = downloaded.filter((d) => d.kind === "photo").length;
    console.log(
      `[composite-photos] Composited ${photoCount} photo(s) + ${n - photoCount} clip(s) ` +
      `into ${outW}x${outH} video in ${Math.round((Date.now() - startedAt) / 1000)}s ` +
      `(${(out.length / 1024 / 1024).toFixed(1)} MB)` +
      (srtPath ? ` · captions: ${fontReport(pass2Log)}` : " · no captions"),
    );
    return out;
  } catch (err) {
    console.error("[composite-photos] Failed, keeping plain avatar video:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Burn captions into a video that has no b-roll.
 *
 * When compositing runs, captions ride along in pass 2 for free — that pass
 * re-encodes every frame anyway. This is the other case: avatar-only renders,
 * where captions mean adding a full re-encode that would not otherwise happen.
 * It keeps the frame at its original size (no b-roll means nothing to downscale
 * for) and uses veryfast, since a talking head compresses well.
 *
 * Returns null on any failure so the caller keeps the un-captioned video.
 */
/**
 * A see-through twin (a WebM) put full height on the studio color as an MP4
 * (2026-10-31). The fallback when there is nothing to stand in front of, or
 * the layering failed: a WebM is never the finished video, because iPhones
 * can't play it. Captions are burned afterwards by burnSubtitles, as for any
 * video with no b-roll. Returns null on failure.
 */
export async function flattenCutout(
  videoBuffer: Buffer,
  width: number,
  height: number,
): Promise<Buffer | null> {
  const startedAt = Date.now();
  const dir = join(tmpdir(), `flatten-${randomUUID()}`);
  const { w: outW, h: outH } = outputSize(width, height);
  try {
    await fs.mkdir(dir, { recursive: true });
    const inPath = join(dir, "in.webm");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(inPath, videoBuffer);
    await new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input(inPath)
        .inputOptions(["-c:v", "libvpx-vp9"])
        .input(`color=c=0x${CUTOUT_FALLBACK_COLOR}:s=${outW}x${outH}:r=25`)
        .inputFormat("lavfi")
        .complexFilter([
          ...softenedCutout("[0:v]", outW, outH, "[tw]"),
          `[1:v][tw]overlay=0:0:shortest=1,format=yuv420p[outv]`,
        ])
        .outputOptions([
          "-map", "[outv]", "-map", "0:a?",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-threads", "0",
          "-c:a", "aac", "-b:a", "192k",
        ])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(outPath);
    });
    const out = await fs.readFile(outPath);
    console.log(`[composite-photos] See-through twin put on the studio color in ${Math.round((Date.now() - startedAt) / 1000)}s`);
    return out;
  } catch (err) {
    console.error("[composite-photos] Couldn't flatten the see-through twin:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** How loud a file's sound is (mean and peak, dB), over its first `seconds`. Null if it has none. */
async function loudness(file: string, seconds = 60): Promise<{ mean: number; max: number } | null> {
  let mean: number | null = null, max: number | null = null;
  await new Promise<void>((resolve) => {
    ffmpeg(file)
      .outputOptions(["-t", String(seconds), "-vn", "-af", "volumedetect", "-f", "null"])
      .on("stderr", (line: string) => {
        const m = line.match(/mean_volume:\s*(-?[\d.]+) dB/); if (m) mean = Number(m[1]);
        const x = line.match(/max_volume:\s*(-?[\d.]+) dB/); if (x) max = Number(x[1]);
      })
      .on("end", () => resolve())
      .on("error", () => resolve())
      .save(process.platform === "win32" ? "NUL" : "/dev/null");
  });
  return mean !== null && max !== null ? { mean, max } : null;
}

export async function prependClip(
  videoBuffer: Buffer,
  /** The opening shot, downloaded straight away. Its own sound is dropped unless keepSound. */
  clipUrl: string,
  clipSeconds: number,
  /** A talking opener (2026-11-03): keep its voice. Falls back to silence if it has no sound. */
  keepSound = false,
): Promise<Buffer | null> {
  const startedAt = Date.now();
  const dir = join(tmpdir(), `opener-${randomUUID()}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    const inPath = join(dir, "in.mp4");
    const clipPath = join(dir, "clip.mp4");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(inPath, videoBuffer);
    const res = await fetch(clipUrl, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`opener download HTTP ${res.status}`);
    await fs.writeFile(clipPath, Buffer.from(await res.arrayBuffer()));
    const { width: w, height: h } = await probeVideoSize(inPath);
    if (!w || !h) throw new Error("couldn't read the video's size");
    const W = Math.round(w / 2) * 2, H = Math.round(h / 2) * 2;
    const d = Math.max(1, clipSeconds).toFixed(3);
    // A talking opener comes back about 8 dB quieter than the video (2026-11-03
    // test): brought up (or down) to the video's level, never past -1 dB peak.
    let gain = 0;
    if (keepSound) {
      const [c, m] = await Promise.all([loudness(clipPath, 20), loudness(inPath, 60)]);
      if (c && m && c.mean > -70) gain = Math.max(-10, Math.min(15, m.mean - c.mean, -1 - c.max));
      if (gain) console.log(`[composite-photos] Opener voice ${gain > 0 ? "+" : ""}${gain.toFixed(1)} dB to match the video`);
    }
    const level = Math.abs(gain) >= 0.5 ? `,volume=${gain.toFixed(1)}dB` : "";
    const joinClip = (withSound: boolean) => new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input(clipPath)
        .input(inPath)
        .complexFilter([
          `[0:v]trim=duration=${d},setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=25,format=yuv420p[cv]`,
          // Its own voice, padded or cut to the shot's length, or silence.
          withSound
            ? `[0:a]aresample=48000,aformat=channel_layouts=stereo${level},apad,atrim=duration=${d},asetpts=PTS-STARTPTS[ca]`
            : `aevalsrc=0:c=stereo:s=48000:d=${d}[ca]`,
          `[1:v]scale=${W}:${H},setsar=1,fps=25,format=yuv420p[mv]`,
          `[1:a]aresample=48000,aformat=channel_layouts=stereo[ma]`,
          `[cv][ca][mv][ma]concat=n=2:v=1:a=1[outv][outa]`,
        ])
        .outputOptions([
          "-map", "[outv]", "-map", "[outa]",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p", "-threads", "0",
          "-c:a", "aac", "-b:a", "192k",
        ])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(outPath);
    });
    let spoke = keepSound;
    if (keepSound) {
      await joinClip(true).catch(async (err) => {
        console.warn("[composite-photos] Opener's own sound couldn't be used, joining it silent:", err instanceof Error ? err.message : err);
        spoke = false;
        await joinClip(false);
      });
    } else {
      await joinClip(false);
    }
    const out = await fs.readFile(outPath);
    console.log(`[composite-photos] Opener put first (${d}s${spoke ? ", talking" : ""}) in ${Math.round((Date.now() - startedAt) / 1000)}s`);
    return out;
  } catch (err) {
    console.error("[composite-photos] Opener skipped, keeping the video as it was:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function burnSubtitles(
  videoBuffer: Buffer,
  srtPath: string,
  width: number,
  height: number,
): Promise<Buffer | null> {
  const startedAt = Date.now();
  const dir = join(tmpdir(), `subs-${randomUUID()}`);
  try {
    await fs.mkdir(dir, { recursive: true });
    const inPath = join(dir, "in.mp4");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(inPath, videoBuffer);

    const fontsDir = await captionFontDir(dir);
    const burnLog: string[] = [];
    await new Promise<void>((resolve, reject) => {
      ffmpeg()
        .input(inPath)
        .complexFilter([
          `[0:v]${subtitlesFilter(srtPath, fontsDir, captionStyle(width, height, false))}[outv]`,
        ])
        .on("stderr", (line: string) => { if (/fontselect|font provider/i.test(line)) burnLog.push(line); })
        .outputOptions([
          "-map", "[outv]",
          "-map", "0:a?",
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "26",
          "-pix_fmt", "yuv420p",
          "-threads", "0",
          "-c:a", "copy",
        ])
        .on("end", () => resolve())
        .on("error", (err) => reject(err))
        .save(outPath);
    });

    const out = await fs.readFile(outPath);
    console.log(`[composite-photos] Burned captions into ${width}x${height} video in ${Math.round((Date.now() - startedAt) / 1000)}s (${(out.length / 1024 / 1024).toFixed(1)} MB) · ${fontReport(burnLog)}`);
    return out;
  } catch (err) {
    console.error("[composite-photos] Caption burn failed, keeping plain video:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
