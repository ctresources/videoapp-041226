import { UPLOAD_PHOTO_LIMIT } from "@/lib/utils/render-limits";
import { needsBlurFill } from "@/lib/utils/fit-rule";

/** Skin smoothing on the speaker: off, light or more. */
export type SmoothSkin = "off" | "light" | "more";

/**
 * Branded Look record-time compositing.
 *
 * Draws the camera feed through a canvas and burns overlays directly into
 * the recording as it happens — logo watermark, name/brokerage lower bar,
 * live captions, an optional music bed, and a 3-second branded end card.
 * The output of init() is a MediaStream (canvas video + mixed audio) that
 * feeds both the on-screen preview and the MediaRecorder, so what the user
 * sees is exactly what gets recorded. No post-processing, no vendors.
 *
 * Callers MUST keep the plain (non-composited) path as fallback: construction
 * or init() can throw, and isSupported() gates the feature entirely.
 *
 * The `unbranded` option produces the cut most MLS boards require of listing
 * media: no logo, no name bar, no licence, no contact end card. It is not the
 * same as switching the composite off — music, photo b-roll and burned-in
 * captions all survive, because none of those identify the agent.
 */

export interface BrandInfo {
  name?: string | null;
  brokerage?: string | null;
  license?: string | null;
  phone?: string | null;
  city?: string | null;
  state?: string | null;
  logoUrl?: string | null;
  headshotUrl?: string | null;
}

/**
 * How loud the music bed sits under the voice, which is held at 1.0.
 *
 * "quiet" is what every video used to get, and it was too far down to hear on
 * phone speakers — present in the file, absent in the room. Medium is the
 * default now. Loud is for footage with little or no speech in it, where the
 * bed is carrying the video rather than sitting under it.
 */
export type MusicLevel = "quiet" | "medium" | "loud";
// Lowered 2026-12-10 (the owner: "the music is still too loud"), about -4 dB each.
const MUSIC_GAIN: Record<MusicLevel, number> = {
  quiet: 0.06,
  medium: 0.15,
  loud: 0.3,
};

function loadImage(url: string, timeoutMs = 3000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}

// B-roll pacing. The lead-in keeps the speaker full-frame long enough to land
// their opening line before the first photo takes the background.
const BROLL_LEAD_IN_MS = 8000;
// How long any one photo holds — the ceiling when photos follow the script,
// and the interval when they run on the clock in constant-speed mode. Tuned by
// ear across real takes: spreading photos evenly over a long script parked each
// one for ~14s and read as a stall, while 6s and 8.5s both still felt rushed.
// The Ken Burns move is paced to the same figure, so it sets motion speed too.
const BROLL_HOLD_MS = 10000;
const BROLL_FADE_MS = 700;
const BROLL_ZOOM = 0.2; // Ken Burns push over each photo's hold
const BROLL_PAN = 0.5;  // share of the spare margin the drift travels
// Drift directions cycled per photo so consecutive shots don't move alike.
const BROLL_PANS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [1, 1], [-1, 0], [0, -1]];

function wrapText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars && line) {
      lines.push(line.trim());
      line = w;
    } else {
      line = (line + " " + w).trim();
    }
  }
  if (line) lines.push(line.trim());
  return lines;
}

export class BrandedComposite {
  stream: MediaStream | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private raf = 0;
  /**
   * A clock that keeps going while this tab is hidden.
   *
   * The frames are drawn on requestAnimationFrame, which the browser stops
   * for a tab you are not looking at. That never mattered for a camera take,
   * where you watch yourself, but a screen recording is made by switching to
   * the window you are showing: the recording froze on the last frame drawn
   * before you left (2026-10-14). A worker's timer is not stopped, so it
   * draws the frames while the tab is hidden and rAF takes over again on the
   * way back.
   */
  private ticker: Worker | null = null;
  /** When a frame was last drawn, by either clock, so the worker only fills gaps. */
  private lastDrawAt = 0;
  /** Hands the drawn frame to the recording, when frames follow the camera's clock (see build). */
  private pushFrame: (() => void) | null = null;
  /** When the camera last sent a frame, and whether its signal was given up on (see build). */
  private lastCameraFrameAt = 0;
  private pacingLost = false;
  private onPacingLost: (() => void) | null = null;
  /** Draws a frame and, on the camera's clock, puts it in the recording. */
  private paint(W: number, H: number) {
    this.drawFrame(W, H);
    this.pushFrame?.();
  }
  private audioCtx: AudioContext | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private logo: HTMLImageElement | null = null;
  private headshot: HTMLImageElement | null = null;
  private caption = { text: "", at: 0 };
  private endCardLatched = false;
  private destroyed = false;
  private hasDrawnFrame = false;
  private photos: HTMLImageElement[] = [];
  /**
   * A video playing behind the speaker, in place of the photo b-roll.
   *
   * The second of the two video elements this class can be juggling, and the
   * reason the b-roll ticker had to grow a second branch: photos are stills
   * held on a clock we control, while this has a clock of its own that keeps
   * running whether or not anything is being recorded.
   */
  private brollVideoEl: HTMLVideoElement | null = null;
  /** When the clip was handed the background, for the fade in. 0 = not yet. */
  private brollVideoAt = 0;
  /**
   * An opener: the clip fills the frame for the first few seconds of the
   * take, with a title over it, before the speaker appears. 0 = none.
   *
   * The same clip that later plays behind the speaker, from its start, so
   * nothing extra is loaded and the two are plainly the same footage.
   */
  private openerMs = 0;
  /**
   * A shared screen, filling the frame, for a screen recording (2026-10-14).
   *
   * Like the clip b-roll but live, so none of its clock-keeping applies, and
   * shown whole rather than cropped: cutting the edges off a screen loses the
   * menus and numbers it was shared to show. The speaker sits in the corner
   * circle when `screenBubble` is on.
   */
  private screenEl: HTMLVideoElement | null = null;
  private screenBubble = true;
  private openerTitle = "";
  private openerActive = false;
  private brollElapsed = 0;
  private brollLastTick = 0;
  private brollRunning = false;
  private brollIndex = -1;
  private prevIndex: number | null = null;
  private brollShownAt = 0;
  private brollPass = 0;
  private scriptProgress: number | null = null;
  /** Frames are coming from a file rather than a live camera. */
  private fromFile = false;
  /** Skin smoothing on the speaker (2026-10-16); see drawSpeaker. */
  private smoothSkin: SmoothSkin = "off";
  private smoothCanvas: HTMLCanvasElement | null = null;
  /** A tiny canvas the blurred backdrop is drawn through (fit-rule.ts, 2026-10-24). */
  private blurCanvas: HTMLCanvasElement | null = null;
  /** Set when the chosen music never loaded, so the caller can say so rather
   *  than letting the user record in silence expecting a soundtrack. */
  musicUnavailable = false;

  constructor(
    private brand: BrandInfo,
    private musicUrl: string | null,
    private photoUrls: string[] = [],
    /**
     * Suppresses everything that identifies the agent — logo watermark, name
     * bar, licence line and the contact end card. The brand info is still
     * accepted and simply goes undrawn, so the caller does not have to hold two
     * shapes of the same object.
     */
    private unbranded = false,
    /** How loud the music bed sits under the voice. Ignored without music. */
    private musicLevel: MusicLevel = "medium",
    /**
     * The shape to record in, rather than the shape the camera happens to be.
     *
     * Without this the canvas copied the video element's own dimensions, so a
     * phone held upright recorded 9:16 and a laptop recorded 16:9 and nobody
     * ever chose — the format was a by-product of how you were holding the
     * device. Given a target, the camera is fitted INTO it instead.
     */
    private targetShape: { width: number; height: number } | null = null,
  ) {}

