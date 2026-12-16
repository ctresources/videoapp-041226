"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { StepFooter } from "@/components/create/step-footer";
import { Upload, Loader2, X, Mic, Square, AlertCircle, Film, ChevronUp, ChevronDown, Link2, Images, Maximize2, Plus, Music, PencilLine, MoveHorizontal, Sparkles } from "lucide-react";
import { PhotoViewer } from "@/components/create/photo-viewer";
import { PhotoPostDialog } from "@/components/social/PhotoPostDialog";
import { VoicePickMicInSlot, type PickField } from "@/components/ui/voice-pick-mic";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { uploadVideoPhoto, assertPhotoUploadAllowed, currentUserId } from "@/lib/utils/upload-photo";
import { MUSIC_PRESETS } from "@/lib/utils/music-presets";
import { libraryTrack } from "@/lib/utils/music-library";
import { MusicPicker } from "@/components/video/music-picker";
import { LookChips, StyleBox } from "@/components/create/video-look";
import { DEFAULT_LOOK, type VideoLook } from "@/lib/video/video-look";
import { WPM } from "@/lib/utils/video-length";

const MAX_PHOTOS = 12;

/**
 * Starts on 16:9 (2026-11-12, was 9:16): people making YouTube videos missed
 * the picker and had to make the reel again.
 *
 * The three are offered rather than inferred: there is no source clip here to
 * take a shape from, so something has to choose, and it should be the person
 * who knows where they are posting it.
 */
const FORMATS = [
  { id: "reel_9x16", label: "Vertical", ratio: "9:16", note: "Instagram, TikTok, Shorts" },
  { id: "youtube_16x9", label: "Horizontal", ratio: "16:9", note: "YouTube, websites" },
] as const;

/**
 * Lengths, with what each does to the pacing said out loud.
 *
 * The number that matters is seconds per photo, not the total: twelve photos
 * in twelve seconds is a rhythm montage where the Ken Burns move is invisible,
 * and the same twelve over a minute is a slow tour. Someone picking "12s"
 * because it sounds punchy should be able to see which of those they are
 * choosing before they wait for the render.
 */
const LENGTHS = [7, 12, 30, 60] as const;
const LENGTH_WORDS: Record<number, string> = { 7: "Quick", 12: "Punchy", 30: "A tour", 60: "Slow tour" };

/* The form's boxes and choice tiles (2026-12-15 redesign, the owner's
   approved mockup): four numbered boxes in place of one long column of
   11px labels. */
const BOX = "rounded-2xl border-[1.5px] border-[#ecdcbd] bg-[#fffdf8] p-4";
const H2 = "mb-3 flex items-center gap-2 font-display text-[22px] font-bold text-[#151517]";
const LBL = "mb-2 mt-4 text-[14px] font-semibold text-spark-ink-soft";
const LBL_FIRST = "mb-2 text-[14px] font-semibold text-spark-ink-soft";
const INPUT = "rounded-xl border-[1.5px] border-[#ecdcbd] bg-white px-3 py-2.5 text-[15px] text-spark-ink outline-none focus:border-spark-amber";
const tile = (on: boolean) =>
  `relative rounded-2xl border-[1.5px] px-3 py-3 text-center transition-colors ${
    on ? "border-spark-amber bg-spark-amber-tint" : "border-[#ecdcbd] bg-white hover:border-[#D4A24C]"
  }`;
function Num({ n }: { n: number }) {
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#151517] font-sans text-[14px] font-extrabold text-[#D4A24C]">
      {n}
    </span>
  );
}

/**
 * How the photos move.
 *
 * Classic is the pan across each photo this reel has always had, and it is
 * free. Cinematic turns each photo into a short clip with real camera
 * movement, and counts as one short video from the plan. The limits match the
 * server's. The photo count is the classic reel's, so a full reel can switch
 * to Cinematic without losing pictures.
 */
type Motion = "classic" | "cinematic";
const CINEMATIC_MAX_PHOTOS = MAX_PHOTOS;
const CINEMATIC_MAX_SECONDS = 60;

type Voice = "music" | "script" | "record";

