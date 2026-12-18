"use client";

import { hasAdminPerks } from "@/lib/utils/roles";
import { ListenButton } from "@/components/ui/listen-button";
import { Button } from "@/components/ui/button";
import { ThumbnailEditButton } from "@/components/social/thumbnail-edit-button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EditorVoiceSession } from "@/components/create/editor-voice-session";
import { FieldMic, PROSE_SILENCE_MS } from "@/components/ui/field-mic";
import { formatPhones } from "@/lib/utils/format-phone";
import { createClient } from "@/lib/supabase/client";
import { uploadCameraRecording } from "@/lib/utils/camera-upload";
import { resolveCta } from "@/lib/utils/default-cta";
import { VoiceFollower, isVoiceFollowSupported, followWordInContainer, tokenizeScript } from "@/lib/utils/voice-follow";
import { MUSIC_PRESETS, type MusicPreset } from "@/lib/utils/music-presets";
import { libraryTrack } from "@/lib/utils/music-library";
import { MusicPicker } from "@/components/video/music-picker";
import { BrandedComposite, type BrandInfo } from "@/lib/utils/branded-recorder";
import { photoBatchMessage, uploadVideoPhotos } from "@/lib/utils/upload-photo";
import { standardMaxWords, LONG_MAX_WORDS } from "@/lib/utils/video-length";
import { canUseTwinInFullVideo } from "@/lib/utils/plan-features";
import { blogAsHtml } from "@/lib/utils/blog-html";
import { emailAsHtml, emailAsText, type EmailVersion } from "@/lib/utils/email-html";
import { articleHeadline } from "@/lib/utils/article-headline";
import { metaFromArticle, placeholderSlug, slugOf, weakMeta } from "@/lib/utils/meta-description";
import { withoutCameraNotes } from "@/lib/utils/camera-notes";
import { PublishToBlog } from "@/components/blog/publish-to-blog";
import { SendToWebsiteButton } from "@/components/website/send-to-website";
import { BlogSocialButton } from "@/components/social/blog-social";
import { BoldTrailSend, postBoldTrailEmail } from "@/components/email/boldtrail-send";
import { AGENT_PHOTO_LIMIT, DIRECT_PHOTO_LIMIT, UPLOAD_PHOTO_LIMIT } from "@/lib/utils/render-limits";
import { OutOfVideosModal } from "@/components/out-of-videos-modal";
import { looksForShape } from "@/components/halo/use-halo";
import { usePublishCreateProgress } from "@/components/layout/create-progress";
import { StepFooter } from "@/components/create/step-footer";
import { ReadyCheck, type ReadyItem } from "@/components/create/ready-check";
import { RenderPipeline } from "@/components/create/render-pipeline";
import { WaitingInLine } from "@/components/create/waiting-in-line";
import {
  ArrowLeft, ArrowRight, Sparkles, FileText, Search, Video, RefreshCw, Info,
  Copy, ChevronDown, ChevronUp, Loader2, CheckCircle, Check, Pencil, Wand2, Film, Download,
  User, Square, Camera, Settings, Paperclip, X, ImageIcon, Plus, Globe, Save, MapPin, Mail, Send,
} from "lucide-react";
import Link from "next/link";
import { takeTwinConsentDone, withTwinConsentDone } from "@/lib/utils/twin-consent-return";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { showTrialLock } from "@/lib/utils/trial-lock";
import { joinHookAndScript, dropDuplicateHook, scriptSignsOff } from "@/lib/utils/script-assembly";
import { TwinBackgrounds, type TwinBgChoice } from "@/components/avatar/twin-backgrounds";