  /**
   * Whether a contact card will be drawn at the end.
   *
   * Callers hold the recorder open for ~3s after beginEndCard() so the card
   * lands in the file. With no card to wait for, that pause is three seconds of
   * dead footage — so they ask first rather than assuming.
   */
  get showsEndCard(): boolean { return !this.unbranded; }

  /**
   * The recording's real pixel dimensions, once init() has run.
   *
   * The canvas takes its shape from the source — a landscape clip records
   * landscape, a phone held upright records portrait — and nothing else in the
   * app knows that. Callers file the video under a video_type, and the default
   * is a 9:16 reel, so a landscape take was being labelled vertical and played
   * back letterboxed inside a portrait frame. This is how they label it
   * honestly instead.
   */
  get dimensions(): { width: number; height: number } | null {
    if (!this.canvas) return null;
    return { width: this.canvas.width, height: this.canvas.height };
  }

  static isSupported(): boolean {
    return (
      typeof HTMLCanvasElement !== "undefined" &&
      typeof (HTMLCanvasElement.prototype as unknown as { captureStream?: unknown }).captureStream === "function"
    );
  }

  /**
   * Off-screen but *attached*. A detached <video> is not guaranteed to decode
   * frames — it can sit at readyState 0 forever, which made drawFrame fall
   * through to its black fill and record a black video with only the overlays
   * on top. display:none suspends decoding for the same reason, so the element
   * is parked off-screen instead.
   */
  private mountVideoElement(source: MediaStream | string, forceMuted = false): HTMLVideoElement {
    const el = document.createElement("video");
    // A live camera is muted on purpose — its audio is captured from the mic
    // track, and playing it back would echo. A FILE's audio is the audio, and
    // it is read out of the element itself, so muting it here would record a
    // silent video.
    //
    // forceMuted is the third case: a file whose narration is being replaced.
    // The old audio must not reach the recording OR the room — the speaker is
    // reading over the top of it, and hearing themselves from a week ago is
    // impossible to talk through.
    el.muted = typeof source !== "string" || forceMuted;
    el.playsInline = true;
    el.autoplay = true;
    el.style.cssText =
      "position:fixed;top:-9999px;left:-9999px;width:2px;height:2px;opacity:0;pointer-events:none;";
    if (typeof source === "string") el.src = source;
    else el.srcObject = source;
    document.body.appendChild(el);
    return el;
  }