export function PhotoReelForm({
  city: initialCity,
  state: initialState,
  /**
   * Photos already gathered on the Listing video tab, so a Zillow import does
   * not have to be re-uploaded by hand to make a reel of the same house.
   *
   * They arrive as bare URLs; the reel's own photos carry a name and a caption
   * too, so they seed with an empty caption and a positional name. Read once,
   * on mount: this component unmounts when the tab switches, so switching to
   * the reel is always a fresh mount and there is no half-edited state to
   * overwrite.
   */
  initialPhotos,
  initialAddress,
  initialScript,
  initialTitle,
  initialLook,
  initialVertical,
  initialPrice,
  footer,
}: {
  initialVertical?: boolean;
  city?: string;
  state?: string;
  initialPhotos?: string[];
  initialAddress?: string;
  /** From Make one like this (2026-12-12): its script, read in the agent's voice, and its look. */
  initialScript?: string;
  initialTitle?: string;
  initialLook?: VideoLook;
  /** The listing's price, for the Price reveal effect (2026-12-12). */
  initialPrice?: string;
  /** The bottom bar, with Back and this form's button (2026-10-15). */
  footer?: { onBack: () => void };
}) {
  /** Each photo carries its own optional line of on-screen text. */
  const [photos, setPhotos] = useState<{ url: string; name: string; caption: string }[]>(
    () => (initialPhotos ?? [])
      .filter((u) => typeof u === "string" && u.startsWith("http"))
      .slice(0, MAX_PHOTOS)
      .map((url, i) => ({ url, name: `Listing photo ${i + 1}`, caption: "" })),
  );
  const [uploading, setUploading] = useState(false);
  /**
   * A listing link, to bring that listing's photos in.
   *
   * The Listing video tab has had this from the start, and a reel could only
   * borrow its photos by pasting the link there first and then switching
   * tabs, which nothing on this tab said. The owner asked for the link here.
   * Same reader, and only the photos (and the address, if this reel has none)
   * are taken from what it returns.
   */
  const [listingUrl, setListingUrl] = useState("");
  const [fetchingListing, setFetchingListing] = useState(false);
  /**
   * The market for THIS reel.
   *
   * These used to be read-only props holding whatever was loaded from the
   * profile, because the listing tab has no market field — so the closing
   * card named the agent's office town on a reel about a house somewhere
   * else, and the help text below told the user to "set the market above",
   * where there was nothing to set. Seeded from the props, editable here.
   */
  const [city, setCity] = useState(initialCity ?? "");
  const [state, setState] = useState(initialState ?? "");
  const [title, setTitle] = useState(initialTitle ?? "");
  const [format, setFormat] = useState<string>(initialVertical ? "reel_9x16" : "youtube_16x9");
  const [seconds, setSeconds] = useState<number>(30);
  const [voice, setVoice] = useState<Voice>(initialScript?.trim() ? "script" : "music");
  /** The look (2026-12-12): camera, fade or cut, colour. "Moving shots" is Cinematic. */
  const [look, setLook] = useState<VideoLook>(initialLook ?? DEFAULT_LOOK);
  /** Shown big near the end when the Effect is Price reveal (2026-12-12). */
  const [price, setPrice] = useState(initialPrice ?? "");
  /**
   * Whether a typed script will be read in the agent's own voice.
   *
   * The route falls back to a stock voice when there is no clone, so saying
   * "your voice" without checking promised something the render would not
   * deliver. null until the profile has been read.
   */
  const [hasVoiceClone, setHasVoiceClone] = useState<boolean | null>(null);
  const [script, setScript] = useState(initialScript ?? "");
  // Our library since 2026-12-12; older preset ids still resolve.
  const [musicId, setMusicId] = useState("lib:golden-hour");
  /**
   * On by default wherever there is speech, and impossible where there isn't.
   *
   * Most of these are watched on a phone with the sound off, so captions are
   * closer to required than optional — but they are burned into the picture and
   * cannot be taken out afterwards, which is exactly why it is a switch rather
   * than an assumption.
   */
  const [captions, setCaptions] = useState(true);
  /** The ask, held over the last few seconds once the photos have done their work. */
  const [endCard, setEndCard] = useState(true);
  const [endCardHeadline, setEndCardHeadline] = useState("See it in person");
  const [address, setAddress] = useState(initialAddress ?? "");
  const [motion, setMotion] = useState<Motion>(initialLook?.camera === "moving" ? "cinematic" : "classic");
  /** The look and the Motion choice agree: Moving shots is Cinematic. */
  const changeLook = (next: VideoLook) => {
    setLook(next);
    if (next.camera === "moving") setMotion("cinematic");
    else if (look.camera === "moving") setMotion("classic");
  };
  const changeMotion = (m: Motion) => {
    setMotion(m);
    if (m === "cinematic") setLook((l) => ({ ...l, camera: "moving" }));
    else setLook((l) => (l.camera === "moving" ? { ...l, camera: "zoom" } : l));
  };
  // Open with the agent in front of the home: full body by default (2026-10-24).
  const [opener, setOpener] = useState<"full" | "chest" | "off">("full");
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addPhotosFromListing() {
    const link = listingUrl.trim();
    if (!link || fetchingListing) return;
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      toast.error(`This reel already has ${MAX_PHOTOS} photos. Remove some first.`);
      return;
    }
    setError(null);
    setFetchingListing(true);
    try {
      const res = await fetch("/api/ai/scrape-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: link }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error((data?.error as string) || "Could not read that listing");
      const listing = (data?.listing ?? {}) as { photoUrls?: unknown; address?: unknown };
      const found = (Array.isArray(listing.photoUrls) ? listing.photoUrls : [])
        .filter((u): u is string => typeof u === "string" && u.startsWith("http"));
      // Not ones already here: pasting the same link twice should not double the reel.
      const fresh = found.filter((u) => !photos.some((p) => p.url === u)).slice(0, room);
      if (!fresh.length) {
        throw new Error(found.length
          ? "Those photos are already in this reel."
          : "No photos were found on that page. Try the listing's own page, or upload them below.");
      }
      setPhotos((prev) => [
        ...prev,
        ...fresh.map((url, i) => ({ url, name: `Listing photo ${prev.length + i + 1}`, caption: "" })),
      ]);
      if (!address.trim() && typeof listing.address === "string" && listing.address.trim()) {
        setAddress(listing.address.trim());
      }
      setListingUrl("");
      toast.success(`${fresh.length} photo${fresh.length === 1 ? "" : "s"} added from the listing.${found.length > fresh.length ? ` A reel holds ${MAX_PHOTOS}.` : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that listing");
    } finally {
      setFetchingListing(false);
    }
  }
  const [savedId, setSavedId] = useState<string | null>(null);
  /** The same photos, posted as stills to swipe through instead of a video. */
  const [postingPhotos, setPostingPhotos] = useState(false);
  /** Same as the camera's: View it is a full page navigation and the wait
   *  before My Content paints read as a dead button. */
  const [openingVideo, setOpeningVideo] = useState(false);

  // ── Voiceover recording ──────────────────────────────────────────────────
  const [recording, setRecording] = useState(false);
  const [recordedSecs, setRecordedSecs] = useState(0);
  const [voiceoverPath, setVoiceoverPath] = useState<string | null>(null);
  /** Which photo is open full size, or null (photo-viewer.tsx). */
  const [viewAt, setViewAt] = useState<number | null>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const micRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    micRef.current?.getTracks().forEach((t) => t.stop());
    if (timerRef.current) clearInterval(timerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || cancelled) return;
      const { data } = await supabase
        .from("profiles")
        // The clone made in Settings is `heygen_voice_id`; a retired one keeps
        // its sample and is brought back when used. `voice_clone_id` is an
        // older kind nobody has now, and checking only that is why this said
        // "a stock voice" to people who had cloned their voice.
        .select("voice_clone_id, heygen_voice_id, voice_sample_url")
        .eq("id", user.id)
        .single();
      const v = data as { voice_clone_id?: string | null; heygen_voice_id?: string | null; voice_sample_url?: string | null } | null;
      if (!cancelled) setHasVoiceClone(!!(v?.heygen_voice_id || v?.voice_sample_url || v?.voice_clone_id));
    })();
    return () => { cancelled = true; };
  }, []);

  /**
   * Uploads a batch of photos without racing the auth lock.
   *
   * Every file used to check the upload gate and resolve the signed-in user
   * for itself, and all of them ran at once — so ten photos meant ten
   * identical gate requests and ten contenders for the Web Lock that guards
   * the Supabase auth token, which is what produced `Lock "lock:sb-…-auth-
   * token" was released because another request stole it` on a phone.
   *
   * The gate and the user are settled once, up front. Uploads then run three
   * at a time: enough to be quick, few enough that a phone's connection is not
   * carrying twelve at once.
   *
   * allSettled, not all — Promise.all rejects on the first failure and
   * discards the successes with it, which is why a single bad photo emptied
   * the whole list back to 0/12.
   */
  async function addPhotos(files: FileList) {
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    setUploading(true);
    setError(null);
    try {
      await assertPhotoUploadAllowed();
      const userId = await currentUserId();

      const queue = Array.from(files).slice(0, room);
      const done: { url: string; name: string; caption: string }[] = [];
      const failures: string[] = [];

      const BATCH = 3;
      for (let i = 0; i < queue.length; i += BATCH) {
        const results = await Promise.allSettled(
          queue.slice(i, i + BATCH).map((f) => uploadVideoPhoto(f, userId)),
        );
        results.forEach((r, j) => {
          if (r.status === "fulfilled") {
            done.push({ url: r.value.url, name: r.value.name, caption: "" });
          } else {
            const file = queue[i + j];
            failures.push(r.reason instanceof Error ? r.reason.message : `"${file.name}" failed`);
          }
        });
        // Shown as they land, so a slow batch does not look like a stall.
        if (done.length) setPhotos((prev) => {
          const merged = [...prev];
          for (const d of done.splice(0)) {
            if (merged.length < MAX_PHOTOS) merged.push(d);
          }
          return merged;
        });
      }

      if (failures.length) {
        setError(
          failures.length === 1
            ? failures[0]
            : `${failures.length} photos didn't upload. ${failures[0]}`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function startRecording() {
    setError(null);
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      micRef.current = mic;
      chunksRef.current = [];
      const rec = new MediaRecorder(mic);
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      rec.onstop = async () => {
        micRef.current?.getTracks().forEach((t) => t.stop());
        micRef.current = null;
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        try {
          // Straight to storage on a signed URL, the same way a camera take
          // goes — the render reads it back server-side, so it never has to
          // fit through a request body.
          const res = await fetch("/api/video/camera-upload-url", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ext: "webm" }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Could not prepare the upload");
          const supabase = createClient();
          const { error: upErr } = await supabase.storage
            .from("assets")
            .uploadToSignedUrl(data.path, data.token, blob, { contentType: "audio/webm" });
          if (upErr) throw new Error(upErr.message);
          setVoiceoverPath(data.path as string);
          toast.success("Voiceover saved. It sets the length of the reel.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not save that recording");
        }
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setRecordedSecs(0);
      timerRef.current = setInterval(() => setRecordedSecs((s) => s + 1), 1000);
    } catch {
      setError("Microphone access is needed to record a voiceover.");
    }
  }

  function stopRecording() {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
  }

  const musicTrackUrl = libraryTrack(musicId)?.url;
  const musicQuery = musicTrackUrl ? null : MUSIC_PRESETS.find((m) => m.id === musicId)?.query ?? null;
  const scriptWords = script.trim() ? script.trim().split(/\s+/).length : 0;
  // A script's length decides the reel's length, not the picker — so the
  // picker is hidden on that route rather than left there lying.
  const effectiveSecs = voice === "script"
    ? Math.max(5, Math.round((scriptWords / WPM) * 60))
    : voice === "record"
      ? recordedSecs
      : seconds;
  const perPhoto = photos.length ? effectiveSecs / photos.length : 0;
  const cinematic = motion === "cinematic";
  // Said on screen, beside the choice, before the button will work: the server
  // refuses both, and a refusal after the wait is the worse way to find out.
  const cinematicBlock = !cinematic
    ? null
    : photos.length > CINEMATIC_MAX_PHOTOS
      ? `Cinematic uses up to ${CINEMATIC_MAX_PHOTOS} photos and you have ${photos.length}. Remove ${photos.length - CINEMATIC_MAX_PHOTOS}, or choose Classic.`
      : effectiveSecs > CINEMATIC_MAX_SECONDS
        ? `Cinematic runs up to ${CINEMATIC_MAX_SECONDS} seconds and this is about ${effectiveSecs}. Shorten it, or choose Classic.`
        : null;
  const ready = photos.length > 0 && !rendering && !cinematicBlock &&
    (voice !== "script" || scriptWords >= 8) &&
    (voice !== "record" || !!voiceoverPath) &&
    (look.effect !== "price" || !!price.trim());

  async function render() {
    setRendering(true);
    setError(null);
    setSavedId(null);
    try {
      const res = await fetch("/api/video/photo-reel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photoUrls: photos.map((p) => p.url),
          photoCaptions: photos.map((p) => p.caption),
          title: title.trim() || "Photo Reel",
          format,
          seconds,
          motion,
          look,
          ...(look.effect === "price" && { price: price.trim() }),
          // The agent in front of the home as the first moment (2026-10-24).
          ...(opener !== "off" && format !== "short_1x1" && { opener }),
          script: voice === "script" ? script.trim() : undefined,
          voiceoverPath: voice === "record" ? voiceoverPath : undefined,
          musicQuery,
          ...(musicTrackUrl ? { musicUrl: musicTrackUrl } : {}),
          captions: voice !== "music" && captions,
          endCard,
          endCardHeadline,
          address,
          city,
          state,
        }),
      });
      /**
       * A timeout does not answer in JSON.
       *
       * When the render runs past the function's limit the platform replies
       * with its own plain-text page, and res.json() threw on the first
       * character of it — so the user was shown "Unexpected token 'A', "An
       * error o"... is not valid JSON" instead of what happened. A 504 has a
       * real explanation and an obvious next step, and both belong on screen.
       */
      const raw = await res.text();
      let data: {
        videoId?: string;
        error?: string;
        cinematic?: { moving: number; photos: number; charged: boolean };
        voice?: "yours" | "stock";
      } = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { /* not JSON — handled below */ }

      if (!res.ok) {
        const timedOut = res.status === 504 || /timed out/i.test(raw);
        throw new Error(
          data.error
            || (timedOut
              ? "That reel took too long to build. Try fewer photos, or a shorter length — a 60-second reel with twelve photos is the slowest thing here."
              : `Could not build that reel (error ${res.status}).`),
        );
      }
      setSavedId(data.videoId as string);
      // What actually happened, because it decides what they were charged.
      // A photo is shown the classic way when its clip could not be made or
      // did not stay true to the photo.
      const c = data.cinematic;
      if (!c) {
        toast.success("Reel is ready. It's in My Sparks.");
      } else if (c.moving === c.photos) {
        toast.success("Cinematic reel is ready. It's in My Sparks.");
      } else if (c.charged) {
        toast.success(`Reel is ready. ${c.moving} of ${c.photos} photos are moving; the rest use the classic pan.`, { duration: 7000 });
      } else if (c.moving > 0) {
        toast.success(`Reel is ready. Only ${c.moving} of ${c.photos} photos could be animated, so no video was taken from your plan.`, { duration: 8000 });
      } else {
        toast.success("Reel is ready as a Classic reel. The photos could not be animated, so no video was taken from your plan.", { duration: 8000 });
      }
      // A script that should have been read in their own voice and was not.
      if (data.voice === "stock" && hasVoiceClone) {
        toast("Your voice clone couldn't be used this time, so a stock voice read the script.", { duration: 8000, icon: "🎙️" });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not build that reel");
    } finally {
      setRendering(false);
    }
  }

  /** Swap a photo with its neighbour. Captions travel with their picture —
   *  they are a property of the photo, not of the slot it sits in. */
  function movePhoto(from: number, to: number) {
    if (to < 0 || to >= photos.length) return;
    setPhotos((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  /**
   * Every choice on this form, for the mic beside its heading: "vertical,
   * cinematic, thirty seconds, no music". Named as they are on screen.
   * Building the reel is not among them; that stays a press.
   */
  const pickFields: PickField[] = [
    { key: "shape", label: "Shape", type: "choice", options: FORMATS.map((f) => ({ value: f.id, label: f.label })) },
    { key: "motion", label: "Motion", type: "choice", hint: "how the photos move", options: [
      { value: "classic", label: "Classic" }, { value: "cinematic", label: "Cinematic" },
    ] },
    { key: "voiceover", label: "Voiceover", type: "choice", options: [
      { value: "music", label: "None, music only" }, { value: "script", label: "Type it" }, { value: "record", label: "Speak it" },
    ] },
    { key: "length", label: "Length", type: "choice", hint: "how long the reel runs", options: LENGTHS.map((n) => ({ value: String(n), label: `${n} seconds` })) },
    { key: "music", label: "Music", type: "choice", options: MUSIC_PRESETS.filter((m) => m.id !== "custom").map((m) => ({ value: m.id, label: m.label })) },
    { key: "captions", label: "Captions", type: "toggle" },
    { key: "closingCard", label: "Closing card", type: "toggle" },
    { key: "closingLine", label: "Closing card wording", type: "text", hint: "the ask shown at the end, such as See it in person", max: 60 },
    { key: "title", label: "Title", type: "text", hint: "shown at the start and names the reel", max: 100 },
    { key: "address", label: "Property address", type: "text", max: 120 },
    { key: "city", label: "City", type: "text", max: 60 },
    { key: "state", label: "State", type: "text", hint: "two-letter code", max: 2 },
  ];

  return (
    <div className="flex flex-col gap-4">
      <VoicePickMicInSlot
        fields={pickFields}
        disabled={rendering}
        label="Choose this reel's settings by voice"
        onPicks={(p) => {
          if (typeof p.shape === "string") setFormat(p.shape);
          if (p.motion === "classic" || p.motion === "cinematic") changeMotion(p.motion);
          if (p.voiceover === "music" || p.voiceover === "script" || p.voiceover === "record") setVoice(p.voiceover);
          if (typeof p.length === "string" && (LENGTHS as readonly number[]).includes(Number(p.length))) setSeconds(Number(p.length));
          if (typeof p.music === "string") setMusicId(p.music);
          if (typeof p.captions === "boolean") setCaptions(p.captions);
          if (typeof p.closingCard === "boolean") setEndCard(p.closingCard);
          if (typeof p.closingLine === "string") { setEndCardHeadline(p.closingLine); setEndCard(true); }
          if (typeof p.title === "string") setTitle(p.title);
          if (typeof p.address === "string") setAddress(p.address);
          if (typeof p.city === "string") setCity(p.city);
          if (typeof p.state === "string") setState(p.state.toUpperCase().slice(0, 2));
        }}
      />
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
          <AlertCircle size={15} className="mt-0.5 shrink-0 text-amber-600" />
          <p className="text-[12.5px] leading-[1.45] text-amber-900">{error}</p>
        </div>
      )}

      {/* ── 1 · Photos ── */}
      <div className={BOX}>
        {viewAt !== null && (
          <PhotoViewer
            photos={photos.map((p) => p.url)}
            index={viewAt}
            onIndex={setViewAt}
            onClose={() => setViewAt(null)}
            onMove={movePhoto}
            onRemove={(i) => setPhotos((prev) => prev.filter((_, j) => j !== i))}
            firstLabel="Opens the reel"
          />
        )}
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className={`${H2} mb-0`}>
            <Num n={1} />Photos <span className="font-sans text-[14px] font-medium text-spark-ink-faint">
              · {photos.length > 0 ? `${photos.length} of ${MAX_PHOTOS}, in this order` : `up to ${MAX_PHOTOS}, in this order`}
            </span>
          </p>
          {/* At the top too: with a long list, the add box below is a scroll away. */}
          {photos.length > 0 && photos.length < MAX_PHOTOS && (
            <button
              type="button"
              onClick={() => addInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-spark-amber bg-spark-amber-tint px-3 py-1.5 text-[12.5px] font-bold text-spark-amber disabled:opacity-50"
            >
              <Plus size={14} /> Add photos
            </button>
          )}
        </div>
        {/* A row per photo rather than a grid of thumbnails, because each one
            now carries a line of text and a caption needs to sit beside the
            picture it labels — a caption under a grid is a guessing game. */}
        {photos.length > 0 && (
          <div className="mb-2 flex flex-col gap-1.5">
            {photos.map((p, i) => (
              <div key={p.url} className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-[11px] tabular-nums text-spark-ink-faint">{i + 1}</span>
                {/* Big enough to judge the picture; tap for full size. */}
                <button
                  type="button"
                  onClick={() => setViewAt(i)}
                  className="relative h-16 w-24 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-spark-rule sm:h-[84px] sm:w-32"
                  aria-label={`See photo ${i + 1} full size`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.name} className="h-full w-full object-cover" />
                  <span className="absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
                    <Maximize2 size={12} />
                  </span>
                </button>
                <input
                  value={p.caption}
                  onChange={(e) => {
                    const caption = e.target.value;
                    setPhotos((prev) => prev.map((q, j) => (j === i ? { ...q, caption } : q)));
                  }}
                  placeholder={i === 0 ? "Text on this photo, e.g. BEFORE · Kitchen" : "Optional text"}
                  maxLength={80}
                  className="min-w-0 flex-1 rounded-lg border border-spark-rule px-2.5 py-1.5 text-[12.5px] text-spark-ink outline-none focus:border-spark-amber"
                />
                {/* Reorder. The header has always said "in this order" and
                    the order has always been whatever order the files came
                    off the picker in — the one thing the caption rows made
                    legible was the one thing you could not change.

                    Arrows rather than drag: the row holds a text input, and
                    making it draggable takes away click-and-drag selection
                    inside that input. Arrows also work on a phone, which
                    HTML5 drag does not. */}
                {/* Sized for a thumb. These were 13px icons with 2px of
                    padding — a target under 20px square, which is fine with a
                    mouse and close to unhittable on a phone, where most of
                    these reels are actually made. The icons grow a little and
                    the tappable area a lot. */}
                <div className="flex shrink-0 flex-col gap-0.5">
                  <button
                    type="button"
                    onClick={() => movePhoto(i, i - 1)}
                    disabled={i === 0}
                    className="flex h-8 w-9 items-center justify-center rounded-lg border border-spark-rule bg-white text-spark-ink-muted disabled:opacity-25 enabled:active:bg-spark-amber-tint enabled:hover:border-spark-amber enabled:hover:text-spark-amber"
                    aria-label={`Move photo ${i + 1} earlier`}
                  >
                    <ChevronUp size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={() => movePhoto(i, i + 1)}
                    disabled={i === photos.length - 1}
                    className="flex h-8 w-9 items-center justify-center rounded-lg border border-spark-rule bg-white text-spark-ink-muted disabled:opacity-25 enabled:active:bg-spark-amber-tint enabled:hover:border-spark-amber enabled:hover:text-spark-amber"
                    aria-label={`Move photo ${i + 1} later`}
                  >
                    <ChevronDown size={17} />
                  </button>
                </div>
                {/* Set apart from the arrows, and a real target of its own.
                    Enlarging the arrows put a 44px control immediately beside
                    an 18px one, so reaching for delete hit "move later"
                    instead — a miss that changes the video rather than doing
                    nothing. */}
                <button
                  type="button"
                  onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                  className="ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-spark-ink text-white active:bg-red-600"
                  aria-label={`Remove photo ${i + 1}`}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
            <p className="text-[11px] leading-[1.45] text-spark-ink-faint">
              Tap a photo to see it full size. Photo 1 opens the reel. Text you write shows on that photo.
            </p>
          </div>
        )}
        {photos.length < MAX_PHOTOS && (
          <div className="mb-2">
            <div className="flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-spark-rule bg-white px-3 focus-within:ring-2 focus-within:ring-spark-amber">
                <Link2 size={15} className="shrink-0 text-spark-ink-faint" />
                <input
                  type="url"
                  inputMode="url"
                  value={listingUrl}
                  onChange={(e) => setListingUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addPhotosFromListing(); } }}
                  placeholder="Paste a listing link to bring in its photos"
                  disabled={fetchingListing}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-[14px] text-spark-ink placeholder:text-spark-ink-faint focus:outline-none"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void addPhotosFromListing()}
                loading={fetchingListing}
                disabled={!listingUrl.trim()}
              >
                {fetchingListing ? "Reading…" : "Get photos"}
              </Button>
            </div>
            <p className="mt-1 text-[11.5px] leading-snug text-spark-ink-faint">
              Zillow or Redfin.
            </p>
          </div>
        )}
        {photos.length < MAX_PHOTOS && (
          <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-spark-rule px-4 py-5 text-center hover:border-spark-rule-dim">
            {uploading
              ? <Loader2 size={18} className="animate-spin text-spark-amber" />
              : <Upload size={18} className="text-spark-ink-faint" />}
            <span className="text-[12.5px] font-semibold text-spark-ink-soft">
              {uploading ? "Uploading…" : `Add photos (${photos.length}/${MAX_PHOTOS})`}
            </span>
            <span className="text-[11px] text-spark-ink-faint">JPG, PNG or WEBP · max 25 MB each</span>
            <input
              ref={addInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              disabled={uploading}
              onChange={(e) => { if (e.target.files?.length) addPhotos(e.target.files); }}
            />
          </label>
        )}
      </div>

      {/* ── 2 · The look ── */}
      <div className={BOX}>
        <p className={H2}><Num n={2} />The look</p>
      {/* ── Shape ── */}
      <div>
        <p className={LBL_FIRST}>Shape</p>
        <div className="grid grid-cols-2 gap-2.5">
          {FORMATS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFormat(f.id)}
              aria-pressed={format === f.id}
              className={tile(format === f.id)}
            >
              {/* The shape itself, drawn. */}
              <span className="mx-auto mb-2 flex h-9 items-center justify-center">
                <span className={`block rounded-[5px] border-[2.5px] border-spark-amber ${f.id === "reel_9x16" ? "h-9 w-[22px]" : "h-[26px] w-11"}`} />
              </span>
              <span className="block text-[15.5px] font-bold text-spark-ink">{f.label}</span>
              <span className="mt-0.5 block text-[12.5px] text-spark-ink-muted">{f.note}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Motion ── */}
      <div>
        <p className={LBL}>Motion</p>
        <div className="grid grid-cols-2 gap-2.5">
          {([
            { id: "classic", label: "Classic", note: "Gentle pan and zoom", tag: "Free" },
            { id: "cinematic", label: "Cinematic", note: "Each photo comes to life", tag: "1 short video" },
          ] as const).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => changeMotion(m.id)}
              aria-pressed={motion === m.id}
              className={tile(motion === m.id)}
            >
              <span className="absolute -top-2.5 right-2.5 rounded-full bg-[#151517] px-2 py-0.5 text-[11px] font-extrabold text-[#D4A24C]">{m.tag}</span>
              <span className="mx-auto mb-1.5 flex h-8 items-center justify-center text-spark-amber">
                {m.id === "classic" ? <MoveHorizontal size={22} /> : <Sparkles size={22} />}
              </span>
              <span className="block text-[15.5px] font-bold text-spark-ink">{m.label}</span>
              <span className="mt-0.5 block text-[12.5px] text-spark-ink-muted">{m.note}</span>
            </button>
          ))}
        </div>
        {/* What it is good at, what it is not, and what it will say about
            itself, all before the button. The people line is the one that
            matters most: nothing in the app can catch a person being redrawn. */}
        {cinematic && (
          <div className="mt-1.5 rounded-lg border border-spark-rule bg-spark-paper px-2.5 py-2 text-[11px] leading-[1.5] text-spark-ink-muted">
            <p>
              Each photo is turned into a few seconds of gentle camera movement. Best for rooms and
              exteriors. <strong className="font-semibold text-spark-ink-soft">Avoid photos with people in them</strong>:
              they can come out looking different.
            </p>
            <p className="mt-1">
              Every clip is checked against its photo. One that drifts away from it is dropped and
              that photo uses the classic pan. If fewer than half your photos can be animated, no
              video is taken from your plan.
            </p>
            <p className="mt-1">
              Up to {CINEMATIC_MAX_PHOTOS} photos and {CINEMATIC_MAX_SECONDS} seconds.
              &ldquo;Photos animated with AI.&rdquo; is added to the description.
            </p>
          </div>
        )}
        {cinematicBlock && (
          <p className="mt-1.5 text-[11.5px] font-medium leading-[1.45] text-amber-800">{cinematicBlock}</p>
        )}
      </div>

      {/* Length is only a choice when nothing is being said over the top. */}
      {voice === "music" && (
        <div>
          <p className={LBL}>Length</p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {LENGTHS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSeconds(s)}
                aria-pressed={seconds === s}
                className={tile(seconds === s)}
              >
                <span className="block text-[15.5px] font-bold text-spark-ink">{s} s</span>
                <span className="mt-0.5 block text-[12.5px] text-spark-ink-muted">{LENGTH_WORDS[s]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      </div>

      {/* ── 3 · The sound ── */}
      <div className={BOX}>
        <p className={H2}><Num n={3} />The sound</p>
      {/* ── Voice ── */}
      <div>
        
        <div className="grid grid-cols-3 gap-2.5">
          {([
            { id: "music", label: "Music only", note: "No voice" },
            {
              id: "script",
              label: "Type it",
              note: hasVoiceClone === false
                ? "A stock voice reads it"
                : hasVoiceClone
                  ? "Your voice reads it"
                  : "Read aloud for you",
            },
            { id: "record", label: "Speak it", note: "Record yourself" },
          ] as const).map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setVoice(v.id)}
              aria-pressed={voice === v.id}
              className={tile(voice === v.id)}
            >
              <span className="mx-auto mb-1.5 flex h-8 items-center justify-center text-spark-amber">
                {v.id === "music" ? <Music size={22} /> : v.id === "script" ? <PencilLine size={22} /> : <Mic size={22} />}
              </span>
              <span className="block text-[15px] font-bold text-spark-ink">{v.label}</span>
              <span className="mt-0.5 block text-[12.5px] text-spark-ink-muted">{v.note}</span>
            </button>
          ))}
        </div>
      </div>

      {voice === "script" && (
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-spark-ink-faint">
            {hasVoiceClone === false ? (
              <>
                Read by a stock voice, because you haven&rsquo;t set up your voice clone yet.{" "}
                <a href="/settings#voice" className="font-semibold text-spark-amber underline">
                  Set it up
                </a>{" "}
                to hear yourself.
              </>
            ) : (
              "Read in your voice clone."
            )}{" "}
            The script&rsquo;s length sets the reel&rsquo;s length.
          </span>
          <textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={4}
            placeholder="Just listed in Blue Bell. Four bedrooms, a kitchen taken back to the studs last year, and a garden that catches the afternoon sun."
            className="resize-y rounded-lg border border-spark-rule px-2.5 py-2 text-[13px] leading-[1.5] text-spark-ink outline-none focus:border-spark-amber"
          />
          <span className="text-[11px] text-spark-ink-faint">
            {scriptWords} words ≈ {effectiveSecs}s spoken
          </span>
        </label>
      )}

      {voice === "record" && (
        <div className="flex items-center gap-2 rounded-lg border border-spark-rule px-2.5 py-2">
          <Button
            type="button"
            size="sm"
            variant={recording ? "outline" : "primary"}
            onClick={recording ? stopRecording : startRecording}
            className="gap-1.5"
          >
            {recording ? <Square size={13} /> : <Mic size={13} />}
            {recording ? "Stop" : voiceoverPath ? "Record again" : "Record"}
          </Button>
          <span className="text-[12px] text-spark-ink-muted">
            {recording
              ? `Recording ${recordedSecs}s`
              : voiceoverPath
                ? `Saved · ${recordedSecs}s, and that is how long the reel will be.`
                : "Speak over the photos in your own voice."}
          </span>
        </div>
      )}

      {/* Only where there are words to caption. On the music-only route there
          is nothing being said, so the control would be a switch with nothing
          on the other end of it. */}
      {voice !== "music" && (
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-spark-rule px-2.5 py-2">
          <input
            type="checkbox"
            checked={captions}
            onChange={(e) => setCaptions(e.target.checked)}
            className="mt-0.5 size-3.5 shrink-0 accent-spark-amber"
          />
          <span className="min-w-0">
            <span className="block text-[12px] font-semibold text-spark-ink">Burn in captions</span>
            <span className="block text-[11px] leading-[1.45] text-spark-ink-faint">
              {voice === "script"
                ? "Taken from your script, so every word is spelled the way you wrote it."
                : "Transcribed from your recording, which adds a few seconds and can mishear a street name."}
              {" "}They cannot be removed afterwards.
            </span>
          </span>
        </label>
      )}

      {/* ── Music ── */}
      <div>
        <p className={LBL}>Music</p>
        <MusicPicker
          selectedId={musicId}
          onPick={(t) => setMusicId(`lib:${t.id}`)}
          onNone={() => setMusicId("none")}
        />
      </div>

      </div>

      {/* ── 4 · Title & ending ── */}
      <div className={BOX}>
        <p className={H2}><Num n={4} />Title &amp; ending</p>
      {/* Said plainly because it is two things at once, and the on-screen half
          is the surprising one: left blank it is not merely untitled, it puts
          the words "Photo Reel" across the opening of your video. */}
      <label className="flex flex-col gap-1">
        <span className={LBL_FIRST}>Title on screen</span>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="24 Shagbark Court, just listed"
          maxLength={120}
          className={INPUT}
        />
        {!title.trim() && (
          <span className="text-[11px] text-spark-ink-faint">
            Leave it empty and the reel opens with &ldquo;Photo Reel&rdquo; written across it.
          </span>
        )}
      </label>

      {/* ── Closing card ── */}
      {/* The phone comes from your profile and the town from the market above,
          so the only thing asked for here is the wording of the ask itself. */}
      <div className="mt-4 flex flex-col gap-2 border-t border-[#ecdcbd] pt-4">
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="checkbox"
            checked={endCard}
            onChange={(e) => setEndCard(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-spark-amber"
          />
          <span className="min-w-0">
            <span className="block text-[14.5px] font-semibold text-spark-ink">Closing card with your phone number</span>
          </span>
        </label>
        {endCard && (
          <div className="flex flex-col gap-1.5 pl-5.5">
            <input
              value={endCardHeadline}
              onChange={(e) => setEndCardHeadline(e.target.value)}
              placeholder="See it in person"
              maxLength={60}
              className="rounded-lg border border-spark-rule px-2.5 py-1.5 text-[12.5px] text-spark-ink outline-none focus:border-spark-amber"
            />
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="24 Shagbark Ct E (optional)"
              maxLength={80}
              className="rounded-lg border border-spark-rule px-2.5 py-1.5 text-[12.5px] text-spark-ink outline-none focus:border-spark-amber"
            />
            <p className="text-[11px] leading-[1.45] text-spark-ink-faint">
              {city || state
                ? <>Followed by {[city, state].filter(Boolean).join(", ")} and your phone number from Settings.</>
                : <>Followed by your phone number from Settings. Fill in the market above to name the town too.</>}
            </p>
          </div>
        )}
      </div>

      </div>

      {/* The rarely changed settings, out of the way until wanted
          (2026-12-15 redesign). Everything in here still works by voice. */}
      <details className={`${BOX} group`}>
        <summary className="cursor-pointer list-none font-display text-[20px] font-bold text-[#151517] marker:hidden">
          More options <span className="font-sans text-[14px] font-medium text-spark-ink-faint group-open:hidden">· opener, style, town</span>
        </summary>
        <div className="mt-3 flex flex-col gap-3">
      {/* ── Opener (2026-10-24, the owner's ask) ── */}
      {format !== "short_1x1" && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold text-spark-ink-muted">Open with me in front of the home</p>
          <div className="flex flex-wrap gap-1.5">
            {([["full", "Full body"], ["chest", "Chest up"], ["off", "Off"]] as const).map(([v, label]) => (
              <button key={v} type="button" onClick={() => setOpener(v)} aria-pressed={opener === v}
                className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${opener === v ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-muted hover:border-spark-rule-dim"}`}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[10.5px] text-spark-ink-faint">Your first photo becomes a 6-second shot of you at the front of the home, made with AI.</p>
        </div>
      )}

      {/* ── The look (2026-12-12, mockups/video-style-direction.html) ── */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-spark-rule px-2.5 py-2.5">
        <StyleBox look={look} onLook={changeLook} compact />
        <LookChips look={look} onChange={changeLook} compact
          only={{ camera: ["zoom", "pan", "punch", "crash", "still", "moving"], between: ["fade", "cut", "glitch"], colour: ["warm", "bright", "moody", "none"], effect: ["none", "blur", "price", "sold"] }} />
        {look.effect === "price" && (
          <label className="grid grid-cols-[84px_1fr] items-center gap-x-2">
            <span className="text-[11px] font-semibold text-spark-ink-muted">Price</span>
            <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="$549,000" inputMode="decimal"
              className="rounded-lg border border-spark-rule px-2.5 py-1.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-spark-amber" />
          </label>
        )}
      </div>

      {/* ── Market ── */}
      <div>
        <p className="mb-1.5 text-[11px] font-semibold text-spark-ink-muted">
          Market for this reel <span className="font-normal text-spark-ink-faint">· names the town on the closing card</span>
        </p>
        <div className="flex gap-2">
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City"
            className="min-w-0 flex-1 rounded-lg border border-spark-rule px-2.5 py-1.5 text-[12.5px] text-spark-ink outline-none focus:border-spark-amber"
          />
          <input
            value={state}
            onChange={(e) => setState(e.target.value.toUpperCase().slice(0, 2))}
            placeholder="ST"
            maxLength={2}
            className="w-14 shrink-0 rounded-lg border border-spark-rule px-2.5 py-1.5 text-[12.5px] uppercase text-spark-ink outline-none focus:border-spark-amber"
          />
        </div>
        <p className="mt-1 text-[11px] leading-[1.45] text-spark-ink-faint">
          Set it to the property&apos;s town, not your office.
        </p>
      </div>

        </div>
      </details>

      {/* The number that actually decides how this looks. Shown before the
          render, because the render is the slow part and "2.5 seconds each" is
          the difference between a tour and a montage. */}
      {photos.length > 0 && effectiveSecs > 0 && (
        <p className="text-[11px] leading-[1.45] text-spark-ink-faint">
          {photos.length} photos over {effectiveSecs}s. About{" "}
          <strong className="font-semibold text-spark-ink-soft">{perPhoto.toFixed(1)}s each</strong>.{" "}
          {cinematic && perPhoto < 3
            ? "That is short for Cinematic: the movement needs about three seconds a photo to be seen."
            : perPhoto < 1.4
            ? "A fast montage; the slow zoom won't read at that speed."
            : perPhoto > 6
              ? "A long hold on each shot. Consider more photos or a shorter reel."
              : "A comfortable pace for a property tour."}
        </p>
      )}

      {/* One big button at a time. Once a reel is saved, the thing to do next
          is watch it, so that takes the place of Build. Both used to show,
          Build the larger of the two, and the owner did not know which to
          press; pressing Build again makes a second reel, and on Cinematic
          spends a second short video. Building again is still here, as a
          link that says so. */}
      {/* The bottom bar carries the main button when it is there. */}
      {footer ? (savedId && (
        <button
          type="button"
          onClick={() => setSavedId(null)}
          className="block w-full text-center text-[12.5px] font-medium text-spark-amber hover:text-spark-blue"
        >
          {cinematic ? "Make another reel (uses another short video)" : "Make another reel"}
        </button>
      )) : savedId ? (
        <div className="space-y-2">
          <p className="text-center text-[13px] font-semibold text-spark-ink">Saved to My Sparks</p>
          <a href={`/videos?highlight=${savedId}`} onClick={() => setOpeningVideo(true)} className="block">
            <Button size="lg" className="w-full gap-2">
              {openingVideo ? <Loader2 size={16} className="animate-spin" /> : <Film size={16} />}
              {openingVideo ? "Opening…" : "View your reel"}
            </Button>
          </a>
          <button
            type="button"
            onClick={() => setSavedId(null)}
            className="block w-full text-center text-[12.5px] font-medium text-spark-amber hover:text-spark-blue"
          >
            {cinematic ? "Make another reel (uses another short video)" : "Make another reel"}
          </button>
        </div>
      ) : (
        <Button onClick={render} size="lg" disabled={!ready} className="gap-2">
          {rendering ? <Loader2 size={16} className="animate-spin" /> : <Film size={16} />}
          {rendering ? "Building your reel…" : cinematic ? "Build the Cinematic reel" : "Build the reel"}
        </Button>
      )}

      {/* The other thing these photos can be: posted as they are, to swipe
          through. No video is made and nothing comes out of the plan. */}
      {photos.length > 0 && !rendering && (
        <Button variant="outline" onClick={() => setPostingPhotos(true)} disabled={uploading} className="gap-2">
          <Images size={15} /> Post these photos
        </Button>
      )}
      {postingPhotos && (
        <PhotoPostDialog
          photos={photos.map((p) => p.url)}
          defaultCaption={title.trim()}
          onClose={() => setPostingPhotos(false)}
        />
      )}

      {rendering && (
        <p className="text-[11px] leading-[1.45] text-spark-ink-faint">
          Rendering on our server, so you can leave this page. Most reels take three to five
          minutes — the longer ones, and the ones with more photos, take the longer end of that.
        </p>
      )}

      {/* The same as the main button above, pinned to the bottom. */}
      {footer && (
        <StepFooter
          onBack={footer.onBack}
          hint={savedId
            ? "Saved to My Sparks."
            : photos.length === 0
              ? "Add photos to carry on."
              // What is about to be made, beside the button that makes it.
              : `${effectiveSecs > 0 ? `${effectiveSecs} seconds · ` : ""}${cinematic ? "Cinematic · uses 1 short video" : "Classic · free"}`}
        >
          {savedId ? (
            <a href={`/videos?highlight=${savedId}`} onClick={() => setOpeningVideo(true)}>
              <Button size="lg" className="gap-2">
                {openingVideo ? <Loader2 size={16} className="animate-spin" /> : <Film size={16} />}
                {openingVideo ? "Opening…" : "View your reel"}
              </Button>
            </a>
          ) : (
            <Button onClick={render} size="lg" disabled={!ready} className="gap-2">
              {rendering ? <Loader2 size={16} className="animate-spin" /> : <Film size={16} />}
              {rendering ? "Building…" : cinematic ? "Build the Cinematic reel" : "Build the reel"}
            </Button>
          )}
        </StepFooter>
      )}
    </div>
  );
}