/** Safely parse JSON from a fetch Response — returns null if the body is HTML/empty */
async function safeJson(res: Response): Promise<Record<string, unknown> | null> {
  const text = await res.text();
  if (!text || text.trimStart().startsWith("<")) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// YouTube requires phone verification to upload videos longer than 15 minutes,
// so teleprompter recordings are capped at 15:00 to keep every video publishable.
const TP_MAX_RECORD_SECONDS = 15 * 60;
const TP_WARN_RECORD_SECONDS = 13 * 60;

function formatRecordTime(s: number) {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
}

/** Wraps each word in a data-w span so Flow mode can follow the reader. */
function FlowWords({ text, offset }: { text: string; offset: number }) {
  let w = 0;
  return (
    <>
      {text.split(/(\s+)/).map((part, i) =>
        /\S/.test(part) ? <span key={i} data-w={offset + w++}>{part}</span> : part,
      )}
    </>
  );
}

interface AvatarLook {
  id: string;
  name: string;
  preview_image_url: string | null;
  status: string | null;
  avatar_type?: string;
  /** Its real shape (2026-10-29), from /api/avatar/looks. */
  shape?: "landscape" | "portrait" | "square" | null;
}

type ProjectStatus = "draft" | "generating" | "ready" | "posted" | "error";

interface AiScript {
  /** "City, ST" the script was written about, when the writer recorded one. */
  location?: string;
  title: string;
  hook: string;
  hooks: string[];
  script: string;
  cta: string;
  description: string;
  hashtags: string[];
  keywords: string[];
  /** The article's own title, a question. Absent on articles written before
   *  headlines existed, which fall back to the video's title. */
  blog_headline?: string;
  /** Made in the Spark Tools image generator ("Use as blog header"). */
  blog_header_url?: string;
  /** The header picture as a short silent loop, and a vertical teaser for social. Both made from the header. */
  blog_header_video_url?: string;
  blog_header_video_poster?: string;
  blog_teaser_url?: string;
  blog_intro: string;
  blog_body: string;
  blog_conclusion: string;
  // Only present on projects generated by generate-location-script (AI Writes
  // It / Camera) — enough to redo the exact same request. A voice-note
  // project's ai_script has none of these, which is how Regenerate below
  // knows which button to show.
  custom_topic?: string;
  audience?: string;
  tone?: string;
  cta_preference?: string;
  video_length?: "standard" | "long";
  video_platform?: "reel" | "youtube";
  /** Chosen before the script was written — currently only by the listing
   *  form, where "voice only" gives the property photos the whole frame. */
  render_mode?: "voice_only" | "avatar_voice";
  /** Written by the article importer, and by nothing else: this project's
   *  article came from a PDF, a URL, an email or a paste rather than being
   *  written here alongside a script. Article text alone does not mean this —
   *  every AI-written script produces a blog on the same pass. */
  imported?: boolean;
}

/**
 * A regenerated script that comes back with no article keeps the one the
 * project already has.
 *
 * The article is left out of the reply for an account outside its 30 days,
 * and the reply replaces the whole script. For someone who had just written
 * their one free blog, pressing Regenerate deleted it, with no way to write
 * another.
 */
function keepArticle(fresh: AiScript, prior: AiScript | null | undefined): AiScript {
  if (fresh.blog_body?.trim() || !prior?.blog_body?.trim()) return fresh;
  return {
    ...fresh,
    blog_headline: prior.blog_headline,
    blog_header_url: prior.blog_header_url,
    blog_header_video_url: prior.blog_header_video_url,
    blog_header_video_poster: prior.blog_header_video_poster,
    blog_teaser_url: prior.blog_teaser_url,
    blog_intro: prior.blog_intro,
    blog_body: prior.blog_body,
    blog_conclusion: prior.blog_conclusion,
  };
}

interface SeoData {
  title: string;
  meta_description: string;
  slug: string;
  keywords: string[];
  hashtags: string[];
  youtube_title: string;
  youtube_description: string;
  instagram_caption: string;
  linkedin_post?: string;
  facebook_post?: string;
  email_blurb?: string;
  /** The blog post's email version, written on request from the Share Kit. */
  email?: EmailVersion;
  /** Where the agent published the post; the email's button links here. */
  email_blog_url?: string;
  /** Images saved from the image generator ("Add to Share Kit"), newest first. */
  share_images?: string[];
}

interface Project {
  id: string;
  title: string;
  project_type: string;
  status: ProjectStatus;
  voice_recording_id: string | null;
  ai_script: AiScript | null;
  seo_data: SeoData | null;
  thumbnail_url: string | null;
  location_city?: string | null;
  location_state?: string | null;
  created_at: string;
}

type VideoType = "blog_long" | "reel_9x16" | "short_1x1" | "youtube_16x9";
// "youtube_long" is a client-side choice that maps to youtube_16x9 + longForm:true
type VideoChoice = VideoType | "youtube_long";

// `ratio` is what the buttons carry and `desc` is what the line under them
// says. Both labels are "Shorts", so the aspect is the whole of what tells
// the two apart — it has to be on the button itself, while the rest of the
// detail only has to be true of the one you have actually picked.
const videoTypes: { value: VideoChoice; label: string; ratio: string; desc: string; proOnly?: boolean; credits: number }[] = [
  { value: "reel_9x16", label: "Shorts", ratio: "9:16", desc: "Vertical · automatic b-roll", credits: 1 },
  { value: "youtube_16x9", label: "Shorts", ratio: "16:9", desc: "Horizontal · automatic b-roll", credits: 1 },
  { value: "youtube_long", label: "Longform", ratio: "16:9", desc: "Up to 8 min · horizontal · uses your photos for visuals", proOnly: true, credits: 1 },
];

// LONG_MAX_WORDS used to be a second copy of this number, kept in step by hand.
const mins = (words: number) => Math.round((words / 145) * 10) / 10;

/**
 * How long a render actually takes, and why.
 *
 * These are measured from production, not estimated: a 3:33 Direct Video took
 * ~9 minutes end to end, and a ~4:00 Video Agent render took ~18. The screens
 * used to promise "5 to 8 min" for the Video Agent path specifically, which is
 * the slowest one — so a perfectly normal render looked like a hang.
 *
 * The branch mirrors the server's own choice in create-blog: a pasted script
 * and every long video render through Direct Video (a straight read), while an
 * AI-written short goes to HeyGen's Video Agent, which additionally plans the
 * scenes and picks the visuals. That extra work is the whole difference.
 */
function renderEta(opts: { pastedScript: boolean; longForm: boolean; photoCount?: number }): {
  range: string;
  why: string;
} {
  const usesVideoAgent = !opts.pastedScript && !opts.longForm;
  if (usesVideoAgent) {
    // "chooses the visuals" stopped being half-true once the photo rules
    // landed: it still plans the scenes, but with photos attached it is
    // explicitly forbidden from sourcing property imagery of its own, so the
    // visuals are the user's. Saying otherwise on the screen they watch for
    // twenty minutes teaches them the wrong thing about where the pictures
    // come from — and it is the sentence they would quote back when a photo
    // they uploaded does not appear.
    const photos = opts.photoCount ?? 0;
    return {
      // From real finished renders, 2026-11-23: middle 21 minutes, 9 in 10 within 30.
      range: "15–30 minutes",
      why: photos > 0
        ? `The AI builds the scenes around your ${photos} photo${photos === 1 ? "" : "s"}, which takes longer than a straight read.`
        : "The AI plans the scenes and chooses the visuals, which takes longer than a straight read.",
    };
  }
  return opts.longForm
    ? { range: "10–20 minutes", why: "Long videos read your full script start to finish." }
    : { range: "5–15 minutes", why: "" };
}

/**
 * Scripts are clamped at render time, which used to happen silently — a pasted
 * 1,200-word script became a 580-word video with no explanation. This says so
 * up front and offers the one-click fix.
 */
function ScriptLengthWarning({
  words,
  isLong,
  standardCap,
  onSwitchToLong,
}: {
  words: number;
  isLong: boolean;
  standardCap: number;
  onSwitchToLong?: () => void;
}) {
  const cap = isLong ? LONG_MAX_WORDS : standardCap;
  if (words <= cap) return null;
  // The fill is the share of the script that survives the clamp and the tick
  // sits on the cap, so the empty run after it is literally what gets cut.
  const kept = Math.max(0, Math.min(100, (cap / words) * 100));
  return (
    <div className="mt-2 flex items-center gap-2.5 rounded-lg border border-[#e3c48f] bg-spark-amber-tint px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="relative h-[5px] rounded-full bg-spark-rule-soft">
          <div
            className="h-full rounded-full bg-spark-amber"
            style={{ width: `${kept}%` }}
          />
          <div
            className="absolute top-[-3px] h-[11px] w-[1.5px] rounded-full bg-spark-ink"
            style={{ left: `${kept}%` }}
            aria-hidden="true"
          />
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-spark-ink-soft">
          {words} of {cap} words for a {isLong ? "long" : "standard"} {mins(cap)}-minute
          video. The tail will be trimmed.
          {/* Long AI videos retired 2026-11-13: reading it yourself keeps it all. */}
          {!isLong && " Read it yourself on camera to keep all of it."}
        </p>
      </div>
      {!isLong && onSwitchToLong && (
        <button
          type="button"
          onClick={onSwitchToLong}
          className="flex-none whitespace-nowrap rounded-nav bg-spark-ink px-3 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-85"
        >
          Switch to 8 min
        </button>
      )}
    </div>
  );
}

/** Hashtags as one line, "#one #two", for the edit box. */
function tagsToText(tags: string[]): string {
  return tags.map((t) => t.trim().replace(/^#+/, "")).filter(Boolean).map((t) => `#${t}`).join(" ");
}

/** The edit box back to a list, without the #s, as the rest of the app stores them. */
function textToTags(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,]+/).map((t) => t.replace(/^#+/, "").trim()).filter(Boolean)));
}

export default function ProjectEditorPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [videoGenerating, setVideoGenerating] = useState(false);
  // Set when a render is refused for lack of videos — opens the plan picker.
  const [outOfVideos, setOutOfVideos] = useState<{ kind: "short" | "long"; tier: string } | null>(null);
  // Remaining allowance, so the Generate button can say so up front.
  const [allowance, setAllowance] = useState<{ short: number; long: number; tier: string; isAdmin: boolean; isRealAdmin?: boolean; circleFreeToday?: boolean } | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  /** The top Save on the Share Kit (2026-10-29). */
  const [topSaving, setTopSaving] = useState(false);
  // Where the user is in the flow that began on /create. Step 1 is the brief on
  // that route; this page owns 2 through 5. Kept in state rather than the URL:
  // the URL already identifies the project, and putting the step there would
  // mean the back button walked steps instead of leaving the editor.
  const [editorStep, setEditorStep] = useState<2 | 3 | 4 | 5>(2);
  /** Whether the step named in the URL has already been honoured — see below. */
  const landingStepApplied = useRef(false);
  // Spark Studio's look over the whole page while this is open (2026-12-12).
  useEffect(() => {
    const main = document.querySelector("main");
    main?.classList.add("studio-skin");
    return () => main?.classList.remove("studio-skin");
  }, []);
  // Set once a render has been accepted, so the last steps can link straight
  // to the video rather than the whole My Content list.
  const [renderedVideoId, setRenderedVideoId] = useState<string | null>(null);
  /**
   * The video already made for this project when it's an AutoSparks, Halo or
   * email draft (2026-10-24, the owner's ask): such a draft gets one video, so
   * the editor offers to open it instead of making another. The server refuses
   * a second one too (start-render, code already_made).
   */
  const [draftVideo, setDraftVideo] = useState<{ id: string; ready: boolean } | null>(null);
  // Opener for a listing video in the circle: full body by default (2026-10-24).
  const [openerChoice, setOpenerChoice] = useState<"full" | "chest" | "off">("full");
  // Back from approving the Digital Twin at HeyGen (2026-10-24): marked
  // approved, so Spark It works straight away.
  useEffect(() => {
    // Either twin (2026-10-29: two twins); the mark says which.
    const slot = takeTwinConsentDone(1) ? 1 : takeTwinConsentDone(2) ? 2 : 0;
    if (!slot) return;
    void fetch(`/api/avatar/digital-twin${slot === 2 ? "?slot=2" : ""}`, { method: "PATCH" })
      // HeyGen is asked first (2026-11-25): leaving their page early isn't an approval.
      .then(async (r) => {
        if (r.ok) { toast.success("Digital Twin approved. Press Spark It to make your video."); return; }
        toast.error((await r.json().catch(() => ({})))?.error || "Not approved yet. Finish the approval, then try again.");
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    (async () => {
      const sb = createClient();
      const { data: dr } = await sb.from("autopilot_drafts").select("id").eq("project_id", projectId).limit(1).maybeSingle();
      if (!dr) return;
      const { data: v } = await sb.from("generated_videos").select("id, render_status")
        .eq("project_id", projectId).neq("render_status", "failed")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      const row = v as { id: string; render_status: string | null } | null;
      if (live && row) setDraftVideo({ id: row.id, ready: row.render_status === "completed" });
    })();
    return () => { live = false; };
  }, [projectId]);
  // The HeyGen job behind the current render, so step 4 can poll it.
  const [renderJobId, setRenderJobId] = useState<string | null>(null);
  /**
   * The video is waiting in line for a free HeyGen slot (lib/video/render-queue).
   * Step 4 shows its place until it starts, then the usual rendering screen.
   */
  const [queued, setQueued] = useState<{ id: string; position: number } | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  /**
   * Whether this project has ever produced a video.
   *
   * Read from generated_videos on load, because nothing else on this page can
   * answer it. renderedVideoId, renderComplete and renderFailed are all
   * session flags — set when a render starts or finishes on THIS visit — so
   * they are equally empty for a blog-only project and for a video project
   * reopened a day later. Telling those two apart is what the Share Kit needs:
   * on the blog route there is no video, Publish never runs, and copy written
   * for the video path describes a step that does not exist.
   *
   * null while unknown, so nothing renders a guess before the answer arrives.
   */
  const [hasVideo, setHasVideo] = useState<boolean | null>(null);
  /**
   * "I'll record it" — the third answer to who's on screen.
   *
   * Deliberately not a renderMode: nothing server-side accepts it, and it does
   * not describe an AI render at all. It decides what this page shows and
   * what the footer offers, and nothing more.
   */
  const [selfRecord, setSelfRecord] = useState(false);
  // The render finishing was only ever recorded as "not failed", so the page
  // learned it was done and did nothing with the knowledge: the footer went on
  // saying "Rendering — you can close this page" and the only route to the
  // finished video was the My Content link in the nav.
  const [renderComplete, setRenderComplete] = useState(false);
  /** The build under way is a Voice only video made as scenes (see voiceOnlyAsScenes), for the progress card to say so. */
  const [scenesBuild, setScenesBuild] = useState(false);
  /**
   * Cinematic AI Avatar (2026-11-24, the owner's approved mockup): the Digital
   * Twin says each line in a different place. Its scenes are planned here
   * from the spoken script, and re-planned when the script changes.
   */
  const [cinematic, setCinematic] = useState(false);
  const [cineScenes, setCineScenes] = useState<{ line: string; place: string; photo?: string | null }[]>([]);
  /**
   * AI Avatar in Circle (2026-12-18, the owner's approved mockup,
   * docs/mockups/circle-cinematic-places.html): behind you, the usual scenes
   * or a new place each line, planned the way Cinematic plans its places; and
   * in the circle, the whole picture or chest up. For this video only.
   */
  const [circleBackdrop, setCircleBackdrop] = useState<"scenes" | "places">("scenes");
  const [circleFrame, setCircleFrame] = useState<"full" | "chest">("full");
  /** Which scene's photo picker is open (2026-12-12). */
  const [cinePhotoPick, setCinePhotoPick] = useState<number | null>(null);
  const [cinePlannedFor, setCinePlannedFor] = useState("");
  const [cinePlanning, setCinePlanning] = useState(false);
  const [cineShowAll, setCineShowAll] = useState(false);
  const [selectedVideoType, setSelectedVideoType] = useState<VideoChoice>("youtube_16x9");
  const [burnCaptions, setBurnCaptions] = useState(true);
  // The chosen format's row, read in the two places that describe it — the
  // line under the chips and the summary above the button. Looked up once so
  // they cannot come to disagree about what was picked.
  const selectedFormat = videoTypes.find((v) => v.value === selectedVideoType);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  /** Live dictation text, shown greyed under the description while speaking. */
  const [descInterim, setDescInterim] = useState("");

  /** Move a photo within the grid. The render uses the first `photoLimit`. */
  function movePhoto(from: number, to: number) {
    if (from === to || from < 0 || to < 0) return;
    setUploadedPhotos((prev) => {
      if (from >= prev.length || to >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }
  // Which allowance this render will actually charge. Mirrors the `longForm`
  // flag sent to create-blog, which is what decides it server-side.
  const selectedKind: "short" | "long" = selectedVideoType === "youtube_long" ? "long" : "short";
  // How many of that kind are left. /api/profile/allowance has already added
  // the monthly plan balance to any purchased add-ons, and the plan is what
  // sets the monthly one — so this number is plan-correct without the page
  // knowing anything about tiers.
  const videosLeft = allowance ? (selectedKind === "long" ? allowance.long : allowance.short) : null;
  // Say the price only when there is a true one to say. Admins are never
  // charged, someone at zero is already being told so by the banner above,
  // and before the fetch lands there is no number at all.
  const showVideoCost = !!allowance && !allowance.isAdmin && (videosLeft ?? 0) > 0;
  // Background music for the AI render — same presets as the video editor.
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [selectedMusicId, setSelectedMusicId] = useState("none");
  const [uploadingMusic, setUploadingMusic] = useState(false);
  const [musicResolving, setMusicResolving] = useState(false);
  const musicInputRef = useRef<HTMLInputElement>(null);
  const [longFormIncluded, setLongFormIncluded] = useState(false);
  // Whether the presenter appears on screen — nothing more. This ONLY decides
  // if lookId is sent; the render engine is chosen server-side from the script
  // source (see useDirectVideo in app/api/video/create-blog/route.ts).
  //
  // The values used to be "agent" and "direct", which read as the two engines
  // and are not: "direct" here does NOT mean Direct Video, and an AI-written
  // script runs on the Video Agent in either mode. That false equivalence put a
  // photo-cap warning on screen telling users to switch modes to use more
  // photos, which changed nothing.
  //
  // Defaults to Avatar + Voice: being on screen is what most people want, and
  // it matches the look that is auto-selected on load. Voice Only leaving the
  // avatar off is the surprising outcome, so it should be the deliberate pick.
  // Previously this started null and forced a choice, which meant a wrong
  // choice produced a stock-footage video with no hint why.
  const [renderMode, setRenderMode] = useState<"voice_only" | "avatar_voice">("avatar_voice");
  /**
   * Which avatar video.
   *
   * "full" is made whole by the Video Agent: on screen with b-roll and
   * graphics it chooses. "circle" is Direct Video: a corner circle over a
   * scene for each sentence, or over their photos, speaking the script
   * exactly. Any script can be either now. A pasted script opens on the
   * circle, as it always rendered; one the AI wrote opens on full.
   */
  // AI Avatar in Circle by default (2026-11-25, the owner's ask).
  const [avatarStyle, setAvatarStyle] = useState<"full" | "circle">("circle");
  // Producer's free AI Avatar in Circle video for today (2026-11-22): it needs
  // no video left, and doesn't use one.
  const circleFreeNow = !!allowance?.circleFreeToday && avatarStyle === "circle" && selectedKind === "short" && !cinematic;
  /** Both halves of the avatar setup are done, so the Settings nudge is noise. */
  const [avatarVoiceReady, setAvatarVoiceReady] = useState(false);
  /** For the ready check above Spark Video (2026-10-26). */
  const [hasVoice, setHasVoice] = useState(true);
  const [twinConsentNeeded, setTwinConsentNeeded] = useState(false);
  /** Which twin needs approving (2026-10-29: two twins); the render says. */
  const twinConsentSlot = useRef<1 | 2>(1);
  /**
   * The video's market, editable in place.
   *
   * It decides the CTA, the titles and descriptions, the thumbnail's badge and
   * what the AI Tools write — and until now the only way to correct a wrong
   * one was to start the video again. It is shown on every step because a
   * wrong town is usually noticed while reading the script, not before.
   */
  const [editingMarket, setEditingMarket] = useState(false);
  const [marketCity, setMarketCity] = useState("");
  const [marketState, setMarketState] = useState("");
  const [savingMarket, setSavingMarket] = useState(false);
  const [looks, setLooks] = useState<AvatarLook[]>([]);
  // Which look is the Digital Twin, and whether the plan allows it in Avatar
  // video (paid plans only, 2026-10-20). Allowed until the profile says not.
  // The twin and its AI outfits (2026-10-28): all of them behave as the twin.
  const [twinLookIds, setTwinLookIds] = useState<string[]>([]);
  const isTwinId = (id: string | null | undefined) => !!id && twinLookIds.includes(id);
  const [twinFullOk, setTwinFullOk] = useState(true);
  const [looksLoading, setLooksLoading] = useState(false);
  const [selectedLookId, setSelectedLookId] = useState<string>("");
  // A look saved with the draft (Spark Studio's "Which you?"): the looks list
  // arriving later must not pick over it.
  const draftLookRef = useRef(false);
  /**
   * The headshot's wide and tall looks, so the right one is picked for the
   * video's shape (2026-10-26, the owner's ask: #3). The full grid shows only
   * after Change look.
   */
  const [formatLooks, setFormatLooks] = useState<{ wide?: string | null; tall?: string | null }>({});
  const [showAllLooks, setShowAllLooks] = useState(false);
  // The background behind a Digital Twin in a horizontal video (2026-10-24).
  const [twinBg, setTwinBg] = useState<TwinBgChoice | null>(null);
  /** The twins themselves, not their outfits: only they can stand on a background. */
  const [baseTwinIds, setBaseTwinIds] = useState<string[]>([]);
  /** Wide twin videos (2026-10-29, the owner's pick): b-roll layout, or on a background. */
  const [twinOnBg, setTwinOnBg] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    script: true, seo: true, blog: false,
  });
  /**
   * An article that exists is open.
   *
   * Collapsed made sense while the card was an offer — a thing you might ask
   * for on a video project. On the blog route the article IS the deliverable,
   * and it was arriving folded shut behind a 16px chevron at the bottom of the
   * page: the one thing that screen exists to hand over was the one thing
   * hidden. Keyed on the article existing rather than on the route, because
   * that is the condition that actually matters — written content should not
   * be behind a disclosure on any route.
   *
   * Runs once per project load and does not fight the toggle afterwards: it
   * only ever opens, and only when the article appeared.
   */
  const blogOpenedRef = useRef<string | null>(null);
  const [editedScript, setEditedScript] = useState("");
  // Whether the script was changed by their own hand (typed, or said into the
  // box), not rewritten by AI: only that teaches My voice (2026-11-18).
  const [scriptTyped, setScriptTyped] = useState(false);
  /** "Write an 8-minute script from the article" is running. */
  const [articleScriptWriting, setArticleScriptWriting] = useState(false);
  // Shorten to fit: Avatar video's 400 words, closing line included (2026-10-16).
  const [fitting, setFitting] = useState(false);
  /** The article card's Video menu. Closes on a click outside it or Escape. */
  const [videoMenuOpen, setVideoMenuOpen] = useState(false);
  const videoMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!videoMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (videoMenuRef.current && !videoMenuRef.current.contains(e.target as Node)) setVideoMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setVideoMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [videoMenuOpen]);
  const [editedCta, setEditedCta] = useState("");
  /**
   * "No call to action", and the closing line as it will actually be used.
   *
   * The box is filled from the agent's profile default, so the only way to
   * end a video on the script was to know to delete it, and on a script the
   * AI wrote even that did not work: an empty box fell back to the closing
   * line the AI had written. The switch says it, and everything that speaks,
   * sends or counts the closing line reads activeCta, so an empty box and a
   * switched-off one both mean none. The wording stays in the box, so
   * switching it back on brings it back as it was.
   */
  const [ctaOff, setCtaOff] = useState(false);
  const activeCta = ctaOff ? "" : editedCta.trim();
  /**
   * The closing line was typed over in this video, so it is kept as typed.
   * Otherwise it follows Settings, including on a draft that was saved before
   * the CTA there was changed (the owner's own case, 2026-10-13).
   */
  const [ctaEdited, setCtaEdited] = useState(false);
  /** The closing line as Settings has it now. Empty on a listing, which keeps its own. */
  const [settingsCta, setSettingsCta] = useState("");
  const [selectedHook, setSelectedHook] = useState<string>("");
  // Editable AI-generated title/description — persisted to the project on
  // generate/save-draft so the video render and Publish use the user's wording.
  const [editedTitle, setEditedTitle] = useState("");
  const [editedDescription, setEditedDescription] = useState("");
  // The meta description and hashtags, editable since 2026-10-20 (the owner's
  // ask). Hashtags are edited as one line of text and stored as a list.
  const [editedMeta, setEditedMeta] = useState("");
  const [editedTags, setEditedTags] = useState("");
  // The URL Slug, editable since 2026-11-29 (the owner's ask). Empty means it
  // follows the title.
  const [editedSlug, setEditedSlug] = useState("");
  const [savedFlash, setSavedFlash] = useState(false);
  const [contactInfo, setContactInfo] = useState<{
    full_name: string | null;
    company_name: string | null;
    phone: string | null;
    company_phone: string | null;
    company_address: string | null;
    website?: string | null;
    avatar_url?: string | null;
  } | null>(null);

  // Photo uploads
  const [uploadedPhotos, setUploadedPhotos] = useState<{ url: string; name: string; preview: string }[]>([]);
  /**
   * The photos saved on the project, and whether the editor has finished
   * restoring them (2026-12-12, the owner's ask: going back to remake a video
   * brought back the script but not the photos). Every change after that is
   * saved, for every video type.
   */
  const [photosReady, setPhotosReady] = useState(false);
  const photoSavedKeyRef = useRef<string | null>(null);
  const [matchingPhotos, setMatchingPhotos] = useState(false);
  const [blogWriting, setBlogWriting] = useState(false);
  // The Share Kit's email version. Each starts null and falls back to what
  // the project has saved, so a reload shows the last email written.
  const [emailWritten, setEmailWritten] = useState<EmailVersion | null>(null);
  const [emailUrlDraft, setEmailUrlDraft] = useState<string | null>(null);
  // The post's headline, as typed in the Share Kit (2026-10-15). Null until edited.
  const [headlineDraft, setHeadlineDraft] = useState<string | null>(null);
  /** The article while it is being edited in the Share Kit; null when not (2026-10-16). */
  const [articleDraft, setArticleDraft] = useState<{ intro: string; body: string; conclusion: string } | null>(null);
  const [articleSaving, setArticleSaving] = useState(false);
  // Whether BoldTrail is connected, for the one-line posting tip (2026-10-15).
  const [btConnected, setBtConnected] = useState(false);
  useEffect(() => {
    fetch("/api/integrations/boldtrail")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setBtConnected(!!d?.connected))
      .catch(() => {});
  }, []);
  const [emailSubjectIdx, setEmailSubjectIdx] = useState(0);
  const [emailWriting, setEmailWriting] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  /** The email panel under the blog card's button row. */
  const [emailOpen, setEmailOpen] = useState(false);
  // The green "What are AI answer blocks?" note goes once any of the article's
  // chips is pressed; it sat between the chips and what they open (the
  // owner's ask, 2026-10-24). The green badge brings it back.
  const [aiInfoHidden, setAiInfoHidden] = useState(false);
  // "Where do I find this?" under the email's post link (2026-10-24).
  const [linkHelpOpen, setLinkHelpOpen] = useState(false);
  const [photoUploading, setPhotoUploading] = useState(false);

  // PDF attachment
  const [pdfUploading, setPdfUploading] = useState(false);
  const [pdfText, setPdfText] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfName, setPdfName] = useState("");

  const [pdfMode, setPdfMode] = useState<"upload" | "url">("upload");
  const [pdfUrlInput, setPdfUrlInput] = useState("");
  const [pdfUrlExtracting, setPdfUrlExtracting] = useState(false);

  // Generate new avatar look
  const [showGenerateLook, setShowGenerateLook] = useState(false);
  const [generateLookPrompt, setGenerateLookPrompt] = useState("");
  const [generateLookLoading, setGenerateLookLoading] = useState(false);

  // Teleprompter
  const [showTeleprompter, setShowTeleprompter] = useState(false);
  const [tpAutoScroll, setTpAutoScroll] = useState(false);
  const [tpSpeed, setTpSpeed] = useState(2.5);
  const [tpRecording, setTpRecording] = useState(false);
  const [tpUploading, setTpUploading] = useState(false);
  const [tpSeconds, setTpSeconds] = useState(0);
  // "flow" = teleprompter follows the reader's voice; "auto" = manual toggle + speed
  const [tpFlowMode, setTpFlowMode] = useState(false);
  const [tpFlowSupported, setTpFlowSupported] = useState(false);
  const tpFollowerRef = useRef<VoiceFollower | null>(null);
  const tpTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  // Branded composite for the teleprompter — logo, contact card, music and the
  // listing's photos as b-roll. This screen used to record the raw camera
  // stream, so recording a listing yourself dropped every photo.
  const tpCompositeRef = useRef<BrandedComposite | null>(null);
  const [brandInfo, setBrandInfo] = useState<BrandInfo>({});
  const [tpBrandedReady, setTpBrandedReady] = useState(false);
  /**
   * Unbranded cut — no logo, name bar, licence or contact end card, for the
   * listing media most MLS boards require to carry no agent identification.
   *
   * Read once, when the composite is built in openTeleprompter, so it belongs
   * with the video-setup choices rather than inside the recording overlay.
   * Photos and music still play: neither identifies anyone.
   */
  const [tpUnbranded, setTpUnbranded] = useState(false);
  /**
   * The closing ask, as the teleprompter will actually read it.
   *
   * The CTA field is filled from the agent's profile default — their name, and
   * an invitation to call them — so on an unbranded cut it is the single most
   * likely way branding reaches the audio. Derived rather than cleared:
   * unticking the box brings their own wording back exactly as they left it.
   */
  const spokenCta = tpUnbranded ? "" : activeCta;
  const recordedChunksRef = useRef<Blob[]>([]);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollAnimRef = useRef<number | null>(null);
  const lookPollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // If coming from /create with a recordingId, generate script automatically
  const source = searchParams.get("source");
  /**
   * Photo-led layout, as a one-render experiment: add ?pip=1 to this page's URL.
   *
   * A URL flag rather than a control, because it is not a feature yet. The
   * Video Agent is being ASKED to inset the presenter and hold the photos
   * full-frame, and it has form for ignoring instructions — it drops the
   * caption request every time, and used five photos of eight when told to use
   * all of them. Until a render proves it complies there is nothing here worth
   * putting in front of a customer, and a toggle that may do nothing is worse
   * than no toggle.
   */
  const pipLayout = searchParams.get("pip") === "1";
  /**
   * How many of the uploaded photos this render will actually use.
   *
   * The same condition the warning by the grid uses: everything except a
   * pasted script and long-form goes to the Video Agent, which takes fewer.
   * Order matters because both paths slice from the front, which is why the
   * grid numbers each photo and dims the ones past the line.
   */
  const photoLimit =
    source !== "paste" && selectedVideoType !== "youtube_long" && !pipLayout && avatarStyle !== "circle"
      ? AGENT_PHOTO_LIMIT
      : DIRECT_PHOTO_LIMIT;
  /**
   * A pasted script skips the script step.
   *
   * Step 2 exists to show you the script for the first time — which is true
   * arriving from a spoken brief or a listing, and false arriving from My
   * script, where you either typed it or watched the AI draft it into the box
   * in front of you. It re-showed the same words in the same editable box and
   * called itself a step. The Call to Action, the one thing on it that was
   * genuinely new, moved to Setup.
   *
   * Set after the project loads, because `source` is read from the URL and
   * the script has to exist before there is anything to skip past.
   */
  const skipScriptStep = source === "paste";

  // Pasted scripts always render via Direct Video (avatar speaks the script
  // verbatim), so preset the render mode and skip the Voice-Only/Avatar choice.
  useEffect(() => {
    if (source === "paste") setRenderMode("avatar_voice");
  }, [source]);

  // Make one like this picked "You on camera" from the video (2026-11-16).
  // Only the first pick: the tiles can still change it.
  useEffect(() => {
    if (searchParams.get("onscreen") === "self") setSelfRecord(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Default to voice-follow when the browser supports it
  useEffect(() => {
    if (isVoiceFollowSupported()) {
      setTpFlowSupported(true);
      setTpFlowMode(true);
    }
  }, []);

  // Remaining videos, so the Generate button can warn before the user invests
  // effort in a script that can't be rendered.
  useEffect(() => {
    fetch("/api/profile/allowance")
      .then((r) => (r.ok ? r.json() : null))
      .then((a) => a && setAllowance(a))
      .catch(() => {});
  }, []);

  // The free redo (2026-11-25, lib/utils/free-redo.ts): asked each time the
  // setup step opens, since a finished video is what makes it free.
  const [freeRedo, setFreeRedo] = useState(false);
  useEffect(() => {
    if (editorStep !== 3 || !projectId) return;
    fetch(`/api/video/free-redo?projectId=${encodeURIComponent(projectId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setFreeRedo(d?.free === true))
      .catch(() => setFreeRedo(false));
  }, [editorStep, projectId]);

  // ?record=1 — arriving from "Record again" on a finished camera video. Lands
  // on the setup step with the script loaded, rather than opening the camera
  // straight away: re-recording usually means changing something first, and a
  // permission prompt firing on page load is startling.
  useEffect(() => {
    /**
     * Once, on arrival — not on every change to the script.
     *
     * This runs when `editedScript` changes, which is how it waits for the
     * script to load. But the URL does not change with it, so every later
     * edit re-applied the same landing step: writing a script from the
     * article set editedScript, this fired again, saw `step=5` still sitting
     * in the URL and threw the agent back to the Share Kit they had just
     * left — with the script written and no sign of it.
     */
    if (landingStepApplied.current) return;

    if (skipScriptStep && editedScript) {
      landingStepApplied.current = true;
      setEditorStep(3);
    }
    if (searchParams.get("record") === "1" && editedScript) {
      landingStepApplied.current = true;
      setEditorStep(3);
    }
    // Spark it on Spark Studio's Review (2026-12-12): the script and post were
    // read and edited there, so this opens on the look and music.
    if (searchParams.get("step") === "3" && editedScript) {
      landingStepApplied.current = true;
      setEditorStep(3);
    }
    // Arriving from the camera's done step, which has already produced the
    // video. Step 5 is the only one that means anything there — the setup and
    // render steps are behind it, not ahead.
    if (searchParams.get("step") === "5") {
      landingStepApplied.current = true;
      setEditorStep(5);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editedScript]);

  /**
   * Open the article card once there is an article in it.
   *
   * Only ever opens, and only once per project — the ref means pressing the
   * chevron to collapse it afterwards sticks, rather than being reopened on
   * the next render.
   */
  useEffect(() => {
    if (!project) return;
    const s = project.ai_script;
    if (!(s?.blog_intro || s?.blog_body)) return;
    if (blogOpenedRef.current === project.id) return;
    blogOpenedRef.current = project.id;
    setExpandedSections((prev) => ({ ...prev, blog: true }));
  }, [project]);

  // Voice-follow lifecycle: listen whenever the teleprompter is open with Flow
  // on. Previously the follower only started if Flow was already on when
  // recording began — toggling Flow mid-session (or before recording) did
  // nothing and the prompter never scrolled.
  useEffect(() => {
    if (!showTeleprompter || !tpFlowMode || !tpFlowSupported) return;
    setTpAutoScroll(false);
    const tpHook = selectedHook || (project?.ai_script as AiScript | null)?.hook || "";
    const flowText = [joinHookAndScript(tpHook, editedScript), spokenCta].filter(Boolean).join(" ");
    const flowWords = tokenizeScript(flowText).length;
    const follower = new VoiceFollower(
      flowText,
      (i) => {
        followWordInContainer(scrollContainerRef.current, i);
        // Photos follow the reader rather than a stopwatch. Without this the
        // b-roll advances on its own clock and the picture on screen has no
        // relationship to the sentence being spoken.
        if (flowWords > 0) tpCompositeRef.current?.setScriptProgress(i / flowWords);
      },
      () => {
        tpFollowerRef.current = null;
        toast("Voice-follow unavailable. Use the Auto-scroll toggle instead.", { icon: "🎚️" });
        setTpFlowMode(false);
      },
    );
    tpFollowerRef.current = follower;
    follower.start();
    return () => {
      follower.stop();
      if (tpFollowerRef.current === follower) tpFollowerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTeleprompter, tpFlowMode, tpFlowSupported]);

  useEffect(() => {
    loadProject();
    loadProfile();
    loadLooks();
    const uploadKey = source === "paste" ? "paste-uploads" : source === "recording" ? "camera-uploads" : null;
    if (uploadKey) {
      try {
        const stored = sessionStorage.getItem(uploadKey);
        if (stored) {
          const saved = JSON.parse(stored) as {
            photos: { url: string; name: string; preview: string }[];
            pdfText: string; pdfUrl: string; pdfName: string;
          };
          if (saved.photos?.length) setUploadedPhotos(saved.photos);
          if (saved.pdfUrl) {
            setPdfUrl(saved.pdfUrl);
            setPdfText(saved.pdfText || "");
            setPdfName(saved.pdfName || "");
          }
          sessionStorage.removeItem(uploadKey);
        }
      } catch { /* ignore */ }
    }
  }, [projectId]); // eslint-disable-line

  // Cleanup polling interval on unmount
  useEffect(() => () => {
    if (lookPollingRef.current) clearInterval(lookPollingRef.current);
  }, []);

  async function loadLooks(silent = false) {
    if (!silent) setLooksLoading(true);
    try {
      const res = await fetch("/api/avatar/looks");
      if (res.ok) {
        const data = await res.json();
        // Show all looks including processing ones (displayed differently in the grid)
        const all: AvatarLook[] = data.looks || [];
        setLooks(all);
        setTwinLookIds(
          Array.isArray(data.twinLookIds)
            ? data.twinLookIds.filter((x: unknown): x is string => typeof x === "string")
            : typeof data.twinLookId === "string" ? [data.twinLookId] : [],
        );
        // A linked account's twins count as twins here too (2026-12-12).
        setBaseTwinIds([data.twinLookId, data.twin2LookId, ...(Array.isArray(data.linkedTwinLookIds) ? data.linkedTwinLookIds : [])]
          .filter((x: unknown): x is string => typeof x === "string"));
        // Auto-select on initial (non-silent) load only. The widescreen or
        // vertical copy of the headshot first (2026-10-18): the first look in
        // the list was the original tall photo, and a wide video made from it
        // showed the presenter in a narrow strip with white bars. The render
        // swaps between the two copies to match the video's shape.
        if (!silent) {
          const ready = all.filter((l) => !l.status || l.status === "completed" || l.status === "active");
          const fl = (data.formatLooks ?? {}) as { wide?: string | null; tall?: string | null };
          setFormatLooks(fl);
          // A look saved with the draft stands.
          const shaped = ready.find((l) => l.id === fl.wide) ?? ready.find((l) => l.id === fl.tall);
          if (draftLookRef.current) { /* kept */ }
          else if (shaped) setSelectedLookId(shaped.id);
          else if (ready.length > 0) setSelectedLookId(ready[0].id);
        }
        // Auto-poll while any look is still generating; stop and notify when done
        const hasProcessing = all.some((l) => l.status === "processing" || l.status === "pending");
        if (hasProcessing && !lookPollingRef.current) {
          lookPollingRef.current = setInterval(() => loadLooks(true), 20_000);
        } else if (!hasProcessing && lookPollingRef.current) {
          clearInterval(lookPollingRef.current);
          lookPollingRef.current = null;
          toast.success("Your new avatar look is ready. Select it below!");
        }
      }
    } catch {
      // silently ignore — look picker just won't appear
    } finally {
      if (!silent) setLooksLoading(false);
    }
  }

  // The headshot look that fits the video's shape, swapped in when the shape
  // changes. A deliberate pick (a Digital Twin, another outfit) is left alone.
  const verticalVideo = selectedVideoType === "reel_9x16";
  const shapeLookId = (verticalVideo ? formatLooks.tall : formatLooks.wide) ?? null;
  // Only the photos made for this shape, and the twins (2026-12-13).
  const shownLooks = looksForShape(
    looks,
    verticalVideo ? "portrait" : selectedVideoType === "short_1x1" ? null : "landscape",
    [...twinLookIds, ...baseTwinIds, ...looks.filter((l) => l.avatar_type === "digital_twin").map((l) => l.id)],
  );
  // A photo made for the other shape (a saved pick, or the shape changed) gives way too.
  const misfitLook = !!selectedLookId && looks.some((l) => l.id === selectedLookId) && !shownLooks.some((l) => l.id === selectedLookId);
  useEffect(() => {
    if (!shapeLookId) return;
    const isFormatLook = selectedLookId === formatLooks.wide || selectedLookId === formatLooks.tall;
    if ((!selectedLookId || isFormatLook || misfitLook) && selectedLookId !== shapeLookId) setSelectedLookId(shapeLookId);
  }, [shapeLookId, selectedLookId, formatLooks.wide, formatLooks.tall, misfitLook]);

  async function generateNewLook() {
    if (!selectedLookId) {
      toast.error("Select an avatar look first to use as the visual reference");
      return;
    }
    if (generateLookPrompt.trim().length < 10) {
      toast.error("Describe the new look in more detail");
      return;
    }
    setGenerateLookLoading(true);
    try {
      const res = await fetch("/api/avatar/generate-look", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarId: selectedLookId, prompt: generateLookPrompt.trim() }),
      });
      const data = await safeJson(res);
      if (!res.ok) {
        if (res.status === 402 && data?.upgrade) {
          toast(
            (t) => (
              <span className="text-sm">
                No videos left.{" "}
                <a
                  href="/billing"
                  className="font-semibold underline text-primary-600"
                  onClick={() => toast.dismiss(t.id)}
                >
                  Upgrade your plan
                </a>
              </span>
            ),
            { duration: 6000 },
          );
        } else {
          toast.error((data?.error as string) || "Look generation failed");
        }
        return;
      }
      const wasFree = data?.freeUsed === true;
      toast.success(
        wasFree
          ? "Generating your new look. It'll appear below when ready! (Free)"
          : "Generating your new look — one short video used",
      );
      setGenerateLookPrompt("");
      setShowGenerateLook(false);
      // Immediately reload so the processing tile appears; polling takes over from there
      await loadLooks(true);
    } catch {
      toast.error("Failed to generate look");
    } finally {
      setGenerateLookLoading(false);
    }
  }

  async function loadProfile() {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data } = await supabase
      .from("profiles")
      // The last five are for the teleprompter's branded composite — logo,
      // headshot, licence line and market on the end card. The editor had
      // never needed them because its recorder composited nothing.
      // The last four decide whether the "add your photos and voice" nudge is
      // still worth showing — an agent who did both was being told to do them.
      .select("full_name, company_name, phone, company_phone, company_address, website, subscription_tier, role, plan_perks, license_number, logo_url, avatar_url, location_city, location_state, heygen_photo_id, heygen_digital_twin_group_id, voice_clone_id, heygen_voice_id, twin_consent_needed")
      .eq("id", user.id)
      .single();
    if (data) {
      setContactInfo(data as typeof contactInfo);
      const p = data as {
        subscription_tier?: string | null; role?: string | null;
        full_name?: string | null; company_name?: string | null; phone?: string | null;
        license_number?: string | null; logo_url?: string | null; avatar_url?: string | null;
        location_city?: string | null; location_state?: string | null;
        heygen_photo_id?: string | null; heygen_digital_twin_group_id?: string | null;
        voice_clone_id?: string | null; heygen_voice_id?: string | null;
        twin_consent_needed?: boolean | null;
        plan_perks?: string[] | null;
      };
      setHasVoice(!!(p.voice_clone_id || p.heygen_voice_id));
      setTwinConsentNeeded(!!p.twin_consent_needed);
      // Either route to an avatar counts, and either route to a voice — a
      // digital twin is as done as a photo avatar, a HeyGen voice as done as
      // an ElevenLabs clone.
      setAvatarVoiceReady(
        !!(p.heygen_photo_id || p.heygen_digital_twin_group_id)
        && !!(p.voice_clone_id || p.heygen_voice_id),
      );
      setBrandInfo({
        name: p.full_name,
        brokerage: p.company_name,
        license: p.license_number,
        phone: p.phone,
        city: p.location_city,
        state: p.location_state,
        logoUrl: p.logo_url,
        headshotUrl: p.avatar_url,
      });
      // Producer (2/mo) and Influencer (4/mo) include long videos in their
      // allowance; Creator buys them one at a time as an add-on.
      setLongFormIncluded(
        p.subscription_tier === "pro" || p.subscription_tier === "agent" || hasAdminPerks(p.role),
      );
      setTwinFullOk(canUseTwinInFullVideo(p.subscription_tier, p.role, p.plan_perks));
    }
  }

  /**
   * Show a listing's own photos in the editor's grid.
   *
   * They live on listing_data, which only the render read — so the grid sat
   * empty and offered to add photos while twelve already existed and were
   * being used. Loading them here makes them visible, removable and
   * reorderable like any other; create-blog drops any it sees in
   * extraPhotoUrls from its own listing set, so nothing is counted twice.
   */
  function seedPhotosFromListing(p: Project) {
    const data = (p as unknown as { listing_data?: { photoUrls?: unknown } }).listing_data;
    const urls = Array.isArray(data?.photoUrls)
      ? (data.photoUrls as unknown[]).filter(
          (u): u is string => typeof u === "string" && u.startsWith("http"),
        )
      : [];
    if (urls.length === 0) return;
    setUploadedPhotos((prev) =>
      prev.length > 0
        ? prev
        : urls.slice(0, UPLOAD_PHOTO_LIMIT).map((url, i) => ({
            url, name: `Listing photo ${i + 1}`, preview: url,
          })),
    );
  }

  async function loadProject() {
    setLoading(true);
    const supabase = createClient();

    // projectId might be a recording ID if source=recording
    if (source === "recording") {
      // Generate script from recording
      setLoading(false);
      await generateScript(projectId);
      return;
    }

    const { data, error } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .single();

    if (error || !data) {
      toast.error("Project not found");
      // My Sparks, not /dashboard (Spark Insights): Insights is paid-only now.
      router.push("/videos");
      return;
    }

    const p = data as unknown as Project;
    setProject(p);
    seedPhotosFromListing(p);

    // Does this project have a video at all? head+count rather than the rows:
    // the answer is a yes or no, and nothing on this page needs the videos
    // themselves. Failure leaves it null, which reads as "unknown" and shows
    // the neutral copy rather than asserting either way.
    supabase
      .from("generated_videos")
      .select("id", { count: "exact", head: true })
      .eq("project_id", p.id)
      .then(({ count, error: vErr }) => {
        if (vErr) return;
        setHasVideo((count ?? 0) > 0);
      });
    // Only set for a fresh (not user_edited) load — passed to initContentEdits
    // below so the title matches whichever hook just got auto-selected.
    // Stays undefined on a saved draft, so a title the user deliberately
    // typed and saved is restored as-is, not silently replaced by the hook.
    let freshDefaultHook: string | undefined;
    if (p.ai_script) {
      const aiS = p.ai_script as AiScript & {
        user_edited?: boolean; video_length?: string; video_platform?: string;
        render_mode?: "voice_only" | "avatar_voice";
        // Written by save-draft. Prefixed so they read as a saved draft's
        // state rather than as something the script generator produced.
        draft_photo_urls?: string[];
        draft_music_id?: string;
        draft_music_url?: string | null;
        draft_captions?: boolean;
        draft_look_id?: string;
        cta_off?: boolean;
      };
      setCtaOff(aiS.cta_off === true);
      setEditedScript(aiS.script || "");
      // Honour the format chosen before the script was written, so an ~8-minute
      // script doesn't land on a standard format and get trimmed, and a reel
      // asked for on step 1 doesn't arrive here as a landscape video.
      // Long form renders landscape only, so length wins where they disagree.
      // Long AI videos retired 2026-11-13: an old long script opens on 16:9
      // Shorts, and the length warning shows what will be trimmed.
      if (aiS.video_length === "long") setSelectedVideoType("youtube_16x9");
      else if (aiS.video_platform === "reel") setSelectedVideoType("reel_9x16");
      else if (aiS.video_platform === "youtube") setSelectedVideoType("youtube_16x9");
      // Same idea for who is on screen: chosen on the listing form, before
      // there was a script to look at, and honoured here rather than being
      // silently reset to the avatar default.
      if (aiS.render_mode === "voice_only" || aiS.render_mode === "avatar_voice") {
        setRenderMode(aiS.render_mode);
      }
      {
        const saved = (aiS as { avatar_style?: string }).avatar_style;
        // A saved choice stands; otherwise AI Avatar in Circle (2026-11-25, the owner's default).
        setAvatarStyle(saved === "full" || saved === "circle" ? saved : "circle");
      }
      // The rest of the setup screen, restored from a saved draft. Everything
      // above this was already round-tripping; these six were React state only,
      // so a draft came back with the default shape, the listing's original
      // photo order, no music and captions reset.
      if (Array.isArray(aiS.draft_photo_urls) && aiS.draft_photo_urls.length) {
        setUploadedPhotos(
          aiS.draft_photo_urls.map((url) => ({ url, name: "", preview: url })),
        );
      }
      // Resolved, not just selected — a reopened draft used to render silent
      // for exactly the same reason a spoken pick did.
      if (typeof aiS.draft_music_id === "string") applyMusicId(aiS.draft_music_id);
      if (typeof aiS.draft_music_url === "string") setMusicUrl(aiS.draft_music_url);
      if (typeof aiS.draft_captions === "boolean") setBurnCaptions(aiS.draft_captions);
      if (typeof aiS.draft_look_id === "string" && aiS.draft_look_id) {
        draftLookRef.current = true;
        setSelectedLookId(aiS.draft_look_id);
      }
      // What Settings says now, for "Use my saved CTA" and for a draft that
      // follows it. Not on a listing, whose closing line is its own
      // (resolveInitialCta).
      const fromSettings = p.project_type === "listing_video" ? "" : await loadDefaultCta(p);
      setSettingsCta(fromSettings);
      if (aiS.user_edited) {
        // A saved draft: the hook as saved, and the CTA as saved if it was
        // typed in this video. One that was never typed over follows
        // Settings. A draft from before that was recorded keeps its wording.
        const typedHere = (aiS as { cta_edited?: boolean }).cta_edited !== false;
        setCtaEdited(typedHere);
        setEditedCta(typedHere ? aiS.cta || "" : fromSettings || aiS.cta || "");
        setSelectedHook(aiS.hook || (aiS.hooks?.length ? aiS.hooks[0] : "") || "");
      } else {
        // The same answer resolveInitialCta gives, from the read just made.
        setCtaEdited(false);
        setEditedCta(p.project_type === "listing_video" ? aiS.cta ?? "" : fromSettings || aiS.cta || "");
        // The title is the first title option; the spoken opening line is the
        // written hook, so the two differ (2026-11-11, Abby's video said its
        // title twice).
        freshDefaultHook = aiS.hooks?.length ? aiS.hooks[0] : aiS.hook || "";
        setSelectedHook(aiS.hook || freshDefaultHook);
      }
    }
    // The photos as saved; with none ever saved, the ones the last video of
    // this project used (2026-12-12): before then only Save draft kept them.
    {
      const s = (p.ai_script ?? null) as { draft_photo_urls?: unknown; draft_photos_set?: boolean } | null;
      const savedList = Array.isArray(s?.draft_photo_urls) ? (s!.draft_photo_urls as unknown[]).filter((u): u is string => typeof u === "string") : [];
      photoSavedKeyRef.current = savedList.join("|");
      if (savedList.length === 0 && s?.draft_photos_set !== true) {
        supabase
          .from("generated_videos")
          .select("metadata")
          .eq("project_id", p.id)
          .order("created_at", { ascending: false })
          .limit(10)
          .then(({ data: vids }) => {
            const used = (vids ?? [])
              .map((v) => (v as { metadata?: { photo_urls?: unknown } | null }).metadata?.photo_urls)
              .find((u): u is unknown[] => Array.isArray(u) && u.length > 0);
            const urls = (used ?? []).filter((u): u is string => typeof u === "string" && u.startsWith("http"));
            if (urls.length) {
              setUploadedPhotos((prev) => prev.length > 0
                ? prev
                : urls.slice(0, UPLOAD_PHOTO_LIMIT).map((url, i) => ({ url, name: `Photo ${i + 1}`, preview: url })));
            }
          })
          .then(() => setPhotosReady(true), () => setPhotosReady(true));
      } else {
        setPhotosReady(true);
      }
    }
    initContentEdits(p, freshDefaultHook);
    setLoading(false);
  }

  async function selectMusic(preset: MusicPreset) {
    if (preset.id === "custom") {
      musicInputRef.current?.click();
      return;
    }
    if (!preset.query) {
      setSelectedMusicId("none");
      setMusicUrl(null);
      return;
    }
    // Resolve the preset's catalog query to a fresh licensed track URL.
    setSelectedMusicId(preset.id);
    setMusicResolving(true);
    try {
      const res = await fetch(`/api/music/search?q=${encodeURIComponent(preset.query)}`);
      const data = await safeJson(res);
      if (!res.ok || !data?.url) throw new Error((data?.error as string) || "No track found");
      setMusicUrl(data.url as string);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't load that track");
      setSelectedMusicId("none");
      setMusicUrl(null);
    } finally {
      setMusicResolving(false);
    }
  }

  /**
   * Picks a track by id — from a spoken instruction, or from a restored draft.
   *
   * Both of those used to call setSelectedMusicId on its own, which lights the
   * chip and writes "Calm Piano" into the summary but never fetches a URL.
   * Only the resolved URL is sent to the renderer, so the video came back
   * silent while every control on screen said it had music. Routing through
   * selectMusic makes the picture and the sound the same decision.
   */
  function applyMusicId(id: string) {
    // A track from our library (2026-12-12): its link is permanent, nothing to look up.
    const lib = libraryTrack(id);
    if (lib) {
      setSelectedMusicId(id);
      setMusicUrl(lib.url);
      return;
    }
    const preset = MUSIC_PRESETS.find((m) => m.id === id);
    // "custom" is an uploaded file whose URL is already held; nothing to
    // resolve, and no preset to find.
    if (!preset || id === "custom") {
      setSelectedMusicId(id);
      return;
    }
    void selectMusic(preset);
  }

  async function handleMusicUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("audio/") && !file.name.match(/\.(mp3|wav|m4a|ogg)$/i)) {
      toast.error("Please upload an audio file");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast.error("Music file must be under 20MB");
      return;
    }
    setUploadingMusic(true);
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Please sign in again.");
      const ext = file.name.split(".").pop();
      const path = `${user.id}/music-${Date.now()}.${ext}`;
      // upsert off: it needs a storage read rule "assets" doesn't have, and
      // was refused with a row-level security error (2026-10-21).
      const { error } = await supabase.storage.from("assets").upload(path, file, { upsert: false });
      if (error) throw new Error(error.message);
      const { data: { publicUrl } } = supabase.storage.from("assets").getPublicUrl(path);
      setMusicUrl(publicUrl);
      setSelectedMusicId("custom");
      toast.success("Music uploaded!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Music upload failed");
    } finally {
      setUploadingMusic(false);
    }
  }

  /** Seed the editable title/description from the freshest AI copy. */
  /**
   * `defaultHook`, when given, is the hook that was just auto-selected
   * (hooks[0]) at this same generation. It comes from the same "VIDEO TITLE
   * OPTIONS" list the model wrote, so it wins over seo_data's own
   * independently-generated youtube_title — that separate call has no idea
   * which hook the editor lands on, which is what produced two different
   * titles for the same video. Left undefined when restoring a saved draft,
   * so a title the user deliberately typed and saved is never overwritten.
   */
  function initContentEdits(p: Project, defaultHook?: string) {
    const seo = p.seo_data as SeoData | null;
    const ai = p.ai_script as AiScript | null;
    const title = defaultHook || seo?.youtube_title || ai?.title || p.title || "";
    setEditedTitle(title);
    setEditedDescription(seo?.youtube_description || ai?.description || "");
    setEditedMeta(seedMeta(seo?.meta_description, ai));
    setEditedTags(tagsToText(seo?.hashtags?.length ? seo.hashtags : ai?.hashtags ?? []));
    setEditedSlug(seedSlug(seo?.slug, p.title, title));
  }

  /**
   * The meta description to show (2026-11-29): the placeholder a pasted
   * script left (its first line, camera notes and all) gives way to the
   * article's opening, the way sparkreels.ai/blog describes a post.
   */
  function seedMeta(meta: string | null | undefined, ai: AiScript | null | undefined): string {
    const fromArticle = metaFromArticle(ai?.blog_intro);
    if (fromArticle && weakMeta(meta, ai)) return fromArticle;
    return withoutCameraNotes(meta ?? "").trim();
  }
  /** "" when the slug should follow the title: none chosen, or it already does. */
  function seedSlug(slug: string | null | undefined, projectTitle: string | null | undefined, title: string): string {
    if (placeholderSlug(slug, projectTitle) || slug === slugOf(title)) return "";
    return slug ?? "";
  }

  /**
   * Persist edited title/description into the project's seo_data + ai_script.
   * The video render (create-blog) and Publish read these from the DB, so this
   * must complete before generation kicks off.
   */
  async function saveContentEdits(p: Project) {
    const title = editedTitle.trim();
    const desc = editedDescription.trim();
    const meta = editedMeta.trim();
    const tags = textToTags(editedTags);
    const seo = (p.seo_data ?? {}) as SeoData;
    const ai = (p.ai_script ?? {}) as AiScript;
    const oldTags = seo.hashtags?.length ? seo.hashtags : ai.hashtags ?? [];
    const tagsChanged = tagsToText(tags) !== tagsToText(oldTags);
    // The slug as shown: typed, or following the title (2026-11-29).
    const slug = slugOf(editedSlug) || slugOf(title || p.title || "");
    // Nothing typed and nothing to overwrite — skip the write entirely.
    if ((!title || title === seo.youtube_title) && (!desc || desc === seo.youtube_description)
      && (!meta || meta === seo.meta_description) && !tagsChanged && (!slug || slug === seo.slug)) return;

    // Merged onto what is saved NOW, not onto the page's copy: Save and Done
    // save the article first, and the page's copy of the project still holds
    // the old article at this point, which would be written straight back.
    const supabase = createClient();
    const { data: fresh } = await supabase.from("projects").select("seo_data, ai_script").eq("id", p.id).single();
    const freshSeo = ((fresh as { seo_data: SeoData | null } | null)?.seo_data ?? seo) as SeoData;
    const freshAi = ((fresh as { ai_script: AiScript | null } | null)?.ai_script ?? ai) as AiScript;

    const newSeo = {
      ...freshSeo,
      ...(title && { youtube_title: title }),
      ...(desc && { youtube_description: desc }),
      ...(meta && { meta_description: meta }),
      // Publish reads seo_data.hashtags first (videos/page.tsx), so this is
      // what reaches the post. Emptying the box clears them on purpose.
      ...(tagsChanged && { hashtags: tags }),
      ...(slug && { slug }),
    };
    const newAi = {
      ...freshAi,
      ...(title && { title }),
      ...(desc && { description: desc }),
    };
    const { error } = await supabase
      .from("projects")
      .update({ seo_data: newSeo, ai_script: newAi })
      .eq("id", p.id);
    if (error) {
      console.warn("[create] Failed to save title/description edits:", error.message);
      return;
    }
    setProject((prev) => (prev ? { ...prev, seo_data: newSeo, ai_script: newAi } : prev));
  }

  async function saveMarket() {
    if (!project) return;
    const city = marketCity.trim();
    const state = marketState.trim().toUpperCase();
    // Admins may leave it blank (2026-11-18, the owner's ask): blank clears it.
    if ((!city || !state) && !allowance?.isAdmin) { toast.error("Enter a city and a state"); return; }
    const newCity = city || null;
    const newState = state || null;
    setSavingMarket(true);
    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("projects")
        .update({ location_city: newCity, location_state: newState })
        .eq("id", project.id);
      if (error) throw new Error(error.message);
      setProject((prev) => (prev ? { ...prev, location_city: newCity, location_state: newState } : prev));
      setEditingMarket(false);
      // Says what it actually affects. "Saved" would leave the user guessing
      // whether the script they are looking at is about to change (it isn't —
      // this feeds what gets written from here on).
      toast.success(newCity
        ? `Market set to ${[newCity, newState].filter(Boolean).join(", ")}. New titles, descriptions and thumbnails will use it.`
        : "Market cleared.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save the market");
    } finally {
      setSavingMarket(false);
    }
  }

  async function handleSaveDraft() {
    if (!project) return;
    setSavingDraft(true);
    try {
      await saveContentEdits(project);
      const res = await fetch("/api/project/save-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          script: editedScript,
          // Changed by their own hand, so My voice may learn from it.
          scriptTyped,
          cta: editedCta,
          ctaOff,
          ctaEdited,
          hook: selectedHook,
          // The setup screen's own choices, which a draft used to drop on the
          // floor. Photo order is sent as the grid order because that is what
          // the render slices.
          videoType: selectedVideoType,
          photoUrls: uploadedPhotos.map((p) => p.url),
          musicId: selectedMusicId,
          musicUrl,
          captions: burnCaptions,
          renderMode,
          lookId: selectedLookId,
        }),
      });
      if (!res.ok) {
        const err = await safeJson(res);
        throw new Error((err?.error as string) || "Failed to save draft");
      }
      toast.success("Draft saved. Find it under Drafts in My Sparks.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save draft");
    } finally {
      setSavingDraft(false);
    }
  }

  // Resolves the user's default CTA template with this video's market city
  // (falling back to their home market). Returns "" when unavailable so the
  // AI-generated CTA can be used instead.
  async function loadDefaultCta(proj: Project): Promise<string> {
    try {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return "";
      const { data } = await supabase
        .from("profiles")
        .select("full_name, company_name, location_city, location_state, default_cta, market_years")
        .eq("id", user.id)
        .single();
      if (!data) return "";
      const prof = data as {
        full_name: string | null; company_name: string | null;
        location_city: string | null; location_state: string | null;
        default_cta: string | null; market_years: string | null;
      };
      return resolveCta(prof.default_cta, {
        city: proj.location_city || prof.location_city,
        state: proj.location_state || prof.location_state,
        name: prof.full_name,
        company: prof.company_name,
        years: prof.market_years,
      });
    } catch {
      return "";
    }
  }

  /**
   * Which closing ask the editor opens with.
   *
   * A LISTING keeps its own. The listing route writes "Schedule your private
   * showing today with…", and this used to be overwritten by the saved default
   * CTA — a subscribe-and-follow ask that never mentions the property or a
   * showing. Right for a market video, where the default IS the point; wrong
   * for a property tour, which was ending on the wrong invitation entirely.
   *
   * An empty CTA on a listing is also kept empty, and this is the reason the
   * fallback cannot simply be reordered: the unbranded cut deliberately empties
   * it, so falling through to the default would put the agent's name and a
   * closing ask into the one video that must carry neither.
   *
   * Everything else is unchanged — the default CTA, then the script's own.
   */
  async function resolveInitialCta(proj: Project, scriptCta: string | undefined): Promise<string> {
    if (proj.project_type === "listing_video") return scriptCta ?? "";
    const defaultCta = await loadDefaultCta(proj);
    return defaultCta || scriptCta || "";
  }

  async function generateScript(recordingId: string) {
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Carried from the camera tab's market field via the URL. Without
        // it the script API falls back to the profile's home city.
        body: JSON.stringify({
          recordingId,
          projectType: "blog_video",
          city: searchParams.get("city") || undefined,
          state: searchParams.get("state") || undefined,
        }),
      });

      if (!res.ok) {
        const err = await safeJson(res);
        throw new Error((err?.error as string) || `Script generation failed (${res.status})`);
      }

      const body = await safeJson(res);
      if (!body?.project) throw new Error("Invalid response from script generator");
      const { project: newProject } = body as { project: Project };
      const p = newProject as Project;
      setProject(p);
      let freshDefaultHook: string | undefined;
      if (p.ai_script) {
        setEditedScript((p.ai_script as AiScript).script || "");
        // Same rule as the loader — see resolveInitialCta. This copy is why the
        // listing CTA came back wrong even after regenerating.
        setEditedCta(await resolveInitialCta(p, (p.ai_script as AiScript).cta));
        const hooks = (p.ai_script as AiScript).hooks;
        freshDefaultHook = hooks?.length ? hooks[0] : (p.ai_script as AiScript).hook || "";
        setSelectedHook((p.ai_script as AiScript).hook || freshDefaultHook);
      }
      initContentEdits(p, freshDefaultHook);
      // Update URL to the new project ID
      router.replace(`/create/${p.id}`);
      toast.success("Script generated!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Generation failed");
      router.push("/create");
    } finally {
      setGenerating(false);
    }
  }

  async function handleRegenerateScript() {
    if (!project?.voice_recording_id) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Regenerating is the one moment the script can be rewritten for an
        // unbranded cut — the first pass ran before this project had a camera
        // setting to read.
        body: JSON.stringify({
          recordingId: project.voice_recording_id,
          projectType: project.project_type,
          unbranded: tpUnbranded,
        }),
      });
      if (!res.ok) {
        const err = await safeJson(res);
        throw new Error((err?.error as string) || `Regeneration failed (${res.status})`);
      }
      const body = await safeJson(res);
      if (!body) throw new Error("Invalid response from regenerate");
      const { aiScript: fresh, seoData } = body as { aiScript: AiScript; seoData: SeoData };
      const aiScript = keepArticle(fresh, project?.ai_script as AiScript | null | undefined);
      setProject((p) => p ? { ...p, ai_script: aiScript, seo_data: seoData } : p);
      setEditedScript(aiScript.script);
      setEditedCta(aiScript.cta || "");
      const freshDefaultHook = aiScript.hooks?.length ? aiScript.hooks[0] : aiScript.hook || "";
      setSelectedHook(aiScript.hook || freshDefaultHook);
      setEditedTitle(freshDefaultHook || seoData?.youtube_title || aiScript.title || "");
      setEditedDescription(seoData?.youtube_description || aiScript.description || "");
      setEditedMeta(seedMeta(seoData?.meta_description, aiScript));
      setEditedTags(tagsToText(seoData?.hashtags?.length ? seoData.hashtags : aiScript.hashtags ?? []));
      setEditedSlug(seedSlug(seoData?.slug, project?.title, freshDefaultHook || seoData?.youtube_title || aiScript.title || ""));
      toast.success("Script regenerated!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to regenerate");
    } finally {
      setGenerating(false);
    }
  }

  /**
   * Regenerate for AI Writes It / Camera projects — the ones with no
   * voice_recording_id, so the button above never shows for them at all.
   * Redoes the exact request that made the script, using what is already
   * stored on the project (market, topic, audience, tone, CTA choice,
   * length), the same way the voice-note Regenerate reruns from a stored
   * recording rather than asking the user to say it all again.
   *
   * Confirms first: unlike the voice-note version this can throw away a
   * script the agent has since edited by hand or by voice, and there is no
   * undo once it lands.
   */
  async function handleRegenerateLocationScript() {
    const s = project?.ai_script;
    if (!s?.custom_topic || !project?.location_city || !project?.location_state) return;
    const confirmed = window.confirm(
      "Regenerate the script? This replaces the current script and call to action. Any edits you've made, by hand or by voice, will be lost."
    );
    if (!confirmed) return;

    setGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-location-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoType: "custom",
          city: project.location_city,
          state: project.location_state,
          customTopic: s.custom_topic,
          audience: s.audience || undefined,
          tone: s.tone || undefined,
          ctaPreference: s.cta_preference || undefined,
          // The community it was written for, kept on a redo (2026-12-04).
          ...(typeof (s as { community?: unknown }).community === "string" && { community: (s as { community?: string }).community }),
          videoLength: s.video_length || "standard",
          // A vertical video's script is about a minute; written again, it still is.
          ...(s.video_platform === "reel" && s.video_length !== "long" && { shortScript: true }),
          regenerateOnly: true,
        }),
      });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || `Regeneration failed (${res.status})`);
      if (!body) throw new Error("Invalid response from regenerate");
      const { aiScript: fresh, seoData } = body as { aiScript: AiScript; seoData: SeoData };
      const aiScript = keepArticle(fresh, project?.ai_script as AiScript | null | undefined);
      setProject((p) => p ? { ...p, ai_script: aiScript, seo_data: seoData } : p);
      setEditedScript(aiScript.script);
      setEditedCta(aiScript.cta || "");
      const freshDefaultHook = aiScript.hooks?.length ? aiScript.hooks[0] : aiScript.hook || "";
      setSelectedHook(aiScript.hook || freshDefaultHook);
      setEditedTitle(freshDefaultHook || seoData?.youtube_title || aiScript.title || "");
      setEditedDescription(seoData?.youtube_description || aiScript.description || "");
      setEditedMeta(seedMeta(seoData?.meta_description, aiScript));
      setEditedTags(tagsToText(seoData?.hashtags?.length ? seoData.hashtags : aiScript.hashtags ?? []));
      setEditedSlug(seedSlug(seoData?.slug, project?.title, freshDefaultHook || seoData?.youtube_title || aiScript.title || ""));
      toast.success("Script regenerated!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to regenerate");
    } finally {
      setGenerating(false);
    }
  }

  async function handlePhotosUpload(files: FileList) {
    // The larger of the two render caps, so the UI never blocks a path that
    // would have used the photo: Direct Video and long-form take
    // DIRECT_PHOTO_LIMIT, the Video Agent takes AGENT_PHOTO_LIMIT with a
    // warning below saying so. A third number here is what produced a counter
    // reading 12/8.
    const remaining = UPLOAD_PHOTO_LIMIT - uploadedPhotos.length;
    if (remaining <= 0) return;
    const toUpload = Array.from(files).slice(0, remaining);
    setPhotoUploading(true);
    try {
      // The uploaded JPEG as the preview: an iPhone original would not show in Chrome.
      const { uploaded, failed } = await uploadVideoPhotos(toUpload);
      const results = uploaded.map(({ url, name }) => ({ url, name, preview: url }));
      setUploadedPhotos((prev) => [...prev, ...results].slice(0, UPLOAD_PHOTO_LIMIT));
      const msg = photoBatchMessage(uploaded.length, failed);
      if (msg.ok) toast.success(msg.ok);
      if (msg.error) toast.error(msg.error, { duration: 7000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      setPhotoUploading(false);
    }
  }

  function removePhoto(index: number) {
    const url = uploadedPhotos[index]?.url;
    setUploadedPhotos((prev) => prev.filter((_, i) => i !== index));
    // A listing photo is also saved with the listing, which put it back on
    // reload and back into the video at render and on the camera. Taking it
    // out of the saved list makes the removal stick (2026-10-16).
    const saved = (project as unknown as { listing_data?: { photoUrls?: unknown } } | null)?.listing_data?.photoUrls;
    if (!project || !url || !Array.isArray(saved) || !saved.includes(url)) return;
    void fetch("/api/projects/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, url, from: "listing" }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { photoUrls?: string[] }) => {
        setProject((prev) => {
          if (!prev) return prev;
          const ld = { ...((prev as unknown as { listing_data?: Record<string, unknown> }).listing_data ?? {}), photoUrls: d.photoUrls ?? [] };
          return { ...prev, listing_data: ld } as typeof prev;
        });
      })
      .catch(() => toast.error("Couldn't remove that photo from the listing. Try again."));
  }

  /** Takes an image out of the Share Kit's "Images for your posts" (2026-10-16). */
  async function removeShareImage(url: string) {
    if (!project) return;
    const res = await fetch("/api/projects/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, url, from: "share_kit" }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(d?.error || "Couldn't remove the image."); return; }
    setProject((prev) => (prev ? { ...prev, seo_data: { ...(prev.seo_data ?? {}), share_images: d.shareImages ?? [] } as typeof prev.seo_data } : prev));
  }

  async function handlePdfUpload(file: File) {
    setPdfUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/ai/extract-pdf", { method: "POST", body: formData });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to extract PDF");
      const { text, url, name } = body as { text: string; url: string; name: string };
      setPdfText(text);
      setPdfUrl(url);
      setPdfName(name);
      toast.success("PDF attached and content extracted!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to process PDF");
    } finally {
      setPdfUploading(false);
    }
  }

  async function handleUrlExtract() {
    if (!pdfUrlInput.trim()) return;
    setPdfUrlExtracting(true);
    try {
      const res = await fetch("/api/ai/extract-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: pdfUrlInput.trim() }),
      });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to fetch URL");
      if (!body) throw new Error("Failed to fetch URL");
      setPdfText(body.text as string);
      setPdfUrl(body.url as string);
      try { setPdfName(new URL(body.url as string).hostname.replace("www.", "")); } catch { setPdfName("URL"); }
      toast.success("URL content extracted!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to fetch URL");
    } finally {
      setPdfUrlExtracting(false);
    }
  }

  /**
   * Voice only, as a Scenes Reel.
   *
   * A short script with nobody on screen and no pictures of their own is
   * exactly what the Scenes Reel makes: their voice over a scene for each
   * sentence. It is ready in a few minutes where the render it replaces took
   * ten, and costs a fraction to make. So that is what "Voice only" builds,
   * whenever it can: up to three minutes, not Longform, no photos or
   * document attached (those are the pictures, or the facts, they chose),
   * and not a listing, whose pictures are the listing's.
   *
   * Anything else is rendered as it always was.
   */
  // Three minutes, the Scenes Reel's limit, which is also the standard cap.
  const SCENES_VOICE_MAX_WORDS = 420;
  const scenesSpoken = [
    joinHookAndScript(selectedHook || project?.ai_script?.hook || "", editedScript || project?.ai_script?.script || ""),
    activeCta,
  ].filter(Boolean).join("\n\n");
  const scenesSpokenWords = scenesSpoken.trim().split(/\s+/).filter(Boolean).length;
  const voiceOnlyAsScenes = !!project
    && !selfRecord
    && renderMode === "voice_only"
    && selectedVideoType !== "youtube_long"
    && uploadedPhotos.length === 0
    && !pdfUrl && !pdfText
    && project.project_type !== "listing_video"
    && scenesSpokenWords >= 8
    && scenesSpokenWords <= SCENES_VOICE_MAX_WORDS;

  /**
   * Too long for a 2-minute video, or Longform: Full AI Avatar and Cinematic
   * AI Avatar can't be had (see fullTooLong further down).
   */
  const tooLongForShort = selectedVideoType === "youtube_long"
    || [editedScript, activeCta].join(" ").trim().split(/\s+/).filter(Boolean).length > standardMaxWords();
  /** Cinematic AI Avatar: paid plans, a Digital Twin, and 2 minutes at most. */
  const cineBlocked = !twinFullOk || baseTwinIds.length === 0 || tooLongForShort;
  const cinematicOn = cinematic && !selfRecord && !cineBlocked;
  /**
   * The circle, worked out here as it is further down (circleStyle), because
   * the places are planned above that. A new place each line is for a short
   * video in the circle (2026-12-18).
   */
  const circleNow = renderMode === "avatar_voice" && !selfRecord && !cinematic
    && (avatarStyle === "circle" || tooLongForShort || (!twinFullOk && isTwinId(selectedLookId)));
  const circlePlacesOn = circleNow && circleBackdrop === "places" && !tooLongForShort;
  /** Either way the lines and their places are planned: Cinematic, or the circle's places. */
  const placesPlanned = cinematicOn || circlePlacesOn;
  /**
   * Cinematic is made with the Digital Twin only (2026-12-12, the owner's
   * report): another look picked here was quietly swapped for the twin. So
   * the twin is chosen when Cinematic goes on, and the others can't be.
   */
  useEffect(() => {
    if (cinematicOn && baseTwinIds.length > 0 && !baseTwinIds.includes(selectedLookId)) {
      setSelectedLookId(baseTwinIds[0]);
    }
  }, [cinematicOn, baseTwinIds, selectedLookId]);
  /**
   * What the scenes were planned from: the spoken script and, since
   * 2026-12-12, the photos, so adding or removing one plans them again.
   */
  // The circle's places are made-up places only: its photos go nowhere near them.
  const cinePhotoUrls = circlePlacesOn ? [] : uploadedPhotos.map((ph) => ph.url).filter((u) => /^https:\/\//.test(u));
  const cinePlanKey = `${scenesSpoken}\n#photos:${cinePhotoUrls.join("|")}${circlePlacesOn ? "\n#circle" : ""}`;
  const cineReady = cineScenes.length > 0 && cinePlannedFor === cinePlanKey && !cinePlanning;

  /** Plans the Cinematic AI Avatar scenes, or the circle's places, for this spoken script. */
  const planCinematic = useCallback(async (text: string, photos: string[], key: string, circle = false) => {
    setCinePlanning(true);
    try {
      const r = await fetch("/api/video/cinematic-avatar/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: text, town: project?.location_city ?? undefined, photos, projectId: project?.id, ...(circle && { circle: true }) }),
      });
      const d = (await r.json().catch(() => ({}))) as { scenes?: { line: string; place: string; photo?: string | null }[]; error?: string };
      if (!r.ok || !Array.isArray(d.scenes)) throw new Error(d.error || "Couldn't plan your scenes.");
      setCineScenes(d.scenes);
      setCineShowAll(false);
    } catch (err) {
      setCineScenes([]);
      toast.error(err instanceof Error ? err.message : "Couldn't plan your scenes.");
    } finally {
      // Set either way, so a failure waits for Plan again rather than retrying.
      setCinePlannedFor(key);
      setCinePhotoPick(null);
      setCinePlanning(false);
    }
  }, [project?.location_city]);
  useEffect(() => {
    if (!(cinematic || circlePlacesOn) || cinePlanning || !scenesSpoken.trim() || cinePlannedFor === cinePlanKey) return;
    const t = setTimeout(() => { void planCinematic(scenesSpoken, cinePhotoUrls, cinePlanKey, circlePlacesOn); }, 800);
    return () => clearTimeout(t);
    // cinePhotoUrls is read through cinePlanKey, which holds every url.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cinematic, circlePlacesOn, cinePlanning, scenesSpoken, cinePlannedFor, cinePlanKey, planCinematic]);

  /**
   * A script that already signs off with the agent's name starts with the
   * closing line off (2026-12-12, the owner's ask: the name was said twice).
   * Once per project, and only when the switch was never set on a saved draft,
   * so turning it back on stays on.
   */
  const signOffCheckedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!project || !contactInfo?.full_name || !editedScript.trim()) return;
    if (signOffCheckedFor.current === project.id) return;
    signOffCheckedFor.current = project.id;
    const saved = (project.ai_script as { cta_off?: boolean } | null)?.cta_off;
    if (typeof saved === "boolean") return;
    if (scriptSignsOff(editedScript, contactInfo.full_name)) setCtaOff(true);
  }, [project, contactInfo?.full_name, editedScript]);

  // Photos are saved when they change: added, removed or moved (2026-12-12).
  useEffect(() => {
    if (!project || !photosReady) return;
    const urls = uploadedPhotos.map((ph) => ph.url).filter((u) => u.startsWith("http"));
    const key = urls.join("|");
    if (key === photoSavedKeyRef.current) return;
    const t = setTimeout(() => {
      photoSavedKeyRef.current = key;
      fetch("/api/project/save-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, photoUrls: urls }),
      }).catch(() => { photoSavedKeyRef.current = null; });
    }, 800);
    return () => clearTimeout(t);
  }, [project, photosReady, uploadedPhotos]);

  // The line started it: from here it is the same as a render that began at once.
  const startedFromLine = useCallback((videoId: string, jobId: string | null) => {
    setQueued(null);
    setRenderJobId(jobId);
    setRenderedVideoId(videoId);
  }, []);
  // Taken out of line, or it could not start: back to the setup step.
  const leftTheLine = useCallback(() => {
    setQueued(null);
    setEditorStep(3);
  }, []);

  /**
   * Rewrites the script to fit a 2-minute video, closing line included, about
   * 10% under so a closing line changed later doesn't tip it back over.
   */
  async function shortenToFit() {
    setFitting(true);
    try {
      const ctaWords = activeCta.split(/\s+/).filter(Boolean).length;
      const res = await fetch("/api/ai/shorten-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: editedScript, length: "rendered_short", budget: Math.round(standardMaxWords() * 0.9) - ctaWords }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (showTrialLock(data)) return;
        throw new Error(data?.error || "Couldn't shorten the script.");
      }
      setEditedScript(data.script as string);
      setScriptTyped(false);
      toast.success(`Script shortened to ${data.words} words.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't shorten the script.");
    } finally {
      setFitting(false);
    }
  }

  // ── Ready check (2026-10-26) ────────────────────────────────────────────
  const readyItems: ReadyItem[] = (() => {
    const items: ReadyItem[] = [];
    // A short video holds 2 minutes (2026-11-02, the owner's ask): a script
    // written long, then given a short shape, used to go ahead with its ending
    // cut off. Not for You on camera, which has its own lengths.
    if (selectedVideoType !== "youtube_long" && !selfRecord) {
      const total = [editedScript, activeCta].join(" ").trim().split(/\s+/).filter(Boolean).length;
      const cap = standardMaxWords();
      items.push({
        label: "Script fits a short video",
        ok: total <= cap,
        okText: `${total} of ${cap} words`,
        badText: `${(total / 145).toFixed(1)} min, too long`,
        blocks: true,
        fix: { label: fitting ? "Shortening…" : "Shorten to fit", onClick: () => { if (!fitting) void shortenToFit(); } },
      });
    }
    items.push({
      label: "Your voice",
      ok: hasVoice, okText: "Ready", badText: "Stock voice for now", blocks: false,
      fix: { label: "Add my voice", href: "/settings" },
    });
    if (placesPlanned) {
      items.push({
        label: circlePlacesOn ? "Your places" : "Your scenes",
        ok: cineReady,
        okText: `${cineScenes.length} planned`,
        badText: cinePlanning ? "Planning…" : "Not planned yet",
        blocks: true,
        fix: cinePlanning ? undefined : { label: "Plan again", onClick: () => { void planCinematic(scenesSpoken, cinePhotoUrls, cinePlanKey, circlePlacesOn); } },
      });
    }
    if (cinematicOn) {
      if (twinConsentNeeded) {
        items.push({
          label: "Digital Twin approval", ok: false, okText: "", badText: "Needs your OK", blocks: true,
          fix: { label: "Approve now", onClick: () => { void openTwinApproval(); } },
        });
      }
    }
    if (renderMode === "avatar_voice" && !cinematicOn) {
      const look = looks.find((l) => l.id === selectedLookId);
      const lookReady = !!look && (!look.status || look.status === "completed" || look.status === "active");
      const isTwin = !!look && isTwinId(look.id);
      const otherShape = verticalVideo ? formatLooks.wide : formatLooks.tall;
      const wrongShape = !!look && !!otherShape && look.id === otherShape && !!shapeLookId;
      if (looks.length === 0 && !looksLoading) {
        items.push({ label: "Your on-screen look", ok: false, okText: "", badText: "No headshot yet", blocks: true, fix: { label: "Add my headshot", href: "/settings" } });
      } else {
        items.push({
          label: "Your look fits the shape",
          ok: lookReady && !wrongShape,
          okText: "Ready",
          badText: !look ? "Pick a look" : !lookReady ? "Still being made" : "Made for the other shape",
          blocks: !lookReady,
          fix: wrongShape && shapeLookId
            ? { label: verticalVideo ? "Use the tall one" : "Use the wide one", onClick: () => setSelectedLookId(shapeLookId) }
            : !look ? { label: "Pick a look", onClick: () => setShowAllLooks(true) } : undefined,
        });
      }
      if (isTwin && twinConsentNeeded) {
        items.push({
          label: "Digital Twin approval", ok: false, okText: "", badText: "Needs your OK", blocks: true,
          fix: { label: "Approve now", onClick: () => { void openTwinApproval(); } },
        });
      }
    }
    if (allowance) {
      const left = videosLeft ?? 0;
      items.push({
        label: "Videos left",
        ok: allowance.isAdmin || left > 0 || freeRedo || (circleFreeNow && renderMode !== "voice_only"),
        okText: allowance.isAdmin ? "No limit" : circleFreeNow && renderMode !== "voice_only" ? "Free today" : freeRedo ? "Free redo" : `${left} left`,
        badText: "None left",
        blocks: !allowance.isAdmin && left <= 0 && !freeRedo && !(circleFreeNow && renderMode !== "voice_only"),
        fix: { label: allowance.tier === "free" || allowance.tier === "beta" ? "Choose a plan" : "Get more", href: "/billing" },
      });
    }
    return items;
  })();
  const readyBlockers = readyItems.filter((i) => !i.ok && i.blocks).length;

  /** Opens the Digital Twin's one-time approval page; back here marked approved. */
  async function openTwinApproval() {
    // Opened first, filled after: a window opened after an await is blocked as a pop-up.
    const win = window.open("", "_blank");
    try {
      const r = await fetch("/api/avatar/consent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ twin: true, slot: twinConsentSlot.current, reroute_url: withTwinConsentDone(window.location.href, twinConsentSlot.current) }),
      });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error || "No approval link");
      if (win) win.location.href = d.url; else window.location.href = d.url;
    } catch (err) {
      win?.close();
      // The server's own words when it sent some (2026-12-04: slots full).
      const msg = err instanceof Error && err.message !== "No approval link" ? err.message : "";
      toast.error(msg || "Couldn't open the approval page. Try again from Settings.", { duration: msg ? 9000 : 4000 });
    }
  }

  /** The twin still needs its approval: say so, with Approve now one press away. */
  function askTwinApproval(slot: unknown) {
    twinConsentSlot.current = slot === 2 ? 2 : 1;
    setEditorStep(3);
    toast((t) => (
      <span className="flex flex-col gap-2 text-sm">
        <span>Your Digital Twin needs your one-time approval. Approve it, then press Spark It again. Nothing was charged.</span>
        <button
          type="button"
          className="self-start rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white"
          onClick={() => { toast.dismiss(t.id); void openTwinApproval(); }}
        >
          Approve now
        </button>
      </span>
    ), { duration: 20000 });
  }

  async function handleGenerateVideo(opts?: { remake?: boolean }) {
    if (readyBlockers > 0) {
      toast.error("One thing above still needs you before this video can be made.");
      return;
    }
    if (!project) return;
    /**
     * Remake (2026-10-29, the owner's ask): a draft already made gets a new
     * video only when asked for, so a stray press can't charge twice.
     */
    let remake = opts?.remake === true;
    if (!remake && draftVideo?.ready) {
      if (!window.confirm(freeRedo
        ? "You already have a video from this draft. Make a new one? Your first redo is free. Your first one stays in My Sparks."
        : "You already have a video from this draft. Make a new one? It uses one more video. Your first one stays in My Sparks.")) return;
      remake = true;
    }
    if (placesPlanned && !cineReady) {
      toast.error(circlePlacesOn ? "Your places are still being planned." : "Your scenes are still being planned.");
      return;
    }
    setVideoGenerating(true);
    setScenesBuild(voiceOnlyAsScenes || cinematicOn);
    setRenderComplete(false);
    // Move to the generating step immediately. The render outlives this page,
    // so the step reflects that the work has started, not that it finished.
    setEditorStep(4);
    // Clear the previous attempt, or a retry inherits its failure and job id.
    setRenderFailed(false);
    setRenderJobId(null);
    setQueued(null);

    // create-blog handles all videoTypes (blog_long, reel_9x16, short_1x1, youtube_16x9)
    const endpoint = "/api/video/create-blog";

    try {
      // Persist edited title/description first — the render reads them from the DB.
      await saveContentEdits(project);
      // The script edits too, as the box promises (2026-11-04, the owner's
      // ask): Spark It used to make the video from the edited words without
      // saving them, so AutoSparks and the next visit still had the old
      // script. The same save as the Save button; a failure doesn't stop the video.
      await fetch("/api/project/save-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // With the setup screen's choices too (2026-12-12): a remake opens
        // with the photos, format, music, captions and look it was made with.
        body: JSON.stringify({
          projectId: project.id, script: editedScript, cta: editedCta, ctaOff, ctaEdited, hook: selectedHook, scriptTyped,
          videoType: selectedVideoType,
          photoUrls: uploadedPhotos.map((p) => p.url),
          musicId: selectedMusicId,
          musicUrl,
          captions: burnCaptions,
          renderMode,
          lookId: selectedLookId,
          // Cinematic is its own kind of video, chosen for this one only: it
          // never changes whether the project is circle or full (2026-12-16).
          ...(!cinematicOn && { avatarStyle }),
        }),
      }).catch(() => null);
      // Build the full video script: hook → body → CTA. Contact info is
      // deliberately NOT included — it is display-only (the end-frame contact
      // card renders it); anything in this script gets spoken by the avatar.
      const bodyScript = editedScript || project.ai_script?.script || "";
      const hook = selectedHook || project.ai_script?.hook || "";
      // What is in the box, or nothing. It used to fall back to the script's
      // own closing line when the box was empty, so emptying it did not
      // remove the ask from a script the AI had written.
      const cta = activeCta;
      // CTA is sent separately so the server can clamp the body without ever
      // cutting the CTA off the end of the spoken script.
      // Drops the body's own opening line when it repeats the hook. The prompt
      // no longer asks for one, but every script written before that change
      // still has it, and those projects should not have to be regenerated to
      // stop the video saying its first sentence twice.
      const fullScript = joinHookAndScript(hook, bodyScript);

      if (cinematicOn) {
        // Built after the reply, like a Scenes Reel; the progress card follows its job.
        const built = await fetch("/api/video/cinematic-avatar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            scenes: cineScenes,
            format: selectedVideoType,
            captions: burnCaptions,
            ...(musicUrl && { musicUrl }),
            ...(selectedLookId && baseTwinIds.includes(selectedLookId) && { lookId: selectedLookId }),
          }),
        });
        const data = (await built.json().catch(() => ({}))) as { videoId?: string; renderJobId?: string; error?: string; code?: string; tier?: string; slot?: number };
        if (!built.ok) {
          if (built.status === 402 && data.code === "out_of_videos") {
            setOutOfVideos({ kind: "short", tier: data.tier ?? "free" });
            setEditorStep(3);
            return;
          }
          if (built.status === 409 && data.code === "twin_consent_required") {
            askTwinApproval(data.slot);
            return;
          }
          throw new Error(data.error || `Video generation failed (${built.status})`);
        }
        if (!data.videoId) throw new Error("Invalid response from the video builder");
        setRenderJobId(data.renderJobId ?? null);
        setRenderedVideoId(data.videoId);
        toast.success("Your video is building. You'll see it in My Sparks shortly.", { duration: 5000 });
        return;
      }

      if (voiceOnlyAsScenes) {
        // Built in this one request, and attached to this Spark. There is no
        // job to poll: the answer is the finished video.
        const built = await fetch("/api/video/photo-reel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scenes: true,
            projectId: project.id,
            title: (editedTitle || project.title || "").slice(0, 120),
            format: selectedVideoType,
            script: [fullScript, cta].filter(Boolean).join("\n\n"),
            captions: burnCaptions,
            ...(musicUrl && { musicUrl }),
            endCard: true,
            endCardHeadline: "Let's connect",
            city: project.location_city ?? undefined,
            state: project.location_state ?? undefined,
          }),
        });
        // A timeout does not answer in JSON.
        const raw = await built.text();
        let data: { videoId?: string; renderJobId?: string; error?: string; code?: string; kind?: string; tier?: string } = {};
        try { data = raw ? JSON.parse(raw) : {}; } catch { /* handled below */ }
        if (!built.ok) {
          if (built.status === 402 && data.code === "out_of_videos") {
            setOutOfVideos({ kind: "short", tier: data.tier ?? "free" });
            setEditorStep(3);
            return;
          }
          throw new Error(data.error || `Video generation failed (${built.status})`);
        }
        if (!data.videoId) throw new Error("Invalid response from the video builder");
        // It builds after the reply now. The progress card follows it by its
        // job name, as it follows a render, and says when it is done.
        setRenderJobId(data.renderJobId ?? null);
        setRenderedVideoId(data.videoId);
        toast.success("Your video is building. You'll see it in My Sparks shortly.", { duration: 5000 });
        return;
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          // "youtube_long" is a client-side choice: 16:9 render + longForm flag
          videoType: selectedVideoType === "youtube_long" ? "youtube_16x9" : selectedVideoType,
          longForm: selectedVideoType === "youtube_long",
          captions: burnCaptions,
          ...(musicUrl && { musicUrl }),
          backgroundMode: "stock-video",
          script: fullScript,
          cta,
          hook,
          // Pasted scripts render via Direct Video so the avatar speaks the
          // FULL script verbatim — the Video Agent summarizes long scripts
          // (an 2900-char story came out as an 8-second teaser).
          ...(circleStyle && { engine: "direct" }),
          // Said outright as well, so the server is not left to infer it from
          // where the script came from.
          avatarStyle: circleStyle ? "circle" : "full",
          /**
           * Who is on screen, stated rather than implied.
           *
           * The only signal used to be the ABSENCE of lookId, so voice-only
           * was expressed by leaving a field out — and the moment anything
           * put the look back, the server had no way to know a face had been
           * refused. It is said plainly now and the server enforces it.
           */
          renderMode: selfRecord ? "avatar_voice" : renderMode,
          // Pass the selected look for Direct Video (paste) or Avatar+Voice mode.
          // For paste with no explicit pick, the server resolves the default avatar.
          ...((renderMode === "avatar_voice" || source === "paste") && selectedLookId && { lookId: selectedLookId }),
          ...(uploadedPhotos.length > 0 && { extraPhotoUrls: uploadedPhotos.map((p) => p.url) }),
          // The Digital Twin's background (2026-10-24); the server uses it
          // only for a twin in a horizontal video.
          ...(twinBgOffered && twinOnBgNow && twinBg && { twinBackground: twinBg }),
          // The agent in front of the home, first (2026-10-24).
          ...(openerOffered && openerChoice !== "off" && { opener: openerChoice }),
          // In the circle (2026-12-18): a new place each line, and chest up.
          ...(circlePlacesOn && cineReady && { scenePlaces: cineScenes.map(({ line, place }) => ({ line, place })) }),
          ...(circleStyle && circleFrame === "chest" && { circleFrame: "chest" }),
          // Experiment, off unless ?pip=1 is on the URL — see the note by the flag.
          ...(pipLayout && { pipLayout: true }),
          ...(pdfUrl && { pdfUrl }),
          ...(pdfText && { pdfText }),
          ...(remake && { remake: true }),
        }),
      });

      if (!res.ok) {
        const err = await safeJson(res);
        // Out of videos: offer the plan picker rather than a toast the user
        // can't act on. The script is already saved by saveContentEdits above,
        // so they can buy and come straight back to it.
        if (res.status === 402 && err?.code === "out_of_videos") {
          setOutOfVideos({
            kind: err.kind === "long" ? "long" : "short",
            tier: (err.tier as string) ?? "free",
          });
          // Nothing is rendering, so the generating step would be a lie.
          setEditorStep(3);
          return;
        }
        // A draft's video is made once (2026-10-24): this one already is.
        if (res.status === 409 && err?.code === "already_made") {
          setEditorStep(3);
          const ready = !/being made/.test(String(err.error ?? ""));
          setDraftVideo({ id: String(err.videoId ?? ""), ready });
          toast((t) => (
            <span className="flex flex-col gap-2 text-sm">
              <span>{String(err.error)}</span>
              <span className="flex flex-wrap gap-2">
                <a href="/videos" onClick={() => toast.dismiss(t.id)}
                  className="rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white">
                  Open My Sparks
                </a>
                {ready && (
                  <button
                    type="button"
                    onClick={() => { toast.dismiss(t.id); void handleGenerateVideo({ remake: true }); }}
                    className="rounded-lg border border-spark-amber px-3 py-1.5 text-xs font-semibold text-spark-amber"
                  >
                    {freeRedo ? "Make a new one (free redo)" : "Make a new one (uses 1 video)"}
                  </button>
                )}
              </span>
            </span>
          ), { duration: 12000 });
          return;
        }
        // No headshot yet (2026-10-23): one press to add it.
        if (res.status === 409 && err?.code === "no_headshot") {
          setEditorStep(3);
          toast((t) => (
            <span className="flex flex-col gap-2 text-sm">
              <span>Add your headshot first. It&apos;s your on-screen presenter. Nothing was charged.</span>
              <a href="/settings" onClick={() => toast.dismiss(t.id)}
                className="self-start rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white">
                Add my headshot
              </a>
            </span>
          ), { duration: 15000 });
          return;
        }
        // The Digital Twin's one-time approval at HeyGen (2026-10-23): say so,
        // with the approval page one press away, instead of "couldn't render".
        if (res.status === 409 && err?.code === "twin_consent_required") {
          askTwinApproval(err?.slot);
          return;
        }
        throw new Error((err?.error as string) || `Video generation failed (${res.status})`);
      }

      const body = await safeJson(res);
      // HeyGen was full: the video waits its turn instead of being turned away.
      if (res.status === 202 && body?.queued) {
        setQueued({ id: String(body.queueId), position: Number(body.position) || 1 });
        toast.success("You're in line. Your video starts on its own in a few minutes.", { duration: 6000 });
        return;
      }
      if (!body?.video) throw new Error("Invalid response from video generator");
      const { video } = body as { video: { id: string; render_status?: string; render_job_id?: string } };
      setRenderJobId(video.render_job_id ?? null);
      // Stays on the generating step rather than jumping to My Content. The
      // render outlives this page either way, and leaving immediately skipped
      // past the publishing assets — the title, description and hashtags that
      // were written for this video and are needed to post it.
      setRenderedVideoId(video.id);
      if (video.render_status === "completed") {
        toast.success("Video ready. It's in My Sparks.", { duration: 4000 });
      } else {
        toast.success("Video is rendering. You'll see it in My Sparks shortly.", { duration: 5000 });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start video generation");
      setEditorStep(3);
    } finally {
      setVideoGenerating(false);
    }
  }

  function renderGenerateLookPanel() {
    return (
      <div className="mt-3 pt-3 border-t border-slate-100">
        {!showGenerateLook ? (
          <button
            onClick={() => setShowGenerateLook(true)}
            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-primary-600 transition-colors"
          >
            <Plus size={12} />
            Generate new look for selected avatar
          </button>
        ) : (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-xs font-medium text-slate-600">Generate new look</p>
              <button onClick={() => setShowGenerateLook(false)} className="text-slate-400 hover:text-slate-600">
                <X size={14} />
              </button>
            </div>
            <p className="text-[10px] text-slate-400 mb-2">
              Based on your selected avatar · 10 looks/month free, then one short video · ready in ~2 min
            </p>
            {!selectedLookId && (
              <p className="text-[10px] text-amber-500 mb-2">Select an avatar above first</p>
            )}
            <textarea
              value={generateLookPrompt}
              onChange={(e) => setGenerateLookPrompt(e.target.value)}
              placeholder="e.g. navy blazer, modern office with plants, warm natural light"
              rows={2}
              className="w-full text-xs px-2.5 py-2 border border-slate-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-primary-400 resize-none"
            />
            <button
              onClick={generateNewLook}
              disabled={generateLookLoading || !selectedLookId || generateLookPrompt.trim().length < 10}
              className="mt-2 w-full flex items-center justify-center gap-1.5 text-xs font-medium px-3 py-2 rounded-lg bg-primary-600 text-white hover:bg-primary-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {generateLookLoading
                ? <><Loader2 size={12} className="animate-spin" /> Generating…</>
                : <><Wand2 size={12} /> Generate Look</>
              }
            </button>
          </div>
        )}
      </div>
    );
  }

  /**
   * Add Photos. Under the format for every video, and above the scenes for
   * Cinematic AI Avatar, whose scenes are set in them (2026-12-12, the
   * owner's approved mockup, mockups/cinematic-photos.html).
   */
  function renderPhotoUpload() {
    return (
      <>
        {/* Photo Upload */}
        <div className="flex items-center justify-between mb-2">
          {cinematicOn ? (
            <p className="spark-eyebrow text-[9px] tracking-[0.12em]">YOUR PHOTOS</p>
          ) : (
            <p className="text-xs font-medium text-slate-500">Add Photos <span className="font-normal text-slate-400">(optional · up to {UPLOAD_PHOTO_LIMIT})</span></p>
          )}
          <div className="flex items-center gap-2.5">
            {/* Only worth offering once there is a script to follow and
                more than one photo to put in an order. */}
            {uploadedPhotos.length > 1 && editedScript.trim() && !cinematicOn && (
              <button
                type="button"
                onClick={matchPhotosToScript}
                disabled={matchingPhotos}
                className="text-[11px] font-semibold text-spark-amber hover:text-spark-blue disabled:opacity-50"
              >
                {matchingPhotos ? "Matching…" : "Match photos to script"}
              </button>
            )}
            {uploadedPhotos.length > 0 && <span className="text-xs text-slate-400">{uploadedPhotos.length}/{UPLOAD_PHOTO_LIMIT}</span>}
          </div>
        </div>
        {/* The lower cap belongs to the Video Agent, which renders everything
            EXCEPT pasted scripts and long-form (see useDirectVideo in
            app/api/video/create-blog/route.ts). It is not tied to the avatar
            toggle: Voice Only and Avatar + Voice both run on the agent for an
            AI-written script, and only decide whether a face is on screen.
            This used to key off renderMode and tell the user to switch to
            Avatar + Voice — which changed nothing, and hid this warning while
            the extra photos were still being dropped.

            Both numbers come from render-limits.ts. Hardcoding them here is
            what let the UI offer twelve while the render quietly took five. */}
        {uploadedPhotos.length > photoLimit && !cinematicOn && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">
            Only your first <strong>{photoLimit}</strong> photos will be used. The other{" "}
            {uploadedPhotos.length - photoLimit} won&apos;t appear. Full AI Avatar takes{" "}
            {AGENT_PHOTO_LIMIT}. AI Avatar in Circle, pasted scripts and long-form videos
            use up to {DIRECT_PHOTO_LIMIT}.
          </p>
        )}
        {uploadedPhotos.length > 1 && !cinematicOn && (
          <p className="text-[10.5px] text-slate-400 mb-1.5">
            Drag to reorder{uploadedPhotos.length > photoLimit ? `. The first ${photoLimit} are the ones used` : ""}.
            Use the arrows if dragging is awkward.
          </p>
        )}
        <div className="flex flex-wrap gap-2 mb-5">
          {/* Keyed by url, not index: an index key makes React reuse the
              same DOM node for a different photo after a move, so the
              images appear not to have swapped at all.

              The X moved from a full-size overlay to a corner button —
              covering the whole tile meant every drag started on the
              delete control. */}
          {uploadedPhotos.map((photo, i) => {
            const unused = !cinematicOn && i >= photoLimit;
            return (
              <div
                key={photo.url}
                draggable
                onDragStart={() => setDragIndex(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null) movePhoto(dragIndex, i);
                  setDragIndex(null);
                }}
                onDragEnd={() => setDragIndex(null)}
                className={`relative w-16 h-16 rounded-xl overflow-hidden border shrink-0 group cursor-grab active:cursor-grabbing ${
                  dragIndex === i ? "border-spark-amber opacity-60" : "border-slate-200"
                } ${unused ? "opacity-40" : ""}`}
                title={unused ? `Position ${i + 1}. Past the first ${photoLimit}, so not used` : `Position ${i + 1}`}
              >
                <img src={photo.preview} alt={photo.name} className="w-full h-full object-cover pointer-events-none" />
                <span className="absolute bottom-0 left-0 px-1 text-[9px] font-semibold text-white bg-black/55 rounded-tr">
                  {i + 1}
                </span>
                <div className="absolute inset-x-0 top-0 flex justify-between opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={() => movePhoto(i, i - 1)}
                    disabled={i === 0}
                    aria-label={`Move photo ${i + 1} earlier`}
                    className="px-1 text-[11px] leading-none text-white bg-black/55 rounded-br disabled:opacity-30"
                  >
                    ‹
                  </button>
                  <button
                    onClick={() => movePhoto(i, i + 1)}
                    disabled={i === uploadedPhotos.length - 1}
                    aria-label={`Move photo ${i + 1} later`}
                    className="px-1 text-[11px] leading-none text-white bg-black/55 rounded-bl disabled:opacity-30"
                  >
                    ›
                  </button>
                </div>
                <button
                  onClick={() => removePhoto(i)}
                  aria-label={`Remove photo ${i + 1}`}
                  className="absolute bottom-0 right-0 px-1 text-white bg-black/55 rounded-tl opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          {uploadedPhotos.length < UPLOAD_PHOTO_LIMIT && (
            <label className={`w-16 h-16 rounded-xl border-2 border-dashed flex items-center justify-center cursor-pointer transition-colors shrink-0 ${photoUploading ? "border-primary-300 bg-primary-50" : "border-slate-200 hover:border-primary-300"}`}>
              {photoUploading ? <Loader2 size={18} className="text-primary-500 animate-spin" /> : <Plus size={18} className="text-slate-400" />}
              <input type="file" accept="image/*" multiple className="sr-only" disabled={photoUploading} onChange={(e) => { if (e.target.files?.length) handlePhotosUpload(e.target.files); }} />
            </label>
          )}
          {uploadedPhotos.length === 0 && !photoUploading && (
            <p className="text-[11px] text-slate-400 self-center ml-1">{cinematicOn ? "Add photos to set scenes in them." : <>Click + to add photos. They&apos;ll be used as primary b-roll.</>}</p>
          )}
        </div>
      </>
    );
  }

  /** Your scenes, under the tiles when Cinematic AI Avatar is chosen (the approved mockup). */
  function renderCinematicScenes() {
    const shown = cineShowAll ? cineScenes : cineScenes.slice(0, 4);
    const withPhotos = cinePhotoUrls.length > 0;
    const previewOf = new Map(uploadedPhotos.map((ph) => [ph.url, ph.preview] as const));
    const photoScenes = cineScenes.filter((s) => s.photo).length;
    const words = cineScenes.reduce((n, s) => n + s.line.split(/\s+/).filter(Boolean).length, 0);
    const minutes = words / 145;
    const length = minutes < 1 ? `about ${Math.max(10, Math.round((minutes * 60) / 5) * 5)} sec` : `about ${Math.round(minutes * 2) / 2} min`;
    return (
      <>
      {/* The first three places with you in the circle (the approved mockup). */}
      {circlePlacesOn && cineScenes.length > 0 && !cinePlanning && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {cineScenes.slice(0, 3).map((s, i) => (
            <div key={i} className={`relative overflow-hidden rounded-lg bg-gradient-to-br from-[#6b4a32] via-[#c58f5c] to-[#e9c99a] ${verticalVideo ? "aspect-[9/16] max-h-[150px]" : "aspect-video"}`}>
              <span className="absolute left-1.5 top-1.5 max-w-[85%] truncate rounded-full bg-black/40 px-2 py-0.5 text-[10.5px] font-semibold text-white">{s.place}</span>
              <span className={`absolute bottom-1.5 right-1.5 aspect-square w-[30%] rounded-full border-2 border-white bg-[#c9d6df] shadow ${circleFrame === "chest" ? "bg-[radial-gradient(circle_at_50%_38%,#f2d6c2_0_17%,transparent_18%),radial-gradient(ellipse_at_50%_92%,#34495e_0_38%,transparent_39%)]" : "bg-[radial-gradient(circle_at_50%_24%,#f2d6c2_0_9%,transparent_10%),radial-gradient(ellipse_at_50%_70%,#34495e_0_22%,transparent_23%)]"}`} />
            </div>
          ))}
        </div>
      )}
      <div className="mt-3 rounded-xl border border-spark-rule bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-spark-rule px-3 py-2.5">
          <p className="text-[13px] font-semibold text-spark-ink">
            {circlePlacesOn ? "Your places" : "Your scenes"}
            {cineScenes.length > 0 && !cinePlanning && (
              <span className="ml-2 text-[12px] font-normal text-spark-ink-faint">{cineScenes.length} {circlePlacesOn ? "lines" : "scenes"}{photoScenes > 0 ? ` · ${photoScenes} with your photos` : ""} · {length}</span>
            )}
          </p>
          <button
            type="button"
            disabled={cinePlanning}
            onClick={() => { void planCinematic(scenesSpoken, cinePhotoUrls, cinePlanKey, circlePlacesOn); }}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-spark-rule bg-white px-2.5 py-1.5 text-[12px] font-semibold text-spark-ink-muted hover:border-spark-rule-dim disabled:opacity-60"
          >
            {cinePlanning ? <Loader2 size={12} className="animate-spin" /> : "↻"} Plan again
          </button>
        </div>
        {cinePlanning && cineScenes.length === 0 && (
          <p className="flex items-center gap-2 px-3 py-3 text-[12.5px] text-spark-ink-muted">
            <Loader2 size={13} className="animate-spin" /> {circlePlacesOn ? "Planning your places…" : "Planning your scenes…"}
          </p>
        )}
        {shown.map((s, i) => (
          <div key={i} className={`grid grid-cols-[26px_1fr] items-center gap-x-3 gap-y-2 border-t border-spark-rule px-3 py-2.5 first-of-type:border-t-0 ${withPhotos ? "sm:grid-cols-[26px_1fr_64px_200px]" : "sm:grid-cols-[26px_1fr_200px]"}`}>
            <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-spark-amber-tint text-[12px] font-bold text-[#A3660F]">{i + 1}</span>
            {/* The circle's places (2026-12-18): the line is the script as you
                will say it, so it is shown, not changed; only the place is. */}
            {circlePlacesOn ? (
              <p className="px-1 py-0.5 text-[12.5px] leading-[1.45] text-spark-ink">{s.line}</p>
            ) : (
            /* The line is what this scene says: it can be typed over or the
                scene taken out (2026-12-12, the owner's ask). */
            <div className="flex items-start gap-1.5">
              <textarea
                value={s.line}
                rows={Math.max(1, Math.ceil(s.line.length / 62))}
                aria-label={`What scene ${i + 1} says`}
                onChange={(e) => {
                  const line = e.target.value.replace(/\n/g, " ");
                  setCineScenes((all) => all.map((x, n) => (n === i ? { ...x, line } : x)));
                }}
                className="w-full resize-none rounded-md border border-transparent bg-transparent px-1 py-0.5 text-[12.5px] leading-[1.45] text-spark-ink outline-none hover:border-spark-rule focus:border-spark-rule-dim"
              />
              <button
                type="button"
                aria-label={`Remove scene ${i + 1}`}
                title="Remove"
                onClick={() => setCineScenes((all) => all.filter((_, n) => n !== i))}
                className="mt-0.5 shrink-0 rounded-md p-1 text-spark-ink-faint hover:bg-spark-amber-tint hover:text-[#A3660F]"
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
            )}
            {/* The scene's photo (2026-12-12, the approved mockup): tap to
                choose another or none, which is a made-up place. */}
            {withPhotos && (
              <div className="relative col-start-2 sm:col-start-3">
                <button
                  type="button"
                  onClick={() => setCinePhotoPick(cinePhotoPick === i ? null : i)}
                  aria-label={s.photo ? `Change the photo for scene ${i + 1}` : `Add a photo to scene ${i + 1}`}
                  className={s.photo
                    ? "block h-[44px] w-[64px] overflow-hidden rounded-lg border border-spark-rule"
                    : "flex h-[44px] w-[64px] items-center justify-center rounded-lg border-[1.5px] border-dashed border-spark-rule-dim text-[11px] font-semibold text-[#A3660F]"}
                >
                  {s.photo ? <img src={previewOf.get(s.photo) ?? s.photo} alt="" className="h-full w-full object-cover" /> : "+ Photo"}
                </button>
                {cinePhotoPick === i && (
                  <div className="absolute left-0 top-[50px] z-20 w-[300px] rounded-xl border border-spark-rule-dim bg-white p-2.5 shadow-lg sm:left-auto sm:right-0">
                    <p className="mb-2 text-[12px] font-semibold text-spark-ink">Photo for scene {i + 1}</p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {cinePhotoUrls.map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => {
                            setCineScenes((all) => all.map((x, n) => (n === i ? { ...x, photo: u } : x)));
                            setCinePhotoPick(null);
                          }}
                          className={`h-[44px] overflow-hidden rounded-md ${s.photo === u ? "ring-2 ring-spark-amber ring-offset-1" : ""}`}
                        >
                          <img src={previewOf.get(u) ?? u} alt="" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCineScenes((all) => all.map((x, n) => (n === i ? { ...x, photo: null } : x)));
                        setCinePhotoPick(null);
                      }}
                      className="mt-2 text-[12px] font-semibold text-[#A3660F]"
                    >
                      No photo, a made-up place
                    </button>
                  </div>
                )}
              </div>
            )}
            <label className={`col-start-2 flex items-center gap-1.5 rounded-lg border border-spark-rule px-2 py-1.5 ${withPhotos ? "sm:col-start-4" : "sm:col-start-3"} ${s.photo ? "bg-[#FCFAF7]" : "bg-white"}`}>
              <MapPin size={13} className="shrink-0 text-[#A3660F]" aria-hidden="true" />
              <input
                value={s.place}
                maxLength={60}
                aria-label={`Place for scene ${i + 1}`}
                onChange={(e) => {
                  const place = e.target.value;
                  setCineScenes((all) => all.map((x, k) => (k === i ? { ...x, place } : x)));
                }}
                className={`w-full bg-transparent text-[12.5px] outline-none ${s.photo ? "text-spark-ink-faint" : "text-spark-ink"}`}
              />
            </label>
          </div>
        ))}
        {cineScenes.length > 4 && (
          <button
            type="button"
            onClick={() => setCineShowAll((v) => !v)}
            className="block w-full rounded-b-xl border-t border-spark-rule bg-white py-2.5 text-[12.5px] font-semibold text-[#A3660F]"
          >
            {cineShowAll ? "Show fewer" : `Show all ${cineScenes.length}`}
          </button>
        )}
      </div>
      </>
    );
  }

  function renderModeSelector() {
    return (
      <div className="flex flex-col gap-[7px]">
        {/* No asterisk: a style is always set now, so nothing is being demanded. */}
        <p className="spark-eyebrow text-[9px] tracking-[0.12em]">WHO&rsquo;S ON SCREEN</p>
        {/* Three answers, not two and a button.
            Reading it yourself was a separate control three sections below,
            which made it look like a setting rather than the third answer to
            the same question. It is the one that makes everything under this
            heading — which look, which photos, which format — stop mattering,
            so it belongs in the choice itself. */}
        <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-5">
          {[
            // The same five for every script, pasted or written for them, in
            // the names the page before this one uses. AI Avatar in Circle
            // first (2026-11-25, the owner's ask: first in every video setup).
            {
              key: "circle",
              mode: "avatar_voice" as const,
              style: "circle" as const,
              label: "AI Avatar in Circle",
              desc: "You in a circle, over scenes or your photos",
              blocked: false,
            },
            {
              key: "full",
              mode: "avatar_voice" as const,
              style: "full" as const,
              label: "Full AI Avatar",
              desc: twinFullLocked ? "Producer plan" : fullBlocked ? "Script too long" : "B-roll and graphics made for you",
              blocked: fullBlocked,
            },
            {
              // 2026-11-24: the Digital Twin in a new place for each line.
              key: "cinematic",
              mode: "avatar_voice" as const,
              style: null,
              label: "Cinematic AI Avatar",
              desc: !twinFullOk ? "Producer plan" : baseTwinIds.length === 0 ? "Needs your Digital Twin" : tooLongForShort ? "Script too long" : "Your Digital Twin in a new place for each line",
              blocked: cineBlocked,
            },
            {
              key: "voice",
              mode: "voice_only" as const,
              style: null,
              label: "Voice over only",
              // Short ones are built as a Scenes Reel; see voiceOnlyAsScenes.
              desc: "Your voice over AI scenes",
              blocked: false,
            },
            {
              key: "self",
              mode: "self" as const,
              style: null,
              // "You on camera" was the line under "I'll record it". The
              // owner struck the name and kept this (2026-10-13).
              label: "You on camera",
              desc: "You on camera, free",
              blocked: false,
            },
          ].map(({ key, mode, style, label, desc, blocked }) => {
            const on = key === "cinematic"
              ? cinematicOn
              : mode === "self"
                ? selfRecord
                : !selfRecord && !cinematicOn && renderMode === mode && (style === null || (style === "circle") === circleStyle);
            return (
            <button
              key={key}
              type="button"
              disabled={blocked}
              // "self" is not a render mode — nothing server-side accepts it.
              // It only decides what this page shows, and the footer turns into
              // Open Camera. The two real modes still set renderMode.
              onClick={() => {
                if (key === "cinematic") {
                  // Not saved to the project: it is chosen on this screen, for this video.
                  // The circle-or-full choice is left as it was (2026-12-16): this set
                  // it to "full", the Cinematic render saved that to the project, and
                  // the owner's next video from it, asked for in the circle, opened as
                  // Full AI Avatar and went to the Video Agent.
                  setSelfRecord(false);
                  setCinematic(true);
                  setRenderMode("avatar_voice");
                  return;
                }
                setCinematic(false);
                if (mode === "self") { setSelfRecord(true); return; }
                setSelfRecord(false);
                setRenderMode(mode);
                if (style) setAvatarStyle(style);
                /**
                 * Written to the project, not just to this component.
                 *
                 * It was React state alone, defaulting to the avatar, and the
                 * editor restores this field on load — so any remount (a
                 * refresh, a trip to the article and back, a second tab)
                 * returned the tiles to Avatar + Voice with nothing said, and
                 * the next render put a face on a video somebody had asked to
                 * keep off. Saved on the press, so the choice outlives the
                 * page that made it.
                 *
                 * Fire and forget: a failed save is not worth interrupting a
                 * choice for, and the render sends the mode itself.
                 */
                if (project) {
                  fetch("/api/project/save-draft", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ projectId: project.id, renderMode: mode, ...(style && { avatarStyle: style }) }),
                  }).catch(() => { /* the render still carries the mode */ });
                }
              }}
              aria-pressed={on}
              className={`flex flex-col items-start gap-0.5 rounded-lg px-2.5 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                on
                  ? "border-[1.5px] border-spark-amber bg-spark-amber-tint"
                  : "border border-spark-rule bg-white hover:border-spark-rule-dim"
              }`}
            >
              {/* The name only. The line under each was struck by the owner.
                  It is kept as the hover text, because for a tile that is
                  switched off it was the only thing saying why. */}
              <span className="text-[11.5px] font-medium text-spark-ink" title={desc}>
                {label}
                {key === "cinematic" && (
                  <span className="ml-1 inline-block rounded-full bg-spark-amber px-1.5 py-px align-[1px] text-[8.5px] font-bold tracking-wide text-white">NEW</span>
                )}
              </span>
              {/* The one line kept under a tile (2026-12-18, the owner's ask):
                  it was not clear Cinematic is made with the Digital Twin. */}
              {key === "cinematic" && (
                <span className="text-[10.5px] leading-tight text-spark-ink-soft">Uses your Digital Twin</span>
              )}
            </button>
            );
          })}
        </div>
        {/* AI Avatar in Circle (2026-12-18, the owner's approved mockup):
            what is behind you, and how much of you is in the circle. */}
        {circleNow && (
          <div className="flex flex-col gap-2 pt-1">
            {([
              {
                label: "Behind you",
                value: tooLongForShort ? "scenes" : circleBackdrop,
                set: (v: string) => setCircleBackdrop(v as "scenes" | "places"),
                options: [["scenes", "Scenes", false], ["places", "A new place each line", tooLongForShort]] as const,
              },
              {
                label: "In the circle",
                value: circleFrame,
                set: (v: string) => setCircleFrame(v as "full" | "chest"),
                options: [["chest", "Chest up", false], ["full", "Full body", false]] as const,
              },
            ]).map((row) => (
              <div key={row.label} className="flex flex-wrap items-center gap-2">
                <span className="w-[92px] text-[12.5px] font-semibold text-spark-ink">{row.label}</span>
                <div className="inline-flex overflow-hidden rounded-lg border border-spark-rule">
                  {row.options.map(([v, text, off], k) => (
                    <button
                      key={v}
                      type="button"
                      disabled={off}
                      onClick={() => row.set(v)}
                      aria-pressed={row.value === v}
                      className={`px-3 py-1.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${k > 0 ? "border-l border-spark-rule" : ""} ${row.value === v ? "bg-spark-amber-tint font-semibold text-[#A3660F]" : "bg-white text-spark-ink-muted hover:bg-[#FCFAF7]"}`}
                    >
                      {text}
                      {v === "places" && (
                        <span className="ml-1 inline-block rounded-full bg-spark-amber px-1.5 py-px align-[1px] text-[8.5px] font-bold tracking-wide text-white">NEW</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Under the Avatar video tile when a free plan's twin is chosen:
            the owner's wording, 2026-10-20. Same columns as the tiles so it
            sits beneath the one it explains. */}
        {twinFullLocked && !selfRecord && !cinematicOn && (
          <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-5">
            <p className="text-[11px] text-spark-ink-faint">
              Producer plan ·{" "}
              <Link href="/settings/billing" className="font-semibold text-spark-ink underline underline-offset-2">See plans</Link>
            </p>
          </div>
        )}
        {/* What an Agent Intro costs on this plan (2026-10-23, the owner's call). */}
        {(script as unknown as { kind?: string } | null)?.kind === "agent_intro" && !selfRecord && allowance && !allowance.isAdmin && (
          <p className="rounded-lg border border-[#f1d29a] bg-spark-amber-tint px-3 py-2 text-[12px] leading-[1.45] text-spark-ink">
            {allowance.tier === "agent" || allowance.tier === "pro"
              ? <>Agent Intro: your first one each month is <b className="text-[#A3660F]">free</b>; more use a short video.</>
              : allowance.tier === "free"
                ? <>Agent Intro: this uses your free video.</>
                : <>Agent Intro: this uses 1 short video. Producer gets one free every month.</>}
          </p>
        )}
        {/* The Digital Twin and the format (2026-10-22, the owner's wording):
            a twin on a horizontal video is made as AI Avatar in Circle (see
            start-render), a vertical one stays a Full AI Avatar video. */}
        {isTwinId(selectedLookId) && renderMode === "avatar_voice" && !circleStyle
          && !selfRecord && !twinFullLocked && !cinematicOn && (
          <p className="flex items-start gap-2 rounded-lg border border-[#f1d29a] bg-spark-amber-tint px-3 py-2 text-[12px] leading-[1.45] text-spark-ink">
            <Info size={14} className="mt-[1px] shrink-0 text-[#A3660F]" aria-hidden="true" />
            {/* Avatar video is always the Video Agent, either shape (2026-10-24). */}
            <span>With your Digital Twin, this is a <b className="text-[#A3660F]">Full AI Avatar</b> video, with b-roll and graphics made for you.</span>
          </p>
        )}
        {/* Opener: the agent in front of the home, before the video (2026-10-24,
            the owner's ask). Listing videos in the circle; full body or chest up. */}
        {openerOffered && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-spark-rule bg-white px-3 py-2">
            <span className="text-[12.5px] font-semibold text-spark-ink">Open with me in front of the home</span>
            <div className="flex flex-wrap gap-1.5">
              {([["full", "Full body"], ["chest", "Chest up"], ["off", "Off"]] as const).map(([v, label]) => (
                <button key={v} type="button" onClick={() => setOpenerChoice(v)} aria-pressed={openerChoice === v}
                  className={`rounded-full border px-3 py-1 text-[12.5px] font-medium transition-colors ${openerChoice === v ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-muted hover:border-spark-rule-dim"}`}>
                  {label}
                </button>
              ))}
            </div>
            <span className="w-full text-[11px] text-spark-ink-faint">A 6-second shot of you at the front of the listing, made with AI, before you start talking.</span>
          </div>
        )}
        {/* The twin's Background box came off Avatar video (2026-10-24): that
            is always the Video Agent now, which sets its own scene. Settings
            keeps the backgrounds for the Agent Intro. */}
        {/* Says out loud that these are two different exits, not three
            settings on one.
            Two of them finish on this screen and spend a video; the third
            hands everything to the camera and finishes there, free — and
            nothing below this picker applies to it. That was discoverable
            only by choosing it and watching the page change. */}
        <p className="text-[10.5px] leading-[1.45] text-spark-ink-faint">
          {selfRecord
            ? "You'll finish in the camera, not on this screen. Your script and photos come with you, and nothing here is spent."
            : "The first four use one video from your plan. You on camera is free and finishes in the camera."}
        </p>
        {/* Why Avatar video is greyed out, and the two ways back to it
            (2026-10-16, the owner's words). It used to switch to the circle
            with nothing said. Not on Longform, which Full AI Avatar isn't for. */}
        {fullTooLong && selectedVideoType !== "youtube_long" && !selfRecord && (() => {
          const ctaWords = activeCta.split(/\s+/).filter(Boolean).length;
          const total = editedScript.trim().split(/\s+/).filter(Boolean).length + ctaWords;
          return (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
              <p className="min-w-0 flex-1 text-[12.5px] text-amber-900">
                {/* Both looks since 2026-10-24: the circle is held to 2 minutes too,
                    and an over-length script would lose its ending there. */}
                Full AI Avatar and AI Avatar in Circle take up to {standardMaxWords()} words,
                counting your closing line. Yours are {total}.
              </p>
              <button
                type="button"
                disabled={fitting}
                onClick={() => void shortenToFit()}
                className="flex items-center gap-1.5 rounded-lg bg-spark-ink px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-60"
              >
                {fitting && <Loader2 size={12} className="animate-spin" />} Shorten to fit
              </button>
              <button
                type="button"
                onClick={() => {
                  const box = document.getElementById("closing-line") as HTMLTextAreaElement | null;
                  box?.scrollIntoView({ behavior: "smooth", block: "center" });
                  setTimeout(() => box?.focus(), 350);
                }}
                className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-amber-900"
              >
                Shorten closing line
              </button>
            </div>
          );
        })()}
      </div>
    );
  }

  /**
   * Vertical or horizontal — the question the app never asked.
   *
   * videoTypes has carried both short shapes since it was written, and the only
   * thing that ever read it was the summary line above the render button, which
   * PRINTED the format without offering it. The shape was settled server-side
   * from the script's length instead — listing-video sets video_platform to
   * "reel" for a standard script and "youtube" for a long one — so every
   * listing short came out 9:16 and there was no screen on which to say
   * otherwise.
   *
   * Only the two short shapes are offered here. Longform is landscape-only in
   * create-blog (isLongForm explicitly excludes the vertical types) and spends
   * a different allowance, so putting it in this row would quietly turn a shape
   * picker into a length-and-price one.
   */
  /**
   * Reorder the photos to follow the script.
   *
   * On a button rather than automatic: the order is the agent's to own, and a
   * render that silently rearranged photos they had deliberately sequenced
   * would be worse than one that never helped at all. Nothing moves unless
   * this is pressed, and the arrows still work afterwards.
   */
  async function matchPhotosToScript() {
    if (uploadedPhotos.length < 2 || !editedScript.trim()) return;
    setMatchingPhotos(true);
    try {
      const res = await fetch("/api/photos/match-to-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          photoUrls: uploadedPhotos.map((p) => p.url),
          script: editedScript,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't match the photos this time.");

      const order: string[] = data.photoUrls ?? [];
      setUploadedPhotos((prev) => {
        const byUrl = new Map(prev.map((p) => [p.url, p]));
        const next = order.map((u) => byUrl.get(u)).filter(Boolean) as typeof prev;
        // Anything the server did not return stays rather than disappearing.
        for (const p of prev) if (!order.includes(p.url)) next.push(p);
        return next;
      });

      toast.success(
        data.moved
          ? `Photos reordered to follow the script — ${data.matched} of ${data.total} matched.`
          : "Your photos already follow the script.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't match the photos this time.");
    } finally {
      setMatchingPhotos(false);
    }
  }

  function renderFormatSelector() {
    const shapes = [
      { value: "reel_9x16" as const, label: "Vertical 9:16", desc: "Reels, Shorts + TikTok" },
      { value: "youtube_16x9" as const, label: "Horizontal 16:9", desc: "YouTube + websites" },
    ];
    return (
      <div className="mb-5 flex flex-col gap-[7px]">
        {/* Named the same as the camera's picker and the Create screen's, so
            the three places this question is asked stop having three names. */}
        <p className="spark-eyebrow text-[9px] tracking-[0.12em]">PRODUCTION · CHOOSE YOUR FORMAT</p>
        {selectedVideoType === "youtube_long" ? (
          // Said rather than silently offering one button: a picker that cannot
          // be changed reads as broken, where a sentence reads as a rule.
          /* The way back out. Switching to Longform replaced this row with a
             sentence and left no control that returns to Shorts — so someone
             who took "Switch to 8 min" and then trimmed the script still spent
             a long video, with nothing on screen offering to undo it. */
          <div className="flex flex-col gap-1.5">
            <p className="text-[10.5px] leading-[1.4] text-spark-ink-muted">
              Longform is horizontal (16:9).
              {/* The owner's wording, 2026-10-20: the circle tile is lit for
                  Longform, but with no photos the presenter fills the frame. */}
              <span className="block">With your photos you&apos;re in a circle over them; with none, you&apos;re full screen.</span>
            </p>
            <button
              type="button"
              onClick={() => setSelectedVideoType("youtube_16x9")}
              className="self-start rounded-lg border border-spark-rule bg-white px-2.5 py-1.5 text-[10.5px] font-medium text-spark-ink transition-colors hover:border-spark-rule-dim"
            >
              Back to Shorts
            </button>
          </div>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {shapes.map(({ value, label, desc }) => (
              <button
                key={value}
                type="button"
                onClick={() => setSelectedVideoType(value)}
                aria-pressed={selectedVideoType === value}
                className={`flex flex-col items-start gap-0.5 rounded-lg px-2.5 py-2.5 text-left transition-colors ${
                  selectedVideoType === value
                    ? "border-[1.5px] border-spark-amber bg-spark-amber-tint"
                    : "border border-spark-rule bg-white hover:border-spark-rule-dim"
                }`}
              >
                <span className="text-[11.5px] font-medium text-spark-ink">{label}</span>
                <span className="text-[10px] leading-[1.35] text-spark-ink-muted">{desc}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function buildContactLine(): string {
    if (!contactInfo) return "";
    const parts: string[] = [];
    if (contactInfo.full_name) parts.push(contactInfo.full_name);
    if (contactInfo.company_name) parts.push(contactInfo.company_name);
    // Same formatting the render uses, so what you copy from here matches what
    // ends up on the card. De-duplicated after formatting, so one number
    // entered two ways collapses to a single line.
    const phones = Array.from(new Set(formatPhones([contactInfo.phone, contactInfo.company_phone])));
    phones.forEach((p) => parts.push(p));
    if (contactInfo.company_address) parts.push(contactInfo.company_address);
    return parts.join(" · ");
  }

  function copyToClipboard(text: string, label: string) {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied!`);
  }

  /**
   * Hands the hook + script + CTA to the Camera tab's teleprompter in one
   * click, instead of the user copying each field by hand. Camera's script
   * step is a plain textarea that already accepts any pasted-in text — this
   * just pre-fills it via the same sessionStorage handoff the tab already
   * uses for photos/PDFs (see "camera-uploads" in this file's loadProject).
   */
  function handleRecordOnCamera(text?: string) {
    // Same de-duplication as the render path: a teleprompter that shows the
    // opening line twice makes someone read it twice.
    const combined = (text ?? [joinHookAndScript(selectedHook, editedScript), activeCta]
      .filter(Boolean)
      .join("\n\n")).trim();
    if (!combined) return;
    try {
      sessionStorage.setItem("camera-record-script", combined);
      // The unbranded choice travels with the script.
      //
      // It used to reach only the editor's own teleprompter overlay, which
      // has no way of being opened — openTeleprompter() has no caller — so
      // the checkbox governed nothing on the path this button actually takes.
      // The recorder then started from its own default of false, and an agent
      // who ticked "no logo, no name bar, no licence, no contact end card"
      // recorded a fully branded take with the contact card burned in.
      sessionStorage.setItem("camera-record-unbranded", tpUnbranded ? "1" : "0");
      // The photos go too. This crosses to the Camera tab because that is the
      // only recorder that composites them — the editor's own teleprompter
      // overlay cannot — and until now the script made the trip alone, so
      // reading a listing to camera from here silently dropped every photo on
      // the one flow where the photos are the video.
      if (uploadedPhotos.length) {
        sessionStorage.setItem(
          "camera-record-photos",
          JSON.stringify(uploadedPhotos.map((p) => p.url)),
        );
      }
    } catch { /* sessionStorage unavailable */ }
    /**
     * The market travels too.
     *
     * The camera screen asks for it and starts empty, so recording a Blue Bell
     * article from here arrived with no town — and that field is not a label:
     * it sets the spoken channel CTA and the end card. Left blank it falls
     * back to the profile's home city, which is how a listing in one town went
     * out naming another. The camera tab already fills the field from ?city=
     * and ?state=; this is the half that never sent them.
     */
    const city = (project?.location_city ?? "").trim();
    const state = (project?.location_state ?? "").trim();
    const market = city && state
      ? `&city=${encodeURIComponent(city)}&state=${encodeURIComponent(state)}`
      : "";
    /**
     * And the shape, for the same reason.
     *
     * The format was chosen on the setup step that this button leaves, and the
     * camera screen then started on its own default — so picking Shorts 16:9
     * and pressing through arrived set to Vertical 9:16. Both are called
     * Shorts, which makes the swap easy to miss until the take is recorded in
     * the wrong shape.
     */
    const format = selectedVideoType === "reel_9x16"
      ? "&platform=reel&length=standard"
      : selectedVideoType === "youtube_long"
        ? "&platform=youtube&length=long"
        : "&platform=youtube&length=standard";
    router.push(`/create?tab=camera${market}${format}`);
  }

  /** Strips the "H2: " and "H3: " markers the blog article uses, for on-screen
   *  reading. H3 arrived with the FAQ sections; without it here the marker was
   *  shown to the reader as literal text. */
  function blogPlainText(text: string): string {
    return text.replace(/^H[23]:\s*/gm, "");
  }

  /**
   * Editing the article (2026-10-16). Headings are stored "H2: " / "H3: ",
   * which reads like a code; in the edit box they show as "## " / "### ",
   * the way people already mark a heading in plain text, and go back on save.
   */
  function toEditText(text: string | undefined): string {
    return (text ?? "").replace(/^H3:\s*/gm, "### ").replace(/^H2:\s*/gm, "## ");
  }
  function fromEditText(text: string): string {
    return text.replace(/^###\s*/gm, "H3: ").replace(/^##\s*/gm, "H2: ");
  }
  function startArticleEdit() {
    const s = (project?.ai_script ?? {}) as AiScript;
    setArticleDraft({
      intro: toEditText(s.blog_intro),
      body: toEditText(s.blog_body),
      conclusion: toEditText(s.blog_conclusion),
    });
    setExpandedSections((e) => ({ ...e, blog: true }));
  }
  async function saveArticle(): Promise<boolean> {
    if (!project || !articleDraft) return true;
    setArticleSaving(true);
    try {
      const res = await fetch("/api/projects/article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          intro: fromEditText(articleDraft.intro),
          body: fromEditText(articleDraft.body),
          conclusion: fromEditText(articleDraft.conclusion),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(data?.error || "Couldn't save the article."); return false; }
      setProject((prev) => {
        if (!prev) return prev;
        const next = { ...((prev.ai_script ?? {}) as Record<string, unknown>), ...data };
        return { ...prev, ai_script: next as unknown as typeof prev.ai_script };
      });
      setArticleDraft(null);
      toast.success("Article saved.");
      return true;
    } catch {
      toast.error("Couldn't save the article.");
      return false;
    } finally {
      setArticleSaving(false);
    }
  }

  /**
   * Everything editable on the Share Kit at once: the article if it is being
   * edited, and the title, description, meta description and hashtags. The
   * bottom Done used to save only the title and description, so an article
   * edit left open was lost on leaving (2026-10-20, the owner found it).
   */
  async function saveShareKit(): Promise<boolean> {
    if (!project) return false;
    if (articleDraft && !(await saveArticle())) return false;
    await saveContentEdits(project);
    return true;
  }

  /**
   * The blog article comes back as plain text with headings marked "H2: " and
   * paragraphs separated by blank lines. This turns that into the markup a
   * website expects, so the whole point of the feature — paste it into your
   * blog — doesn't require the agent to re-add every heading by hand.
   */
  /**
   * A Longform script written from the article, for a long video.
   *
   * The script that comes with an article is always a short one. Picking
   * Longform afterwards only lifted the cap, so an 8-minute video read the same
   * two and a half minutes. The article is the long version of the same ground,
   * so it is the right source: summarised by script-from-text, which uses only
   * what it is given and adds no facts.
   */
  async function writeScriptFromArticle(length: "rendered_short" | "rendered_long"): Promise<string | null> {
    const s = project?.ai_script;
    if (!s) return null;
    const articleText = [s.blog_intro, s.blog_body, s.blog_conclusion]
      .filter(Boolean)
      .map(blogPlainText)
      .join("\n\n")
      .trim();
    if (!articleText) return null;
    const isLong = length === "rendered_long";
    const minutes = isLong ? "8-minute" : "2-minute";
    // Only when there is something to lose. An imported article arrives with
    // no script at all, and asking permission to replace nothing is a dialog
    // that can only be answered one way.
    if (editedScript.trim()
      && !window.confirm(`Replace the current script with a ${minutes} script written from the article?`)) return null;

    setArticleScriptWriting(true);
    try {
      const ctaWords = activeCta.split(/\s+/).filter(Boolean).length;
      const cap = isLong ? LONG_MAX_WORDS : standardMaxWords();
      const res = await fetch("/api/ai/script-from-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: articleText,
          length,
          // Room for the closing line, which is added after the script.
          budget: cap - ctaWords,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Couldn't write the script. Try again.");
      setEditedScript(data.script as string);
      setScriptTyped(false);
      // Long AI videos were retired on 2026-11-13: a long script is for reading
      // on camera, which is horizontal. Never back onto the old Longform.
      if (isLong || selectedVideoType === "youtube_long") setSelectedVideoType("youtube_16x9");
      toast.success(
        isLong
          ? `8-minute script ready to read on camera: ${data.words} words, about ${data.minutes} minutes.`
          : `Short script ready: ${data.words} words, about ${data.minutes} minute${data.minutes === 1 ? "" : "s"}.`,
      );
      // Returned as well as stored, for the caller that hands it straight to
      // the camera: setState is not readable until the next render, and that
      // caller navigates away before one happens.
      return data.script as string;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't write the script. Try again.");
      return null;
    } finally {
      setArticleScriptWriting(false);
    }
  }

  /**
   * Write the article for this project, whatever made the video.
   *
   * On a button rather than folded into the save that created the project.
   * The routes that would have to carry it are the ones that can least afford
   * a second AI call — save-camera-recording has a 60 second budget and
   * already spends up to 25 of them on the post copy — and a video that is
   * uploaded and safe must never end up reporting a failure because an extra
   * was slow. It also means nothing is spent writing articles for the videos
   * nobody wanted one for.
   */
  async function writeBlog(opts?: { auto?: boolean }) {
    if (!project || blogWriting) return;
    setBlogWriting(true);
    try {
      const res = await fetch("/api/ai/blog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, ...(opts?.auto ? { auto: true } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        // Written on arrival and refused: say nothing. Nobody asked, so a
        // plan prompt or an error would be an answer to a question they never
        // put. The button is still there for when they do.
        if (opts?.auto) return;
        if (showTrialLock(data)) return;
        throw new Error(data?.error || "Couldn't write the article.");
      }
      const blog = data.blog as { headline?: string; intro: string; body: string; conclusion: string };
      setProject((p) => p ? {
        ...p,
        ai_script: {
          ...(p.ai_script as Record<string, unknown> | null ?? {}),
          blog_headline: blog.headline ?? "",
          blog_intro: blog.intro,
          blog_body: blog.body,
          blog_conclusion: blog.conclusion,
        } as typeof p.ai_script,
      } : p);
      // A placeholder meta description gives way to the article's opening (2026-11-29).
      setEditedMeta((m) => (weakMeta(m, project.ai_script as AiScript | null) ? metaFromArticle(blog.intro) || m : m));
      toast.success("Article ready — Copy as HTML drops it into your site.");
    } catch (err) {
      if (!opts?.auto) toast.error(err instanceof Error ? err.message : "Couldn't write the article.");
    } finally {
      setBlogWriting(false);
    }
  }

  /**
   * The moving header, or the social teaser, made from the header image.
   *
   * Each takes about a minute. The page is told the address when it is done
   * and shows it; nothing is taken from the plan for either.
   */
  const [motionBusy, setMotionBusy] = useState<"header" | "teaser" | null>(null);
  /**
   * Writes the social posts and the blog from the words in the video
   * (2026-10-25): a scripted video's script, or an uploaded clip's transcript.
   * Fills gaps only; the server keeps anything already written.
   */
  const [shareKitWriting, setShareKitWriting] = useState(false);
  async function writeShareKit(opts?: { auto?: boolean }) {
    if (!project || shareKitWriting) return;
    setShareKitWriting(true);
    try {
      const res = await fetch("/api/ai/share-kit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, ...(opts?.auto ? { auto: true } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      // Written on arrival and not possible: say nothing; the button is there.
      if (!res.ok) {
        if (opts?.auto) return;
        throw new Error(data?.error || "Couldn't write the posts just now.");
      }
      setProject((prev) => prev ? {
        ...prev,
        seo_data: data.seo ?? prev.seo_data,
        ai_script: (data.blog
          ? { ...(prev.ai_script ?? {}), blog_headline: data.blog.headline ?? "", blog_intro: data.blog.intro, blog_body: data.blog.body, blog_conclusion: data.blog.conclusion }
          : prev.ai_script) as Project["ai_script"],
      } : prev);
      // The boxes take what was just written (2026-11-29). An empty Hashtags
      // box otherwise saved over the new ones on the next blur or Done.
      const newSeo = data.seo as SeoData | undefined;
      if (newSeo?.hashtags?.length) setEditedTags((t) => (textToTags(t).length ? t : tagsToText(newSeo.hashtags ?? [])));
      if (newSeo?.meta_description) setEditedMeta(newSeo.meta_description);
      toast.success("Posts and blog are ready.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't write the posts just now.");
    } finally {
      setShareKitWriting(false);
    }
  }

  async function makeBlogMotion(kind: "header" | "teaser") {
    if (!project || motionBusy) return;
    setMotionBusy(kind);
    try {
      const res = await fetch("/api/ai/blog-motion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, kind }),
      });
      const raw = await res.text();
      let data: { url?: string; poster?: string; error?: string } = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { /* a timeout does not answer in JSON */ }
      if (!res.ok || !data.url) {
        throw new Error(data.error || (res.status === 504 ? "That took too long. Try again." : `Could not make that (error ${res.status}).`));
      }
      const url = data.url;
      setProject((p) => p ? {
        ...p,
        ai_script: {
          ...(p.ai_script as AiScript),
          ...(kind === "header" ? { blog_header_video_url: url, blog_header_video_poster: data.poster } : { blog_teaser_url: url }),
        } as typeof p.ai_script,
      } : p);
      setExpandedSections((e) => ({ ...e, blog: true }));
      toast.success(kind === "header"
        ? "Moving header is ready. Copy as HTML now includes it."
        : "Social teaser is ready. Download it to post.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not make that.");
    } finally {
      setMotionBusy(null);
    }
  }

  function copyBlogHtml() {
    if (!script) return;
    const html = blogAsHtml({
      headline: script.blog_headline || "",
      headerUrl: script.blog_header_url || "",
      headerVideoUrl: script.blog_header_video_url || "",
      headerVideoPosterUrl: script.blog_header_video_poster || "",
      intro: script.blog_intro || "",
      body: script.blog_body || "",
      conclusion: script.blog_conclusion || "",
    }, {
      // The schema that goes with it: who wrote it, where it is about, when.
      author: contactInfo?.full_name,
      place: script.location,
      date: project?.created_at,
    });
    navigator.clipboard.writeText(html);
    toast.success("Blog HTML copied, with its schema. Paste into your site's HTML view.");
  }

  // ── Email version ───────────────────────────────────────────────
  // What the email is built from: the saved or just-written copy, the post's
  // link, and the sign-off from the profile. Both copy buttons and the test
  // send build from this, so all three give the same email.
  function emailParts() {
    const seoNow = (project?.seo_data ?? null) as SeoData | null;
    const ai = project?.ai_script as AiScript | null;
    const email = emailWritten ?? seoNow?.email ?? null;
    if (!email || !project) return null;
    const blogUrl = (emailUrlDraft ?? seoNow?.email_blog_url ?? "").trim();
    const opts = {
      // Not the project's name alone: a pasted article's was a placeholder.
      headline: articleHeadline(ai as { blog_headline?: string; title?: string } | null, seoNow as { youtube_title?: string; meta_title?: string } | null, project.title),
      blogUrl,
      headerUrl: ai?.blog_header_url || "",
      signature: {
        name: contactInfo?.full_name,
        company: contactInfo?.company_name,
        phone: contactInfo?.phone || contactInfo?.company_phone,
        website: contactInfo?.website,
        headshotUrl: contactInfo?.avatar_url,
      },
    };
    const subject = email.subjects[Math.min(emailSubjectIdx, email.subjects.length - 1)] ?? "";
    return { email, subject, html: emailAsHtml(email, opts), text: emailAsText(email, opts), blogUrl };
  }

  async function writeEmail() {
    if (!project) return;
    setEmailWriting(true);
    try {
      const res = await fetch("/api/ai/email-version", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, action: "write" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (showTrialLock(data)) return;
        throw new Error(data?.error || "Couldn't write the email.");
      }
      setEmailWritten(data.email);
      setEmailSubjectIdx(0);
      toast.success("Email ready.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't write the email.");
    } finally {
      setEmailWriting(false);
    }
  }

  /** Saves the typed headline as the post's headline (ai_script.blog_headline). */
  async function saveHeadline() {
    if (!project || headlineDraft === null) return;
    const ai = (project.ai_script ?? {}) as AiScript;
    const current = articleHeadline(ai as { blog_headline?: string; title?: string }, project.seo_data as { youtube_title?: string; meta_title?: string } | null, project.title);
    if (headlineDraft.trim() === current) { setHeadlineDraft(null); return; }
    const res = await fetch("/api/projects/headline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, headline: headlineDraft }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data?.error || "Couldn't save the headline."); return; }
    setProject((prev) => {
      if (!prev) return prev;
      const next = { ...((prev.ai_script ?? {}) as Record<string, unknown>) };
      if (data.headline) next.blog_headline = data.headline; else delete next.blog_headline;
      // The header image is redrawn with it (2026-10-29).
      if (data.headerUrl) next.blog_header_url = data.headerUrl;
      return { ...prev, ai_script: next as unknown as typeof prev.ai_script };
    });
    setHeadlineDraft(null);
    toast.success(data.headerUrl ? "Headline saved. Header image updated." : "Headline saved.");
  }

  async function saveEmailUrl() {
    if (!project || emailUrlDraft === null) return;
    const res = await fetch("/api/ai/email-version", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, action: "save_url", blogUrl: emailUrlDraft }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data?.error || "Couldn't save the link.");
  }

  async function sendEmailTest() {
    const parts = emailParts();
    if (!parts) return;
    setEmailSending(true);
    try {
      const res = await fetch("/api/email/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: parts.subject, html: parts.html, text: parts.text }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Couldn't send the test email.");
      toast.success(`Test sent to ${data.to}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't send the test email.");
    } finally {
      setEmailSending(false);
    }
  }

  function toggle(section: string) {
    setExpandedSections((p) => ({ ...p, [section]: !p[section] }));
  }

  /**
   * The article, written on arrival at the Share Kit.
   *
   * A script written by the AI brings its article with it. A camera recording,
   * a pasted script and a photo reel do not: they reached this screen with a
   * "Write the article" button and nothing else, so the blog that goes with
   * every video was the one thing still waiting to be asked for. It is free
   * and takes half a minute, so it starts by itself.
   *
   * Once per project per visit, and only from words already written down. A
   * take with no script would need transcribing off the video first, which is
   * slow enough to stay a deliberate press.
   */
  const autoBlogFor = useRef<string | null>(null);
  useEffect(() => {
    if (!project || editorStep !== 5 || blogWriting) return;
    if (autoBlogFor.current === project.id) return;
    const ai = project.ai_script as AiScript | null;
    if (!ai || ai.blog_intro || ai.blog_body) return;
    if ((ai.script ?? "").trim().length < 200) return;
    autoBlogFor.current = project.id;
    void writeBlog({ auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, editorStep, blogWriting]);

  /**
   * An uploaded clip's Share Kit, written on arrival (2026-10-25): its words
   * come from the transcript, so there is no script to wait for. Once per
   * project per visit, only when something is missing, and never spends a
   * new account's free try (the server blocks that for auto).
   */
  const autoShareKitFor = useRef<string | null>(null);
  useEffect(() => {
    if (!project || editorStep !== 5 || shareKitWriting) return;
    if (autoShareKitFor.current === project.id) return;
    const seoNow = project.seo_data as SeoData | null;
    const ai = project.ai_script as AiScript | null;
    const missing = !seoNow || !seoNow.linkedin_post || !seoNow.facebook_post || !seoNow.instagram_caption
      || !ai?.blog_body;
    if (!missing) return;
    autoShareKitFor.current = project.id;
    void writeShareKit({ auto: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, editorStep, shareKitWriting]);

  // ── Teleprompter ────────────────────────────────────────────────
  useEffect(() => {
    if (!showTeleprompter || !tpAutoScroll) {
      if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) return;
    let lastTime: number | null = null;
    function step(time: number) {
      if (!lastTime) lastTime = time;
      const delta = time - lastTime;
      lastTime = time;
      if (container) {
        container.scrollTop += (tpSpeed * delta) / 600;
        // Auto-scroll gets to drive the b-roll too. Flow mode feeds progress
        // from the reader's voice; on auto the prompter's own position is the
        // same measure, and without either the photos run on a stopwatch.
        const scrollable = container.scrollHeight - container.clientHeight;
        if (scrollable > 0) {
          tpCompositeRef.current?.setScriptProgress(container.scrollTop / scrollable);
        }
      }
      scrollAnimRef.current = requestAnimationFrame(step);
    }
    scrollAnimRef.current = requestAnimationFrame(step);
    return () => { if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current); };
  }, [showTeleprompter, tpAutoScroll, tpSpeed]);

  // Attach camera stream once the overlay is in the DOM
  useEffect(() => {
    if (!showTeleprompter || !cameraStreamRef.current) return;
    const video = cameraVideoRef.current;
    if (video) {
      // Composite when there is one — preview must match what records.
      video.srcObject = tpCompositeRef.current?.stream ?? cameraStreamRef.current;
      video.play().catch(() => {});
    }
  }, [showTeleprompter, tpBrandedReady]);

  /**
   * Photos this video should use as b-roll, CORS-clean.
   *
   * A canvas cannot draw a third-party image, and a tainted canvas cannot be
   * recorded at all — so scraped listing photos have to be copied into our own
   * storage before they can appear in a take. The AI render never needed this
   * because HeyGen fetches the URLs server-side, which is why the editor had
   * no rehost step and its listing photos were never usable here.
   */
  async function teleprompterPhotos(): Promise<string[]> {
    // listing_data is not on the Project type — the editor never read it,
    // which is the whole reason a listing's photos could not reach a take.
    const listingData = (project as unknown as { listing_data?: { photoUrls?: unknown } } | null)
      ?.listing_data;
    const listingPhotos = Array.isArray(listingData?.photoUrls)
      ? (listingData.photoUrls as unknown[]).filter(
          (u): u is string => typeof u === "string" && u.startsWith("http"),
        )
      : [];
    const all = [...listingPhotos, ...uploadedPhotos.map((p) => p.url)].slice(0, UPLOAD_PHOTO_LIMIT);
    if (all.length === 0) return [];
    try {
      const res = await fetch("/api/photos/rehost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls: all }),
      });
      const body = await safeJson(res);
      const out = Array.isArray(body?.urls) ? (body!.urls as string[]) : null;
      return out && out.length === all.length ? out : all;
    } catch {
      return all;
    }
  }

  async function openTeleprompter() {
    try {
      // Ask for 1080p at 30fps (60 until 2026-12-02, which most laptop cameras
      // can't hold steadily); browsers fall back to the best the camera supports.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
        audio: true,
      });
      cameraStreamRef.current = stream;
      setShowTeleprompter(true);

      // Everything below is an upgrade, never a requirement: if the composite
      // cannot be built the raw camera stream is recorded exactly as before.
      if (!BrandedComposite.isSupported()) return;
      try {
        const photos = await teleprompterPhotos();
        const composite = new BrandedComposite(brandInfo, musicUrl, photos, tpUnbranded);
        await composite.init(stream);
        tpCompositeRef.current = composite;
        setTpBrandedReady(true);
        const video = cameraVideoRef.current;
        if (video) {
          // The composited canvas, not the raw camera: what is previewed has
          // to be what gets recorded, or the framing is a surprise at the end.
          video.srcObject = composite.stream;
          video.play().catch(() => {});
        }
      } catch (e) {
        console.warn("[teleprompter] branded composite unavailable:", e);
        tpCompositeRef.current = null;
        setTpBrandedReady(false);
      }
    } catch {
      toast.error("Camera / microphone access is required for teleprompter recording");
    }
  }

  function closeTeleprompter() {
    if (scrollAnimRef.current) cancelAnimationFrame(scrollAnimRef.current);
    if (tpTimerRef.current) { clearInterval(tpTimerRef.current); tpTimerRef.current = null; }
    tpFollowerRef.current?.stop();
    tpFollowerRef.current = null;
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    tpCompositeRef.current?.destroy();
    tpCompositeRef.current = null;
    setTpBrandedReady(false);
    setTpAutoScroll(false);
    setTpRecording(false);
    setShowTeleprompter(false);
  }

  function startTpRecording() {
    if (!cameraStreamRef.current) return;
    recordedChunksRef.current = [];
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : "video/webm";
    // The composited canvas carries the branding, b-roll and music bed; the
    // raw camera is the fallback when no composite could be built.
    const source = tpCompositeRef.current?.stream ?? cameraStreamRef.current;
    const mr = new MediaRecorder(source, { mimeType });
    tpCompositeRef.current?.startMusic();
    tpCompositeRef.current?.startBroll();
    mr.ondataavailable = (e) => { if (e.data.size > 0) recordedChunksRef.current.push(e.data); };
    mr.onstop = handleTpRecordingDone;
    mr.start(500);
    mediaRecorderRef.current = mr;
    setTpSeconds(0);
    if (tpTimerRef.current) clearInterval(tpTimerRef.current);
    tpTimerRef.current = setInterval(() => setTpSeconds((s) => s + 1), 1000);
    setTpRecording(true);
    // Voice-follow is managed by the tpFlowMode effect — it's already
    // listening if Flow is on, and keeps following across multiple takes.
  }

  function stopTpRecording() {
    if (tpTimerRef.current) { clearInterval(tpTimerRef.current); tpTimerRef.current = null; }
    setTpRecording(false);
    tpCompositeRef.current?.pauseBroll();

    // Hold on the branded contact card for a beat before finalising, the same
    // as the camera tab does — stopping the recorder immediately cuts the take
    // off the moment the card appears.
    // An unbranded cut has no card to hold on, so waiting would only record
    // three seconds of a frozen last frame.
    const composite = tpCompositeRef.current;
    if (composite?.showsEndCard) {
      composite.beginEndCard();
      setTimeout(() => mediaRecorderRef.current?.stop(), 3150);
      return;
    }
    mediaRecorderRef.current?.stop();
  }

  // Auto-stop at 15:00 — YouTube requires phone verification for longer uploads
  useEffect(() => {
    if (tpRecording && tpSeconds >= TP_MAX_RECORD_SECONDS) {
      stopTpRecording();
      toast("15-minute limit reached. Your recording is being saved.", { icon: "⏱️" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tpSeconds, tpRecording]);

  async function handleTpRecordingDone() {
    const blob = new Blob(recordedChunksRef.current, { type: "video/webm" });
    setTpUploading(true);
    try {
      const { videoId } = await uploadCameraRecording(blob, {
        projectId,
        videoType: selectedVideoType === "youtube_long" ? "youtube_16x9" : selectedVideoType,
        title: `Teleprompter: ${project?.title ?? "Recording"}${tpUnbranded ? " (unbranded)" : ""}`,
        // The words that were actually read, which on an unbranded cut is the
        // script without its closing ask. Saving the branded CTA here would
        // caption and describe the video with a line nobody said.
        script: [
          joinHookAndScript(selectedHook || script?.hook || "", editedScript),
          spokenCta,
        ].filter(Boolean).join("\n\n"),
      });
      closeTeleprompter();
      toast.success("Recording saved! No AI charges. Your video is ready.");
      router.push(`/videos?highlight=${videoId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
      setTpUploading(false);
    }
  }

  // Feeds the same topbar rail /create started. Must sit above every early
  // return below — a hook cannot run after a conditional return.
  usePublishCreateProgress(
    videoGenerating || editorStep === 4 ? "Generating"
      : editorStep === 5 ? "Publish"
        : editorStep === 3 ? "Setup"
          : "Script",
    videoGenerating || editorStep === 4 ? 80
      : editorStep === 5 ? 100
        : editorStep === 3 ? 60
          : 40,
  );

  // Loading / generating states
  if (loading || generating) {
    return (
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <Link href="/create"><ArrowLeft size={20} className="text-slate-400 hover:text-brand-text" /></Link>
          <Skeleton className="h-7 w-48" />
        </div>
        <Card className="flex flex-col items-center py-16 gap-4 text-center">
          <div className="w-16 h-16 bg-secondary-500/10 rounded-2xl flex items-center justify-center">
            <Wand2 className="w-8 h-8 text-secondary-500 animate-pulse" />
          </div>
          <div>
            <p className="font-semibold text-brand-text text-lg">
              {generating ? "Generating your script with AI..." : "Loading project..."}
            </p>
            <p className="text-slate-400 text-sm mt-1">
              {generating ? "AI is crafting your script, hooks, SEO data, and blog content…" : ""}
            </p>
          </div>
          <div className="flex gap-1.5 mt-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="w-2 h-2 rounded-full bg-secondary-500 animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
            ))}
          </div>
          {generating && (
            <div className="grid grid-cols-3 gap-3 w-full mt-4 px-4">
              {["Analyzing transcript", "Writing script", "Generating SEO"].map((t) => (
                <div key={t} className="bg-slate-50 rounded-xl p-3 text-center">
                  <Loader2 size={16} className="text-secondary-500 animate-spin mx-auto mb-1" />
                  <p className="text-xs text-slate-500">{t}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (!project) return null;

  const script = project.ai_script as AiScript | null;
  // Location scripts list title options under "hooks"; other kinds list only
  // the hook itself. Title options pick the title, never the opening line.
  const titleOptions = !!script?.hooks?.some((h) => h && h !== script.hook);

  // Pasted scripts are rendered word for word via Direct Video. That rules out
  // three things the AI flow offers — alternative hooks, the voice-only /
  // avatar choice, and rewriting the script by voice — but everything else
  // (format, captions, music, avatar look, photos, docs) is identical.
  //
  // This used to be a second full return branch further up, a near-copy of the
  // layout below. Keeping two copies in agreement failed in practice: the
  // generate button was renamed in one and not the other and shipped saying
  // the wrong thing for a whole commit. One layout, three exceptions.
  const isPaste = source === "paste";
  /**
   * This project renders as "Avatar in circle": chosen for an AI-written
   * script on the page before it was written, or a script that was pasted,
   * which has always rendered that way.
   */
  /**
   * Avatar full video is the Video Agent's, and it has limits the circle does
   * not: it is not made for a Longform video, and it cuts a script past the
   * standard cap. Where it cannot be had, the circle is what renders.
   */
  const fullTooLong = tooLongForShort;
  /**
   * The Digital Twin in Avatar video is for paid plans (2026-10-20, the
   * owner's call); on the free plan the twin renders in the circle. The
   * render refuses it too (start-render), so this is the explanation, not
   * the lock.
   */
  const twinFullLocked = !twinFullOk && isTwinId(selectedLookId) && renderMode === "avatar_voice";
  const fullBlocked = fullTooLong || twinFullLocked;
  const circleStyle = avatarStyle === "circle" || fullBlocked;
  /**
   * The Background choice (2026-10-29, the owner's pick): a wide video with
   * an upright Digital Twin. Avatar video: in the corner over b-roll, or full
   * height on a background. Longform: in the circle, or on a background.
   */
  // Any twin, upright or sideways, and shown with Avatar in circle too
  // (2026-11-06, the owner's ask): "On my background" then switches the
  // video to the twin full size. Not on tall videos (it can't be cut out
  // there) or outfits (only the twin itself can), nor when full size is
  // locked (plan or length).
  const twinBgOffered = renderMode === "avatar_voice" && !selfRecord && !cinematicOn
    && !!selectedLookId && baseTwinIds.includes(selectedLookId)
    && (selectedVideoType === "youtube_long" || (selectedVideoType === "youtube_16x9" && !fullBlocked));
  /** On a background right now: a wide Avatar video in the circle can't be. */
  const twinOnBgNow = twinOnBg && (selectedVideoType === "youtube_long" || !circleStyle);
  // The opener is offered on a listing video in the circle (2026-10-24).
  const openerOffered = circleStyle && renderMode === "avatar_voice" && !selfRecord && !cinematicOn
    && selectedVideoType !== "youtube_long" && selectedVideoType !== "short_1x1"
    && (project?.project_type === "listing_video"
      || ((project as unknown as { listing_data?: { photoUrls?: unknown[] } } | null)?.listing_data?.photoUrls?.length ?? 0) > 0);

  /**
   * How long this render takes, worked out once for the whole page.
   *
   * It was worked out three times, and the line under Save Draft had fallen
   * behind the other two: it never asked whether the agent was in a circle,
   * so it promised "15-20 minutes" and scenes built around the photos for a
   * video the footer beside it correctly called "5-10 minutes" (2026-10-13,
   * the owner's screenshot). Voice over only is never a straight read, the
   * same rule create-blog applies (`&& !voiceOnly`).
   */
  // Cinematic AI Avatar: about a minute a scene, a few at a time, then the join.
  const eta = cinematicOn
    ? { range: "5–15 minutes", why: "" }
    : voiceOnlyAsScenes
    ? { range: "2–10 minutes", why: "" }
    : renderEta({
        pastedScript: circleStyle && renderMode !== "voice_only",
        longForm: selectedVideoType === "youtube_long",
        photoCount: uploadedPhotos.length,
      });

  const seo = project.seo_data as SeoData | null;

  return (
    // pb-28 clears the fixed step footer, which is out of flow and would
    // otherwise sit on top of the last card.
    <div className="max-w-3xl mx-auto pb-28">
      {/* Header — 2a's project bar. The title leads at a quieter weight than
          before, with the market and status reduced to a single sub-line, so
          the script below is the loudest thing on the page. */}
      {/* Pinned while scrolling, with Save on the right (2026-10-29, the
          owner's ask: a Save on top when editing and remaking). Under the
          46px black menu bar, which sticks here too: at top-0 it covered the
          menu (2026-12-13, the owner's screenshot). */}
      <div className="sticky top-[46px] z-20 -mx-1 mb-5 flex items-center gap-3.5 border-b border-spark-rule bg-white/95 px-1 pb-3.5 pt-2 backdrop-blur">
        <Link href="/create" aria-label="Back to Create">
          <span className="flex h-6 w-6 items-center justify-center rounded-md border border-spark-rule text-spark-ink-soft transition-colors hover:border-spark-amber hover:text-spark-amber">
            <ArrowLeft size={13} strokeWidth={1.8} />
          </span>
        </Link>

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[13px] font-medium leading-tight text-spark-ink">
            {project.title}
          </h2>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-[11px] text-spark-ink-faint">
              {project.project_type.replace("_", " ")}
            </span>
            <span className="spark-surface rounded px-1.5 py-px font-mono text-[9.5px] font-medium uppercase tracking-[0.04em] text-spark-ink-muted">
              {project.status}
            </span>

            {/* Market — shown as a chip, edited in place. */}
            {editingMarket ? (
              <span className="flex items-center gap-1">
                <input
                  autoFocus
                  value={marketCity}
                  onChange={(e) => setMarketCity(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") saveMarket(); if (e.key === "Escape") setEditingMarket(false); }}
                  placeholder="City"
                  className="w-28 rounded border border-spark-rule px-1.5 py-px text-[11px] focus:outline-none focus:ring-1 focus:ring-spark-amber"
                />
                <input
                  value={marketState}
                  onChange={(e) => setMarketState(e.target.value.toUpperCase().slice(0, 2))}
                  onKeyDown={(e) => { if (e.key === "Enter") saveMarket(); if (e.key === "Escape") setEditingMarket(false); }}
                  placeholder="ST"
                  className="w-10 rounded border border-spark-rule px-1.5 py-px text-[11px] uppercase focus:outline-none focus:ring-1 focus:ring-spark-amber"
                />
                <button
                  onClick={saveMarket}
                  disabled={savingMarket}
                  className="rounded bg-spark-amber px-1.5 py-px text-[10px] font-semibold text-white disabled:opacity-50"
                >
                  {savingMarket ? "…" : "Save"}
                </button>
              </span>
            ) : (
              <button
                onClick={() => {
                  setMarketCity(project.location_city || "");
                  setMarketState(project.location_state || "");
                  setEditingMarket(true);
                }}
                title="Change this video's city and state"
                className="flex items-center gap-1 rounded px-1.5 py-px text-[11px] text-spark-ink-faint transition-colors hover:bg-spark-surface hover:text-spark-amber"
              >
                <MapPin size={10} strokeWidth={1.8} />
                {project.location_city
                  ? `${project.location_city}${project.location_state ? `, ${project.location_state}` : ""}`
                  : "Set market"}
              </button>
            )}
          </div>
        </div>

        {/* Save: the script and setup as a draft on Script and Setup; the
            article, title, description and tags on the Share Kit. */}
        {script && (editorStep === 2 || editorStep === 3 || editorStep === 5) && (
          <Button
            size="sm"
            className="flex-none gap-1.5"
            loading={savingDraft || topSaving}
            onClick={async () => {
              if (editorStep === 5) {
                setTopSaving(true);
                try { if (await saveShareKit()) toast.success("Saved."); }
                finally { setTopSaving(false); }
              } else {
                await handleSaveDraft();
              }
            }}
          >
            <Save size={14} /> Save
          </Button>
        )}
      </div>

      {script ? (
        <div className="flex flex-col gap-4">
          {/* ── Step 2 · Script ── */}
          {editorStep === 2 && (<>
          {/* Hook options — 2a. The radio circle replaces the old #1/#2
              numbering: the hooks are alternatives, not a ranking, and numbering
              them implied an order that was never there.

              Not for pasted scripts: those are read word for word, so an
              AI-written opening line is not on offer. */}
          {!isPaste && (
          <Card padding="sm">
            <div className="mb-3 flex items-center justify-between gap-3 px-2 py-1">
              <h3 className="spark-eyebrow text-[9.5px] tracking-[0.13em] text-spark-ink-muted">
                {titleOptions ? "TITLE · PICK ONE" : "HOOK · PICK ONE, THEN EDIT"}
              </h3>
              <span className="flex items-center gap-2.5">
                {!titleOptions && <span className="text-[10.5px] text-spark-ink-faint">Used to open the video</span>}
                {/* Change the script by voice: "make the opening punchier",
                    "cut the part about taxes". It was a box of its own above
                    this card; the owner asked for only the mic, here. This
                    card is not shown for a pasted script, which is rendered
                    word for word, so neither is the mic: a spoken rewrite is
                    exactly what that route promises not to do.

                    Settings spoken here still land; they show on Setup. */}
                <EditorVoiceSession
                  micOnly
                  script={editedScript}
                  scope="script"
                  disabled={videoGenerating}
                  onSettings={(st) => {
                    if (st.videoType) setSelectedVideoType(st.videoType === "youtube_long" ? "youtube_16x9" : st.videoType as VideoChoice);
                    if (st.renderMode) setRenderMode(st.renderMode);
                    if (st.musicId) applyMusicId(st.musicId);
                    if (typeof st.captions === "boolean") setBurnCaptions(st.captions);
                  }}
                  onScript={(next) => setEditedScript(next)}
                />
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              {(script.hooks?.length ? script.hooks : [script.hook]).map((hook, i) => {
                // Title options (location scripts) set the title only, so the
                // spoken opening line stays different from it (2026-11-11).
                // Where the only option IS the hook (listing, paste, intro) it
                // works as before.
                const active = titleOptions ? editedTitle === hook : selectedHook === hook;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      if (titleOptions) { setEditedTitle(hook); return; }
                      setSelectedHook(hook);
                      setEditedTitle(hook);
                    }}
                    aria-pressed={active}
                    className={`group flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      active
                        ? "border-[1.5px] border-spark-amber bg-spark-amber-tint"
                        : "border border-spark-rule bg-white hover:border-spark-rule-dim"
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 flex-none items-center justify-center rounded-full text-[9px] font-bold leading-none text-white ${
                        active ? "bg-spark-amber" : "border-[1.5px] border-spark-rule-dim"
                      }`}
                    >
                      {active ? "✓" : ""}
                    </span>
                    <p
                      className={`min-w-0 flex-1 text-[12.5px] leading-snug ${
                        active ? "font-medium text-spark-ink" : "text-spark-ink-soft"
                      }`}
                    >
                      {hook}
                    </p>
                    {/* A span, not a button: this sits inside the option button
                        and nested interactive elements are invalid markup. */}
                    {!active && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label="Copy this hook"
                        onClick={(e) => { e.stopPropagation(); copyToClipboard(hook, "Hook"); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            copyToClipboard(hook, "Hook");
                          }
                        }}
                        className="shrink-0 rounded p-0.5 opacity-0 transition-opacity hover:bg-spark-rule-soft focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <Copy size={13} className="text-spark-ink-faint" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {/* Selected hook is editable — this exact text opens the video */}
            <div className="mt-3 px-1">
              <p className="mb-1 text-[10.5px] font-medium text-spark-ink-muted">
                Your hook. Edit freely
              </p>
              <textarea
                value={selectedHook}
                onChange={(e) => setSelectedHook(e.target.value)}
                rows={2}
                placeholder="Pick an option above or write your own opening line"
                className="w-full resize-none rounded-lg border border-spark-rule bg-white p-3 text-[12.5px] leading-relaxed text-spark-ink focus:outline-none focus:ring-2 focus:ring-spark-amber"
              />
            </div>
          </Card>
          )}

          {/* Script (editable) */}
          <Card padding="sm">
            <div className="flex items-center justify-between w-full px-2 py-1 mb-2">
              <button
                onClick={() => toggle("script")}
                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
              >
                <h3 className="spark-eyebrow text-[9.5px] tracking-[0.13em] text-spark-ink-muted">
                  VIDEO SCRIPT
                </h3>
                {/* Words and runtime together — the count alone never said what
                    it meant for the finished video. */}
                <span className="spark-surface rounded px-1.5 py-0.5 text-[10px] font-medium text-spark-ink-soft">
                  {editedScript.trim().split(/\s+/).filter(Boolean).length} words ·{" "}
                  {mins(editedScript.trim().split(/\s+/).filter(Boolean).length)} min
                </span>
              </button>
              <div className="flex flex-none items-center gap-2">
                {/* Two different projects can end up on this screen — one made
                    from a voice-note recording, one from AI Writes It / Camera
                    — and each only has enough stored to redo its own kind of
                    request. Never both: a project has voice_recording_id or
                    ai_script.custom_topic, not either indiscriminately. */}
                {project.voice_recording_id ? (
                  <button
                    type="button"
                    onClick={handleRegenerateScript}
                    disabled={generating}
                    className="flex flex-none items-center gap-1.5 rounded-nav border border-spark-rule px-2.5 py-1 text-[11px] font-medium text-spark-ink-soft transition-colors hover:border-spark-amber hover:text-spark-amber disabled:opacity-50"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={1.8}
                      className={generating ? "animate-spin" : undefined}
                    />
                    Regenerate
                  </button>
                ) : project.ai_script?.custom_topic && project.location_city && project.location_state ? (
                  <button
                    type="button"
                    onClick={handleRegenerateLocationScript}
                    disabled={generating}
                    title="Redo the script from the original topic and market. Asks first, since this replaces your edits"
                    className="flex flex-none items-center gap-1.5 rounded-nav border border-spark-rule px-2.5 py-1 text-[11px] font-medium text-spark-ink-soft transition-colors hover:border-spark-amber hover:text-spark-amber disabled:opacity-50"
                  >
                    <RefreshCw
                      size={12}
                      strokeWidth={1.8}
                      className={generating ? "animate-spin" : undefined}
                    />
                    Regenerate
                  </button>
                ) : null}
                {/* Read aloud in the agent's own voice (2026-10-21). */}
                {editedScript.trim() && (
                  <ListenButton text={[selectedHook, editedScript, activeCta].filter(Boolean).join("\n\n")} label="Listen" />
                )}
                <button onClick={() => toggle("script")} aria-label="Toggle script section">
                  {expandedSections.script ? <ChevronUp size={16} className="text-slate-400" /> : <ChevronDown size={16} className="text-slate-400" />}
                </button>
              </div>
            </div>
            {expandedSections.script && (
              <>
                <textarea
                  value={editedScript}
                  onChange={(e) => { setEditedScript(e.target.value); setScriptTyped(true); }}
                  className="min-h-48 w-full resize-y rounded-lg border border-spark-rule bg-white p-4 text-[13px] leading-[1.7] text-spark-ink-soft focus:outline-none focus:ring-2 focus:ring-spark-amber"
                />
                <div className="mt-2 flex items-center justify-between gap-3 px-1">
                  <p className="text-[10.5px] text-spark-ink-faint">
                    Edit freely. Your changes are saved when you generate the video
                  </p>
                  {/* No "Record on Camera" here any more. The next screen asks
                      "Who's on screen" with "I'll record it" as one of its
                      three answers, so this was the same question put twice,
                      two screens apart, in two different shapes — a link here
                      and a choice there. The choice is the better place: it
                      sits with the settings it makes irrelevant, and the
                      footer turns into Open Camera when it is picked. */}
                  <div className="flex flex-none items-center gap-3">
                    {/* Save beside the script itself (2026-11-04, the owner's
                        ask): the top Save was out of sight while editing. */}
                    <button
                      onClick={() => void handleSaveDraft()}
                      disabled={savingDraft || !editedScript.trim()}
                      className="flex flex-none items-center gap-1.5 rounded-lg border border-spark-amber px-3 py-1.5 text-[12px] font-bold text-spark-amber transition-colors hover:bg-spark-amber-tint disabled:opacity-40"
                    >
                      {savingDraft ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
                    </button>
                    <button
                      onClick={() => copyToClipboard(editedScript, "Script")}
                      className="flex flex-none items-center gap-1 text-[11px] font-medium text-spark-amber hover:text-spark-blue"
                    >
                      <Copy size={12} /> Copy
                    </button>
                    {/* The way on, where the eye already is.
                        The step's only exit was the fixed bar at the foot of
                        the window — which on a tall screen sits several
                        hundred pixels below a script that ended a third of the
                        way down, with nothing in between. It is on screen the
                        whole time and still reads as "nothing follows this".
                        Same handler as the bar, so there is one behaviour and
                        two places to find it. */}
                    {editorStep === 2 && (
                      <button
                        onClick={() => setEditorStep(3)}
                        disabled={!editedScript.trim()}
                        className="flex flex-none items-center gap-1.5 rounded-lg bg-spark-amber px-3 py-1.5 text-[12px] font-bold text-white transition-colors hover:bg-spark-amber-glow disabled:opacity-40"
                      >
                        Set the video up <ArrowRight size={13} />
                      </button>
                    )}
                  </div>
                </div>
                {/* Only on an imported article.
                    This asked whether the project HAD article text, which is
                    true of almost everything: generate-location-script writes
                    a blog on the same pass as the script. So a perfectly good
                    AI-written script sat above two buttons offering to replace
                    it "using only what the article says" — an article the
                    agent never imported — next to a Regenerate that already
                    does the rewriting. Only a project made FROM an article has
                    a source to rewrite from. */}
                {project.ai_script?.imported &&
                  (project.ai_script?.blog_intro || project.ai_script?.blog_body) && (
                  <div className="mt-2 px-1">
                    {/* Both lengths, not just the long one.
                        An article imported as it is arrives with no script at
                        all, so this is the only way to get one — and offering
                        8 minutes alone left anyone who wanted a short video
                        looking at an empty box with no way to fill it. */}
                    <div className="flex flex-wrap items-center gap-2">
                      {([
                        { key: "rendered_short" as const, label: "2-minute script", note: "Shorts" },
                        // Long AI videos were retired on 2026-11-13; an 8-minute
                        // script is still yours to read on camera.
                        { key: "rendered_long" as const, label: "8-minute script", note: "on camera" },
                      ]).map(({ key, label, note }) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => writeScriptFromArticle(key)}
                          disabled={articleScriptWriting}
                          className="flex items-center gap-1.5 rounded-nav border border-spark-rule px-2.5 py-1 text-[11px] font-medium text-spark-ink-soft transition-colors hover:border-spark-amber hover:text-spark-amber disabled:opacity-50"
                        >
                          {articleScriptWriting
                            ? <><Loader2 size={12} className="animate-spin" /> Writing…</>
                            : <><FileText size={12} /> Write a {label}</>}
                          <span className="text-spark-ink-faint">· {note}</span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-[10.5px] text-spark-ink-faint">
                      {editedScript.trim()
                        ? "Uses only what the article says, and replaces this script."
                        : "This article has no script yet. Either button writes one from it, using only what it says."}
                    </p>
                  </div>
                )}
                <ScriptLengthWarning
                  words={editedScript.trim().split(/\s+/).filter(Boolean).length}
                  isLong={selectedVideoType === "youtube_long"}
                  standardCap={standardMaxWords()}
                />
              </>
            )}
          </Card>

          </>)}

          {/* ── Step 3 · Setup ── */}
          {editorStep === 3 && (<>

          {/* Settings nudge — only while one of the two is still missing */}
          {!avatarVoiceReady && (
          <div className="flex items-start gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl">
            <Settings size={16} className="text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-amber-900">
                If not done already,{" "}
                <a href="/settings" className="underline hover:text-amber-700 font-semibold">add your photos and voice in Settings</a>
              </p>
              <p className="text-xs text-amber-700 mt-0.5">
                Your avatar photo and voice clone are used to personalize your AI-generated videos.
              </p>
            </div>
          </div>
          )}

          {/* Generate video */}
          <Card>
            <div className="mb-4">
              {/* The mic on the heading's own line, at the owner's direction.
                  It was a box under the heading with example sentences in it;
                  the mic is all that is left, and it moves the controls below
                  the same way: "make it vertical, voice over only, upbeat
                  music". They all stay usable by hand.

                  Withheld for pasted scripts: it can rewrite the script, and
                  the promise there is that it is rendered word for word. */}
              <div className="flex items-center gap-2.5">
                <h3 className="text-[14.5px] font-bold tracking-[-0.01em] text-spark-ink">Video setup</h3>
                {!isPaste && (
                  <EditorVoiceSession
                    micOnly
                    script={editedScript}
                    disabled={videoGenerating}
                    // The choices this page has beyond format, music and
                    // captions: all four answers to who is on screen (the
                    // older reading only knew avatar or voice), and which
                    // look, by the name under its picture.
                    fields={[
                      { key: "onscreen", label: "Who is on screen", type: "choice", options: [
                        { value: "circle", label: "AI Avatar in Circle" },
                        ...(fullBlocked ? [] : [{ value: "full", label: "Full AI Avatar" }]),
                        { value: "voice", label: "Voice over only" },
                        { value: "self", label: "You on camera" },
                      ] },
                      ...(looks.length > 0 ? [{
                        key: "look", label: "Avatar look", type: "choice" as const,
                        options: shownLooks
                          .filter((l) => l.status !== "processing" && l.status !== "pending")
                          .map((l) => ({ value: l.id, label: l.name })),
                      }] : []),
                    ]}
                    onPicks={(p) => {
                      if (typeof p.look === "string") setSelectedLookId(p.look);
                      const on = p.onscreen;
                      if (on) setCinematic(false);
                      if (on === "self") { setSelfRecord(true); return; }
                      if (on === "full" || on === "circle" || on === "voice") {
                        const mode = on === "voice" ? "voice_only" as const : "avatar_voice" as const;
                        const style = on === "voice" ? null : on;
                        setSelfRecord(false);
                        setRenderMode(mode);
                        if (style) setAvatarStyle(style);
                        // Saved, as a press on the tile is: the choice has to
                        // outlive this page.
                        if (project) {
                          fetch("/api/project/save-draft", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ projectId: project.id, renderMode: mode, ...(style && { avatarStyle: style }) }),
                          }).catch(() => { /* the render still carries the mode */ });
                        }
                      }
                    }}
                    onSettings={(st) => {
                      // Nulls mean "not mentioned" and must never clear a choice
                      // the user already made by hand.
                      if (st.videoType) setSelectedVideoType(st.videoType === "youtube_long" ? "youtube_16x9" : st.videoType as VideoChoice);
                      if (st.renderMode) setRenderMode(st.renderMode);
                      if (st.musicId) applyMusicId(st.musicId);
                      if (typeof st.captions === "boolean") setBurnCaptions(st.captions);
                    }}
                    onScript={(next) => setEditedScript(next)}
                  />
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-spark-ink-faint">A few choices, then generate</p>
            </div>

            {/* Video style selector. A pasted script always renders verbatim
                through Direct Video, so there is no voice-only/avatar choice
                to make — it gets told what will happen instead of being asked. */}
            <div className="mb-5">
              {/* A pasted script used to be told what would happen rather than
                  asked: the picker was replaced by a statement that the avatar
                  reads it. Two of the three answers were indeed settled — the
                  script is spoken word for word either way — but the third was
                  not a render mode at all. Reading it yourself costs nothing
                  and spends no video, and it was the one exit this path never
                  offered, on the tab most likely to hold a script someone
                  wrote to read aloud. */}
              {renderModeSelector()}
              {cinematicOn && <div className="mt-4">{renderPhotoUpload()}</div>}
              {placesPlanned && renderCinematicScenes()}
              {isPaste && !selfRecord && !fullTooLong && (
                <p className="mt-1.5 text-[10.5px] leading-[1.45] text-spark-ink-faint">
                  Either way your script is read word for word, so nothing gets shortened or rewritten.
                </p>
              )}
            </div>
            {/* Hidden when you are the one on camera. The look, the format
                and the photos below all describe a render that will not
                happen — leaving them on screen invited choices that would be
                thrown away. */}
            {!selfRecord && (<>
            {/* Avatar look selector.
                Only Avatar + Voice puts a look on screen; the server drops the
                look for Voice Only whatever arrives (create-blog, voiceOnly).
                The picker once rendered the same in both modes, so a look could
                be picked, show its ring, and be silently discarded. The next
                fix kept the grid in Voice Only under an amber warning, which
                nagged everyone who chose Voice Only on purpose, from a blog
                article most of all. So Voice Only now shows no grid at all,
                just one line saying how to get on screen. The selected look
                stays in state, and switching back brings it back as it was. */}
            {(looksLoading || looks.length > 0) && renderMode === "voice_only" && (
              <p className="text-xs text-slate-500 mb-5">
                <span className="font-medium text-slate-600">Voice over only:</span> no one on screen.
                Want to appear in this one? Pick an Avatar choice above.
              </p>
            )}
            {(looksLoading || looks.length > 0) && renderMode !== "voice_only" && !cinematicOn && (
              <>
                <p className="text-xs font-medium text-slate-500 mb-1">Avatar Look</p>
                {/* The look that fits, picked for you; the grid after Change look
                    (2026-10-26, the owner's ask: #3). */}
                {!looksLoading && !showAllLooks && (() => {
                  const sel = looks.find((l) => l.id === selectedLookId);
                  if (!sel) return null;
                  const fits = sel.id === shapeLookId;
                  return (
                    <div className="mb-5 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2.5">
                      {sel.preview_image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={sel.preview_image_url} alt={sel.name} className="h-14 w-14 rounded-full object-cover" />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100"><User size={20} className="text-slate-300" /></div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {sel.avatar_type === "digital_twin" ? "Your Digital Twin" : fits ? `Your headshot, ${verticalVideo ? "tall" : "wide"}` : sel.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {fits
                            ? <><span className="font-semibold text-green-700">✓ Fits {verticalVideo ? "Vertical 9:16" : "Horizontal 16:9"}</span> · picked for you</>
                            : "Your pick"}
                        </p>
                      </div>
                      <button type="button" onClick={() => setShowAllLooks(true)} className="shrink-0 rounded-lg border border-spark-amber px-3 py-1.5 text-xs font-semibold text-[#a3660f] hover:bg-amber-50">
                        Change look
                      </button>
                    </div>
                  );
                })()}
                {(showAllLooks || looksLoading || !looks.some((l) => l.id === selectedLookId)) && (<>
                <p className="text-xs text-slate-400 mb-1">
                  <span className="font-medium">Photo Avatar</span>: from your headshot &nbsp;·&nbsp;
                  <span className="font-medium">Digital Twin</span>: from your video
                </p>
                <p className="text-xs text-slate-400 mb-2">
                  Tip: pick a look from a <span className="font-medium">horizontal photo</span> for YouTube, a <span className="font-medium">vertical photo</span> for Reels. Fills the frame, no black bars.
                </p>
                {looksLoading ? (
                  <div className="flex gap-2 mb-5">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="w-20 h-24 rounded-xl bg-slate-100 animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <>
                  {cinematicOn && <p className="mb-1.5 text-xs font-medium text-spark-ink-soft">Cinematic uses your Digital Twin</p>}
                  <div className="flex gap-2 mb-5 flex-wrap">
                    {shownLooks.map((look) => {
                      const isProcessing = look.status === "processing" || look.status === "pending";
                      // Cinematic uses the Digital Twin only (2026-12-12).
                      const cineLocked = cinematicOn && !baseTwinIds.includes(look.id);
                      return (
                        <button
                          key={look.id}
                          onClick={() => {
                            if (isProcessing || cineLocked) return;
                            setSelectedLookId(look.id);
                          }}
                          title={cineLocked ? "Cinematic uses your Digital Twin" : look.name}
                          disabled={isProcessing || cineLocked}
                          className={`relative rounded-xl border-2 overflow-hidden transition-all shrink-0 ${
                            cineLocked
                              ? "border-slate-200 opacity-35 grayscale cursor-not-allowed"
                              : isProcessing
                              ? "border-slate-200 opacity-60 cursor-wait"
                              : selectedLookId === look.id
                                ? "border-primary-500 ring-2 ring-primary-200"
                                : "border-slate-200 hover:border-slate-300"
                          }`}
                          style={{ width: 72, height: 88 }}
                        >
                          {look.preview_image_url ? (
                            <img
                              src={look.preview_image_url}
                              alt={look.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-slate-100 flex items-center justify-center">
                              <User size={24} className="text-slate-300" />
                            </div>
                          )}
                          {isProcessing && (
                            <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center gap-1">
                              <Loader2 size={16} className="text-white animate-spin" />
                              <p className="text-white text-[8px] font-medium">Generating</p>
                            </div>
                          )}
                          {!isProcessing && (look.avatar_type === "digital_twin" || isTwinId(look.id)) && (
                            <div className="absolute top-1 left-1 bg-spark-amber rounded px-1 py-0.5">
                              <p className="text-white text-[7px] font-bold leading-none">DT</p>
                            </div>
                          )}
                          {/* Its shape (2026-10-29, the owner's ask), green with a
                              tick when it fits this video's size. */}
                          {!isProcessing && look.shape && (() => {
                            const want = selectedVideoType === "reel_9x16" ? "portrait" : selectedVideoType === "short_1x1" ? "square" : "landscape";
                            const fits = look.shape === want;
                            return (
                              <div className={`absolute top-1 right-1 rounded px-1 py-0.5 ${fits ? "bg-green-600" : "bg-black/55"}`}>
                                <p className="text-white text-[7.5px] font-bold leading-none">
                                  {fits ? "✓ " : ""}{look.shape === "landscape" ? "Wide" : look.shape === "portrait" ? "Vertical" : "Square"}
                                </p>
                              </div>
                            );
                          })()}
                          {!isProcessing && selectedLookId === look.id && (
                            <div className="absolute bottom-1 right-1 bg-primary-500 rounded-full p-0.5">
                              <CheckCircle size={10} className="text-white" />
                            </div>
                          )}
                          {!isProcessing && (
                            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-1 py-1">
                              <p className="text-white text-[9px] leading-tight truncate">{look.name}</p>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  </>
                )}
                {!looksLoading && looks.length > 0 && renderGenerateLookPanel()}
                {showAllLooks && (
                  <button type="button" onClick={() => setShowAllLooks(false)} className="mb-5 text-xs font-semibold text-spark-blue">Done</button>
                )}
                </>)}
              </>
            )}

            {/* Background, for a wide video with the twin (2026-10-29; any twin, and with the circle, 2026-11-06). */}
            {twinBgOffered && (
              <div className="mb-5">
                <p className="text-xs font-medium text-slate-500 mb-1">Background</p>
                <div className="mb-3 flex flex-wrap gap-2">
                  {([
                    [false, selectedVideoType === "youtube_long" || circleStyle ? "In the circle" : "In the corner, b-roll behind"],
                    [true, "On my background"],
                  ] as const).map(([on, label]) => (
                    <button key={label} type="button" onClick={() => {
                      setTwinOnBg(on);
                      // On a background is the twin full size: out of the circle.
                      if (on && selectedVideoType === "youtube_16x9" && avatarStyle === "circle") {
                        setAvatarStyle("full");
                        if (project) {
                          fetch("/api/project/save-draft", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ projectId: project.id, avatarStyle: "full" }),
                          }).catch(() => { /* the render still carries it */ });
                        }
                      }
                    }}
                      className={`rounded-xl border px-3 py-1.5 text-[13.5px] font-semibold ${twinOnBgNow === on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft"}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {twinOnBgNow && (
                  <TwinBackgrounds
                    mode="pick"
                    value={twinBg}
                    onChange={setTwinBg}
                    city={project?.location_city ?? null}
                    state={project?.location_state ?? null}
                    projectId={project?.id}
                    hasListing={((project as unknown as { listing_data?: { photoUrls?: unknown[] } } | null)?.listing_data?.photoUrls?.length ?? 0) > 0}
                    // In front of the photos and footage: short videos only (2026-10-31).
                    allowFootage={selectedVideoType !== "youtube_long"}
                  />
                )}
              </div>
            )}

            {/* Between the look and the photos, which is the order the note on
                the wrapper above already describes. */}
            {renderFormatSelector()}

            {/* Cinematic AI Avatar shows them above its scenes instead (2026-12-12). */}
            {!cinematicOn && renderPhotoUpload()}

            {/* Captions — a switch rather than a checkbox, per 2a. It is on by
                default and rarely changed, so it reads better as a setting than
                as something waiting to be ticked. */}
            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11.5px] text-spark-ink-soft">Captions burned in</p>
                <p className="text-[10px] text-spark-ink-faint">Most viewers watch muted</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={burnCaptions}
                aria-label="Burn synchronized captions into the video"
                onClick={() => setBurnCaptions(!burnCaptions)}
                className={`flex h-[18px] w-8 flex-none items-center rounded-full p-0.5 transition-colors ${
                  burnCaptions ? "justify-end bg-spark-amber" : "justify-start bg-spark-rule-dim"
                }`}
              >
                <span className="h-3.5 w-3.5 rounded-full bg-white" />
              </button>
            </div>
            {/* Background music */}
            <div className="mt-4 mb-5">
              <p className="spark-eyebrow mb-2 text-[9px] tracking-[0.12em]">MUSIC</p>
              {/* Pick the music (2026-12-12, the owner's approved mockup). */}
              <MusicPicker
                selectedId={selectedMusicId}
                onPick={(track) => { setSelectedMusicId(`lib:${track.id}`); setMusicUrl(track.url); }}
                onNone={() => { setSelectedMusicId("none"); setMusicUrl(null); }}
                onUpload={() => musicInputRef.current?.click()}
                uploading={uploadingMusic}
                customChosen={selectedMusicId === "custom" && !!musicUrl}
              />
              <input ref={musicInputRef} type="file" accept="audio/*" className="hidden" onChange={handleMusicUpload} />
            </div>

            </>)}

            {/* The closing line, under Music, at the owner's direction.
                It was a card of its own: first above this one, the first
                thing on the step, then below it. It is one of the video's
                choices, and now sits with them. Outside the block above,
                which hides when you are the one on camera: the closing line
                is read there too. */}
            <div className="mb-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
              <p className="spark-eyebrow text-[9px] tracking-[0.12em]">CALL TO ACTION</p>
              <div className="flex items-center gap-4">
              {/* The way to end on the script. Saved at once, with the wording
                  and the hook as they stand, so coming back to this page does
                  not quietly bring the closing line back. */}
              <label className="flex cursor-pointer select-none items-center gap-1.5 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={ctaOff}
                  onChange={(e) => {
                    const off = e.target.checked;
                    setCtaOff(off);
                    if (!project) return;
                    void fetch("/api/project/save-draft", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ projectId: project.id, cta: editedCta, hook: selectedHook, ctaOff: off, ctaEdited }),
                    }).catch(() => { /* still applies to this visit */ });
                  }}
                  className="h-4 w-4 accent-primary-600"
                />
                No call to action
              </label>
              {/* Only when this video's wording is not the one in Settings:
                  a draft from before the CTA was changed there, or one typed
                  over here. */}
              {settingsCta && !ctaOff && settingsCta.trim() !== editedCta.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setEditedCta(settingsCta);
                    setCtaEdited(false);
                    if (!project) return;
                    void fetch("/api/project/save-draft", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ projectId: project.id, cta: settingsCta, hook: selectedHook, ctaEdited: false }),
                    }).catch(() => { /* still applies to this visit */ });
                  }}
                  className="text-xs text-primary-500 hover:underline"
                >
                  Use my saved CTA
                </button>
              )}
              <button
                disabled={ctaOff}
                onClick={() => {
                  const contactLine = buildContactLine();
                  const full = contactLine ? `${editedCta}\n\n${contactLine}` : editedCta;
                  copyToClipboard(full, "CTA");
                }}
                className="flex items-center gap-1 text-xs text-primary-500 hover:underline disabled:opacity-40 disabled:no-underline"
              >
                <Copy size={12} /> Copy with contact
              </button>
              </div>
            </div>
            <textarea
              id="closing-line"
              value={editedCta}
              onChange={(e) => { setEditedCta(e.target.value); setCtaEdited(true); }}
              rows={3}
              disabled={ctaOff}
              placeholder="e.g. Call or text me to get started, I'd love to help!"
              className={`w-full text-sm bg-slate-50 rounded-xl p-4 resize-none leading-relaxed focus:outline-none focus:ring-2 focus:ring-accent-500 border border-slate-100 ${ctaOff ? "text-slate-400 line-through decoration-slate-300" : "text-slate-700"}`}
            />
            <p className="mt-1.5 px-1 text-xs text-slate-500">
              {ctaOff
                ? "Off. The video ends on your script and nothing here is spoken. Untick to bring your wording back."
                : activeCta
                  ? `Spoken at the end, after your script. ${activeCta.split(/\s+/).filter(Boolean).length} words, about ${Math.max(1, Math.round(activeCta.split(/\s+/).filter(Boolean).length / 2.4))} seconds.`
                  : "Empty, so the video ends on your script."}
            </p>
            {buildContactLine() ? (
              <div className="flex items-center justify-between gap-2 mt-2 px-1">
                <p className="text-xs text-slate-500 font-medium">{buildContactLine()}</p>
                <button
                  onClick={() => copyToClipboard(buildContactLine(), "Contact info")}
                  className="shrink-0"
                  title="Copy contact info"
                >
                  <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-400 italic mt-2 px-1">
                Add your name, phone & address in{" "}
                <a href="/settings" className="text-primary-500 hover:underline">Settings</a>{" "}
                to auto-append contact info here.
              </p>
            )}
            </div>

            {/* The one setting that belongs to the camera path rather than the
                render. It has to be decided here: the overlays are built into
                the composite the moment the camera opens, so a toggle inside
                the recording overlay would come too late to change anything. */}
            {selfRecord && (
              <label className="mb-5 flex cursor-pointer items-start gap-2.5 rounded-xl border border-spark-rule px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={tpUnbranded}
                  onChange={(e) => setTpUnbranded(e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-spark-amber"
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold text-spark-ink">
                    Unbranded cut for the MLS
                  </span>
                  <span className="block text-[11px] leading-[1.45] text-spark-ink-faint">
                    Records without your logo, name bar, licence or contact end card. Photos and
                    music still play. The teleprompter drops your closing ask and contact line too,
                    since a spoken &ldquo;give me a call&rdquo; breaks unbranded rules as surely as
                    a logo does. The script body was written before you ticked this, so read it
                    through. Or regenerate it and it will be written unbranded. Check what your
                    board requires; the rules vary.
                  </span>
                </span>
              </label>
            )}

            {/* The ready check (2026-10-26): every reason this render would be
                refused, each with the button that fixes it, before anything is
                charged. Spark Video stays off until all are green. */}
            {!selfRecord && <ReadyCheck items={readyItems} />}

            {/* Said once, right above the choices it's about — this is the
                last thing read before the button, so it's where "are you
                sure" belongs, not buried in a tooltip or a toast after the
                fact.

                Set large and bold rather than at caption size: both ways of
                firing it spend a credit, and a warning printed smaller than
                the thing it is warning about is one nobody reads. */}
            {!selfRecord && (
            <p className="mb-1 text-[22px] font-semibold leading-[1.3] text-spark-ink-soft">
              {/* Click only, and it says so. The spoken wake word used to work
                  from the mic at the top of this card — six hundred pixels
                  above the sentence promising it, and absent entirely on a
                  pasted script, where the voice rail is not rendered. Rather
                  than move the mic down, the render no longer answers to
                  voice at all: it is the one action here that spends a video
                  and cannot be taken back. */}
              Click <span className="text-spark-ink">Spark Video</span> to generate
              the video once you&rsquo;re 100% ready
              {/* Short and long are separate allowances, charged by which
                  format is selected: create-blog spends one of whichever
                  `isLongForm` resolves to. Naming the wrong kind here, or a
                  count from the other one, would be worse than naming none. */}
              {circleFreeNow && renderMode !== "voice_only" && ". Today's is free"}
              {showVideoCost && !freeRedo && !(circleFreeNow && renderMode !== "voice_only") && (
                <>
                  {". This uses "}
                  <span className="text-spark-ink">
                    1 of your {videosLeft} video
                    {videosLeft === 1 ? "" : "s"}
                  </span>
                </>
              )}
              .
            </p>
            )}

            {/* The other exit, set at the same weight as the sentence above.
                This half of the fork had nothing at all here: the big line was
                gated off and the next thing on screen was Save Draft, so the
                free route arrived at its button with no line telling it what
                the button would do. */}
            {selfRecord && (
            <p className="mb-1 text-[22px] font-semibold leading-[1.3] text-spark-ink-soft">
              Click <span className="text-spark-ink">Set Up The Take</span> to choose how it records,
              then open the camera. It costs nothing, and you can retake it as many times as you like.
            </p>
            )}

            {/* 2a's summary line — restates the four choices just made, so the
                button is not the first place you find out what you picked. */}
            <p className="mb-2 text-[11px] text-spark-ink-faint">
              {/* With the ratio, for the same reason the chips carry it: both
                  short formats are called Shorts, so the label alone cannot
                  say which one is about to be rendered. */}
              {selectedFormat && `${selectedFormat.label} ${selectedFormat.ratio}`}
              {" · "}
              {/* renderMode is not consulted on the camera path — nothing
                  server-side renders it — so printing "voice only" there was
                  the summary confidently describing a render that will never
                  happen. */}
              {selfRecord
                ? "you on camera"
                : cinematicOn ? "Cinematic AI Avatar"
                  : renderMode === "avatar_voice" ? "avatar on screen" : "voice over only"}
              {" · "}
              {selectedMusicId === "none"
                ? "no music"
                : (libraryTrack(selectedMusicId)?.name ?? MUSIC_PRESETS.find((m) => m.id === selectedMusicId)?.label ?? "custom music")}
              {burnCaptions ? " · captions" : ""}
            </p>

            {/* Spark Video itself now lives in the fixed footer, so the primary
                action stays reachable without scrolling this long card. These
                two are the alternatives to it, and stay here with the settings
                they relate to. */}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                onClick={handleSaveDraft}
                loading={savingDraft}
                variant="outline"
                size="sm"
                className="flex-none gap-1.5"
              >
                <Save size={14} /> Save Draft
              </Button>
            </div>
            {/* Not on the camera route, where nothing is generated and the
                footer says "Free". */}
            {!selfRecord && (
              <p className="text-xs text-slate-400 text-center mt-2">
                AI video generation takes {eta.range}.{eta.why ? ` ${eta.why}` : ""} You&apos;ll
                see it in My Sparks when ready. You can close this page.
              </p>
            )}
          </Card>

          </>)}

          {/* ── Step 4 · Generating ── */}
          {editorStep === 4 && queued && !renderedVideoId && (
            <WaitingInLine
              projectId={project.id}
              queueId={queued.id}
              position={queued.position}
              onStarted={startedFromLine}
              onGone={leftTheLine}
            />
          )}
          {editorStep === 4 && !(queued && !renderedVideoId) && (() => {
            const shape = selectedVideoType === "reel_9x16" ? "9:16 (vertical)"
              : selectedVideoType === "short_1x1" ? "1:1 (square)"
                : "16:9 (horizontal)";
            const market = [project.location_city, project.location_state].filter(Boolean).join(", ");
            return (
              // In the middle of the screen, not just under the header (2026-12-13, the owner's ask).
              <div className="flex min-h-[calc(100vh-15rem)] items-center"><div className="w-full">
              <RenderPipeline
                queueLabel={[
                  selectedVideoType === "youtube_long" ? "Longform" : "Shorts",
                  shape,
                  market || null,
                ].filter(Boolean).join(" · ")}
                title={editedTitle || project.title}
                stages={[
                  { title: "Spoke", sub: "Your brief, captured" },
                  { title: "Sparked", sub: "Script and hooks written" },
                  { title: "Generating", sub: `Building ${shape}` },
                ]}
                // The first two genuinely finished before this screen existed.
                activeIndex={2}
                renderJobId={renderJobId}
                // A Voice only video built as scenes has no job to poll; the
                // page learns the outcome from the request it is waiting on.
                outcome={scenesBuild && renderComplete ? "completed" : null}
                // Fires once per mount, guarded inside RenderPipeline.
                onSettled={(s) => {
                  setRenderFailed(s === "failed");
                  setRenderComplete(s === "completed");
                  // Said out loud as well as shown, because the wait is long
                  // enough that nobody is watching the screen when it lands.
                  if (s === "completed") toast.success("Your video is ready.");
                }}
                // Usability sweep #9 (2026-10-26): how long, and that an email follows.
                note={`About ${eta.range}. We'll email you when it's ready. You can close this page.`}
              />
              </div></div>
            );
          })()}

          {/* ── Step 5 · Publishing assets ──
              Written at the same time as the script, but they are what you
              need when you go to post rather than when you are setting the
              video up, so they get their own step at the end rather than
              sitting under the script waiting to be scrolled past. */}
          {editorStep === 5 && (<>
          {/* The step had no heading of its own — it opened straight onto a
              collapsed card called "Title, Description & Hashtags", which is
              one item in the kit standing in for all of it. Naming the step
              is what makes the rest of it worth expanding. */}
          <div className="mb-1">
            {/* Send to Website (2026-10-31, the owner's approved mockup): Halo
                by text, or copy for any other site. */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14.5px] font-bold tracking-[-0.01em] text-spark-ink">Your Share Kit</h2>
              {/* With an article they sit in its button row instead (2026-11-05). */}
              {!(script.blog_intro || script.blog_body) && (
                <div className="flex flex-wrap items-center gap-2">
                  <BlogSocialButton projectId={project.id} />
                  <SendToWebsiteButton projectId={project.id} openWhen={searchParams.get("web") === "1" && renderComplete} />
                </div>
              )}
            </div>
            {/* Does not claim a video when there isn't one. Arriving here on
                the blog route, "written with your video" names something that
                was never made. */}
            <p className="mt-0.5 text-[11.5px] leading-[1.45] text-spark-ink-muted">
              {renderedVideoId || renderComplete
                ? <>Written with your video: the title, description and hashtags Publish fills in for
                    you{(script.blog_intro || script.blog_body) ? ", plus a blog article for your site" : ""}. Edit
                    anything here before you post.</>
                : <>The article is below, ready to paste into your site, with the title, description and
                    hashtags to go with it.</>}
            </p>
            {/* The way to a video, and its length, now live in one Video menu
                on the article card. Here they were a button, a sentence and
                two more buttons further down: five mentions of a video on the
                one route where nobody asked for one. */}
          </div>
          {/* The thumbnail, and the one editor for it (2026-10-26). */}
          {(renderedVideoId || renderComplete) && project && (
            <div className="flex items-center gap-3 rounded-xl border border-spark-rule bg-white p-3">
              {project.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={project.thumbnail_url} alt="Thumbnail" className="h-[63px] w-[112px] shrink-0 rounded-lg object-cover" />
              ) : (
                <div className="h-[63px] w-[112px] shrink-0 rounded-lg bg-slate-100" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-bold text-spark-ink">Thumbnail</p>
                <p className="text-[11.5px] text-spark-ink-muted">Goes up with the video when you publish.</p>
              </div>
              <ThumbnailEditButton
                projectId={project.id}
                seo={(project.seo_data as unknown as Record<string, unknown> | null) ?? null}
                city={project.location_city}
                state={project.location_state}
                onDone={(url) => setProject((p) => (p ? { ...p, thumbnail_url: url } : p))}
              />
            </div>
          )}
          {/* The Agent Intro's bios (2026-10-23, the owner's approved mockup). */}
          {(() => {
            const bios = script as unknown as { agent_bio_short?: string; agent_bio_long?: string };
            if (!bios.agent_bio_short && !bios.agent_bio_long) return null;
            return (
              <div className="rounded-xl border border-spark-rule bg-white p-4">
                <p className="mb-2 text-[13.5px] font-bold text-spark-ink">Your bio</p>
                {bios.agent_bio_short && (
                  <div className="mb-3">
                    <p className="text-[11.5px] font-semibold text-spark-ink-muted">Short · Google Business, Instagram</p>
                    <p className="mt-1 text-[13.5px] leading-[1.55] text-spark-ink">{bios.agent_bio_short}</p>
                    <button type="button" onClick={() => copyToClipboard(bios.agent_bio_short ?? "", "Short bio")}
                      className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink hover:border-spark-amber hover:text-spark-amber">
                      <Copy size={12} /> Copy short
                    </button>
                  </div>
                )}
                {bios.agent_bio_long && (
                  <div>
                    <p className="text-[11.5px] font-semibold text-spark-ink-muted">Long · your website&apos;s About page</p>
                    <p className="mt-1 whitespace-pre-line text-[13.5px] leading-[1.55] text-spark-ink">{bios.agent_bio_long}</p>
                    <button type="button" onClick={() => copyToClipboard(bios.agent_bio_long ?? "", "Long bio")}
                      className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink hover:border-spark-amber hover:text-spark-amber">
                      <Copy size={12} /> Copy long
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
          {/* The two cards are built first and placed after, because their
              order depends on what this project is. After a render the title,
              description and hashtags are what Publish needs, so they lead. On
              the blog route the article is the thing that was asked for, and
              it was sitting a full card below the fold. */}
          {(() => {
          const articleFirst = !renderedVideoId && !renderComplete;
          // Social Content Pack
          // Shown even before any copy exists (2026-10-25): an uploaded clip
          // has its words only once transcribed, so this is where they are
          // turned into the posts and the blog.
          const seoCard = !seo ? (
            <Card padding="sm">
              <div className="flex flex-wrap items-center justify-between gap-3 px-2 py-1">
                <div>
                  <h3 className="font-semibold text-sm text-brand-text">Social posts, title &amp; description</h3>
                  <p className="text-[11.5px] text-spark-ink-muted">Written from what is said in this video: LinkedIn, Facebook, Instagram, YouTube and the blog.</p>
                </div>
                <Button size="sm" loading={shareKitWriting} onClick={() => void writeShareKit()}>
                  Write them
                </Button>
              </div>
            </Card>
          ) : (
            <Card padding="sm">
              <button
                onClick={() => toggle("seo")}
                className="flex items-center justify-between w-full px-2 py-1 mb-2"
              >
                <div className="flex items-center gap-2">
                  <Search size={16} className="text-secondary-500" />
                  <h3 className="font-semibold text-sm text-brand-text">Title, Description &amp; Hashtags</h3>
                  <span className="text-[10px] font-semibold bg-secondary-100 text-secondary-600 px-1.5 py-0.5 rounded-full">AI-generated</span>
                </div>
                {expandedSections.seo ? <ChevronUp size={16} className="text-slate-400" /> : <ChevronDown size={16} className="text-slate-400" />}
              </button>
              {expandedSections.seo && (
                <div className="flex flex-col gap-3 px-2">
                  {/* Title + description are editable — saved when you generate or save a draft */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      {/* "Video" only once there is one. On the blog route these are
                          the article's title and description, and nothing was made. */}
                      <p className="text-xs font-medium text-slate-500">{articleFirst ? "Title" : "Video Title"} <span className="font-normal text-slate-400">(editable)</span></p>
                      <div className="flex items-center gap-0.5">
                        {/* Publish was the last step with no mic. These two
                            fields are the only editable things on it, and
                            they are the ones that get retyped most — a title
                            reworded for the platform it is going to.

                            A title is one line, so speaking it replaces it.
                            The description is a paragraph you add to, so it
                            appends. Neither posts anything: publishing stays
                            a click, for the same reason rendering does. */}
                        <FieldMic
                          title="Say the title. Replaces what's there"
                          onTranscript={(t) => setEditedTitle(t.replace(/[.]\s*$/, "").trim())}
                        />
                        <button onClick={() => copyToClipboard(editedTitle, "Title")} title="Copy title">
                          <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                        </button>
                      </div>
                    </div>
                    {/* Saved on blur as well as on Done. This card is step 5
                        only, which is past every other thing that writes these
                        fields — so without a save of its own, leaving the page
                        by any route other than the Done button discards the
                        edit. saveContentEdits no-ops when nothing changed. */}
                    <input
                      type="text"
                      value={editedTitle}
                      onChange={(e) => setEditedTitle(e.target.value)}
                      onBlur={() => { if (project) void saveContentEdits(project); }}
                      placeholder="Video title"
                      className="w-full text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs font-medium text-slate-500">{articleFirst ? "Description" : "Video Description"} <span className="font-normal text-slate-400">(editable)</span></p>
                      <div className="flex items-center gap-0.5">
                        <FieldMic
                          title="Dictate. Adds to the end of the description"
                          // Sentences, not a field value — a pause to think
                          // should not end the turn here.
                          silenceMs={PROSE_SILENCE_MS}
                          onInterim={setDescInterim}
                          onTranscript={(t) =>
                            setEditedDescription((prev) => (prev.trim() ? `${prev.trimEnd()} ${t}` : t))
                          }
                        />
                        <button onClick={() => copyToClipboard(editedDescription, "Description")} title="Copy description">
                          <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                        </button>
                      </div>
                    </div>
                    <textarea
                      value={editedDescription}
                      onChange={(e) => setEditedDescription(e.target.value)}
                      onBlur={() => { if (project) void saveContentEdits(project); }}
                      rows={4}
                      placeholder="Video description"
                      className="w-full text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                    />
                    {/* Under the field, not inside it: dictation APPENDS here,
                        so writing the live text into the value and replacing
                        it afterwards would put what you are still saying into
                        the description if a session ended oddly. */}
                    {descInterim && (
                      <p className="mt-1 text-[12px] italic leading-snug text-slate-400">
                        {descInterim}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400 mt-1">Saved as you go. These are what Publish fills in for you.</p>
                  </div>
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500 pt-1">Social posts</p>
                  {[
                    ...(seo.linkedin_post ? [{ label: "LinkedIn Post", value: seo.linkedin_post }] : []),
                    ...(seo.facebook_post ? [{ label: "Facebook Post", value: seo.facebook_post }] : []),
                    { label: "Instagram Caption", value: seo.instagram_caption },
                    // Superseded by the Email card wherever there is an
                    // article to write it from; kept for the projects without one.
                    ...(seo.email_blurb && !(script.blog_intro || script.blog_body) ? [{ label: "Email Newsletter Blurb", value: seo.email_blurb }] : []),
                  ].filter(({ value }) => !!value?.trim()).map(({ label, value }) => (
                    <div key={label}>
                      <p className="text-xs font-medium text-slate-500 mb-1">{label}</p>
                      <div className="bg-slate-50 rounded-lg px-3 py-2 text-sm text-slate-700 flex items-start justify-between gap-2">
                        <span className="flex-1 leading-relaxed whitespace-pre-wrap">{value}</span>
                        <button onClick={() => copyToClipboard(value, label)} className="shrink-0 mt-0.5">
                          <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {(!seo.linkedin_post || !seo.facebook_post || !seo.instagram_caption) ? (
                    <Button size="sm" variant="outline" loading={shareKitWriting} onClick={() => void writeShareKit()} className="self-start">
                      Write the missing social posts
                    </Button>
                  ) : !seo.hashtags?.length && !textToTags(editedTags).length && (
                    // A pasted script never had any (2026-11-29).
                    <Button size="sm" variant="outline" loading={shareKitWriting} onClick={() => void writeShareKit()} className="self-start">
                      Write the hashtags
                    </Button>
                  )}
                  {/* Editable, follows the title until typed in (2026-11-29). */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs font-medium text-slate-500">URL Slug</p>
                      <button onClick={() => copyToClipboard(slugOf(editedSlug) || slugOf(editedTitle), "URL Slug")} title="Copy slug">
                        <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={editedSlug || slugOf(editedTitle)}
                      onChange={(e) => setEditedSlug(e.target.value.toLowerCase().replace(/&/g, "-and-").replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 81))}
                      onBlur={() => {
                        setEditedSlug((s) => (slugOf(s) === slugOf(editedTitle) ? "" : slugOf(s)));
                        if (project) void saveContentEdits(project);
                      }}
                      className="w-full text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                    />
                  </div>
                  {/* Editable, saved as you go (2026-10-20, the owner's ask). */}
                  <div>
                    <p className="text-xs font-medium text-slate-500 mb-1">Meta Description</p>
                    <textarea
                      value={editedMeta}
                      onChange={(e) => setEditedMeta(e.target.value)}
                      onBlur={() => { if (project) void saveContentEdits(project); }}
                      rows={3}
                      className="w-full text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                    />
                    <p className={`text-[11px] mt-0.5 ${editedMeta.trim().length > 160 ? "text-spark-amber font-medium" : "text-slate-400"}`}>
                      {editedMeta.trim().length} / 160
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="text-xs font-medium text-slate-500">Hashtags</p>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(tagsToText(textToTags(editedTags)), "Hashtags")}
                        className="flex items-center gap-1 text-[11px] font-medium text-primary-600 hover:text-primary-700"
                      >
                        <Copy size={11} /> Copy all
                      </button>
                    </div>
                    <textarea
                      value={editedTags}
                      onChange={(e) => setEditedTags(e.target.value)}
                      onBlur={() => {
                        setEditedTags((v) => tagsToText(textToTags(v)));
                        if (project) void saveContentEdits(project);
                      }}
                      rows={2}
                      className="w-full text-sm text-primary-700 bg-slate-50 rounded-lg px-3 py-2 resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                    />
                  </div>
                  {/* This card's own Save (2026-10-20). The boxes save as you
                      go already; this is the clear moment that says so. */}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!project) return;
                        setEditedTags((v) => tagsToText(textToTags(v)));
                        await saveContentEdits(project);
                        setSavedFlash(true);
                        setTimeout(() => setSavedFlash(false), 1800);
                      }}
                      className="flex items-center gap-1.5 rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                    >
                      {savedFlash ? <><Check size={12} /> Saved</> : <><Save size={12} /> Save</>}
                    </button>
                  </div>
                  <Link
                    href={`/tools?tab=description&project=${project.id}`}
                    className="flex items-center gap-1.5 text-xs font-semibold text-primary-600 hover:text-primary-700 pt-2 border-t border-slate-100"
                  >
                    <Wand2 size={12} /> Improve With AI Tools: Regenerate Title, Description &amp; Tags →
                  </Link>
                </div>
              )}
            </Card>
          );

          // Blog content
          // Always on screen now, written or not.
          // It used to render only where a blog already existed, so the three
          // routes that never wrote one — a camera recording, a pasted
          // script, a photo reel — showed no card, no button and nothing
          // saying a blog was even possible. The feature was invisible on
          // exactly the routes where the agent has the most to say and the
          // least of it written down.
          // The blog post as an email: written on request from the article,
          // copied into whatever the agent already sends email with. Only
          // where there is an article, because that is what it summarises.
          //
          // A panel under the blog card's button row, opened by its Email
          // button, not a card of its own. As a card it sat below the article,
          // which opens expanded, so it was off screen under a long post and
          // only found by collapsing the article first.
          const hasArticle = !!(script.blog_intro || script.blog_body);
          const emailNow = emailParts();
          const emailUrlValue = emailUrlDraft ?? seo?.email_blog_url ?? "";
          const emailSubjectAt = emailNow ? Math.min(emailSubjectIdx, emailNow.email.subjects.length - 1) : 0;
          const emailBtn = "flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber hover:text-spark-amber disabled:opacity-50";
          const emailPanel = hasArticle && emailOpen && (
            <div id="share-kit-email" className="mx-2 mb-3 scroll-mt-24 rounded-xl border border-spark-rule bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Mail size={16} className="text-spark-amber" />
                  <h4 className="font-semibold text-sm text-brand-text">Email version</h4>
                </div>
                {emailNow && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={emailBtn} onClick={() => { navigator.clipboard.writeText(emailNow.html); toast.success("Email HTML copied. Paste it into your email tool's HTML or code view."); }}>
                      <Copy size={12} /> Copy as HTML
                    </button>
                    <button type="button" className={emailBtn} onClick={() => copyToClipboard(emailNow.text, "Email")}>
                      <Copy size={12} /> Copy as text
                    </button>
                    <button type="button" className={emailBtn} onClick={sendEmailTest} disabled={emailSending}>
                      {emailSending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send me a test
                    </button>
                    <button type="button" onClick={() => setEmailOpen(false)} aria-label="Close the email" className="rounded-lg p-1 text-slate-400 hover:text-spark-amber">
                      <X size={16} />
                    </button>
                  </div>
                )}
                {!emailNow && (
                  <button type="button" onClick={() => setEmailOpen(false)} aria-label="Close the email" className="rounded-lg p-1 text-slate-400 hover:text-spark-amber">
                    <X size={16} />
                  </button>
                )}
              </div>
              <div>
                {!emailNow ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-slate-600">
                      <b className="text-spark-ink">1 · Write the email.</b> Then add the post&apos;s link, pick people and send.
                    </p>
                    <button type="button" onClick={writeEmail} disabled={emailWriting}
                      className="flex items-center gap-1.5 px-4 py-2 spark-cta-gradient text-white rounded-lg text-xs font-semibold disabled:opacity-50">
                      {emailWriting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                      {emailWriting ? "Writing…" : "Write the email"}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                  {/* Numbered steps (2026-10-24, after Daniel Okiro's first
                      try found the order silent): 1 Write, 2 Link, 3 People,
                      4 Send. The link comes before the people because Send
                      needs it; BoldTrailSend labels its own 3 and 4. */}
                    <p className="text-xs font-semibold text-green-700">1 · Written ✓</p>
                    <div>
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-spark-ink">2 · Link to the full post on your website</p>
                        <button type="button" onClick={() => setLinkHelpOpen((o) => !o)} className="text-[11.5px] font-semibold text-spark-amber hover:underline">
                          Where do I find this?
                        </button>
                      </div>
                      {/* The address can't be fetched for the agent: BoldTrail's
                          API has no blog, so the post goes up by hand and its
                          live address comes back here (2026-10-24, after Daniel
                          Okiro's first email stopped at this box). */}
                      {linkHelpOpen && (
                        <ol className="mb-2 list-decimal space-y-0.5 rounded-lg bg-spark-amber-tint py-2 pl-7 pr-3 text-[12px] text-spark-ink-soft">
                          <li>Press <strong>Copy as HTML</strong> on the article above.</li>
                          {btConnected ? (
                            <li>In BoldTrail: <strong>WebIDX → Blog → Add Post</strong>, press <strong>&lt;&gt;</strong>, paste, add the Headline as the title, then <strong>Publish</strong>.</li>
                          ) : (
                            <li>Add a new blog post on your website, paste it in the code or HTML view, and publish it.</li>
                          )}
                          <li>Open the published post on your website.</li>
                          <li>Copy the address from your browser&apos;s address bar and paste it below.</li>
                        </ol>
                      )}
                      <input
                        type="url"
                        value={emailUrlValue}
                        onChange={(e) => setEmailUrlDraft(e.target.value)}
                        onBlur={saveEmailUrl}
                        placeholder={`https://yoursite.com/blog/${seo?.slug || "this-post"}`}
                        className="w-full text-sm text-slate-700 bg-slate-50 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500 border border-slate-100"
                      />
                      {!/^https?:\/\//i.test(emailNow.blogUrl) && (
                        <p className="text-[11px] text-amber-700 mt-1">
                          Post the article on your site first, then paste its link here. Until then the email has no button.
                        </p>
                      )}
                    </div>
                    <BoldTrailSend
                      numbered
                      subject={emailNow.subject}
                      blockedReason={/^https?:\/\/\S+\.\S+/i.test(emailNow.blogUrl) ? null : "Step 2 first: paste the post's web address above, so Read more has somewhere to go."}
                      onSend={(contacts) => postBoldTrailEmail({ kind: "blog", projectId: project!.id, subjectIdx: emailSubjectAt, contacts })}
                    />
                    <div>
                      <p className="text-xs font-medium text-slate-500 mb-1">Subject line: pick one</p>
                      <div className="space-y-1.5">
                        {emailNow.email.subjects.map((subj, i) => (
                          <label key={i} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${i === emailSubjectAt ? "border-spark-amber bg-spark-amber-tint" : "border-slate-100 bg-slate-50"}`}>
                            <input type="radio" name="email-subject" checked={i === emailSubjectAt} onChange={() => setEmailSubjectIdx(i)} className="mt-1" />
                            <span className="flex-1 text-slate-700">{subj}</span>
                            <button type="button" onClick={(e) => { e.preventDefault(); copyToClipboard(subj, "Subject line"); }} className="shrink-0 mt-0.5">
                              <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                            </button>
                          </label>
                        ))}
                      </div>
                    </div>
                    {emailNow.email.preview && (
                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-1">Preview text (the line after the subject in the inbox)</p>
                        <div className="bg-slate-50 rounded-lg px-3 py-2 text-sm text-slate-700 flex items-start justify-between gap-2">
                          <span className="flex-1">{emailNow.email.preview}</span>
                          <button type="button" onClick={() => copyToClipboard(emailNow.email.preview, "Preview text")} className="shrink-0 mt-0.5">
                            <Copy size={12} className="text-slate-400 hover:text-slate-600" />
                          </button>
                        </div>
                      </div>
                    )}
                    <div>
                      <p className="text-xs font-medium text-slate-500 mb-1">Preview</p>
                      {/* The real HTML, sandboxed: what the reader gets, not a
                          re-drawing of it that could drift. */}
                      <iframe
                        title="Email preview"
                        srcDoc={emailNow.html}
                        sandbox=""
                        className="w-full h-[520px] rounded-lg border border-slate-200 bg-slate-100"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-400 max-w-md">
                        Paste it into Mailchimp, Constant Contact, your CRM or Gmail. Your email tool adds the unsubscribe
                        link and your mailing address, which the law requires on every marketing email.
                      </p>
                      <button type="button" onClick={writeEmail} disabled={emailWriting} className={emailBtn}>
                        {emailWriting ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Rewrite
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );

          const blogCard = (
            <Card padding="sm">
              {/* A div, not a button. The copy actions moved up into this row
                  and a button cannot contain buttons — so the chevron became
                  its own control and the whole header stopped being one big
                  target. The heading is a size up: on the blog route this card
                  is the deliverable, and it was set in the same 14px as the
                  section it is nested beside. */}
              <div className="flex flex-wrap items-center justify-between gap-2 w-full px-2 py-1 mb-2">
                <div className="flex items-center gap-2">
                  <FileText size={17} className="text-spark-amber" />
                  <h3 className="font-bold text-[17px] leading-tight text-brand-text">Blog article</h3>
                  {/* Earned now. The badge used to sit on an article written by
                      a prompt that said nothing about answer engines — the
                      AEO/GEO work was real but it was in the YouTube title and
                      description, one card up. Both the shared writer and the
                      market prompt now ask for question-shaped H2 headings
                      answered in their first sentence, which is the thing the
                      badge was claiming all along. */}
                  <Badge variant="default" className="text-xs">AEO/GEO/SEO</Badge>
                  {/* What the badge means, in the owner's words for it: the
                      article's closing questions are AI answer blocks. */}
                  <button type="button" onClick={() => setAiInfoHidden((h) => !h)} aria-label="What are AI answer blocks?">
                    <Badge variant="success" className="text-xs">Includes 6 AI answer blocks</Badge>
                  </button>
                </div>

                {/* The actions, in the header rather than buried inside the
                    disclosure. They are the entire reason the card exists —
                    Copy as HTML is how the article gets to your site — and
                    they were only reachable after expanding it. */}
                <div
                  className="flex flex-wrap items-center gap-2"
                  onClickCapture={(e) => { if ((e.target as HTMLElement).closest("button")) setAiInfoHidden(true); }}
                >
                  {(script.blog_intro || script.blog_body) && (articleDraft ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void saveArticle()}
                        disabled={articleSaving}
                        className="flex items-center gap-1.5 rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                      >
                        {articleSaving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setArticleDraft(null)}
                        disabled={articleSaving}
                        className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={startArticleEdit}
                      className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber hover:text-spark-amber"
                    >
                      <Pencil size={12} /> Edit
                    </button>
                  ))}
                  {(script.blog_intro || script.blog_body) && (
                    <>
                      {/* The article read aloud (2026-10-21). */}
                      <ListenButton
                        text={[script.blog_intro, script.blog_body, script.blog_conclusion].filter(Boolean).join("\n\n")}
                        label="Listen to the article"
                      />
                      <button
                        type="button"
                        onClick={copyBlogHtml}
                        className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber hover:text-spark-amber"
                      >
                        <Copy size={12} /> Copy as HTML
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          copyToClipboard(
                            [script.blog_headline || "", script.blog_intro, script.blog_body, script.blog_conclusion]
                              .filter(Boolean)
                              .map(blogPlainText)
                              .join("\n\n"),
                            "Blog post",
                          )
                        }
                        className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber hover:text-spark-amber"
                      >
                        <Copy size={12} /> Copy as text
                      </button>
                      {/* Admins only: put this article on sparkreels.ai/blog (2026-10-22). */}
                      {allowance?.isRealAdmin && (
                        <PublishToBlog
                          projectId={project.id}
                          headline={(() => {
                            // The same headline the Share Kit's Headline box shows (2026-11-10).
                            const h = articleHeadline(script as { blog_headline?: string; title?: string }, project.seo_data as { youtube_title?: string; meta_title?: string } | null, project.title);
                            return h === "Untitled post" ? "" : h;
                          })()}
                          defaultAuthor={contactInfo?.full_name}
                        />
                      )}
                      {/* In the row with the other actions rather than on a line of
                          its own under them. */}
                      <Link
                        href={`/tools?tab=image&project=${project.id}&template=blog_header`}
                        className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber hover:text-spark-amber"
                      >
                        <ImageIcon size={12} /> {script.blog_header_url ? "Change header image" : "Header image"}
                      </Link>
                      {/* Two things made from that picture, so they are only
                          offered once there is one: the picture moving, for
                          the top of the post, and a short vertical clip to
                          send people to it. */}
                      {script.blog_header_url && (["header", "teaser"] as const).map((kind) => {
                        const has = kind === "header" ? !!script.blog_header_video_url : !!script.blog_teaser_url;
                        const name = kind === "header" ? "Moving header" : "Social teaser";
                        return (
                          <button
                            key={kind}
                            type="button"
                            onClick={() => makeBlogMotion(kind)}
                            disabled={!!motionBusy}
                            title={kind === "header"
                              ? "The header picture as a short silent loop, for the top of the post"
                              : "A short vertical clip with the headline, to post with a link to the article"}
                            className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-rule-dim disabled:opacity-60"
                          >
                            {motionBusy === kind ? <Loader2 size={12} className="animate-spin" /> : <Film size={12} />}
                            {motionBusy === kind ? "Making, about a minute…" : has ? `Remake ${name.toLowerCase()}` : name}
                          </button>
                        );
                      })}
                      {/* Every way from the article to a video, in one menu.
                          The short script already exists (written with the
                          article), so each option carries its own length, and
                          what it costs: the avatar render uses a video from the
                          plan, reading it yourself does not. */}
                      {(() => {
                        const articleText = [script.blog_intro, script.blog_body, script.blog_conclusion]
                          .filter(Boolean)
                          .map(blogPlainText)
                          .join("\n\n");
                        const articleWords = articleText.split(/\s+/).filter(Boolean).length;
                        // Everything that gets spoken, for the length shown.
                        const scriptWords = [editedScript, activeCta].join(" ").trim().split(/\s+/).filter(Boolean).length;
                        /**
                         * Whether there is a SCRIPT, which is a different
                         * question. Every project carries a closing CTA whether
                         * or not anything has been written, so the combined
                         * count is ~126 words on an imported article with an
                         * empty script — enough to look written, enough to make
                         * "write one first" never fire, and enough to offer
                         * reading a 0.8-minute script that is only the sign-off.
                         */
                        const hasScript = editedScript.trim().length > 0;
                        // Hidden only while one is being made (2026-12-12, the
                        // owner's report): it used to vanish for good once a
                        // video existed. Spark It asks before making another.
                        const videoBeingMade = videoGenerating || (!!draftVideo && !draftVideo.ready);
                        const canMakeVideo = !videoBeingMade;
                        const madeBefore = !!renderedVideoId || renderComplete || !!draftVideo?.ready;
                        const row = "flex w-full flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left transition-colors hover:bg-spark-amber-tint";
                        return (
                          <div ref={videoMenuRef} className="relative">
                            <button
                              type="button"
                              onClick={() => setVideoMenuOpen((o) => !o)}
                              aria-haspopup="menu"
                              aria-expanded={videoMenuOpen}
                              className="flex items-center gap-2 rounded-lg border border-spark-amber bg-spark-amber px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#A3660F]"
                            >
                              <Video size={16} /> Video
                              <ChevronDown size={14} className={`transition-transform ${videoMenuOpen ? "rotate-180" : ""}`} />
                            </button>
                            {videoMenuOpen && (
                              <div role="menu" className="absolute left-0 sm:left-auto sm:right-0 top-full z-20 mt-1 w-64 max-w-[80vw] rounded-xl border border-spark-rule bg-white p-1 shadow-lg">
                                {draftVideo && !renderedVideoId && (
                                  <Link href="/videos" role="menuitem" className={row} onClick={() => setVideoMenuOpen(false)}>
                                    <span className="text-xs font-semibold text-spark-ink">{draftVideo.ready ? "Your video is made" : "Your video is being made"}</span>
                                    <span className="text-[11px] text-spark-ink-faint">Open it in My Sparks</span>
                                  </Link>
                                )}
                                {canMakeVideo && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className={row}
                                    onClick={() => {
                                      setVideoMenuOpen(false);
                                      setEditorStep(skipScriptStep ? 3 : 2);
                                      window.scrollTo({ top: 0, behavior: "smooth" });
                                      // An imported article has no script, so
                                      // this used to land on an empty box with
                                      // only an 8-minute button under it —
                                      // after asking for a SHORT video. Asking
                                      // for one now writes one.
                                      if (!hasScript && articleWords > 0) {
                                        writeScriptFromArticle("rendered_short");
                                      }
                                    }}
                                  >
                                    <span className="text-xs font-semibold text-spark-ink">{madeBefore ? "Make another video" : "Make it a short video"}</span>
                                    <span className="text-[11px] text-spark-ink-faint">
                                      {hasScript
                                        ? `Avatar or cloned voice · about ${mins(scriptWords)} min · Uses 1 video`
                                        : articleWords > 0
                                          ? "Writes a 2-minute script from the article first · Uses 1 video"
                                          : "Avatar or cloned voice · Uses 1 video"}
                                    </span>
                                  </button>
                                )}
                                {/* Only where there is a script to read. With
                                    an empty one this offered a 0.8-minute
                                    teleprompter session that was the closing
                                    call to action and nothing else. */}
                                {hasScript && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className={row}
                                    onClick={() => { setVideoMenuOpen(false); handleRecordOnCamera(); }}
                                  >
                                    <span className="text-xs font-semibold text-spark-ink">Read the script on camera</span>
                                    <span className="text-[11px] text-spark-ink-faint">About {mins(scriptWords)} min · Free</span>
                                  </button>
                                )}
                                {/* The same one press, for an article that has
                                    no script yet.
                                    Without it the only route to the camera ran
                                    through the avatar setup — two screens about
                                    who appears on screen and which look to use,
                                    neither of which happens when you record it
                                    yourself. Writes the script, waits for it,
                                    and hands it straight over. */}
                                {!hasScript && articleWords > 0 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className={row}
                                    disabled={articleScriptWriting}
                                    onClick={async () => {
                                      setVideoMenuOpen(false);
                                      const script = await writeScriptFromArticle("rendered_short");
                                      // Passed rather than read back from
                                      // state: this navigates away before the
                                      // render that would publish it.
                                      if (script) {
                                        handleRecordOnCamera(
                                          [joinHookAndScript(selectedHook, script), activeCta]
                                            .filter(Boolean).join("\n\n").trim(),
                                        );
                                      }
                                    }}
                                  >
                                    <span className="text-xs font-semibold text-spark-ink">
                                      {articleScriptWriting ? "Writing the script…" : "Record it on camera"}
                                    </span>
                                    <span className="text-[11px] text-spark-ink-faint">
                                      Writes a 2-minute script from the article, then opens the camera · Free
                                    </span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={row}
                                  onClick={() => { setVideoMenuOpen(false); handleRecordOnCamera(articleText); }}
                                >
                                  <span className="text-xs font-semibold text-spark-ink">Read the whole article on camera</span>
                                  <span className="text-[11px] text-spark-ink-faint">
                                    {articleWords.toLocaleString()} words · about {mins(articleWords)} min · Free
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => {
                          // The panel opens under the Headline box, often off
                          // screen, so bring it into view (2026-10-24).
                          if (!emailOpen) setTimeout(() => document.getElementById("share-kit-email")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
                          setEmailOpen((o) => !o);
                        }}
                        aria-expanded={emailOpen}
                        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          emailOpen
                            ? "border-spark-amber bg-spark-amber-tint text-spark-amber"
                            : "border-spark-rule bg-white text-spark-ink hover:border-spark-amber hover:text-spark-amber"
                        }`}
                      >
                        <Mail size={12} /> Email
                      </button>
                      {/* With the article's other options (2026-11-05, the
                          owner's ask), not up by the Share Kit heading. */}
                      <BlogSocialButton projectId={project.id} />
                      <SendToWebsiteButton projectId={project.id} openWhen={searchParams.get("web") === "1" && renderComplete} />
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => toggle("blog")}
                    aria-expanded={!!expandedSections.blog}
                    aria-label={expandedSections.blog ? "Hide the article" : "Show the article"}
                    className="rounded-lg p-1 text-slate-400 transition-colors hover:text-spark-amber"
                  >
                    {expandedSections.blog ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                  </button>
                </div>
              </div>
              {/* Where Copy as HTML goes on a BoldTrail site, for agents who
                  connected it (the owner's steps, 2026-10-15). */}
              {btConnected && (script.blog_intro || script.blog_body) && (
                <p className="-mt-1 mb-2 px-2 text-[12px] text-slate-500">
                  On BoldTrail? Paste it in <strong>Blog → Add Post → &lt;&gt;</strong>.
                </p>
              )}
              {/* What the badge above means, in plain words, at the owner's
                  ask (2026-10-14). Only once there is an article to point at. */}
              {(script.blog_intro || script.blog_body) && !aiInfoHidden && (
                <div className="mx-2 mb-3 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5">
                  <p className="text-[13px] font-semibold text-green-900">What are AI answer blocks?</p>
                  <p className="mt-0.5 text-[13px] leading-[1.45] text-green-900">
                    The six questions at the end of this article are ones people in your area ask
                    ChatGPT and Google about this topic, each answered in its first sentence. When
                    someone asks an AI one of them, it looks for a page that answers it plainly and
                    quotes it, with a link. Put this article on your website with{" "}
                    <strong>Copy as HTML</strong>, and that page can be yours.
                  </p>
                </div>
              )}
              {/* The post's headline, editable (2026-10-15, the owner's ask). The
                  email, the newsletter and the header image all use it. */}
              {(script.blog_intro || script.blog_body) && (
                <div className="px-2 mb-3">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-500">Headline</span>
                    <input
                      type="text"
                      maxLength={160}
                      value={headlineDraft ?? (() => {
                        const h = articleHeadline(script as { blog_headline?: string; title?: string }, seo as { youtube_title?: string; meta_title?: string } | null, project.title);
                        return h === "Untitled post" ? "" : h;
                      })()}
                      onChange={(e) => setHeadlineDraft(e.target.value)}
                      onBlur={() => void saveHeadline()}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      placeholder="Your post's headline"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-[16px] font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500 sm:text-[15px]"
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-slate-400">Used in your email, newsletter and header image.</p>
                </div>
              )}
              {emailPanel}
              {/* The header image itself, once there is one. The link to make or
                  change it is a pill in the action row above. */}
              {expandedSections.blog && (script.blog_intro || script.blog_body) && script.blog_header_url && (
                <div className="px-2 mb-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={script.blog_header_url} alt={script.blog_headline || "Blog header"} className="w-full rounded-xl border border-slate-200" />
                  <p className="mt-1 text-[11px] text-slate-400">Copy as HTML puts it above the headline.</p>
                </div>
              )}
              {/* What was made from it. The header plays the way it will on
                  the post, silent and looping; the teaser has its sound and
                  its controls, because it is the one you watch before posting. */}
              {expandedSections.blog && (script.blog_intro || script.blog_body) && (script.blog_header_video_url || script.blog_teaser_url) && (
                <div className="px-2 mb-3 grid gap-3 sm:grid-cols-2">
                  {script.blog_header_video_url && (
                    <div>
                      <video src={script.blog_header_video_url} autoPlay muted loop playsInline className="w-full rounded-xl border border-slate-200" />
                      <p className="mt-1 text-[11px] leading-[1.45] text-slate-500">
                        <strong className="font-semibold text-slate-600">Moving header.</strong> The picture without the words, since the
                        headline sits right under it on your post. Copy as HTML now leads with it, and keeps the
                        still header for sites that won&rsquo;t play video.{" "}
                        <a href={script.blog_header_video_url} download className="inline-flex items-center gap-1 font-semibold text-spark-amber hover:text-spark-blue">
                          <Download size={11} /> Download
                        </a>
                      </p>
                    </div>
                  )}
                  {script.blog_teaser_url && (
                    <div>
                      <video src={script.blog_teaser_url} controls playsInline className="mx-auto max-h-[420px] rounded-xl border border-slate-200" />
                      <p className="mt-1 text-[11px] leading-[1.45] text-slate-500">
                        <strong className="font-semibold text-slate-600">Social teaser.</strong> Post it with a link to the article.{" "}
                        <a href={script.blog_teaser_url} download className="inline-flex items-center gap-1 font-semibold text-spark-amber hover:text-spark-blue">
                          <Download size={11} /> Download
                        </a>
                      </p>
                    </div>
                  )}
                </div>
              )}
              {expandedSections.blog && !(script.blog_intro || script.blog_body) && (
                <div className="px-2 pb-1">
                  <p className="text-xs leading-[1.5] text-slate-500">
                    An article of usually 1,000 to 1,500 words on the same subject as this video, written to be read
                    rather than heard, with question-shaped headings that search and answer
                    engines can quote. Paste it straight into your website — the copy button
                    gives you the HTML.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2.5 gap-1.5"
                    loading={blogWriting}
                    onClick={() => writeBlog()}
                  >
                    {blogWriting ? "Writing…" : <><Sparkles size={13} /> Write the article</>}
                  </Button>
                  <p className="mt-1.5 text-[11px] text-slate-400">
                    Free — it uses nothing from your plan. Takes about half a minute.
                  </p>
                </div>
              )}
              {expandedSections.blog && (script.blog_intro || script.blog_body) && (
                <div className="px-2 space-y-3">
                  {/* Copy as HTML, Copy as text, Record on Camera and the word
                      count live in the card header now. They were the point of
                      this card and were sitting behind the disclosure that hid
                      it — on the blog route, behind the one chevron between you
                      and the thing you came for. */}
                  {articleDraft ? (
                    <>
                      {([
                        { key: "intro", label: "Introduction", rows: 5 },
                        { key: "body", label: "Body", rows: 18 },
                        { key: "conclusion", label: "Conclusion", rows: 5 },
                      ] as const).map(({ key, label, rows }) => (
                        <div key={key}>
                          <p className="text-xs font-medium text-slate-500 mb-1">{label}</p>
                          <textarea
                            value={articleDraft[key]}
                            onChange={(e) => setArticleDraft((d) => (d ? { ...d, [key]: e.target.value } : d))}
                            rows={rows}
                            className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-700 focus:border-spark-amber focus:outline-none"
                          />
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-400">## starts a heading</p>
                        {/* At the bottom as well as the top (2026-10-20): the
                            top ones are a long scroll away after the body. */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void saveArticle()}
                            disabled={articleSaving}
                            className="flex items-center gap-1.5 rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                          >
                            {articleSaving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setArticleDraft(null)}
                            disabled={articleSaving}
                            className="flex items-center gap-1.5 rounded-lg border border-spark-rule bg-white px-3 py-1.5 text-xs font-medium text-spark-ink transition-colors hover:border-spark-amber"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </>
                  ) : [
                    { label: "Introduction", value: script.blog_intro },
                    { label: "Body", value: script.blog_body },
                    { label: "Conclusion", value: script.blog_conclusion },
                  ].filter((s) => s.value).map(({ label, value }) => (
                    <div key={label}>
                      <p className="text-xs font-medium text-slate-500 mb-1">{label}</p>
                      <div className="bg-slate-50 rounded-xl p-3 text-sm text-slate-700 leading-relaxed flex items-start justify-between gap-2">
                        {/* pre-wrap: the article's paragraph breaks and headings
                            are newlines, and a plain span collapsed them all
                            into one block of text. */}
                        <span className="flex-1 whitespace-pre-wrap">{blogPlainText(value)}</span>
                        <button onClick={() => copyToClipboard(blogPlainText(value), label)} className="shrink-0 mt-0.5">
                          <Copy size={12} className="text-slate-400" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );

          // Images saved from the image generator. Downloaded from here and
          // attached by hand when posting, until posting from the app exists.
          const shareImages = (project.seo_data?.share_images ?? []).filter((u) => typeof u === "string");
          const imagesCard = shareImages.length > 0 && (
            <Card padding="sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 mb-2">
                <div className="flex items-center gap-2">
                  <ImageIcon size={16} className="text-spark-amber" />
                  <h3 className="font-semibold text-sm text-brand-text">Images for your posts</h3>
                </div>
                <Link
                  href={`/tools?tab=image&project=${project.id}`}
                  className="text-xs font-semibold text-primary-600 hover:text-primary-700"
                >
                  Make another →
                </Link>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 px-2 pb-1">
                {shareImages.map((url) => (
                  <div key={url} className="relative">
                    <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-slate-200">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="Image for a post" className="w-full" />
                    </a>
                    <button
                      type="button"
                      onClick={() => void removeShareImage(url)}
                      aria-label="Remove this image"
                      className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-slate-800/85 text-white active:bg-red-600 hover:bg-red-600"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <p className="px-2 mt-1.5 text-[11px] text-slate-400">Open one and save it, then add it when you post.</p>
            </Card>
          );

          return articleFirst
            ? <>{blogCard}{seoCard}{imagesCard}</>
            : <>{seoCard}{blogCard}{imagesCard}</>;
          })()}
          </>)}

          {/* The flow's Back/Next control. Rendered inside the script branch
              because the empty state below has nothing to step through. */}
          <StepFooter
            onBack={
              editorStep === 2 ? () => router.push("/create")
                : editorStep === 3 && skipScriptStep ? () => router.push("/create?tab=paste")
                // Nothing to go back to mid-render — unless it failed, in which
                // case the setup step is exactly where the fix is.
                : editorStep === 4 ? (renderFailed ? () => setEditorStep(3) : undefined)
                  // Step 5 normally comes after a render, so Back is the render
                  // screen. On the blog route nothing was ever rendered, and
                  // sending someone to a progress screen for a video that does
                  // not exist is a dead end dressed as a step — the script is
                  // what is actually behind them.
                  : editorStep === 5 && !renderedVideoId && !renderComplete
                    ? () => setEditorStep(2)
                    : () => setEditorStep(editorStep === 5 ? 4 : 2)
            }
            backLabel={
              editorStep === 2 ? "Brief"
                : editorStep === 4 ? "Setup"
                  : editorStep === 5 ? "Back"
                    : skipScriptStep ? "My script"
                      : "Script"
            }
            hint={
              editorStep === 2 ? "Happy with it? Set the video up next"
                : editorStep === 3 ? (
                    selfRecord
                      ? "Free. Your photos play as b-roll while you read"
                      : freeRedo
                        ? "Free redo · Doesn't use a video"
                        : voiceOnlyAsScenes
                          ? "Takes 2-10 minutes · your voice over a scene for each sentence"
                          : `Takes ${eta.range} once it starts`
                  )
                  : editorStep === 4 ? (
                      renderFailed ? "Change something and try again"
                        : renderComplete ? "Your video is ready"
                          // Says what the button beside it is for. A hint that
                          // only tells you to leave, next to a button that
                          // takes you somewhere, leaves the button unexplained.
                          //
                          // "write" was wrong: the title, description and
                          // hashtags are generated with the script, and on a
                          // listing the blog is too. Step 5 has always been a
                          // review, never a blank page, and telling someone to
                          // go and write what is already written invites them
                          // to skip it.
                          : "Rendering. Close this page if you like, or review your Share Kit while it works"
                    )
                    // Was "Copy these into your post when you publish", which
                    // stopped being true once Publish started reading the
                    // title, description and hashtags off the project. It
                    // fills them in for you; the copy buttons are for pasting
                    // somewhere Publish does not reach.
                    //
                    // And on a project with no video that sentence describes a
                    // step that never happens: nothing publishes, so nothing is
                    // filled in. hasVideo is null until the count returns —
                    // neither line is shown on a guess.
                    : hasVideo === false
                      ? "Copy the article into your site. Nothing here publishes on its own"
                      : hasVideo
                        ? "Publish fills these in for you. Edit here first"
                        : ""
            }
          >
            {editorStep === 2 && (
              // Nothing to speak, nothing to set up. An imported article
              // reaches this step with an empty box, and carrying on from
              // there only moves the dead end one screen along.
              <Button
                onClick={() => setEditorStep(3)}
                disabled={!editedScript.trim()}
                size="lg"
                className="gap-2"
              >
                Next<span className="hidden sm:inline"> · video setup</span> <ArrowRight size={17} />
              </Button>
            )}
            {editorStep === 3 && selfRecord && (
              // No credit, no render — so it is not Spark Video, and saying
              // so on the button is the last chance to be clear about it.
              //
              // Goes to the Camera tab, not this page's own teleprompter
              // overlay. Both existed and only one composites photos, so which
              // recorder you got depended on which screen you had pressed a
              // button on: the listing form's "Read it myself on camera"
              // brought your photos, this one silently dropped them. One
              // recorder now, the one that can do the whole job, with the
              // photos carried across beside the script.
              // Named for what it does. It hands the script to the camera
              // screen, where the take is set up and the camera is opened by a
              // button of that name — so calling this one Open Camera promised
              // something one screen early, and the real Open Camera read as a
              // second attempt at the same thing.
              <Button onClick={() => handleRecordOnCamera()} size="lg" className="gap-2">
                <Camera size={17} /> Set Up The Take
              </Button>
            )}
            {editorStep === 3 && !selfRecord && (
              <Button onClick={() => void handleGenerateVideo()} loading={videoGenerating} disabled={readyBlockers > 0} size="lg" className="gap-2">
                {/* Deliberately not naming the platform — the same render will
                    publish to other channels, so "Generate YouTube" would age
                    badly and read as generating the platform itself. */}
                <Wand2 size={17} /> Spark Video
              </Button>
            )}
            {/* Once it is done, the finished video is the thing you want, and
                until now there was no button that led to it — the copy said
                "you'll find it in My Content" and meant it literally. Step 5
                stays reachable beside it rather than being replaced: the post
                copy and the blog article are still the reason it exists.

                Named the same as the button that leads there while the render
                is still running. It was "Share kit" here and "Titles &
                captions" there, two names for one screen on one footer, which
                is the same class of thing as a button that does not do what it
                says.

                "Your Share Kit" is now that one name, everywhere. "Post copy &
                blog" was accurate and completely unmemorable — a filing label
                for the single most valuable thing the product hands over, and
                the reason nobody went looking for it. A kit is a thing you can
                want; post copy is a folder. */}
            {editorStep === 4 && renderComplete && !renderFailed && (
              <>
                <Button variant="outline" size="lg" onClick={() => setEditorStep(5)} className="gap-2">
                  Your Share Kit
                </Button>
                <Button
                  size="lg"
                  className="gap-2"
                  onClick={() =>
                    router.push(renderedVideoId ? `/videos?highlight=${renderedVideoId}` : "/videos")
                  }
                >
                  Watch it <ArrowRight size={17} />
                </Button>
              </>
            )}
            {editorStep === 4 && !(renderComplete && !renderFailed) && (
              <Button
                onClick={() => (renderFailed ? handleGenerateVideo() : setEditorStep(5))}
                loading={videoGenerating}
                size="lg"
                className="gap-2"
              >
                {/* One text node, not a word split across a span.
                    Button is `inline-flex … gap-2`, so every child is a flex
                    item with 0.5rem between it and the next — "Publish",
                    "ing", "assets" and the arrow rendered as four of them and
                    the label read "Publish ing assets".

                    "Publishing assets" was a noun phrase — the titles,
                    captions and blog copy waiting on the next step — but on a
                    screen that says "Rendering" it reads as a verb, as though
                    the video were being published. "Kit" cannot be read as
                    something in progress, and "Share" is the product's own
                    third verb: speak, spark, share. */}
                {/* Named for what is on the other side of it, not for the
                    thing it belongs to. "Share kit" is the product's word for
                    step 5 and reads correctly once the video exists — but on a
                    screen that says "Rendering", a primary button offering to
                    share reads as sharing a video that has not been made yet.
                    While it renders, the honest offer is the writing you can
                    get on with meanwhile. */}
                {/* "Titles & captions" was wrong in both halves on a listing.
                    Nothing there needs writing — the title, description and
                    hashtags come with the script — and there is no caption at
                    all: instagram_caption is written only by generateSeoData,
                    on the market flow, so a listing's card shows title,
                    description, meta description and hashtags and nothing
                    that is a caption.

                    "Post copy" covers whichever of those a project actually
                    has without naming one it might not. The blog is named
                    separately because it is a different artefact, an article
                    for a website rather than copy for a post, and only when
                    one exists — the card itself is gated the same way, so the
                    button never promises a section that is not there. */}
                {/* Capitalised as a name, which is what stops it reading as an
                    instruction to share a video that has not rendered yet —
                    the objection that put "Post copy" here in the first place.
                    "Your Share Kit" is a noun you are being handed. */}
                {renderFailed
                  ? <><Wand2 size={17} /> Try again</>
                  : <>Your Share Kit <ArrowRight size={17} /></>}
              </Button>
            )}
            {/* Done SAVES, then leaves.
                Step 5's title and description are editable, but the only two
                things that ever wrote them — Save Draft and Spark Video — are
                both back on step 3, and by the time you are here the render has
                already happened. So an edit made on this screen went nowhere:
                you would retype the title, press Done, open Publish, and find
                the old one waiting, with nothing saying why.
                Publish reads seo_data off the project (see videos/page.tsx), so
                writing it here is what makes the edit reach the post. */}
            {editorStep === 5 && (
              // Done alone: the owner didn't want two buttons together
              // (2026-10-20); each section has its own Save. Done still saves
              // everything, the article included, before it leaves.
              <Button
                onClick={async () => {
                  if (!(await saveShareKit())) return;
                  router.push(renderedVideoId ? `/videos?highlight=${renderedVideoId}` : "/videos");
                }}
                size="lg"
                className="gap-2"
              >
                Done <ArrowRight size={17} />
              </Button>
            )}
          </StepFooter>
        </div>
      ) : (
        <Card className="text-center py-12">
          <p className="text-slate-500">No script generated yet.</p>
          <Button onClick={() => project.voice_recording_id && generateScript(project.voice_recording_id)} className="mt-4 gap-2">
            <Sparkles size={16} /> Generate Script
          </Button>
        </Card>
      )}

      {/* ── Teleprompter full-screen overlay ── */}
      {showTeleprompter && script && (() => {
        const tpHook = selectedHook || script.hook || "";
        // The body without its own repeat of the hook — the prompter shows the
        // two in separate blocks, so a duplicate here is a line read twice out
        // loud rather than merely printed twice.
        const tpBody = dropDuplicateHook(tpHook, editedScript);
        const tpHookLen = tokenizeScript(tpHook).length;
        const tpScriptLen = tokenizeScript(tpBody).length;
        return (
        <div className="fixed inset-0 z-50 bg-black flex flex-col">
          {/* Top bar */}
          <div className="flex items-center justify-between gap-4 px-4 py-3 bg-black/90 border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2">
              <Camera size={15} className="text-white/60" />
              <span className="text-white/80 text-sm font-semibold">Teleprompter</span>
              {tpRecording && (
                <span className="flex items-center gap-1 text-red-400 text-xs font-medium">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> REC
                  <span
                    className={`ml-1 font-mono ${tpSeconds >= TP_WARN_RECORD_SECONDS ? "text-amber-400" : "text-white/70"}`}
                  >
                    {formatRecordTime(tpSeconds)} / 15:00
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {/* Flow (voice-follow) toggle — the prompter follows your voice */}
              {tpFlowSupported && (
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <div
                    onClick={() => setTpFlowMode((v) => !v)}
                    className={`relative w-9 h-5 rounded-full transition-colors ${tpFlowMode ? "bg-amber-500" : "bg-white/20"}`}
                  >
                    <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${tpFlowMode ? "left-[18px]" : "left-0.5"}`} />
                  </div>
                  <span className="text-white/60 text-xs">🎙 Flow</span>
                </label>
              )}
              {/* Auto-scroll toggle + speed (hidden while Flow paces the scroll) */}
              {!tpFlowMode && (
                <>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <div
                      onClick={() => setTpAutoScroll((v) => !v)}
                      className={`relative w-9 h-5 rounded-full transition-colors ${tpAutoScroll ? "bg-green-500" : "bg-white/20"}`}
                    >
                      <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${tpAutoScroll ? "left-[18px]" : "left-0.5"}`} />
                    </div>
                    <span className="text-white/60 text-xs">Auto-scroll</span>
                  </label>
                  {tpAutoScroll && (
                    <div className="flex items-center gap-1">
                      <span className="text-white/40 text-[10px]">Slow</span>
                      <input
                        type="range" min={1} max={6} step={0.5} value={tpSpeed}
                        onChange={(e) => setTpSpeed(Number(e.target.value))}
                        className="w-20 accent-green-500"
                      />
                      <span className="text-white/40 text-[10px]">Fast</span>
                    </div>
                  )}
                </>
              )}
              <button onClick={closeTeleprompter} className="text-white/50 hover:text-white text-lg leading-none ml-1">✕</button>
            </div>
          </div>

          {/* Scrolling script — narrow centered column keeps the reader's eyes
              near the camera lens instead of sweeping across the screen */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-6 py-10">
            <div className="max-w-md mx-auto space-y-10 pb-48">
              <div>
                <p className="text-white/30 text-xs uppercase tracking-widest mb-3 text-center">Opening Hook</p>
                <p className="text-white text-3xl md:text-4xl leading-relaxed font-semibold text-center">
                  <FlowWords text={tpHook} offset={0} />
                </p>
              </div>
              <div>
                <p className="text-white/30 text-xs uppercase tracking-widest mb-3 text-center">Script</p>
                <p className="text-white text-3xl md:text-4xl leading-relaxed whitespace-pre-wrap text-center">
                  <FlowWords text={tpBody} offset={tpHookLen} />
                </p>
              </div>
              {/* Both the CTA and the contact line name the agent, so an
                  unbranded cut shows neither — a prompter that puts the words
                  in front of someone is a prompter that gets them read. */}
              {tpUnbranded ? (
                <div>
                  <p className="text-white/30 text-xs uppercase tracking-widest mb-3 text-center">Unbranded cut</p>
                  <p className="text-white/50 text-xl leading-relaxed text-center">
                    No closing ask and no contact details. End on the property.
                  </p>
                </div>
              ) : !activeCta ? null : (
                <div>
                  <p className="text-white/30 text-xs uppercase tracking-widest mb-3 text-center">Call to Action</p>
                  <p className="text-white text-3xl md:text-4xl leading-relaxed font-semibold text-center">
                    <FlowWords text={activeCta} offset={tpHookLen + tpScriptLen} />
                  </p>
                  {buildContactLine() && (
                    <p className="text-white/60 text-2xl leading-relaxed text-center mt-3">
                      {buildContactLine()}
                    </p>
                  )}
                </div>
              )}
              <div className="text-center pt-8">
                <p className="text-white/20 text-xl">End of Script</p>
              </div>
            </div>
          </div>

          {/* Photo reference strip */}
          {uploadedPhotos.length > 0 && (
            <div className="shrink-0 overflow-x-auto px-4 pt-2 pb-2 bg-black/80 border-t border-white/10">
              <p className="text-white/30 text-[9px] uppercase tracking-widest mb-1.5">Photo Reference</p>
              <div className="flex gap-2 pb-0.5">
                {uploadedPhotos.map((photo, i) => (
                  <img
                    key={i}
                    src={photo.preview}
                    alt={photo.name}
                    className="h-14 w-auto rounded-lg border border-white/20 object-cover shrink-0"
                  />
                ))}
              </div>
            </div>
          )}

          {/* Bottom bar: camera preview + record controls */}
          <div className="shrink-0 flex items-center justify-between gap-4 px-4 py-3 bg-black/90 border-t border-white/10">
            {/* Camera preview */}
            <div className="w-28 h-16 rounded-xl overflow-hidden bg-white/10 shrink-0 relative">
              <video ref={cameraVideoRef} muted autoPlay playsInline className="w-full h-full object-cover [transform:scaleX(-1)]" />
              <div className="absolute bottom-0.5 left-1 text-[9px] text-white/50">Preview</div>
            </div>

            {/* Record controls */}
            <div className="flex-1 flex items-center justify-center gap-3">
              {tpUploading ? (
                <div className="flex items-center gap-2 text-white/70 text-sm">
                  <Loader2 size={15} className="animate-spin" /> Uploading recording…
                </div>
              ) : tpRecording ? (
                <button
                  onClick={stopTpRecording}
                  className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white font-semibold px-6 py-2.5 rounded-full text-sm transition-colors"
                >
                  <Square size={13} fill="white" /> Stop Recording
                </button>
              ) : (
                <div className="flex flex-col items-center gap-1">
                  <button
                    onClick={startTpRecording}
                    className="flex items-center gap-2 bg-red-500 hover:bg-red-600 text-white font-semibold px-6 py-2.5 rounded-full text-sm transition-colors"
                  >
                    <span className="w-3 h-3 rounded-full bg-white inline-block" /> Record Myself
                  </button>
                  <span className="text-white/40 text-[10px]">8-15 Min Is YouTube&apos;s Sweet Spot · 8+ Min Unlocks Mid-Roll Ads · 15 Min Max</span>
                </div>
              )}
            </div>

            <div className="w-28 shrink-0" />
          </div>
        </div>
        );
      })()}

      {outOfVideos && (
        <OutOfVideosModal
          kind={outOfVideos.kind}
          tier={outOfVideos.tier}
          onClose={() => setOutOfVideos(null)}
        />
      )}
    </div>
  );
}