  /**
   * Resolves once the element actually has a frame to draw. Rejecting here is
   * what lets the caller fall back to the plain recording path — a plain video
   * is a far better outcome than a branded black one.
   */
  private static waitForFirstFrame(el: HTMLVideoElement, timeoutMs = 5000): Promise<void> {
    if (el.readyState >= 2 && el.videoWidth > 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        el.removeEventListener("loadeddata", onReady);
        el.removeEventListener("error", onFail);
      };
      const onReady = () => { cleanup(); resolve(); };
      const onFail = () => { cleanup(); reject(new Error("Camera produced no frames")); };
      const timer = setTimeout(onFail, timeoutMs);
      el.addEventListener("loadeddata", onReady);
      el.addEventListener("error", onFail);
    });
  }

  /**
   * readyState only says frames are decoding, not that we can actually read
   * them. Some GPU/driver combinations hand a perfectly good MediaStream to
   * MediaRecorder while every <video> element and canvas readback comes out
   * pure black — Chrome with graphics acceleration on flaky drivers is the
   * common case. That is invisible to every other check, so look at the pixels.
   */
  private static async assertFramesReadBack(videoEl: HTMLVideoElement): Promise<void> {
    const probe = document.createElement("canvas");
    probe.width = 64;
    probe.height = 36;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    if (!pctx) return; // Can't inspect — don't block the feature on it.

    for (let attempt = 0; attempt < 5; attempt++) {
      pctx.drawImage(videoEl, 0, 0, probe.width, probe.height);
      let brightest = 0;
      try {
        const { data } = pctx.getImageData(0, 0, probe.width, probe.height);
        for (let i = 0; i < data.length; i += 4) {
          const lum = data[i] + data[i + 1] + data[i + 2];
          if (lum > brightest) brightest = lum;
        }
      } catch {
        return; // Readback blocked for another reason — not ours to judge.
      }
      // Even a capped lens or a dark room carries sensor noise. An all-zero
      // readback across 2,304 pixels means the frames never crossed over.
      if (brightest > 6) return;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error("Camera frames read back black");
  }

  /** Builds the composite pipeline from the raw camera stream. */
  /**
   * @param source a live camera MediaStream, or an object URL for a file the
   *   user already shot. The overlays, b-roll and music are identical either
   *   way — only where the frames and the audio come from differs.
   * @param opts.narrateWith a microphone stream that REPLACES the file's own
   *   audio. The picture still comes from the file; the footage plays muted
   *   while the speaker reads over it. Meaningless for a live camera, whose
   *   audio is already the microphone.
   * @param opts.brollVideo an object URL for a clip that plays BEHIND a live
   *   camera, with the speaker in the corner — the moving equivalent of the
   *   photo b-roll, and it takes precedence over the photos when both are
   *   given. Always silent: the speaker is the one talking. Must be an object
   *   URL or same-origin, or it taints the canvas and nothing can be recorded.
   */
  async init(
    source: MediaStream | string,
    opts?: {
      narrateWith?: MediaStream | null;
      brollVideo?: string | null;
      /** Open the take on the clip, full screen, for this long, under this title. Needs `brollVideo`. */
      opener?: { seconds: number; title: string } | null;
      /** A shared screen to record, filling the frame. Takes precedence over every b-roll. */
      screen?: MediaStream | null;
      /** Show the camera in the corner circle over the screen. */
      cameraBubble?: boolean;
    },
  ): Promise<MediaStream> {
    try {
      return await this.build(
        source, opts?.narrateWith ?? null, opts?.brollVideo ?? null, opts?.opener ?? null,
        opts?.screen ?? null, opts?.cameraBubble ?? true,
      );
    } catch (err) {
      // Never leave a half-built pipeline (or its mounted element) behind —
      // the caller drops its reference and falls back to the plain path.
      this.destroy();
      this.destroyed = false;
      throw err;
    }
  }

  private async build(
    source: MediaStream | string,
    narrateWith: MediaStream | null,
    brollVideo: string | null,
    opener: { seconds: number; title: string } | null = null,
    screen: MediaStream | null = null,
    cameraBubble = true,
  ): Promise<MediaStream> {
    const fromFile = typeof source === "string";
    this.fromFile = fromFile;
    const track = fromFile ? null : source.getVideoTracks()[0];
    const settings = track?.getSettings() ?? {};

    const videoEl = this.mountVideoElement(source, !!narrateWith);
    this.videoEl = videoEl;
    // Muted playback of a local stream shouldn't be blocked, but the frame
    // wait below is the real gate either way.
    try { await videoEl.play(); } catch { /* fall through to the frame wait */ }
    await BrandedComposite.waitForFirstFrame(videoEl);
    await BrandedComposite.assertFramesReadBack(videoEl);

    // The element's own dimensions are the source of truth — getSettings() can
    // come back empty on some devices, which silently forced a 1280x720 canvas.
    // The source's own size, still needed for the crop maths below.
    const srcW = videoEl.videoWidth || settings.width || 1280;
    const srcH = videoEl.videoHeight || settings.height || 720;
    // The recording's size: the requested shape when there is one, otherwise
    // the source, which is how this behaved before shapes could be chosen.
    const W = this.targetShape?.width ?? srcW;
    const H = this.targetShape?.height ?? srcH;

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.canvas = canvas;
    this.ctx = ctx;

    // Brand assets — recording still works if either fails to load
    const [logo, headshot] = await Promise.all([
      this.brand.logoUrl ? loadImage(this.brand.logoUrl) : Promise.resolve(null),
      this.brand.headshotUrl ? loadImage(this.brand.headshotUrl) : Promise.resolve(null),
    ]);
    this.logo = logo;
    this.headshot = headshot;

    // loadImage requests these with crossOrigin, so anything not CORS-clean
    // fails here and is dropped rather than tainting the canvas at draw time —
    // a tainted canvas cannot be recorded at all. /api/photos/rehost exists to
    // make scraped photos survive this filter.
    const loadedPhotos = await Promise.all(
      this.photoUrls.slice(0, UPLOAD_PHOTO_LIMIT).map((u) => loadImage(u, 6000)),
    );
    this.photos = loadedPhotos.filter((p): p is HTMLImageElement => p !== null);

    // The moving b-roll. Loaded but not started — it takes the background
    // after the lead-in, and starting it now would mean its opening seconds
    // played to nobody.
    //
    // A failure here drops the b-roll and nothing else: the take is a person
    // talking to camera, and losing the background behind them is a far better
    // outcome than losing the recording.
    if (brollVideo) {
      try {
        const el = this.mountVideoElement(brollVideo, true);
        el.loop = true;      // a clip shorter than the take runs again
        el.preload = "auto"; // decoded and ready, so the handover is not a stall
        await BrandedComposite.waitForFirstFrame(el, 6000);
        // Wound back rather than merely paused: mountVideoElement autoplays,
        // so by now it has usually played a fraction of a second to nobody.
        el.pause();
        try { el.currentTime = 0; } catch { /* seeking unsupported — start late */ }
        this.brollVideoEl = el;
        // Only with a clip to open on. Never when narrating over a file: that
        // take's opening seconds are the file's own.
        if (opener && !fromFile) {
          this.openerMs = Math.max(0, Math.min(10, opener.seconds)) * 1000;
          this.openerTitle = (opener.title || "").trim().slice(0, 90);
        }
      } catch (err) {
        console.warn("[branded-recorder] video b-roll unavailable:", err);
        this.brollVideoEl?.remove();
        this.brollVideoEl = null;
      }
    }

    // The shared screen. Unlike the b-roll, losing it is losing the
    // recording, so a failure here is the caller's to report.
    if (screen) {
      const el = this.mountVideoElement(screen, true);
      await BrandedComposite.waitForFirstFrame(el, 6000);
      this.screenEl = el;
      this.screenBubble = cameraBubble;
    }

    // Audio: the source's own, optionally mixed with a ducked music bed.
    //
    // A file has no audio track to take directly — its sound lives inside the
    // element — so a graph is built even without music, purely to get a track
    // out. Note that createMediaElementSource REDIRECTS the element's audio
    // into the graph: once called, the element stops feeding the speakers, so
    // everything wanted in the recording has to be connected to `dest`.
    //
    // Three sources, not two. A live camera speaks through its microphone
    // track; a file normally speaks for itself, out of the element; and a
    // re-recorded voiceover is a file whose narration comes from a microphone
    // instead, with the footage muted. The last is why this is a lookup rather
    // than a `fromFile` branch — whether the clip has audio of its own never
    // decides anything, only where the voice is coming from does.
    const voiceStream: MediaStream | null =
      narrateWith ?? (fromFile ? null : (source as MediaStream));
    const useFileAudio = fromFile && !narrateWith;

    let audioTrack = voiceStream?.getAudioTracks()[0] ?? null;
    // A graph exists to mix music in, or to get a track out of an element that
    // has no track of its own. A microphone already is a track.
    const needsGraph = !!this.musicUrl || useFileAudio;
    if (needsGraph) {
      // Load the track before wiring any of it up. A src that 404s or is
      // unreadable still yields a working graph that outputs pure silence, so
      // the recording came out with no music and nothing said why.
      let musicEl: HTMLAudioElement | null = null;
      let musicReady = false;
      if (this.musicUrl) {
        musicEl = new Audio();
        musicEl.crossOrigin = "anonymous";
        musicEl.loop = true;
        musicEl.src = this.musicUrl;
        const el = musicEl;
        musicReady = await new Promise<boolean>((resolve) => {
          /**
           * Twenty seconds, not five.
           *
           * /api/music/track resolves the preset against HeyGen's catalog and
           * then proxies the audio through our own origin, and a cold request
           * routinely takes longer than five seconds — the route itself is
           * allowed sixty. So a perfectly good track was being written off as
           * unavailable and the video recorded in silence, while the request
           * that would have delivered it was still in flight.
           */
          const timer = setTimeout(() => resolve(false), 20000);
          const ready = () => { clearTimeout(timer); resolve(true); };
          // Whichever arrives first. A streamed response with no Content-Length
          // can sit a long way short of `canplay` while already holding plenty
          // of audio to start on.
          el.addEventListener("canplay", ready, { once: true });
          el.addEventListener("loadeddata", ready, { once: true });
          el.addEventListener("error", () => { clearTimeout(timer); resolve(false); }, { once: true });
          el.load();
        });
        if (!musicReady) this.musicUnavailable = true;
      }

      // A file still needs the graph even with no music, to get an audio track
      // out of the element at all.
      if (!musicReady && !useFileAudio) {
        // nothing to build — the mic track already stands on its own
      } else try {
        const audioCtx = new AudioContext();
        const dest = audioCtx.createMediaStreamDestination();

        // Audio tracks ONLY. Handing the full camera stream to a
        // MediaStreamAudioSourceNode makes Chrome stall video rendering on the
        // element playing that same stream — which silently emptied the
        // picture-in-picture while photos and audio carried on fine. The node
        // has no use for the video track regardless.
        const voiceSrc = useFileAudio
          // The file's own soundtrack. From here it reaches the recording only
          // through this graph — the element no longer plays to the speakers.
          ? audioCtx.createMediaElementSource(videoEl)
          : audioCtx.createMediaStreamSource(new MediaStream(voiceStream!.getAudioTracks()));
        const voiceGain = audioCtx.createGain();
        voiceGain.gain.value = 1.0;
        voiceSrc.connect(voiceGain).connect(dest);

        if (musicReady && musicEl) {
          const musicSrc = audioCtx.createMediaElementSource(musicEl);
          const musicGain = audioCtx.createGain();
          musicGain.gain.value = MUSIC_GAIN[this.musicLevel] ?? MUSIC_GAIN.medium;
          musicSrc.connect(musicGain).connect(dest);
          this.musicEl = musicEl;
        }

        this.audioCtx = audioCtx;
        audioTrack = dest.stream.getAudioTracks()[0];
      } catch {
        // Music mixing failed — record voice-only rather than aborting
        this.audioCtx = null;
        this.musicEl = null;
        this.musicUnavailable = true;
      }
    }

    // Re-check the picture now the audio graph exists. The first check runs
    // before any of this is wired, so anything here that disturbs video
    // rendering — as createMediaStreamSource on a full camera stream does —
    // would otherwise sail through and record a faceless video.
    await BrandedComposite.assertFramesReadBack(videoEl);

    /**
     * Frames on the camera's own clock (2026-12-02, the owner: "static, not
     * smooth"). The picture used to be drawn on the screen's clock
     * (requestAnimationFrame) while the camera ran on its own and the
     * recording sampled the canvas on a third, so a take came out at ~27 fps
     * with frames 10 to 70 ms apart instead of an even 33. Now each new
     * camera frame is drawn as it arrives (requestVideoFrameCallback) and
     * handed to the recording at once (captureStream(0) + requestFrame), so
     * the recording gets exactly the camera's frames, evenly spaced.
     *
     * Only for a live camera on its own: a shared screen sends frames only
     * when it changes and a file plays on its own timing, so those keep the
     * old clock, as does a browser without either call.
     */
    type PacedVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    const pacer = videoEl as PacedVideo;
    const paced = !fromFile && !screen && typeof pacer.requestVideoFrameCallback === "function";
    const canvasStream = (canvas as unknown as { captureStream: (fps?: number) => MediaStream }).captureStream(paced ? 0 : 30);
    const canvasTrack = canvasStream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
    this.pushFrame = paced && typeof canvasTrack?.requestFrame === "function" ? () => canvasTrack.requestFrame!() : null;
    const tracks = [...canvasStream.getVideoTracks()];
    if (audioTrack) tracks.push(audioTrack);
    this.stream = new MediaStream(tracks);

    if (this.pushFrame) {
      const onCameraFrame = () => {
        if (this.destroyed || this.pacingLost) return;
        this.lastCameraFrameAt = performance.now();
        this.paint(W, H);
        pacer.requestVideoFrameCallback!(onCameraFrame);
      };
      this.lastCameraFrameAt = performance.now();
      this.paint(W, H);
      pacer.requestVideoFrameCallback!(onCameraFrame);
      // Safety: if the camera's frame signal goes quiet while the page is on
      // screen (a browser that doesn't send it for an off-screen element),
      // draw on the screen's clock instead, still handing each frame over.
      this.onPacingLost = () => {
        const draw = () => {
          if (this.destroyed) return;
          this.paint(W, H);
          this.raf = requestAnimationFrame(draw);
        };
        draw();
      };
    } else {
      const draw = () => {
        if (this.destroyed) return;
        this.drawFrame(W, H);
        this.raf = requestAnimationFrame(draw);
      };
      draw();
    }

    try {
      const src = URL.createObjectURL(new Blob(["setInterval(function(){postMessage(0)},33)"], { type: "text/javascript" }));
      const ticker = new Worker(src);
      URL.revokeObjectURL(src);
      // Whenever the picture has gone stale, not only when the tab says it is
      // hidden. A window that is open but covered by another, or a recorder
      // window beside the one being shown, can have its animation frames
      // slowed or stopped without the page being told; that froze a screen
      // recording at 3:02 while the voice ran on to 4:13 (2026-10-14).
      ticker.onmessage = () => {
        if (this.destroyed) return;
        const now = performance.now();
        // The camera's frame signal stopped while the page is showing: back
        // to the screen's clock for the rest of this camera session.
        if (this.pushFrame && !this.pacingLost && document.visibilityState === "visible" && now - this.lastCameraFrameAt > 400) {
          this.pacingLost = true;
          console.warn("[branded-recorder] camera frame signal quiet; drawing on the screen's clock");
          this.onPacingLost?.();
        }
        // With frames on the camera's clock this only steps in when the camera
        // stalls or the tab is hidden, so the take never freezes.
        if (now - this.lastDrawAt > (this.pushFrame && !this.pacingLost ? 80 : 60)) this.paint(W, H);
      };
      this.ticker = ticker;
    } catch {
      // No workers: frames stop while the tab is hidden, as they always did.
    }

    return this.stream;
  }

  setCaption(text: string) {
    this.caption = { text, at: performance.now() };
  }

  /** Changes the skin smoothing live; the preview and the take both follow. */
  setSmoothSkin(level: SmoothSkin) {
    this.smoothSkin = level;
  }

  /**
   * Draws the speaker, smoothed when Smooth skin is on.
   *
   * A face-tracking beauty filter is too heavy to run on a phone while it is
   * also recording, so this is the cheap kind: a shrunk copy of the same frame
   * (shrinking is the blur, and works in every browser, unlike ctx.filter) is
   * laid back over it with "lighten", which only ever brightens. Fine lines,
   * shadows and blemishes are darker than the skin around them, so they are
   * what it lifts; highlights are left alone. Light is subtle, More stronger.
   */
  private drawSpeaker(
    v: HTMLVideoElement,
    sx: number, sy: number, sw: number, sh: number,
    dx: number, dy: number, dw: number, dh: number,
  ) {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.drawImage(v, sx, sy, sw, sh, dx, dy, dw, dh);
    if (this.smoothSkin === "off") return;

    const more = this.smoothSkin === "more";
    const shrink = more ? 6 : 5;
    const w = Math.max(1, Math.round(dw / shrink));
    const h = Math.max(1, Math.round(dh / shrink));
    const c = this.smoothCanvas ?? (this.smoothCanvas = document.createElement("canvas"));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const sctx = c.getContext("2d");
    if (!sctx) return;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);

    // Multiplied in, so a speaker that is dissolving out stays dissolving.
    const alpha = ctx.globalAlpha * (more ? 0.55 : 0.4);
    ctx.save();
    ctx.globalCompositeOperation = "lighten";
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, 0, 0, w, h, dx, dy, dw, dh);
    ctx.restore();
  }

  startMusic() {
    this.audioCtx?.resume().catch(() => {});
    this.musicEl?.play().catch(() => {});
  }
  pauseMusic() { this.musicEl?.pause(); }

  /**
   * The element the frames are being read from.
   *
   * Exposed for the file case only: the caller needs its currentTime for a
   * progress bar and its `ended` event to know when to stop recording. A live
   * camera has neither — it stops when the user says so.
   */
  get sourceElement(): HTMLVideoElement | null { return this.videoEl; }

  /** True once at least one photo survived loading and can be used as b-roll. */
  get hasBroll(): boolean { return this.photos.length > 0 || this.brollVideoEl !== null; }
  /** Whether a clip (your own or AI scenes) loaded and will play behind you. */
  get hasVideoBroll(): boolean { return this.brollVideoEl !== null; }

  /**
   * Replace the b-roll after init.
   *
   * Photos were loaded once, in init(), from whatever the caller held when the
   * camera started. Anything added later — pasting a listing URL on the camera
   * tab, which appends to the same array — was invisible to the composite: the
   * screen showed twelve photos and the recording used the five that existed
   * when the preview began.
   *
   * Loading is the slow part and the draw loop is running throughout, so the
   * new set is loaded fully before it is swapped in; the old photos keep
   * playing until then rather than the b-roll blinking out mid-take. A photo
   * that fails CORS is dropped here exactly as it is in init().
   */
  async setPhotos(urls: string[]): Promise<void> {
    const wanted = urls.slice(0, UPLOAD_PHOTO_LIMIT);
    // Same list, in the same order — nothing to do, and reloading would restart
    // the Ken Burns push on whatever is on screen.
    if (
      wanted.length === this.photoUrls.length &&
      wanted.every((u, i) => u === this.photoUrls[i])
    ) return;

    const loaded = await Promise.all(wanted.map((u) => loadImage(u, 6000)));
    if (this.destroyed) return;

    this.photoUrls = wanted;
    this.photos = loaded.filter((p): p is HTMLImageElement => p !== null);

    // The indices pointed into the old array. Left as they were, a shorter new
    // list would index past its end and draw nothing.
    if (this.brollIndex >= this.photos.length) this.brollIndex = -1;
    if (this.prevIndex !== null && this.prevIndex >= this.photos.length) this.prevIndex = null;
  }

  /** Starts or resumes the b-roll clock — it only runs while recording, so a
   *  long pause doesn't silently skip past several photos. */
  startBroll() {
    this.brollLastTick = performance.now();
    this.brollRunning = true;
    // The clip has a clock of its own, and it is the one clock here that does
    // not stop when the recording does. Left running through a pause it walks
    // away from the take: you come back to a background thirty seconds further
    // on than the moment you stopped at.
    if (this.brollVideoAt !== 0 || this.openerActive) void this.brollVideoEl?.play().catch(() => {});
  }
  pauseBroll() {
    this.tickBroll();
    this.brollRunning = false;
    this.brollVideoEl?.pause();
  }

  /**
   * Back to the very start, for Start over (2026-11-18): the take in progress
   * is thrown away and the next one should open exactly as the first did —
   * music from its first note, the opener and photos from the beginning, no
   * caption or end card left over. The camera and the look stay as they are.
   */
  rewind() {
    this.pauseMusic();
    if (this.musicEl) { try { this.musicEl.currentTime = 0; } catch { /* not seekable yet */ } }
    this.brollRunning = false;
    this.brollElapsed = 0;
    this.brollLastTick = performance.now();
    this.brollIndex = -1;
    this.prevIndex = null;
    this.brollShownAt = 0;
    this.brollPass = 0;
    this.scriptProgress = null;
    this.brollVideoAt = 0;
    this.openerActive = false;
    if (this.brollVideoEl) {
      this.brollVideoEl.pause();
      try { this.brollVideoEl.currentTime = 0; } catch { /* not seekable yet */ }
    }
    this.caption = { text: "", at: 0 };
    this.endCardLatched = false;
  }
  private tickBroll() {
    // A file plays on its own clock. Wall time and media time are the same
    // thing for a live camera, but the moment playback buffers — or the tab is
    // backgrounded and rAF throttles — they part company, and the b-roll walks
    // away from the footage it is supposed to sit under.
    if (this.fromFile && this.videoEl) {
      this.brollElapsed = this.videoEl.currentTime * 1000;
      this.brollLastTick = performance.now();
      return;
    }
    const now = performance.now();
    if (this.brollRunning) this.brollElapsed += now - this.brollLastTick;
    this.brollLastTick = now;
  }

  /**
   * How far the speaker has read through the script, 0..1. When this is fed
   * (voice-follow is running) the photos track what is actually being said
   * instead of a stopwatch — the first photo covers the opening tenth of the
   * script, and so on. Without it the timer below is the fallback.
   */
  setScriptProgress(p: number) {
    this.scriptProgress = Math.max(0, Math.min(1, p));
  }

  /**
   * Whether the video b-roll owns the background this frame, and how far
   * through its fade in.
   *
   * It waits out the same lead-in the photos do — the speaker holds the frame
   * long enough to land an opening line — and starts playing at the moment it
   * takes over rather than at the moment it loaded, so nothing of it is spent
   * off screen. Null keeps the speaker full-frame.
   */
  /**
   * Whether this frame belongs to the opener: the clip full screen, before
   * the speaker has appeared.
   *
   * Only once the take is running. In the preview, with nothing recorded yet,
   * the frame has to be the camera, or there is no way to see yourself before
   * you start. When the opener's time is up the clip is paused where it is
   * and waits: the speaker takes the frame for their opening line, and the
   * clip resumes from there when it goes behind them.
   */
  private openerShot(): boolean {
    const el = this.brollVideoEl;
    if (!el || !this.openerMs) return false;
    if (!this.brollRunning && this.brollElapsed === 0) return false;
    if (this.brollElapsed >= this.openerMs) {
      if (this.openerActive) {
        this.openerActive = false;
        el.pause();
      }
      return false;
    }
    if (!this.openerActive) {
      this.openerActive = true;
      if (this.brollRunning) void el.play().catch(() => { /* drawn as a still, or the speaker shows */ });
    }
    return el.readyState >= 2 && !!el.videoWidth;
  }

  /** The opener's title, in real type over a scrim, low in the frame. */
  private drawOpenerTitle(W: number, H: number, S: number) {
    const ctx = this.ctx;
    if (!ctx || !this.openerTitle) return;
    const size = Math.round(S * 0.075);
    const lines = wrapText(this.openerTitle, W > H ? 30 : 18).slice(0, 3);
    const lh = Math.round(size * 1.18);
    const blockH = lines.length * lh;
    const top = Math.round(H * 0.6 - blockH / 2);
    const grad = ctx.createLinearGradient(0, top - size * 2, 0, top + blockH + size * 2);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.35, "rgba(0,0,0,0.55)");
    grad.addColorStop(0.65, "rgba(0,0,0,0.55)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, top - size * 2, W, blockH + size * 4);
    ctx.font = `800 ${size}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = "#ffffff";
    lines.forEach((line, i) => ctx.fillText(line, W / 2, top + i * lh));
    ctx.textAlign = "left";
  }

  private brollVideoShot(): { fade: number } | null {
    const el = this.brollVideoEl;
    if (!el) return null;
    // After the opener, if there is one, the speaker still gets the lead-in.
    if (this.brollElapsed < this.openerMs + BROLL_LEAD_IN_MS) return null;

    if (this.brollVideoAt === 0) {
      this.brollVideoAt = performance.now();
      void el.play().catch(() => { /* left paused; the frame below stays the speaker */ });
    }
    // Decoding not caught up yet. Drawing it now is a black rectangle over the
    // person talking, so the speaker keeps the frame for another few frames.
    if (el.readyState < 2 || !el.videoWidth) return null;

    return { fade: Math.min(1, (performance.now() - this.brollVideoAt) / BROLL_FADE_MS) };
  }

  /** Which photo is on screen right now, how far into its Ken Burns push, and
   *  how far through the crossfade in. Null means the speaker stays full-frame. */
  private currentBrollShot() {
    if (this.photos.length === 0) return null;
    if (this.fromFile) this.tickBroll();   // media clock, sampled per frame
    const t = this.brollElapsed - BROLL_LEAD_IN_MS;
    if (t < 0) return null;

    const len = this.photos.length;
    const now = performance.now();
    const since = now - this.brollShownAt;

    let idx: number;
    if (this.brollIndex < 0) {
      idx = 0;
    } else if (this.scriptProgress !== null && this.brollPass === 0) {
      // First pass follows the script, but never sits longer than the ceiling —
      // a photo per script-slice is far too slow on a long read.
      const target = Math.min(len - 1, Math.floor(this.scriptProgress * len));
      if (target > this.brollIndex) idx = target;
      else if (since > BROLL_HOLD_MS) {
        idx = this.brollIndex + 1;
        if (idx >= len) { idx = 0; this.brollPass++; } // photos exhausted — loop on the clock
      } else idx = this.brollIndex;
    } else {
      idx = since > BROLL_HOLD_MS ? (this.brollIndex + 1) % len : this.brollIndex;
    }

    if (idx !== this.brollIndex) {
      // -1 marks "no photo yet", so the first one rises out of the speaker.
      this.prevIndex = this.brollIndex >= 0 ? this.brollIndex : null;
      this.brollIndex = idx;
      this.brollShownAt = now;
    }

    const held = now - this.brollShownAt;
    return {
      img: this.photos[idx],
      prev: this.prevIndex === null ? null : this.photos[this.prevIndex],
      dir: idx,
      prevDir: this.prevIndex ?? 0,
      // Motion is paced to the hold so the push completes rather than
      // freezing partway through.
      progress: Math.min(1, held / BROLL_HOLD_MS),
      fade: Math.min(1, held / BROLL_FADE_MS),
    };
  }

  /**
   * Switches the draw loop to the branded end card, permanently.
   *
   * This used to expire after a duration, which handed the last frames of the
   * video back to the b-roll: the recorder stops slightly after the end card
   * ends, so the take finished on a photo instead of the contact card. The
   * caller decides when recording stops; the card simply holds until then.
   */
  beginEndCard() {
    // An unbranded cut ends on the footage. Latching here would put a contact
    // card on the end of the very video that is not allowed to carry one.
    if (this.unbranded) return;
    this.endCardLatched = true;
  }

  destroy() {
    this.destroyed = true;
    this.brollRunning = false;
    this.photos = [];
    cancelAnimationFrame(this.raf);
    this.pushFrame = null;
    this.onPacingLost = null;
    this.ticker?.terminate();
    this.ticker = null;
    try { this.musicEl?.pause(); } catch { /* noop */ }
    this.musicEl = null;
    try { this.audioCtx?.close(); } catch { /* noop */ }
    this.audioCtx = null;
    try {
      this.videoEl?.pause();
      if (this.videoEl) {
        this.videoEl.srcObject = null;
        this.videoEl.remove();
      }
    } catch { /* noop */ }
    this.videoEl = null;
    try {
      // The object URL belongs to the caller, which revokes it — this only
      // stops the element decoding and takes it out of the document.
      this.brollVideoEl?.pause();
      this.brollVideoEl?.removeAttribute("src");
      this.brollVideoEl?.remove();
    } catch { /* noop */ }
    this.brollVideoEl = null;
    try {
      // The screen stream is the caller's, which stops it; this only lets go.
      this.screenEl?.pause();
      if (this.screenEl) {
        this.screenEl.srcObject = null;
        this.screenEl.remove();
      }
    } catch { /* noop */ }
    this.screenEl = null;
    this.stream?.getVideoTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  private drawFrame(W: number, H: number) {
    /**
     * Type scale, from the SHORT edge of the frame.
     *
     * Every size here was a fraction of H, which is right for landscape and
     * badly wrong for portrait: a phone held upright records ~1080x1920, so
     * captions at H * 0.048 came out at 92px instead of the ~35px they are on
     * a 1280x720 webcam — near enough three times over, filling the frame.
     *
     * min(W, H) is the same number as H on any landscape frame, so nothing
     * changes there; only portrait is corrected. Positions still key off H
     * and W directly, because those genuinely are about where in the frame
     * something sits.
     */
    const S = Math.min(W, H);
    const ctx = this.ctx;
    if (!ctx) return;
    const now = performance.now();
    this.lastDrawAt = now;
    this.tickBroll();

    if (this.endCardLatched) {
      this.drawEndCard(W, H);
      return;
    }

    // A moving background wins over the stills when both were supplied —
    // cutting between the two would be two different ideas of what the
    // background is, alternating.
    const screenShot = !!this.screenEl && this.screenEl.readyState >= 2 && !!this.screenEl.videoWidth;
    const opening = screenShot ? false : this.openerShot();
    const clip = opening || screenShot ? null : this.brollVideoShot();
    const shot = opening || clip || screenShot ? null : this.currentBrollShot();
    // Whether the speaker is already on screen in the corner this frame. The
    // name bar reads it to decide whether to also carry their headshot.
    const pipOnScreen = (screenShot && this.screenBubble) || !!clip || !!shot;
    if (screenShot) {
      this.drawScreen(W, H);
      if (this.screenBubble) this.drawCameraPip(W, H);
      this.hasDrawnFrame = true;
    } else if (opening) {
      // The clip alone, with the title. The speaker is heard, not yet seen.
      this.drawBrollVideo(W, H, 1);
      this.drawOpenerTitle(W, H, S);
      this.hasDrawnFrame = true;
    } else if (clip) {
      this.drawBrollVideo(W, H, clip.fade);
      this.drawCameraPip(W, H);
      this.hasDrawnFrame = true;
    } else if (shot) {
      // Photo fills the frame, speaker stays present in the corner.
      this.drawBrollBackground(shot, W, H);
      this.drawCameraPip(W, H);
      this.hasDrawnFrame = true;
    } else if (this.videoEl && this.videoEl.readyState >= 2) {
      this.drawCameraCover(W, H);
      this.hasDrawnFrame = true;
    } else if (!this.hasDrawnFrame) {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
    }
    // A momentary stall mid-recording keeps the last good frame rather than
    // punching a black hole into the video.

    // Everything from here to the captions identifies the agent, and is what
    // an unbranded cut has to be free of. Captions, music and photo b-roll are
    // deliberately not in this bracket — none of them name anyone.
    const showBrand = !this.unbranded;

    // Logo watermark — top right
    if (showBrand && this.logo) {
      // 1.5x since 2026-11-06 (the owner's ask), with a tall logo capped so
      // it stays in the corner and off the face.
      let lw = W * 0.165;
      let lh = lw * (this.logo.height / this.logo.width);
      const maxH = H * 0.12;
      if (lh > maxH) { lw *= maxH / lh; lh = maxH; }
      ctx.globalAlpha = 0.92;
      ctx.drawImage(this.logo, W - lw - W * 0.02, H * 0.03, lw, lh);
      ctx.globalAlpha = 1;
    }

    // Name bar — bottom left
    const name = showBrand ? this.brand.name?.trim() : "";
    if (name) {
      const sub = [this.brand.brokerage, this.brand.license ? `Lic# ${this.brand.license}` : ""]
        .filter(Boolean)
        .join("  ·  ");
      const nameSize = Math.round(S * 0.032);
      const subSize = Math.round(S * 0.022);
      const padX = Math.round(S * 0.02);
      const padY = Math.round(S * 0.014);

      /**
       * The profile photo, riding inside the name bar.
       *
       * It was loaded for the end card and drawn nowhere else, so for the whole
       * length of the video the brand was a name with no face on it. A headshot
       * beside the name is what a broadcast lower third does, and it is the
       * thing that makes an agent recognisable rather than merely credited.
       *
       * Left out whenever the speaker is already in the corner: on the b-roll
       * routes that would be the same person twice on screen, once live and
       * once as a photograph.
       */
      const face = !pipOnScreen ? this.headshot : null;

      ctx.font = `700 ${nameSize}px Arial, sans-serif`;
      const nameW = ctx.measureText(name).width;
      ctx.font = `400 ${subSize}px Arial, sans-serif`;
      const subW = sub ? ctx.measureText(sub).width : 0;
      const barH = nameSize + (sub ? subSize + padY : 0) + padY * 2;
      // Sized off the bar so it always matches the height of the text beside
      // it, whatever the sub line does — a fixed size would ride high on a
      // one-line bar and overflow a two-line one.
      const faceD = face ? barH - padY : 0;
      const faceGap = face ? Math.round(S * 0.011) : 0;
      const barW = faceD + faceGap + Math.max(nameW, subW) + padX * 2;
      const barX = W * 0.02;
      const barY = H - barH - H * 0.03;

      ctx.fillStyle = "rgba(10, 15, 35, 0.6)";
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, barH, 10);
      ctx.fill();

      if (face) {
        const r = faceD / 2;
        const cx = barX + padX + r;
        const cy = barY + barH / 2;
        // Square crop from the centre, so a portrait headshot is not squashed
        // into the circle.
        const side = Math.min(face.width, face.height);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(
          face,
          (face.width - side) / 2, (face.height - side) / 2, side, side,
          cx - r, cy - r, faceD, faceD,
        );
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r + 0.5, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.5, S * 0.002);
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.stroke();
      }

      const textX = barX + padX + faceD + faceGap;

      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${nameSize}px Arial, sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(name, textX, barY + padY);
      if (sub) {
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.font = `400 ${subSize}px Arial, sans-serif`;
        ctx.fillText(sub, textX, barY + padY + nameSize + padY * 0.4);
      }
    }

    // Live captions — bottom center, above the name bar zone
    if (this.caption.text && now - this.caption.at < 4000) {
      const capSize = Math.round(S * 0.048);
      ctx.font = `800 ${capSize}px Arial, sans-serif`;
      ctx.textBaseline = "middle";
      const lines = wrapText(this.caption.text, 32).slice(-2);
      const lineH = capSize * 1.35;
      const baseY = H - H * 0.16 - (lines.length - 1) * lineH;

      lines.forEach((line, i) => {
        const y = baseY + i * lineH;
        const tw = ctx.measureText(line).width;
        ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
        ctx.beginPath();
        ctx.roundRect(W / 2 - tw / 2 - capSize * 0.5, y - lineH / 2, tw + capSize, lineH, 8);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.fillText(line, W / 2 - tw / 2, y);
      });
    }
  }

  /**
   * The b-roll clip, cropped to fill the frame, with the speaker fading out
   * beneath it on the handover.
   *
   * No Ken Burns push here, unlike the photos: that exists to give a still
   * picture some life, and this one is already moving. Adding a slow zoom on
   * top of whatever the footage is doing reads as a wobble.
   */
  private drawBrollVideo(W: number, H: number, fade: number) {
    const ctx = this.ctx;
    const el = this.brollVideoEl;
    if (!ctx || !el) return;

    if (fade < 1) {
      if (this.videoEl && this.videoEl.readyState >= 2) {
        const sv = this.videoEl;
        this.drawSpeaker(sv, 0, 0, sv.videoWidth, sv.videoHeight, 0, 0, W, H); // the speaker, dissolving out
      } else {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalAlpha = fade;
    }

    // Cover-crop when close in shape. A clip of the other orientation is shown
    // whole over a blurred copy instead (2026-10-24): cropping it kept a
    // strip a third of its height.
    const vw = el.videoWidth;
    const vh = el.videoHeight;
    if (vw && vh && needsBlurFill(vw, vh, W, H)) {
      this.drawWholeOnBlur(el, vw, vh, W, H);
    } else if (vw && vh) {
      const target = W / H;
      let sw = vw;
      let sh = vh;
      if (vw / vh > target) sw = sh * target;
      else sh = sw / target;
      ctx.drawImage(el, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * The shared screen, whole, on a dark ground.
   *
   * Fitted inside the frame rather than cropped to fill it: the b-roll's
   * cover-crop would cut off the edges of a screen, which is where the menus,
   * tabs and totals are.
   */
  private drawScreen(W: number, H: number) {
    const ctx = this.ctx;
    const el = this.screenEl;
    if (!ctx || !el || !el.videoWidth || !el.videoHeight) return;
    ctx.fillStyle = "#0b0f1a";
    ctx.fillRect(0, 0, W, H);
    const scale = Math.min(W / el.videoWidth, H / el.videoHeight);
    const dw = el.videoWidth * scale;
    const dh = el.videoHeight * scale;
    ctx.drawImage(el, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }

  /** Lays the outgoing frame down first so a photo change reads as a crossfade
   *  rather than a cut, then the incoming photo over it. */
  private drawBrollBackground(
    shot: NonNullable<ReturnType<BrandedComposite["currentBrollShot"]>>,
    W: number,
    H: number,
  ) {
    const ctx = this.ctx;
    if (!ctx) return;

    if (shot.fade < 1) {
      if (shot.prev) {
        // Outgoing photo held at the end of its own move, so it doesn't snap.
        this.drawPhotoCover(shot.prev, W, H, 1 + BROLL_ZOOM, shot.prevDir, 1);
      } else if (this.videoEl && this.videoEl.readyState >= 2) {
        const sv = this.videoEl;
        this.drawSpeaker(sv, 0, 0, sv.videoWidth, sv.videoHeight, 0, 0, W, H); // first photo rises out of the speaker
      } else {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalAlpha = shot.fade;
    }

    // Travel runs -1..1 across the hold, so the photo drifts through the frame
    // rather than only creeping in from centre.
    this.drawPhotoCover(
      shot.img, W, H, 1 + BROLL_ZOOM * shot.progress, shot.dir, shot.progress * 2 - 1,
    );
    ctx.globalAlpha = 1;
  }

  /**
   * Fills WxH with the image, cropped to aspect, zoomed and drifting for Ken
   * Burns motion. `travel` runs -1..1 along the direction picked for this
   * photo; the zoom is what creates the spare margin the drift moves through.
   */
  private drawPhotoCover(
    img: HTMLImageElement, W: number, H: number, zoom: number, dirIndex: number, travel: number,
  ) {
    const ctx = this.ctx;
    if (!ctx || !img.width || !img.height) return;
    // A photo of the other orientation: whole over a blurred copy, with the
    // same slow push-in (2026-10-24).
    if (needsBlurFill(img.width, img.height, W, H)) {
      this.drawWholeOnBlur(img, img.width, img.height, W, H, zoom);
      return;
    }
    const target = W / H;
    let sw = img.width;
    let sh = img.height;
    if (img.width / img.height > target) sw = sh * target;
    else sh = sw / target;
    sw /= zoom;
    sh /= zoom;

    const [dx, dy] = BROLL_PANS[dirIndex % BROLL_PANS.length];
    const marginX = (img.width - sw) / 2;
    const marginY = (img.height - sh) / 2;
    const sx = marginX + dx * travel * BROLL_PAN * marginX;
    const sy = marginY + dy * travel * BROLL_PAN * marginY;

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  }

  /** The speaker, circle-cropped, top left — the logo owns the top right and
   *  the name bar and captions own the bottom. */
  /**
   * The camera, filling the frame without being stretched to fit it.
   *
   * Drawing the video at 0,0,W,H squashes it the moment the recording shape
   * and the camera shape differ — a portrait phone feed across a landscape
   * canvas made a very wide face. This takes the largest centred rectangle of
   * the source that matches the canvas and scales that up: the same "cover"
   * behaviour a photo gets, so the picture is cropped rather than distorted.
   */
  private drawCameraCover(W: number, H: number) {
    const ctx = this.ctx;
    const v = this.videoEl;
    if (!ctx || !v || v.readyState < 2 || !v.videoWidth) return;

    // A camera of the other orientation. An upright phone feed in a wide
    // video stays whole over a blurred copy (2026-10-24): cropping it would cut
    // through the head. A wide laptop camera in a vertical video is cropped to
    // fill the frame instead (2026-10-30, the owner's call): the full height
    // keeps head and shoulders, where the blurred fill showed the speaker
    // small between two blurred bands.
    const wideIntoTall = v.videoWidth > v.videoHeight && H > W;
    if (!wideIntoTall && needsBlurFill(v.videoWidth, v.videoHeight, W, H)) {
      this.drawWholeOnBlur(v, v.videoWidth, v.videoHeight, W, H, 1, true);
      return;
    }
    const srcAspect = v.videoWidth / v.videoHeight;
    const dstAspect = W / H;
    let sw = v.videoWidth;
    let sh = v.videoHeight;
    if (srcAspect > dstAspect) {
      // Source is wider: take a full-height slice from the middle.
      sw = Math.round(v.videoHeight * dstAspect);
    } else {
      // Source is taller: take a full-width slice from the middle.
      sh = Math.round(v.videoWidth / dstAspect);
    }
    const sx = Math.round((v.videoWidth - sw) / 2);
    const sy = Math.round((v.videoHeight - sh) / 2);
    this.drawSpeaker(v, sx, sy, sw, sh, 0, 0, W, H);
  }

  /**
   * A source of the other orientation, shown whole over a blurred, slightly
   * darkened copy of itself (2026-10-24, the owner's ask; fit-rule.ts).
   *
   * The blur is drawing through a tiny canvas and scaling it back up, which
   * every browser does cheaply, unlike ctx.filter. `zoom` keeps a photo's
   * slow push-in; `speaker` routes the front copy through drawSpeaker so
   * Smooth skin still applies.
   */
  private drawWholeOnBlur(
    src: CanvasImageSource, sw: number, sh: number, W: number, H: number, zoom = 1, speaker = false,
  ) {
    const ctx = this.ctx;
    if (!ctx) return;
    const b = this.blurCanvas ?? (this.blurCanvas = document.createElement("canvas"));
    const bw = Math.max(8, Math.round(W / 24));
    const bh = Math.max(8, Math.round(H / 24));
    if (b.width !== bw || b.height !== bh) { b.width = bw; b.height = bh; }
    const bctx = b.getContext("2d");
    if (bctx) {
      // Cover-crop into the tiny canvas, then up to the full frame.
      const target = W / H;
      let cw = sw;
      let ch = sh;
      if (sw / sh > target) cw = sh * target;
      else ch = sw / target;
      bctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, bw, bh);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(b, 0, 0, bw, bh, 0, 0, W, H);
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(0, 0, W, H);
    }
    const scale = Math.min(W / sw, H / sh) * zoom;
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (W - dw) / 2;
    const dy = (H - dh) / 2;
    if (speaker && src instanceof HTMLVideoElement) this.drawSpeaker(src, 0, 0, sw, sh, dx, dy, dw, dh);
    else ctx.drawImage(src, 0, 0, sw, sh, dx, dy, dw, dh);
  }

  private drawCameraPip(W: number, H: number) {
    const ctx = this.ctx;
    const v = this.videoEl;
    if (!ctx || !v || v.readyState < 2 || !v.videoWidth) return;

    /**
     * A corner credit, not a second subject.
     *
     * At H*0.36 this was a 691px circle on a 1080x1920 recording — more than
     * half the frame's width, sitting far enough in to read as the middle of
     * the picture rather than a corner of it. The photograph behind it is what
     * the video is about; the presenter is who is talking over it.
     *
     * Sized off the SHORT edge so the circle is the same size whichever way up
     * the video is — off H it grew by 78% the moment a recording was portrait.
     */
    const S = Math.min(W, H);
    // 0.20 → 0.30 on 2026-12-11 (the owner: "can it be bigger").
    const d = S * 0.30;
    const cx = S * 0.045 + d / 2;
    const cy = S * 0.045 + d / 2;
    const side = Math.min(v.videoWidth, v.videoHeight);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = H * 0.025;
    ctx.fillStyle = "#000";
    ctx.fill(); // lays the drop shadow down before clipping to the circle
    ctx.shadowBlur = 0;
    ctx.clip();
    this.drawSpeaker(
      v,
      (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side,
      cx - d / 2, cy - d / 2, d, d,
    );
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, d / 2 + 1, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(3, H * 0.005);
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.stroke();
  }

  private drawEndCard(W: number, H: number) {
    // Same reason as drawFrame: text off the short edge, so a portrait phone
    // recording does not end on a contact card three times oversized.
    const S = Math.min(W, H);
    const ctx = this.ctx;
    if (!ctx) return;

    // Navy gradient background
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#0f1e46");
    grad.addColorStop(1, "#312e81");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    let y = H * 0.22;

    // Headshot in a ringed circle
    if (this.headshot) {
      const r = H * 0.14;
      const cx = W / 2;
      const cy = y + r;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      const side = Math.min(this.headshot.width, this.headshot.height);
      ctx.drawImage(
        this.headshot,
        (this.headshot.width - side) / 2, (this.headshot.height - side) / 2, side, side,
        cx - r, cy - r, r * 2, r * 2,
      );
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#f59e0b";
      ctx.stroke();
      y = cy + r + H * 0.06;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    if (this.brand.name) {
      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${Math.round(S * 0.06)}px Arial, sans-serif`;
      ctx.fillText(this.brand.name, W / 2, y);
      y += H * 0.085;
    }

    const subLine = [this.brand.brokerage, this.brand.phone].filter(Boolean).join("  ·  ");
    if (subLine) {
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = `500 ${Math.round(S * 0.035)}px Arial, sans-serif`;
      ctx.fillText(subLine, W / 2, y);
      y += H * 0.07;
    }

    // "...for more real estate in X" rather than "for more X real estate" —
    // the latter turns unreadable once the market is a phrase rather than a
    // single town. Wrapped because this line has no width to spare on a
    // portrait recording, where the frame is narrow and the type scales off
    // the tall side.
    const market = [this.brand.city, this.brand.state].filter(Boolean).join(", ");
    const ask = market
      ? `Subscribe, like or follow for more real estate in ${market}`
      : "Subscribe, like or follow for more local real estate";

    const askSize = Math.round(S * 0.032);
    ctx.fillStyle = "#f59e0b";
    ctx.font = `700 ${askSize}px Arial, sans-serif`;
    const perLine = Math.max(18, Math.floor((W * 0.86) / (askSize * 0.52)));
    wrapText(ask, perLine).forEach((line, i) => {
      ctx.fillText(line, W / 2, y + i * askSize * 1.3);
    });

    ctx.textAlign = "left"; // reset for overlay drawing
  }
}
