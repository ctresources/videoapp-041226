"use client";

import { VoiceUploader, isVideoFile } from "@/components/voice/voice-uploader";
import { YouTubePicker } from "@/components/create/youtube-picker";
import { extractSpeechWav, ClipAudioUnavailable } from "@/lib/utils/clip-audio";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FieldMic, PROSE_SILENCE_MS } from "@/components/ui/field-mic";
import {
  Mic, ArrowRight, CheckCircle, Loader2, FileText,
  Building2, Video, Square, Pause, AlertCircle,
  ChevronDown, Sparkles,
  Plus, X, Paperclip, ImageIcon, Globe, Mail,
  SquareUser, Camera, Clapperboard, CircleUser, Monitor,
} from "lucide-react";
import { CameraRecorder } from "@/components/video/CameraRecorder";
import { ClipBrander } from "@/components/video/clip-brander";
import { DIRECT_PHOTO_LIMIT } from "@/lib/utils/render-limits";
import { HomeScreenTip } from "@/components/layout/home-screen-tip";
import { ArticleSource, MediaAndDocs, type DocAttachment, type DocMode } from "@/components/create/media-and-docs";
import { fetchEmailArticle, type PickedEmailArticle } from "@/components/create/email-import-picker";
import { useForwardedEmails } from "@/components/create/forwarded-emails";
import { resolveCta } from "@/lib/utils/default-cta";
import { ScriptLengthPicker } from "@/components/create/script-length-picker";
import { useState, useEffect, useRef, useCallback, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import toast from "react-hot-toast";
import { ListingVideoForm } from "@/components/create/listing-video-form";
import { PhotoReelForm } from "@/components/create/photo-reel-form";
import { ScenesReelForm } from "@/components/create/scenes-reel-form";
import Link from "next/link";
import { SparkPanel } from "@/components/create/spark-panel";
import { AgentIntroPanel } from "@/components/create/agent-intro-panel";
import {
  TEMPLATE_COUNT,
  substitutePlaceholders,
} from "@/components/create/content-templates";
import { VoiceBriefSession, type BriefMake, type BriefSlots } from "@/components/create/voice-brief-session";
import { TopicChat, type ChatVersion } from "@/components/create/topic-chat";
// The hero mic listens with the same recogniser as the brief panel and every
// field mic. A second implementation is how one of them ends up lagging.
import { usePublishCreateProgress } from "@/components/layout/create-progress";
import { ASK_SPARKLEE_EVENT } from "@/components/layout/ask-sparklee";
import { SELLER_VIDEO_RETURN } from "@/lib/utils/seller-video-return";
import Image from "next/image";
import { ComposerCard } from "@/components/create/composer-card";
import { BuyerQuestions } from "@/components/create/buyer-questions";
import { FirstSparkBanner } from "@/components/create/first-spark-banner";
import { WelcomeVideoPopup } from "@/components/help/welcome-tour";
import { PAGE_MIC_SLOT } from "@/components/ui/voice-pick-mic";
import { SparkleeAgent } from "@/components/create/sparklee-agent";
import { SPARKREELS_CHIPS, SPARKREELS_TRY } from "@/lib/sparkreels-chips";
import { SparkreelsIdeas } from "@/components/create/sparkreels-ideas";
import { StepFooter } from "@/components/create/step-footer";
import { LikeVideoPanel } from "@/components/create/like-video-panel";
import { DEFAULT_LOOK, type LookMaker, type VideoLook } from "@/lib/video/video-look";
import {
  BackToChoices, ChoiceCard, PlatformLogo, STUDIO_PLATFORMS, StudioActionBar, StudioCard, StudioLayout,
  StudioPill, StudioPreview, StudioStepper, type StudioPlatform, type StudioStep,
} from "@/components/studio/studio-ui";
import { StudioStart, type StartTile } from "@/components/studio/studio-start";
import { StudioReview, listToTags, saveReviewText, type ReviewText } from "@/components/studio/studio-review";
import type { CompsSet } from "@/lib/studio/comps";
import { LookPicker } from "@/components/halo/halo-sites-card";
import { looksForShape, readyLooks } from "@/components/halo/use-halo";
import { IdeasForWeek, IdeasLibrary } from "@/components/studio/studio-ideas";
import { STUDIO_IDEAS, ideaText, shuffleIdeas, type StudioIdea } from "@/lib/studio/ideas";
import { catImg } from "@/components/studio/studio-ideas";

const EMPTY_REVIEW: ReviewText = { title: "", hook: "", script: "", caption: "", tags: "" };
import { photoBatchMessage, uploadVideoPhotos } from "@/lib/utils/upload-photo";
import { toStateAbbr } from "@/lib/utils/us-states";
import { BASE_AUDIENCES, MAX_AUDIENCE_LENGTH } from "@/lib/utils/audiences";
import { SOURCE_CHAR_LIMIT } from "@/lib/utils/source-limit";
import { useCustomAudiences } from "@/lib/hooks/use-custom-audiences";
import { useAccount } from "@/lib/hooks/use-account";
import { UPGRADE_HREF } from "@/lib/access";
import {
  RENDERED_SCRIPT_LENGTHS,
  ceilMinutesFor,
  LONG_MAX_WORDS,
  minutesFor,
  standardMaxWords,
  type CameraLength,
  type RenderedScriptLength,
} from "@/lib/utils/video-length";

/** Pasted scripts are measured against both caps — the length is picked later. */
const SHORT_MAX_WORDS = standardMaxWords();

/**
 * Copies photos scraped off a listing page into our own storage so the camera
 * recorder can composite them. Best effort — on any failure the originals come
 * back, which still work everywhere except the recording canvas.
 */
async function rehostPhotos(urls: string[]): Promise<string[]> {
  try {
    const res = await fetch("/api/photos/rehost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls }),
    });
    const body = await safeJson(res);
    const out = Array.isArray(body.urls) ? (body.urls as string[]) : null;
    return out && out.length === urls.length ? out : urls;
  } catch {
    return urls;
  }
}

async function safeJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text || text.trimStart().startsWith("<")) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

/**
 * A web page read in as source material (2026-12-07): its address and the text
 * it gave. The script written from it says where the full article is and the
 * description links it, but only while that text is still what is attached.
 */
type FetchedLink = { url: string; text: string };
const sourceHead = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
function linkFor(link: FetchedLink | null, ...texts: string[]): string | undefined {
  if (!link) return undefined;
  const head = sourceHead(link.text);
  return head && texts.some((t) => sourceHead(t ?? "") === head) ? link.url : undefined;
}

type Step = "input" | "uploading" | "transcribing" | "done";
// One mode per tab. "content" used to be a fifth, a merged tab that showed a
// chooser routing into "paste" or "listing" — those two are their own tabs
// now, so the mode that only existed to hold them is gone.
// "like": Make one like this (2026-11-16), a script in the style of a video the agent loves.
type InputMode = "script" | "camera" | "listing" | "paste" | "like";

// Shown one at a time above the composer while the topic is still blank, to
// answer "what am I supposed to say into this" without a paragraph of help
// text. Kept market-agnostic: the page has no city yet when these are on
// screen, so a line naming one would be wrong more often than right.
// Whole spoken sentences, not topic fragments. These double as the typed
// field's placeholder, and a three-word example there taught people to type
// three words and stop — leaving the market, audience and tone to be asked
// for separately when they could have said it all in one breath.
/** The Audience dropdown's value for its last option, which opens the box to type one. */
const ADD_AUDIENCE = "__add_your_own__";

const TRY_LINES = [
  "Make a market update for my area. Prices are up, homes are moving fast.",
  "Tell the story of the home I just sold, start to finish.",
  "Show what five hundred thousand actually buys around here.",
  "Three things I'd fix before listing this fall, aimed at sellers.",
  "Answer the commute question everybody keeps asking me.",
  "Explain what today's rates mean for a real monthly payment.",
];

/** One tile in row 2. Both sides of row 1 lead to a row of these and they are
 *  answering the same question — where the words come from — so they are the
 *  same control, not two that happen to look alike. */
/* QUICK_TEMPLATES moved to spark-panel, which is where the chips now render —
   under the panel's title rather than above it in a row of their own. */

/**
 * An amber eyebrow naming the section, and under it the question the controls
 * answer.
 *
 * The screen used to be four unlabelled bands of tiles: you could see what the
 * choices were without ever being told what was being asked. Naming the
 * question is what turns a wall of buttons into a sequence.
 *
 * No circled step numbers, deliberately. The editor already counts five steps
 * and says so, and a second 1-2-3-4 running down this one page would be two
 * numbering systems disagreeing in the same eyeline.
 */
/**
 * The mic the page opens on.
 *
 * The fastest way in was also the least visible: the brief's own mic sits in
 * section 3, below two rows of tiles and, on a phone, below the fold. The
 * Spacebar shortcut that does the same thing app-wide renders nothing at all,
 * so on a touch screen it does not exist.
 *
 * This is one control doing one job: say what you want to make, and the words
 * land in the composer below as an editable draft — the same place a picked
 * template lands, through the same `seed` prop. It does not send the turn, so
 * a misheard street name is a keystroke to fix rather than a brief to redo.
 */
function SectionHead({ eyebrow, question, aside, after, className = "" }: {
  eyebrow: string;
  /** Sits on the eyebrow's own line, after it. */
  after?: React.ReactNode;
  /** Optional since the owner took the questions off: "too much text". */
  question?: string;
  /** Runs on the same line as the question, in muted type. For the one thing
   *  worth saying beside it — on Topic details, that there is a list below so
   *  nobody has to invent something in front of an empty box. On its own line
   *  it read as a second heading; inline it reads as an aside. */
  aside?: string;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-[3px] ${className}`}>
      {/* Standing alone it is the whole heading: bold, black, capitals and a
          size up, at the owner's ask (2026-10-14). It was small amber type. */}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className={`flex-none uppercase ${question ? "text-[10px] font-semibold tracking-[0.16em] text-spark-amber" : "text-[14px] font-bold tracking-[0.12em] text-spark-ink"}`}>
          {eyebrow}
        </p>
        {after}
      </div>
      {question && (
      <p className="flex flex-wrap items-baseline gap-x-2.5 text-[17px] font-semibold leading-[1.2] tracking-[-0.01em] text-spark-ink">
        {question}
        {aside && (
          <span className="text-[13.5px] font-normal leading-[1.35] text-spark-ink-muted">
            {aside}
          </span>
        )}
      </p>
      )}
    </div>
  );
}

/** Free or not, said on the control that decides it rather than three steps
 *  later. Amber is the app's "this spends something" colour throughout; free
 *  routes get the quiet neutral, so the pair reads at a glance without either
 *  one shouting.
 *
 *  `emphasis` overrides that on row 1, where all three pills are set in amber
 *  regardless of cost. There the pills sit in a line across three tiles and
 *  are read together — one lit and two greyed made the free routes look like
 *  the lesser options rather than the cheaper ones. Row 2 keeps the default,
 *  where a lone "Free" or "Photo reel free" appears against tiles that carry
 *  no pill at all and amber would wrongly signal a cost. */
function CostPill(
  { free, emphasis = false, children }:
  { free: boolean; emphasis?: boolean; children: React.ReactNode },
) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-[3px] text-[9.5px] font-semibold uppercase tracking-[0.1em] ${
        emphasis || !free
          ? "bg-spark-amber-tint text-[#A3660F]"
          : "bg-spark-rule/50 text-spark-ink-muted"
      }`}
    >
      {children}
    </span>
  );
}

function SourceTile({
  kicker, label, desc, active, onClick, disabled = false, cost,
}: {
  /** A small line over the name. Left out where the owner struck it. */
  kicker?: string;
  label: string;
  /** A line under the name. Left out where the owner struck it. */
  desc?: string;
  active: boolean; onClick: () => void;
  /** Still readable, no longer changeable — see cameraSourceLocked. */
  disabled?: boolean;
  /** Only where this tile changes what the route costs. Row 1 answers it for
   *  most tiles already, so repeating "free" on all four camera sources would
   *  be noise — the photo reel is the one that differs from its row. */
  cost?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`flex min-h-[74px] flex-col justify-center gap-0.5 rounded-[14px] px-3.5 py-2.5 text-left transition-colors lg:min-h-0 lg:rounded-[12px] lg:px-3 lg:py-1.5 ${
        disabled ? "cursor-default" : ""
      } ${
        active
          ? "border-[1.5px] border-spark-amber bg-white"
          : `border-[1.5px] border-spark-rule bg-white/60 ${disabled ? "" : "hover:border-spark-rule-dim"}`
      }`}
    >
      {(kicker || cost) && (
        <span className="flex items-center justify-between gap-2">
          <span
            className={`text-[9px] font-semibold uppercase tracking-[0.12em] ${
              active ? "text-[#A3660F]" : "text-spark-ink-faint"
            }`}
          >
            {kicker}
          </span>
          {cost}
        </span>
      )}
      <span className="text-[15.5px] font-semibold leading-[1.15] text-spark-ink">{label}</span>
      {desc && <span className="text-[12.5px] leading-[1.25] text-spark-ink-muted">{desc}</span>}
    </button>
  );
}

function formatTime(s: number) {
  const m = Math.floor(s / 60).toString().padStart(2, "0");
  const sec = (s % 60).toString().padStart(2, "0");
  return `${m}:${sec}`;
}

// ─── Main Component ───────────────────────────────────────────────────────────

function CreatePageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [inputMode, setInputMode] = useState<InputMode>("script");
  // Which of the render-it-for-me tabs you were last on. Row 1 asks whether
  // you film it or we make it; three of the four tabs live on the "we make
  // it" side, so that tile has to put you back where you were rather than
  // always resetting to the first one.
  const [lastSparkTab, setLastSparkTab] = useState<InputMode>("script");
  /**
   * Words only — no video at the end of it.
   *
   * The article was already being written, free, at the moment the script was:
   * generate-location-script returns blog_intro/body/conclusion with every
   * script and charges nothing for any of it. It was simply unreachable. The
   * Share Kit is editor step 5, step 5 only opened from step 4, and step 4
   * only opened by rendering — so the only door to a finished blog was
   * spending a video to read it.
   *
   * This mode changes the destination, not the writing: same brief, same
   * script call, and it lands on the Share Kit instead of the setup step.
   */
  const [blogOnly, setBlogOnly] = useState(false);
  /**
   * The blog route's third source: a piece the agent already has.
   *
   * Not an InputMode of its own, because it is not a different route — an
   * import is written and saved through the same one "AI writes it" uses. What
   * it changes is where the words come from, which is exactly what this row
   * asks, so it is a tile here and a boolean underneath.
   */
  const [blogSrcOpen, setBlogSrcOpen] = useState(false);
  // The MLS unbranded cut, handed over from the editor's checkbox. Seeds the
  // recorder and is sent to the script writers, which are told to leave the
  // spoken call to action out — the half of "unbranded" that is not overlays.
  const [cameraUnbranded, setCameraUnbranded] = useState(false);
  /**
   * What is left to spend, read on mount.
   *
   * /api/profile/allowance exists for exactly this — its own docstring says
   * "lets the create screen say you're out BEFORE someone fills in a topic" —
   * and nothing called it. A zero balance was discovered at Generate, after
   * the market, the topic, the recording and the style had all been chosen.
   */
  const [allowance, setAllowance] = useState<{ short: number; long: number; unlimited: boolean; trialLocked: boolean; trialStarted: boolean; freeBlogLeft: number | null; freeRecordingLeft: number | null; isAdmin?: boolean; circleFreeToday?: boolean } | null>(null);
  const [step, setStep] = useState<Step>("input");
  const [transcript, setTranscript] = useState("");
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  // null until the profile loads — avoids flashing the voice prompt at users
  // who do have a clone.
  const [hasVoiceClone, setHasVoiceClone] = useState<boolean | null>(null);

  // Location
  /**
   * The two things this tab makes from the same set of property pictures: a
   * scripted tour that renders with an avatar or a voice, and a reel built
   * straight out of the photos. They share a tab because they share an input.
   */
  const [listingMode, setListingMode] = useState<"listing" | "reel" | "scenes">("listing");
  /** Make one like this, made as a reel (2026-12-12): its script and look for that form. */
  const [likeHandoff, setLikeHandoff] = useState<{
    maker: LookMaker; script: string; title: string; look: VideoLook; vertical: boolean; n: number;
  } | null>(null);
  /**
   * The listing's photos and address, lifted out of ListingVideoForm so the
   * Photo reel under the same tab can start from them. Held here rather than
   * in either form because the two are siblings and only one is mounted at a
   * time — the state has to outlive the switch between them.
   */
  /** Live dictation text, shown greyed under the script box while speaking. */
  const [pasteInterim, setPasteInterim] = useState("");
  const [listingPhotos, setListingPhotos] = useState<string[]>([]);
  const [listingAddress, setListingAddress] = useState("");
  const [listingPrice, setListingPrice] = useState("");
  /** A listing idea's look (Spark Studio part 3): the Photo reel opens with its effect. */
  const [ideaLook, setIdeaLook] = useState<{ look: VideoLook; n: number } | null>(null);
  /** The library idea the topic came from, and its words: its cards only count while the topic is still those words. */
  const [studioIdea, setStudioIdea] = useState<{ id: string; text: string } | null>(null);
  // The recent sales the agent left ticked on Review, for the comps map (2026-12-13).
  const studioCompsRef = useRef<CompsSet | null>(null);
  // "Which you?" on the You step (2026-12-13, docs/mockups/studio-you-look.html):
  // their photos and twins; a tap is saved with the draft as its look.
  const [studioLooks, setStudioLooks] = useState<ReturnType<typeof readyLooks> | null>(null);
  const [studioLookId, setStudioLookId] = useState<string | null>(null);
  const [locCity, setLocCity] = useState("");
  const [locState, setLocState] = useState("");
  const [profileHomeState, setProfileHomeState] = useState("");
  const [savedMarkets, setSavedMarkets] = useState<{ city: string; state: string }[]>([]);

  // Topic
  const [locCustomTopic, setLocCustomTopic] = useState("");

  // Advanced options
  const [locAudience, setLocAudience] = useState("");
  // Audiences this user has named themselves, by voice or by typing. Kept on
  // the account, so one added on a phone is in the picker on a computer.
  const { audiences: customAudiences, add: addAudience, remove: removeAudience } = useCustomAudiences();
  // "Add your own…" was picked in the Audience dropdown: the box for typing it.
  const [audienceAdding, setAudienceAdding] = useState(false);
  const [audienceDraft, setAudienceDraft] = useState("");
  // A topic picked from the spark panel, on its way into the composer box.
  const [sparkSeed, setSparkSeed] = useState({ text: "", n: 0 });
  // The Agent Intro panel (2026-10-23).
  const [introOpen, setIntroOpen] = useState(false);
  // The topic box as a chat (2026-11-18): the first draft is saved, then two
  // versions to pick from and changes asked for, before the video or blog.
  const [topicChat, setTopicChat] = useState<{
    projectId: string; topic: string; first: ChatVersion; asBlog: boolean; hadBlog: boolean;
    /** From Sparklee, make it: her draft, whose video Make my video starts. */
    draftId?: string;
    /** The post written with it, for Spark Studio's Review (2026-12-12). */
    caption?: string;
    tags?: string[];
  } | null>(null);

  /**
   * Spark Studio (2026-12-12, Grok's design the owner chose:
   * docs/mockups/spark-studio-redesign.html). The Start screen and five steps
   * over this page's own state and handlers. "off" is the page as it was, for
   * every route the steps don't cover (blog, listings, camera, a reel).
   */
  const [studio, setStudio] = useState<"start" | "speak" | "ideas" | StudioStep | "off">("start");
  const studioRef = useRef(studio);
  studioRef.current = studio;
  /** Who is on screen, as the You step asks it. The avatar's two kinds are videoKind. */
  const [studioWho, setStudioWho] = useState<"camera" | "avatar" | "voice">("avatar");
  const [studioPlatforms, setStudioPlatforms] = useState<StudioPlatform[]>(["instagram"]);
  const [studioCustomize, setStudioCustomize] = useState(false);
  /** Website (Halo or BoldTrail): Send to Website opens once the video is made. */
  const [studioWebsite, setStudioWebsite] = useState(false);
  /** Set while Spark Studio saves a pasted script: whether Website was picked. */
  const studioPasteRef = useRef<{ web: boolean } | null>(null);
  const [reviewText, setReviewText] = useState<ReviewText>(EMPTY_REVIEW);
  const [reviewOriginal, setReviewOriginal] = useState<ReviewText>(EMPTY_REVIEW);
  /** The brief the draft on Review was written from, so going back and on again only rewrites when it changed. */
  const reviewSig = useRef("");
  const reviewSeededFor = useRef("");
  const [studioSparking, setStudioSparking] = useState(false);
  // Where it posts, remembered on this device.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("sr_studio_platforms") ?? "null") as unknown;
      if (Array.isArray(saved)) {
        const ok = saved.filter((p): p is StudioPlatform => STUDIO_PLATFORMS.some((s) => s.id === p));
        if (ok.length) setStudioPlatforms(ok);
      }
      setStudioWebsite(localStorage.getItem("sr_studio_website") === "1");
    } catch { /* storage unavailable */ }
  }, []);
  // A new draft is what Review edits, from its first words.
  useEffect(() => {
    if (!topicChat || reviewSeededFor.current === topicChat.projectId) return;
    reviewSeededFor.current = topicChat.projectId;
    const v: ReviewText = {
      title: topicChat.first.title, hook: topicChat.first.hook, script: topicChat.first.script,
      caption: topicChat.caption ?? "", tags: listToTags(topicChat.tags ?? []),
    };
    setReviewText(v);
    setReviewOriginal(v);
  }, [topicChat]);
  const [chatReady, setChatReady] = useState<{ ready: boolean; changed: boolean }>({ ready: false, changed: false });
  const onChatReady = useCallback((ready: boolean, changed: boolean) => setChatReady({ ready, changed }), []);
  const [chatMaking, setChatMaking] = useState(false);
  // The shorter Create page (2026-10-26, usability sweep #6): the ideas and
  // the extra choices are folded away until wanted.
  const [showIdeas, setShowIdeas] = useState(false);
  // Open from the start since 2026-11-18 (the owner's ask), so where the
  // script comes from (a link among them) is on screen, not under a fold.
  const [moreOpen, setMoreOpen] = useState(true);
  /** Settings' market has been read in, so a missing town is really missing. */
  const [marketLoaded, setMarketLoaded] = useState(false);
  /**
   * Details stays on screen once it was needed for the town, so it doesn't
   * fold away under the cursor the moment the city and state are typed.
   */
  const [townNeeded, setTownNeeded] = useState(false);
  /** The topic box's words as they stand, for "Sparklee, make it". */
  const [briefWords, setBriefWords] = useState("");
  /** A whole command from the home-screen mic (?say=…), handed to the voice panel to carry out. */
  const [voiceCommand, setVoiceCommand] = useState({ text: "", n: 0 });
  // Whether a sentence said on the home screen (?say=…) is still being worked
  // out. The brief panel shows its own answer, beside its mic.
  const [commandPending, setCommandPending] = useState(false);
  // What has been forwarded in. Held here because its tile sits inside the
  // source row's grid and the list it opens sits under that row.
  const emails = useForwardedEmails();
  // If no answer comes, the page is released rather than left waiting on it.
  useEffect(() => {
    if (!commandPending) return;
    const t = setTimeout(() => setCommandPending(false), 25000);
    return () => clearTimeout(t);
  }, [commandPending]);
  const [locTone, setLocTone] = useState("");
  const [locCta, setLocCta] = useState("");
  // Community you serve (2026-12-04): saved in Settings; null here = the
  // first saved one, "" = none for this video.
  const [communities, setCommunities] = useState<string[]>([]);
  const [locCommunity, setLocCommunity] = useState<string | null>(null);
  /**
   * Why this video exists — the one thing the brief never asked.
   *
   * It collected what it is about, who it is for, how it should sound and how
   * long it runs, then wrote every script as though the purpose were always
   * the same. "Win the appointment" and "still be the person they remember in
   * six months" produce genuinely different scripts from one topic, and the
   * CTA dropdown is not this: that is the ask at the end, not the reason.
   */
  const [locPurpose, setLocPurpose] = useState("");
  // Chosen BEFORE generating: the script has to be written to length, or a
  // "long" video ends up with a 2-minute script.
  const [locLength, setLocLength] = useState<"standard" | "long">("standard");
  // Reel or YouTube, asked here rather than in the editor. It is one of the
  // four things the composer's chips prompt you to say, and a chip cannot
  // prompt for something this step has no way to answer.
  const [locPlatform, setLocPlatform] = useState<"reel" | "youtube">("youtube");
  // Whether the format was actually chosen, as opposed to left on its default.
  // Only the chip cares — the value is valid either way.
  const [formatTouched, setFormatTouched] = useState(false);
  // Length for AI-written teleprompter scripts (camera + paste flows). Camera
  // recordings are free and run up to 15 min, so this is the agent's choice.
  const [cameraScriptLength, setCameraScriptLength] = useState<CameraLength>("standard");
  // Separate from the camera length above. The two tabs answer to different
  // ceilings — the teleprompter to the 15-minute recording cap, this one to
  // what HeyGen will actually render — and they were sharing one value, so a
  // length picked for a recording silently set the length of a paid render.
  const [pasteScriptLength, setPasteScriptLength] = useState<RenderedScriptLength>("rendered_short");
  /**
   * Whose words go in the box.
   *
   * This tab's promise is that the avatar speaks your script exactly as
   * written, and the first thing on it was a panel offering to write one for
   * you — the AI-writes-it tab in miniature, at the top of the tab that exists
   * not to do that. Defaults to your own words, which is what the tab is for;
   * the AI draft is still here, one click away, for a starting point to edit.
   */
  const [pasteSource, setPasteSource] = useState<"own" | "ai" | "blog">("own");

  const [locGenerating, setLocGenerating] = useState(false);

  // Paste-script tab
  const [pasteTitle, setPasteTitle] = useState("");
  // "+ Opening line" under the script, opened (2026-10-24).
  const [pasteHookOpen, setPasteHookOpen] = useState(false);
  const [pasteScript, setPasteScript] = useState("");
  /** Cutting a script down to what the renderer will actually speak. */
  const [pasteShortening, setPasteShortening] = useState(false);
  /** The cap the pasted script is actually measured against — the length picked above. */
  const pasteIsLong = pasteScriptLength === "rendered_long";
  const pasteWordCap = pasteIsLong ? LONG_MAX_WORDS : SHORT_MAX_WORDS;
  /**
   * The closing ask, and what it costs.
   *
   * It is appended to the narration at render time and counted against the
   * same cap, so a script written right up to the limit loses its last
   * sentences to make room — silently, after the video is made. The fields are
   * the ones resolveCta fills; the count is only as true as the CTA is on the
   * day, since it can still be edited on the setup step.
   */
  const [ctaProfile, setCtaProfile] = useState<{
    full_name: string | null; company_name: string | null;
    location_city: string | null; location_state: string | null;
    default_cta: string | null; market_years: string | null;
    onboarding_done?: boolean | null;
    avatar_url?: string | null; photo_tall_url?: string | null; photo_wide_url?: string | null;
  } | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        const { data } = await supabase
          .from("profiles")
          .select("full_name, company_name, location_city, location_state, default_cta, market_years, onboarding_done, avatar_url, photo_tall_url, photo_wide_url")
          .eq("id", user.id)
          .single();
        if (data) setCtaProfile(data as typeof ctaProfile);
      } catch { /* the budget note simply stays hidden */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Source material to summarise — a blog post, an article, notes. */
  const [pasteBlogText, setPasteBlogText] = useState("");
  const [pasteBlogGenerating, setPasteBlogGenerating] = useState(false);
  /**
   * Words produced by the last successful summarise, or null.
   *
   * The confirmation used to be "there is text in the script box", which is
   * true the moment anything is pasted — so it congratulated you on a summary
   * that had never run.
   */
  const [pasteSummarised, setPasteSummarised] = useState<number | null>(null);
  const [pasteHook, setPasteHook] = useState("");
  const [pasteCity, setPasteCity] = useState("");
  const [pasteState, setPasteState] = useState("");
  const [pasteGenerating, setPasteGenerating] = useState(false);
  const [pasteAiTopic, setPasteAiTopic] = useState("");
  const [pasteAiGenerating, setPasteAiGenerating] = useState(false);

  /**
   * The closing ask, and what it costs the script.
   *
   * Declared here rather than beside the other paste derivations because it
   * reads pasteCity/pasteState, which are set below them.
   */
  const pasteCtaWords = (() => {
    if (!ctaProfile) return 0;
    const resolved = resolveCta(ctaProfile.default_cta, {
      city: pasteCity.trim() || ctaProfile.location_city,
      state: pasteState.trim() || ctaProfile.location_state,
      name: ctaProfile.full_name,
      company: ctaProfile.company_name,
      years: ctaProfile.market_years,
    });
    return resolved.trim() ? resolved.trim().split(/\s+/).length : 0;
  })();
  /**
   * What is actually left for the script itself.
   *
   * The full allowance. A pasted script renders on Direct Video, where the
   * script is its own field rather than part of a prompt, so the closing ask
   * extends the video instead of displacing the words you wrote — see
   * ctaOnTop in create-blog. Subtracting it here told you to cut a script to
   * make room for something you could not edit on this screen.
   */
  const pasteScriptBudget = pasteWordCap;

  // The card last pressed in section 2, handed to the topic box so the strip
  // under it says the same thing the cards do.
  const [cardPick, setCardPick] = useState<{ kind: BriefMake; n: number } | undefined>();
  // The Scenes Reel card. It is built by the reel form, which writes its own
  // script: the mic tells it when to (scenesWrite), and it says while it is
  // writing (scenesWriting) so the mic waits as it does for the other kinds.
  const [scenesWrite, setScenesWrite] = useState(0);
  const [scenesWriting, setScenesWriting] = useState(false);
  /**
   * The page after Send, for a video: which kind.
   *
   * The owner wanted one Video / Reel card and the choice between its two
   * kinds on the next page, before the script is written, so the script can
   * be written to suit. Open while this is set; `slots` is what the mic had
   * gathered, or null when the footer's button opened it and the page's own
   * fields are the brief.
   */
  const [videoChooser, setVideoChooser] = useState<{ slots: BriefSlots | null } | null>(null);
  /**
   * Which kind of video, chosen on this page under the Video / Reel card.
   *
   * It was asked on a page of its own after Send. The owner wanted it here:
   * the three kinds sit under the card, and Send or Next goes straight on
   * when one is already chosen. With none chosen, `videoChooser` holds the
   * brief that is waiting and the three are brought into view to be picked.
   */
  // AI Avatar in Circle chosen to begin with (2026-11-25, the owner's default).
  const [videoKind, setVideoKind] = useState<"avatar" | "circle" | "scenes" | null>("circle");
  /**
   * Whether the three kinds are showing. Folded away until the Video / Reel
   * card is pressed, at the owner's direction: that card is lit when the page
   * opens, so they were on screen before anyone had asked for them. Pressing
   * any other card folds them again. They also open when Next needs the
   * answer.
   */
  const [videoKindOpen, setVideoKindOpen] = useState(false);
  /**
   * The Camera/Teleprompter card's two kinds, shown under it the way the
   * video kinds are under Video / Reel (2026-10-14, at the owner's ask):
   * Record yourself, or Record your screen. Only where a screen can be
   * shared; phones and tablets cannot, so there the card goes straight on.
   */
  const [cameraKindOpen, setCameraKindOpen] = useState(false);
  const [screenRecord, setScreenRecord] = useState(false);
  // Free vs paid (lib/access.ts): Record my screen is paid plans only.
  const account = useAccount();
  const [screenCapable, setScreenCapable] = useState(false);
  useEffect(() => {
    setScreenCapable(
      typeof navigator !== "undefined"
        && typeof navigator.mediaDevices?.getDisplayMedia === "function"
        && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
    );
  }, []);
  /** When a brief started waiting, so one left sitting is not acted on later. */
  const waitingSince = useRef(0);

  /**
   * Source material for the article writer — a forwarded email, a PDF, a link.
   *
   * Separate from the paste tab's attachment even though both end up as text:
   * this one is read by the article writer on the blog route, where there is no
   * script and no photo b-roll, and mixing them would mean one Clear button
   * emptying an attachment on a screen the user is not looking at.
   */
  // Opens on Paste text: it is the one of the four that needs nothing set up,
  // and seeing a box rather than three buttons says what the panel is for.
  const [blogSrcMode, setBlogSrcMode] = useState<DocMode>("text");
  const [blogSrcText, setBlogSrcText] = useState("");
  const [blogSrcLink, setBlogSrcLink] = useState<FetchedLink | null>(null);
  const [pasteLink, setPasteLink] = useState<FetchedLink | null>(null);
  const [cameraLink, setCameraLink] = useState<FetchedLink | null>(null);
  const [blogSrcName, setBlogSrcName] = useState("");
  const [blogSrcUrlInput, setBlogSrcUrlInput] = useState("");
  const [blogSrcUploading, setBlogSrcUploading] = useState(false);
  const [blogSrcFetching, setBlogSrcFetching] = useState(false);
  // Which forwarded email is attached, when it is one. Lets "from my Ambler
  // email", said aloud, be told apart from the email already on the page.
  const [blogSrcEmailId, setBlogSrcEmailId] = useState<string | null>(null);
  // One fetch per email however it is asked for. A spoken command reports the
  // email and says go in the same tick, so two callers want it at once.
  const emailFetches = useRef(new Map<string, Promise<PickedEmailArticle>>());
  /**
   * What to do with the material once it is attached.
   *
   * "asis" publishes it unchanged — the article is finished, and what SparkReels
   * adds is the headline, description, hashtags, the header image and a place
   * for it to live. "rewrite" researches the subject and writes a new piece,
   * which is what somebody else's newsletter is for.
   *
   * Defaults to "asis" because the two routes that people actually forward
   * things through — their own paste, their own email — are nearly always their
   * own finished writing, and regenerating that is work nobody asked for.
   */
  const [blogSrcUse, setBlogSrcUse] = useState<"asis" | "rewrite">("asis");
  const [blogImporting, setBlogImporting] = useState(false);

  // Paste tab uploads
  const [pastePhotos, setPastePhotos] = useState<{ url: string; name: string; preview: string }[]>([]);
  const [pastePhotoUploading, setPastePhotoUploading] = useState(false);
  const [pastePdfUploading, setPastePdfUploading] = useState(false);
  const [pastePdfText, setPastePdfText] = useState("");
  const [pastePdfUrl, setPastePdfUrl] = useState("");
  const [pastePdfName, setPastePdfName] = useState("");
  const [pastePdfMode, setPastePdfMode] = useState<DocMode>("upload");
  const [pastePdfUrlInput, setPastePdfUrlInput] = useState("");
  const [pastePdfUrlExtracting, setPastePdfUrlExtracting] = useState(false);

  // Camera tab uploads
  const [cameraPhotos, setCameraPhotos] = useState<{ url: string; name: string; preview: string }[]>([]);
  /**
   * "Behind you" (2026-10-21, the owner's mockup): your own clip or AI scenes
   * playing behind you, chosen under Script Source. Held here as an object URL
   * and handed to the recorder; scenes are made by the recorder, which has the
   * script and shape, when "Make scenes" bumps scenesRequest.
   */
  const [behindClip, setBehindClip] = useState<{ url: string; name: string; isScenes: boolean } | null>(null);
  const [scenesRequest, setScenesRequest] = useState(0);
  const [scenesBusy, setScenesBusy] = useState(false);
  /** "Bring my photos to life" in the AI scenes tile: optional, off until ticked (2026-12-10). */
  const [scenesUsePhotos, setScenesUsePhotos] = useState(false);
  const scenesPhotoRef = useRef<HTMLInputElement>(null);
  const [cameraScriptWords, setCameraScriptWords] = useState(0);
  const behindPhotoRef = useRef<HTMLInputElement>(null);
  // "Just me": nothing behind you, even with photos attached (2026-10-21).
  const [behindJustMe, setBehindJustMe] = useState(false);
  // Audience, tone and why, folded under "More options" (2026-10-21).
  const [cameraMoreOpen, setCameraMoreOpen] = useState(false);
  function chooseBehindClip(next: { url: string; name: string; isScenes: boolean } | null) {
    setBehindClip((prev) => {
      if (prev && prev.url !== next?.url) URL.revokeObjectURL(prev.url);
      return next;
    });
    if (next) setBehindJustMe(false);
  }
  const [cameraPhotoUploading, setCameraPhotoUploading] = useState(false);
  /**
   * Which phase CameraRecorder is in.
   *
   * Its setup — the spoken brief, the market field, the photos and the doc
   * attach — is rendered by this page, above the recorder. So once the camera
   * opened, and again once a take was recorded and playing, every one of those
   * inputs was still sitting on screen above the result: the doc/URL attach
   * appearing "again" underneath a finished video. They fold away while the
   * camera has the screen and come back if the take is discarded.
   */
  const [cameraPhase, setCameraPhase] = useState<"script" | "camera" | "done">("script");
  /**
   * Where this tab's script comes from.
   *
   * There were four ways to get one and no hierarchy between them: a mic at
   * the top of the card, a "write from these" button inside the uploads box, a
   * "Spark with AI" link on the script itself, and — below Open Camera, past a
   * tips list, at the very bottom of nine sections — an audio drop zone that
   * transcribes a recording you already made. That last one is a script
   * source like the rest, and it was the least findable thing on the page.
   *
   * Asked once, up front, the way the listings tab asks how to get the
   * details in. Photos are not in the list: they are b-roll, not a script,
   * and stay available whichever way in you pick.
   */
  const [cameraSource, setCameraSource] = useState<"speak" | "uploads" | "audio" | "own" | "freestyle" | "like">("speak");
  /**
   * Arrived from an existing Spark with the script already written.
   *
   * The whole first half of this page asks what to make and where the words
   * should come from. Both were answered before the agent got here — they
   * pressed "Set Up The Take" on a finished script — so re-asking them reads
   * as having lost the work, and the one thing they came to do sits below two
   * screens of settled questions.
   */
  const [cameraHandoff, setCameraHandoff] = useState(false);
  // A video update for a seller (2026-10-15): which update it is for, read
  // from what Seller Update left, and the take once it has saved.
  const [sellerReturn, setSellerReturn] = useState<{ listingId: string; updateOn: string; address: string } | null>(null);
  const [sellerTakeId, setSellerTakeId] = useState<string | null>(null);
  const [sellerAdding, setSellerAdding] = useState(false);
  /**
   * Record here, or brand a clip already shot.
   *
   * Branding an existing clip re-records it in real time from a foreground
   * tab, which a phone cannot do — the screen locks, the tab suspends, and the
   * file comes out short. So the option is only offered on a pointer device
   * with a wide viewport, and recording in the app stays the answer everywhere
   * else. Checked after mount because there is no window on the server.
   */
  const [cameraMode, setCameraMode] = useState<"record" | "brand">("record");
  const [canBrandClips, setCanBrandClips] = useState(false);
  useEffect(() => {
    const desktop =
      window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      window.innerWidth >= 900;
    setCanBrandClips(desktop);
  }, []);
  const [cameraPdfUploading, setCameraPdfUploading] = useState(false);
  const [cameraPdfText, setCameraPdfText] = useState("");
  const [cameraPdfUrl, setCameraPdfUrl] = useState("");
  const [cameraPdfName, setCameraPdfName] = useState("");
  const [cameraPdfMode, setCameraPdfMode] = useState<DocMode>("upload");
  const [cameraPdfUrlInput, setCameraPdfUrlInput] = useState("");
  const [cameraPdfUrlExtracting, setCameraPdfUrlExtracting] = useState(false);
  const [cameraGeneratedScript, setCameraGeneratedScript] = useState("");
  const [cameraScriptGenerating, setCameraScriptGenerating] = useState(false);
  // The camera tab had no topic field at all — its only AI path was "write
  // from my uploads". The spoken brief supplies one.
  const [cameraVoiceTopic, setCameraVoiceTopic] = useState("");

  // Paste tab upload-based script generation
  const [pasteUploadGenerating, setPasteUploadGenerating] = useState(false);

  // Read on arrival, and again once a camera take is saved: that is what uses
  // the one free recording, and the card should say so without a reload.
  useEffect(() => {
    if (cameraPhase !== "script" && cameraPhase !== "done") return;
    fetch("/api/profile/allowance")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setAllowance({
          short: d.short ?? 0, long: d.long ?? 0, unlimited: !!d.unlimited,
          trialLocked: !!d.trialLocked, trialStarted: d.trialStarted !== false,
          freeBlogLeft: typeof d.freeBlogLeft === "number" ? d.freeBlogLeft : null,
          freeRecordingLeft: typeof d.freeRecordingLeft === "number" ? d.freeRecordingLeft : null,
          // Was dropped here, so admins were never let past a blank town
          // (found 2026-11-18): locationOk reads it.
          isAdmin: !!d.isAdmin,
        });
      })
      .catch(() => { /* the screen still works; it just cannot warn early */ });
  }, [cameraPhase]);

  useEffect(() => {
    const tab = searchParams.get("tab");
    const topic = searchParams.get("topic");
    const urlCity = searchParams.get("city");
    const urlState = searchParams.get("state");

    // ?tab= now reaches every tab. "paste" had no route in while it was a
    // sub-flow, so a link could land you on the parent and leave you to find
    // the toggle; there is no parent any more.
    if (tab === "camera") setInputMode("camera");
    else if (tab === "listing") { setInputMode("listing"); setLastSparkTab("listing"); }
    else if (tab === "paste" || tab === "script" || tab === "like") { setInputMode(tab); setLastSparkTab(tab); }
    if (topic) { setLocCustomTopic(topic); setInputMode("script"); setLastSparkTab("script"); }
    // Spark Studio opens on the step a link points at (2026-12-12).
    if (tab === "paste" || tab === "like") setStudio("script");
    else if (tab === "script" || topic) setStudio("topic");
    // The home page's "What buyers in your area ask AI" box left its first
    // question here (2026-10-23): it becomes the topic once, within a week.
    if (!topic) {
      try {
        const raw = localStorage.getItem("sr_pending_topic");
        if (raw) {
          localStorage.removeItem("sr_pending_topic");
          const pending = JSON.parse(raw) as { topic?: string; at?: number };
          if (pending.topic && pending.at && Date.now() - pending.at < 7 * 24 * 60 * 60 * 1000) {
            setLocCustomTopic(pending.topic);
            setInputMode("script");
            setLastSparkTab("script");
            setStudio("topic");
          }
        }
      } catch { /* storage unavailable */ }
    }

    // Said on the home screen: "create a blog about…". The voice panel works
    // out what was meant and goes ahead if it is complete. The parameter is
    // taken off the address straight away, so a refresh or the back button
    // does not carry out the same command a second time.
    // From the Video Business Card: open the Agent Intro (2026-10-30).
    if (searchParams.get("intro") === "1") setIntroOpen(true);

    const say = searchParams.get("say");
    if (say?.trim()) {
      // A whole command from the home screen runs as it always has.
      setStudio("off");
      setInputMode("script");
      setLastSparkTab("script");
      setVoiceCommand({ text: say.trim().slice(0, 1500), n: Date.now() });
      setCommandPending(true);
      router.replace("/create");
    }

    /**
     * The shape, when something elsewhere already decided it.
     *
     * The editor's "Set Up The Take" sends the format chosen on its own setup
     * step, because otherwise this screen started on its default and silently
     * changed a 16:9 Shorts into a 9:16 one — both are called Shorts, so the
     * swap is invisible until the take is recorded in the wrong shape.
     * Counted as touched, so it is treated as a real choice rather than a
     * default waiting to be made.
     */
    const urlPlatform = searchParams.get("platform");
    const urlLength = searchParams.get("length");
    if (urlPlatform === "reel" || urlPlatform === "youtube") {
      setLocPlatform(urlPlatform);
      setFormatTouched(true);
    }
    if (urlLength === "standard" || urlLength === "long") {
      setLocLength(urlLength);
      setFormatTouched(true);
    }

    // Handed off from the editor's "Record on Camera" button — the hook,
    // script and CTA it already generated, pre-filling the teleprompter
    // instead of the user copying each field over by hand.
    try {
      const handoff = sessionStorage.getItem("camera-record-script");
      // Read once and cleared, and only honoured beside a script just handed
      // over, so a camera opened later on its own never claims to be one.
      const sellerRaw = sessionStorage.getItem(SELLER_VIDEO_RETURN);
      if (sellerRaw) {
        sessionStorage.removeItem(SELLER_VIDEO_RETURN);
        try {
          const s = JSON.parse(sellerRaw);
          if (handoff && s?.listingId && s?.updateOn) setSellerReturn({ listingId: s.listingId, updateOn: s.updateOn, address: s.address ?? "" });
        } catch { /* not ours */ }
      }
      if (handoff) {
        setCameraGeneratedScript(handoff);
        sessionStorage.removeItem("camera-record-script");
        // Arriving to record something already written, not to start
        // something. The questions above — what are you making, where should
        // the words come from — were answered on the screen that sent us
        // here, and asking them again makes the take look unsaved.
        setCameraHandoff(true);
        // A script that arrived already written is not one we are about to
        // write. Left on "speak", the tab lit up "AI writes it · Say a topic"
        // and put a live voice-brief mic above a full teleprompter.
        setCameraSource("own");
      }
      // The MLS unbranded choice, made in the editor and read here.
      const unbrandedHandoff = sessionStorage.getItem("camera-record-unbranded");
      if (unbrandedHandoff !== null) {
        setCameraUnbranded(unbrandedHandoff === "1");
        sessionStorage.removeItem("camera-record-unbranded");
      }
      /**
       * The editor's photos, handed over with the script.
       *
       * Without this the editor's "I'll record it" and the listing form's
       * "Read it myself on camera" landed in the same recorder with different
       * results: one arrived with your twelve photos as b-roll, the other with
       * none, and nothing on either screen said so. They read as one choice
       * and now behave as one.
       *
       * Rehosted before use, like every other path into this recorder: a
       * canvas cannot record a third-party image, so a scraped photo has to be
       * copied into our storage first or the recording fails outright.
       */
      const photoHandoff = sessionStorage.getItem("camera-record-photos");
      if (photoHandoff) {
        sessionStorage.removeItem("camera-record-photos");
        const urls = (JSON.parse(photoHandoff) as unknown[]).filter(
          (u): u is string => typeof u === "string" && u.startsWith("http"),
        );
        if (urls.length) {
          void rehostPhotos(urls.slice(0, DIRECT_PHOTO_LIMIT)).then((safe) =>
            setCameraPhotos(
              safe.map((url, i) => ({ url, name: `Photo ${i + 1}`, preview: url })),
            ),
          );
        }
      }
    } catch { /* sessionStorage unavailable or bad JSON */ }

    const supabase = createClient();
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return;
      setUserId(user.id);
      supabase
        .from("profiles")
        .select("location_city, location_state, saved_markets, onboarding_done, heygen_voice_id, communities")
        .eq("id", user.id)
        .single()
        .then(({ data }) => {
          /**
           * The market is NOT seeded from Settings any more.
           *
           * Pre-filling it with the profile's home town meant the commonest
           * outcome was a video about a house in one place captioned with
           * another — the field looked answered, so nobody looked at it. It
           * starts empty and is required, so the answer is always this video's
           * answer. A ?city= in the URL still fills it, because that came from
           * a deliberate choice somewhere else in the app.
           *
           * profileHomeState is still read: it only backfills the two-letter
           * state once a city has been typed, which saves a keystroke without
           * ever naming a town for you.
           */
          if (data?.location_state) setProfileHomeState(data.location_state);
          if (Array.isArray(data?.communities)) setCommunities((data.communities as string[]).filter((c) => typeof c === "string" && c.trim()));
          // Seeded from Settings again, at the owner's ask (2026-10-15): the
          // city and state there fill Details, and can be changed. A city
          // named in the topic still replaces it (onSlots), and a ?city= from
          // elsewhere in the app wins over both.
          if (urlCity) setLocCity(urlCity);
          else if (data?.location_city) setLocCity((cur) => cur || data.location_city);
          if (urlState) setLocState(urlState);
          else if (!urlCity && data?.location_state) setLocState((cur) => cur || data.location_state);
          if (Array.isArray(data?.saved_markets)) {
            // Drop any malformed entries (null/missing city or state) so render-time
            // string ops like m.city.toLowerCase() can never throw and crash the page.
            const clean = (data.saved_markets as unknown[])
              .filter((m): m is { city: string; state: string } =>
                !!m && typeof (m as { city?: unknown }).city === "string" && typeof (m as { state?: unknown }).state === "string")
              .map((m) => ({ city: m.city, state: m.state }));
            setSavedMarkets(clean);
          }
          setOnboardingDone(!!(data as { onboarding_done?: boolean } | null)?.onboarding_done);
          setHasVoiceClone(!!(data as { heygen_voice_id?: string | null } | null)?.heygen_voice_id);
          setMarketLoaded(true);
        });
    });
  }, []); // eslint-disable-line

  // State always fills in alongside the city: a saved-market match wins,
  // otherwise the profile's home state backfills an empty state field so the
  // user never has to type it separately.
  useEffect(() => {
    const c = locCity.trim().toLowerCase();
    if (!c) return;
    const match = savedMarkets.find((m) => (m.city ?? "").toLowerCase() === c);
    if (match?.state) { setLocState(match.state); return; }
    if (!locState.trim() && profileHomeState) setLocState(profileHomeState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locCity, savedMarkets, profileHomeState]);

  async function processAudio(blob: Blob, durationSeconds: number, title = "New Recording") {
    setStep("uploading");
    try {
      const formData = new FormData();
      // The extension decides how the file is stored and what it is served
      // back as, so it has to match what the blob actually is. WAV arriving
      // here named .webm was stored as a WebM and handed to transcription as
      // one — it worked only because the decoder sniffs the bytes anyway.
      const ext = blob.type.includes("wav") ? "wav"
        : blob.type.includes("mpeg") || blob.type.includes("mp3") ? "mp3"
        : blob.type.includes("mp4") ? "mp4"
        : "webm";
      formData.append("audio", blob, `recording.${ext}`);
      formData.append("title", title);
      formData.append("duration", String(durationSeconds));

      const uploadRes = await fetch("/api/voice/upload", { method: "POST", body: formData });
      const uploadBody = await safeJson(uploadRes);
      if (!uploadRes.ok) throw new Error((uploadBody.error as string) || `Upload failed (${uploadRes.status})`);
      const { recording, signedUrl } = uploadBody as { recording: { id: string }; signedUrl: string };
      setRecordingId(recording.id);
      setStep("transcribing");

      const transcribeRes = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordingId: recording.id, signedUrl }),
      });
      const transcribeBody = await safeJson(transcribeRes);
      if (!transcribeRes.ok) throw new Error((transcribeBody.error as string) || `Transcription failed (${transcribeRes.status})`);
      setTranscript((transcribeBody as { transcript: string }).transcript);
      setStep("done");
      toast.success("Voice transcribed! Review and generate your video.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
      setStep("input");
    }
  }

  function handleFileSelected(file: File) { setUploadedFile(file); }

  async function handleContinue() {
    if (!uploadedFile) return;
    const title = uploadedFile.name.replace(/\.[^/.]+$/, "");

    // A video is reduced to its speech before it goes anywhere.
    //
    // Only the words are wanted here — the footage is discarded either way —
    // so uploading the video itself would be sending hundreds of megabytes to
    // have a couple of minutes of talking read out of it. Decoding in the
    // browser turns that into a few megabytes of 16 kHz mono, which is why
    // video can be allowed at all: the request body limit that caps audio at
    // 50 MB never comes near it.
    if (isVideoFile(uploadedFile)) {
      setStep("uploading");
      try {
        const speech = await extractSpeechWav(uploadedFile);
        await processAudio(speech, 0, title);
      } catch (err) {
        toast.error(
          err instanceof ClipAudioUnavailable
            ? `${err.message} Try exporting it as an audio file instead.`
            : err instanceof Error ? err.message : "Could not read that video's audio",
        );
        setStep("input");
      }
      return;
    }

    await processAudio(uploadedFile, 0, title);
  }

  async function handleCameraPhotosUpload(files: FileList) {
    const remaining = DIRECT_PHOTO_LIMIT - cameraPhotos.length;
    if (remaining <= 0) return;
    const toUpload = Array.from(files).slice(0, remaining);
    setCameraPhotoUploading(true);
    try {
      const { uploaded, failed } = await uploadVideoPhotos(toUpload);
      const results = uploaded.map(({ url, name }) => ({ url, name, preview: url }));
      setCameraPhotos((prev) => [...prev, ...results].slice(0, DIRECT_PHOTO_LIMIT));
      const msg = photoBatchMessage(uploaded.length, failed);
      if (msg.ok) toast.success(msg.ok);
      if (msg.error) toast.error(msg.error, { duration: 7000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      setCameraPhotoUploading(false);
    }
  }

  function removeCameraPhoto(index: number) {
    setCameraPhotos((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleCameraPdfUpload(file: File) {
    setCameraPdfUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      // All of it. The teleprompter script is written from this, and the
      // default extract is the first 5,000 characters.
      formData.append("maxChars", String(SOURCE_CHAR_LIMIT));
      const res = await fetch("/api/ai/extract-pdf", { method: "POST", body: formData });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to extract PDF");
      setCameraPdfText(body.text as string);
      setCameraPdfUrl(body.url as string);
      setCameraPdfName(body.name as string);
      toast.success("PDF attached and content extracted!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to process PDF");
    } finally {
      setCameraPdfUploading(false);
    }
  }

  async function handleGenerateVideo() {
    if (!recordingId) return;
    if (cameraPhotos.length > 0 || cameraPdfUrl) {
      try {
        sessionStorage.setItem("camera-uploads", JSON.stringify({
          photos: cameraPhotos.map((p) => ({ url: p.url, name: p.name, preview: p.url })),
          pdfText: cameraPdfText,
          pdfUrl: cameraPdfUrl,
          pdfName: cameraPdfName,
        }));
      } catch { /* sessionStorage unavailable */ }
    }
    // The market travels with the recording. The field above says it sets the
    // channel CTA and the end card, but this route never sent it and the
    // script API fell back to the profile's home city — a Willow Grove
    // listing went out saying Blue Bell.
    const marketQs = locCity.trim() && locState.trim()
      ? `&city=${encodeURIComponent(locCity.trim())}&state=${encodeURIComponent(locState.trim())}`
      : "";
    router.push(`/create/${recordingId}?source=recording${marketQs}`);
  }

  async function persistMarkets(markets: { city: string; state: string }[]) {
    if (!userId) return;
    const supabase = createClient();
    await supabase.from("profiles").update({ saved_markets: markets }).eq("id", userId);
  }

  function addMarket(city: string, state: string) {
    const c = city.trim(), s = state.trim().toUpperCase();
    if (!c || !s) return;
    if (savedMarkets.some(m => (m.city ?? "").toLowerCase() === c.toLowerCase() && (m.state ?? "").toUpperCase() === s)) return;
    const updated = [...savedMarkets, { city: c, state: s }];
    setSavedMarkets(updated);
    persistMarkets(updated);
  }

  /**
   * Remembers an audience that is not one of the built-in ones, so "people
   * relocating" is in the picker next time rather than something you have to
   * say again. On the account, so it is there on every device.
   *
   * Returns the name as the picker knows it: "first responders" said aloud is
   * the "First responders" already on the list, not a second entry beside it.
   */
  function rememberAudience(raw: string): string {
    return addAudience(raw) || raw;
  }

  /** The typed audience: added to the list and chosen for this video. */
  function commitAudience() {
    const name = addAudience(audienceDraft);
    if (!name) return;
    setLocAudience(name);
    setAudienceAdding(false);
    setAudienceDraft("");
  }

  function removeMarket(city: string, state: string) {
    const updated = savedMarkets.filter(m => !(m.city === city && m.state === state));
    setSavedMarkets(updated);
    persistMarkets(updated);
  }

  /**
   * `spoken` carries values straight from the voice session. Its onReady and
   * onSlots fire in the same tick, so anything read back from React state
   * here would be a render behind — and one utterance carrying the whole
   * brief plus the wake word is exactly when that state is still empty.
   */
  async function handleGenerateScript(spoken?: {
    city?: string | null; state?: string | null; topic?: string | null;
    audience?: string | null; tone?: string | null; purpose?: string | null;
    length?: "standard" | "long" | null; platform?: "reel" | "youtube" | null;
    output?: "blog" | "video" | null; onScreen?: "avatar" | "voice_only" | "camera" | "scenes" | null;
    emailId?: string | null;
    /** "Avatar in circle", chosen on the page before the script is written. */
    avatarStyle?: "circle";
  }) {
    const city = (spoken?.city ?? locCity).trim();
    const state = (spoken?.state ?? locState).trim();
    // What was said wins over which tile was pressed: "create a blog about…"
    // is a blog whatever this page happened to be set to.
    const asBlog = spoken?.output ? spoken.output === "blog" : blogOnly;
    const length = spoken?.length ?? locLength;
    // Long form renders landscape only, said or picked.
    const platform = length === "long" ? "youtube" : (spoken?.platform ?? locPlatform);
    // What they brought with them. It used to count only for a blog: the
    // video route had no way to attach anything, so a forwarded market report
    // could become an article and never a script.
    let attached = blogSrcText.trim();
    let attachedName = blogSrcName.trim();
    let ownWriting = blogSrcMode === "text";
    // "From my Ambler market report email", said aloud. The page may not have
    // it attached yet: a spoken command names the email and says go at once.
    if (spoken?.emailId && spoken.emailId !== blogSrcEmailId) {
      try {
        const article = await openEmail(spoken.emailId);
        attachEmail(article, { quiet: true });
        attached = article.text.trim();
        attachedName = article.subject.trim();
        ownWriting = false;
      } catch {
        toast.error("Couldn't open that email, so this is being written from the topic alone.");
      }
    }
    // An attached article stands in for a typed topic — its own subject is
    // what the piece is about. Falls back to the file or page name, and then to
    // a plain description, because the writer needs a subject line either way.
    const topic = (spoken?.topic ?? locCustomTopic).trim()
      || (attached ? (attachedName || "the attached article") : "");
    // No market gate any more — the topic carries its own location, and the
    // saved market is only a fallback for topics that name no place.
    if (!topic) {
      return toast.error("Please enter or pick a topic");
    }
    if (city && state) addMarket(city, state);
    setLocGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-location-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoType: "custom",
          // A fallback only. If the topic names a place, that place wins —
          // see buildCustomRequest in lib/api/perplexity-prompts.ts.
          city,
          state,
          // A template picked before the location was filled says "your city".
          // Re-resolving here means the order the two were done in stops
          // mattering.
          customTopic: (topicTemplateRaw
            ? substitutePlaceholders(topicTemplateRaw, city, state)
            : topic
          ).trim(),
          // What the agent brought with them, when they brought something. The
          // writer covers its ground in their voice rather than copying it —
          // see buildCustomRequest for the rules it is handed with.
          // Their own draft is edited and expanded; someone else's piece is
          // covered and rewritten. The writer is told which it is.
          ...(attached && { sourceText: attached, sourceIsOwn: ownWriting, sourceUrl: linkFor(blogSrcLink, attached) }),
          audience: spoken?.audience || locAudience || undefined,
          tone: spoken?.tone || locTone || undefined,
          ctaPreference: locCta || undefined,
          purpose: spoken?.purpose || locPurpose || undefined,
          community: briefFields().community,
          videoLength: length,
          videoPlatform: platform,
          ...(platform === "reel" && length !== "long" && !asBlog && { shortScript: true }),
          ...(spoken?.avatarStyle === "circle" && !asBlog && { avatarStyle: "circle", renderMode: "avatar_voice" }),
          // Who is on screen, when the brief said. Saved on the project, so
          // the setup step opens on it instead of on its default.
          ...(spoken?.onScreen === "voice_only" ? { renderMode: "voice_only" }
            : spoken?.onScreen === "avatar" ? { renderMode: "avatar_voice" } : {}),
          // An article and no video. What the one free blog before the free
          // video is spent on; the article that rides with a video is not.
          ...(asBlog && { blogOnly: true }),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || `Script generation failed (${res.status})`);
      // The article comes back with the script, in the same call, for the same
      // nothing — so the blog route has no more work to do and goes straight
      // to the Share Kit rather than through a setup step for a video nobody
      // asked for. The project is saved either way and shows in My Content
      // under Drafts, so the article is findable again later.
      const proj = data.project as { id: string; ai_script?: Record<string, unknown> | null };
      const ai = proj.ai_script ?? {};
      // Into the chat (2026-11-18, the owner's approved mockup): two versions
      // to pick from, then changes, then Make my video / Make my blog. The
      // draft is already saved, so leaving here loses nothing.
      setTopicChat({
        projectId: proj.id,
        topic,
        first: { title: String(ai.title ?? ""), hook: String(ai.hook ?? ""), script: String(ai.script ?? "") },
        asBlog,
        hadBlog: !!String(ai.blog_body ?? "").trim(),
        caption: String(ai.description ?? ""),
        tags: Array.isArray(ai.hashtags) ? (ai.hashtags as unknown[]).map(String) : [],
      });
      setTimeout(() => document.getElementById("spark-composer")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLocGenerating(false);
    }
  }

  /** Move a photo within one of the {url,name,preview} arrays. */
  function reorder<T>(list: T[], from: number, to: number): T[] {
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  }

  async function handlePastePhotosUpload(files: FileList) {
    const remaining = DIRECT_PHOTO_LIMIT - pastePhotos.length;
    if (remaining <= 0) return;
    const toUpload = Array.from(files).slice(0, remaining);
    setPastePhotoUploading(true);
    try {
      const { uploaded, failed } = await uploadVideoPhotos(toUpload);
      const results = uploaded.map(({ url, name }) => ({ url, name, preview: url }));
      setPastePhotos((prev) => [...prev, ...results].slice(0, DIRECT_PHOTO_LIMIT));
      const msg = photoBatchMessage(uploaded.length, failed);
      if (msg.ok) toast.success(msg.ok);
      if (msg.error) toast.error(msg.error, { duration: 7000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Photo upload failed");
    } finally {
      setPastePhotoUploading(false);
    }
  }

  function removePastePhoto(index: number) {
    setPastePhotos((prev) => prev.filter((_, i) => i !== index));
  }

  async function handlePastePdfUpload(file: File) {
    setPastePdfUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      // The whole article when it is the thing being summarised, rather than the
      // 5,000-character reference-doc extract. Same figure the URL import asks
      // for on this route.
      // And the whole document when AI is writing from it, up to what the
      // writer reads. The default is the first 5,000 characters.
      formData.append("maxChars", pasteSource === "blog" || pasteSource === "own" ? "20000" : String(SOURCE_CHAR_LIMIT));
      const res = await fetch("/api/ai/extract-pdf", { method: "POST", body: formData });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to extract PDF");
      // Word for word: the PDF's text is the script itself (2026-11-11).
      if (pasteSource === "own") {
        setPasteScript(body.text as string);
        toast.success("PDF text is in Your Script.");
        return;
      }
      setPastePdfText(body.text as string);
      // In blog mode the PDF IS the source material, so it fills the box about
      // to be summarised — the same thing fetching a URL does. Without this the
      // PDF attached silently and the box stayed empty.
      if (pasteSource === "blog") setPasteBlogText(body.text as string);
      setPastePdfUrl(body.url as string);
      setPastePdfName(body.name as string);
      toast.success(
        pasteSource === "blog"
          ? "PDF read — its text is in the box below."
          : "PDF attached and content extracted!",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to process PDF");
    } finally {
      setPastePdfUploading(false);
    }
  }

  /**
   * An article the agent forwarded to their import address.
   *
   * Lands in the same two places the URL import does: the article box in blog
   * mode, where it is the source material about to be summarised, and the
   * attachment slot, where it is background for the AI writer. Its images join
   * the b-roll — they were copied into our own storage when the email arrived,
   * so unlike scraped photos they need no rehosting here.
   */
  function handlePasteEmailPick(article: PickedEmailArticle) {
    // Word for word: the email's article is the script itself (2026-11-11).
    const ownWords = pasteSource === "own";
    if (ownWords) setPasteScript(article.text);
    else {
      setPastePdfText(article.text);
      // Not a real URL — nothing fetches this. It is how the attachment slot
      // knows something is attached, and it names what that something is.
      setPastePdfUrl(`email:${article.id}`);
      setPastePdfName(article.subject);
    }
    if (pasteSource === "blog") setPasteBlogText(article.text);
    if (article.imageUrls.length > 0) {
      setPastePhotos((prev) => {
        const room = 12 - prev.length;
        const add = article.imageUrls.slice(0, room).map((url) => ({ url, name: "From email", preview: url }));
        return [...prev, ...add];
      });
    }
    const withPhotos = article.imageUrls.length > 0
      ? `, ${article.imageUrls.length} image${article.imageUrls.length === 1 ? "" : "s"} attached`
      : "";
    toast.success(ownWords
      ? `"${article.subject}" is in Your Script${withPhotos}.`
      : `Brought in "${article.subject}" — ${article.words.toLocaleString()} words${withPhotos}.`);
  }

  function handleCameraEmailPick(article: PickedEmailArticle) {
    setCameraPdfText(article.text);
    setCameraPdfUrl(`email:${article.id}`);
    setCameraPdfName(article.subject);
    if (article.imageUrls.length > 0) {
      setCameraPhotos((prev) => {
        const room = 12 - prev.length;
        const add = article.imageUrls.slice(0, room).map((url) => ({ url, name: "From email", preview: url }));
        return [...prev, ...add];
      });
    }
    toast.success(`Brought in "${article.subject}" — ${article.words.toLocaleString()} words.`);
  }

  /**
   * The three ways material reaches the article writer.
   *
   * All three land in the same place — blogSrcText, sent as sourceText when the
   * article is written. The name is what the pill shows, and doubles as the
   * topic when the agent never typed one: a forwarded piece already has a
   * subject line saying what it is about.
   */
  async function handleBlogSrcPdf(file: File) {
    setBlogSrcUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      // All of it the writer will read: this PDF is what gets written from.
      formData.append("maxChars", String(SOURCE_CHAR_LIMIT));
      const res = await fetch("/api/ai/extract-pdf", { method: "POST", body: formData });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to extract PDF");
      setBlogSrcText(body.text as string);
      setBlogSrcName(body.name as string);
      setBlogSrcEmailId(null);
      toast.success(`PDF read — your ${blogOnly ? "article" : "script"} will be written from it.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to process PDF");
    } finally {
      setBlogSrcUploading(false);
    }
  }

  async function handleBlogSrcUrl() {
    if (!blogSrcUrlInput.trim()) return;
    setBlogSrcFetching(true);
    try {
      const res = await fetch("/api/ai/extract-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: blogSrcUrlInput.trim(), maxChars: SOURCE_CHAR_LIMIT }),
      });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to fetch URL");
      setBlogSrcText(body.text as string);
      setBlogSrcLink({ url: String(body.url || blogSrcUrlInput.trim()), text: String(body.text ?? "") });
      try { setBlogSrcName(new URL(body.url as string).hostname.replace("www.", "")); } catch { setBlogSrcName("Web page"); }
      setBlogSrcEmailId(null);
      toast.success(`Page read — your ${blogOnly ? "article" : "script"} will be written from it.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to fetch URL");
    } finally {
      setBlogSrcFetching(false);
    }
  }

  /**
   * Writing the agent pasted in — a draft, an old post, notes, a script they
   * wrote for something else. The one route where there is no name to show, so
   * the pill says what it is and the topic is left to them: a paste carries no
   * subject line to borrow.
   */
  /**
   * Publish the attached article as it stands.
   *
   * Deliberately not routed through the writer: nothing is researched and no
   * sentence of theirs is touched. It lands on the same Share Kit a generated
   * article does, so the only difference is who wrote the words.
   */
  async function handleImportArticleAsIs() {
    const article = blogSrcText.trim();
    if (!article) return;
    setBlogImporting(true);
    try {
      const res = await fetch("/api/ai/import-article", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: article,
          title: locCustomTopic.trim() || blogSrcName,
          city: locCity.trim(),
          state: locState.trim(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Could not import that article");
      const projectId = (data.project as { id: string }).id;
      toast.success(
        data.headingsAdded
          ? "Article saved, with headings added. Your text is unchanged."
          : "Article saved exactly as you wrote it.",
      );
      router.push(`/create/${projectId}?source=location&step=5`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not import that article");
    } finally {
      setBlogImporting(false);
    }
  }

  function handleBlogSrcText(text: string) {
    setBlogSrcText(text);
    const words = text.trim().split(/\s+/).length;
    setBlogSrcName(`Your text · ${words.toLocaleString()} words`);
    setBlogSrcEmailId(null);
    toast.success(`Saved. Your ${blogOnly ? "article" : "script"} will be written from this.`);
  }

  /** Puts the source away: what is attached, and which email it was. */
  function clearSource() {
    setBlogSrcText("");
    setBlogSrcName("");
    setBlogSrcUrlInput("");
    setBlogSrcEmailId(null);
  }

  /** One forwarded email, opened once however many callers ask for it. */
  function openEmail(id: string): Promise<PickedEmailArticle> {
    const pending = emailFetches.current.get(id);
    if (pending) return pending;
    const fetching = fetchEmailArticle(id);
    emailFetches.current.set(id, fetching);
    // A failure is not remembered, so the next ask tries again.
    fetching.catch(() => emailFetches.current.delete(id));
    return fetching;
  }

  /**
   * Attaches a forwarded email as the source, on whichever route is showing.
   * `quiet` is for when it was asked for out loud: the brief has already said
   * so in its reply, and a toast would say it twice.
   */
  function attachEmail(article: PickedEmailArticle, opts?: { quiet?: boolean; kind?: "blog" | "video" }) {
    setBlogSrcMode("email");
    setBlogSrcText(article.text);
    setBlogSrcName(article.subject);
    setBlogSrcEmailId(article.id);
    // The subject becomes the topic when there isn't one, so the brief is
    // complete the moment something is picked. Never overwrites a typed topic.
    if (!locCustomTopic.trim()) {
      setLocCustomTopic(article.subject);
      setTopicTemplateRaw(null);
    }
    if (opts?.quiet) {
      // Said aloud: "create a blog from my … email" asks for one to be
      // written. The blog route's default is to publish what is attached
      // unchanged, which would have saved the raw report as the article.
      setBlogSrcUse("rewrite");
      return;
    }
    const asBlog = opts?.kind ? opts.kind === "blog" : blogOnly;
    toast.success(`"${article.subject}" will be the source for your ${asBlog ? "article" : "script"}.`);
  }

  function handleBlogSrcEmail(article: PickedEmailArticle) {
    attachEmail(article);
    void fillPlaceFromSubject(article.subject);
  }

  /**
   * The town, when the subject line names one and none has been set.
   *
   * "Ambler market report 10/5/2026" says where it is about, and the page was
   * still asking for the city and state before it would carry on. A saved
   * market is matched in the browser; anything else is asked of the brief,
   * which already reads place names for the mic.
   *
   * Only a town the subject itself names is used. The brief falls back to the
   * account's home market when no place is said, and this page deliberately
   * never names a town for you.
   */
  async function fillPlaceFromSubject(subject: string, opts?: { paste?: boolean }) {
    // "Use my content" keeps a market of its own, asked beside
    // its script. Filled the same way, and the same way only when empty.
    const place = (city: string, state: string) => {
      setLocCity((prev) => (prev.trim() ? prev : city));
      setLocState((prev) => (prev.trim() ? prev : state));
      if (opts?.paste) {
        setPasteCity((prev) => (prev.trim() ? prev : city));
        setPasteState((prev) => (prev.trim() ? prev : state));
      }
    };
    const already = opts?.paste
      ? pasteCity.trim() && pasteState.trim()
      : locCity.trim() && locState.trim();
    if (already) return;
    const hay = subject.toLowerCase();
    const saved = savedMarkets.find((m) => m.city && hay.includes(m.city.toLowerCase()));
    if (saved) {
      place(saved.city, saved.state);
      return;
    }
    try {
      const res = await fetch("/api/ai/brief-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turns: [{ role: "user", content: subject.slice(0, 300) }] }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const city = data?.slots?.city;
      const state = data?.slots?.state;
      if (typeof city !== "string" || typeof state !== "string") return;
      if (!hay.includes(city.toLowerCase())) return;
      // Not over anything typed while this was being worked out.
      place(city, state);
    } catch { /* the city and state fields are still there to fill in */ }
  }

  /**
   * Start a blog or a video from a forwarded email, from the list at the top
   * of the page. It sets the route up with the email attached and stops:
   * nothing is written until the button at the bottom is pressed.
   */
  function startFromEmail(article: PickedEmailArticle, kind: "blog" | "video") {
    // The same lock the blog tile has, with the same two answers.
    if (kind === "blog" && blogLocked) {
      if (trialNotStarted) {
        toast(BLOG_SPENT);
      } else {
        router.push("/billing");
      }
      return;
    }
    setBlogOnly(kind === "blog");
    if (kind === "blog") {
      setInputMode("script");
      setLastSparkTab("script");
      // As the blog tile does: the format picker is hidden on this route.
      setLocLength("standard");
      setBlogSrcOpen(true);
      // "Make a blog" from a forwarded report means write one. Publishing it
      // unchanged is still one tap away, on the card this opens.
      setBlogSrcUse("rewrite");
      attachEmail(article, { kind });
      void fillPlaceFromSubject(article.subject);
    } else {
      // A video from something that already exists has one home, "Use my
      // content", so this opens it with the email attached
      // and AI set to write from it. Nothing is written until its own button
      // is pressed, and the script comes back to be read before anything else.
      setInputMode("paste");
      setLastSparkTab("paste");
      setPasteSource("ai");
      setPastePdfMode("email");
      handlePasteEmailPick(article);
      void fillPlaceFromSubject(article.subject, { paste: true });
    }
    // After the route has drawn, bring what was just attached into view.
    setTimeout(() => {
      document.getElementById("spark-source")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 150);
  }

  async function handlePasteUrlExtract() {
    if (!pastePdfUrlInput.trim()) return;
    setPastePdfUrlExtracting(true);
    try {
      const res = await fetch("/api/ai/extract-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Summarising a whole post needs the whole post. The default 5,000
        // characters is about 800 words, which truncates a normal blog before
        // the summariser ever sees the end of it.
        body: JSON.stringify({
          url: pastePdfUrlInput.trim(),
          maxChars: pasteSource === "blog" || pasteSource === "own" ? 20000 : SOURCE_CHAR_LIMIT,
        }),
      });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to fetch URL");
      // Word for word (2026-11-11, the owner's ask): the article IS the script,
      // so it fills Your Script as written and is not attached as well.
      const ownWords = pasteSource === "own";
      setPasteLink({ url: String(body.url || pastePdfUrlInput.trim()), text: String(body.text ?? "") });
      if (ownWords) {
        setPasteScript(body.text as string);
        setPastePdfUrlInput("");
      } else {
      setPastePdfText(body.text as string);
      // In blog mode the fetched page IS the source material, so it goes
      // straight into the box you are about to summarise rather than sitting
      // in an attachment you would have to copy out of.
      if (pasteSource === "blog") setPasteBlogText(body.text as string);
      setPastePdfUrl(body.url as string);
      try { setPastePdfName(new URL(body.url as string).hostname.replace("www.", "")); } catch { setPastePdfName("URL"); }
      }
      const found = (Array.isArray(body.photoUrls) ? body.photoUrls as string[] : []);
      if (found.length > 0) {
        // Same reason as the camera tab: these come back on the listing site's
        // domain. Here it's the renderer that has to fetch them rather than a
        // canvas, so hotlink protection or an expired URL costs you the photo
        // silently. Copying them into our own storage removes the dependency.
        const usable = await rehostPhotos(found);
        setPastePhotos((prev) => {
          const room = 12 - prev.length;
          const add = usable.slice(0, room).map((url) => ({ url, name: "From page", preview: url }));
          return [...prev, ...add];
        });
      }
      const photosFound = found.length > 0 ? `, ${found.length} photo${found.length > 1 ? "s" : ""} found` : "";
      toast.success(ownWords ? `Article text is in Your Script${photosFound}.` : found.length > 0 ? `URL content extracted${photosFound}!` : "URL content extracted!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to fetch URL");
    } finally {
      setPastePdfUrlExtracting(false);
    }
  }

  /**
   * Summarise pasted source material into a script of the chosen length.
   *
   * The result lands in the same box you edit by hand, and nothing renders
   * until you press generate — so what you read is what gets spoken.
   */
  async function handleScriptFromBlog() {
    const source = pasteBlogText.trim();
    if (!source) return;
    setPasteBlogGenerating(true);
    try {
      const res = await fetch("/api/ai/script-from-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The budget, not the raw cap. The closing ask is appended to the
        // narration and counted against the same limit, so summarising to the
        // cap produced a script that was over the moment it arrived — the
        // warning fired on words this button had just written.
        body: JSON.stringify({
          text: source,
          length: pasteScriptLength,
          budget: pasteScriptBudget,
          sourceUrl: linkFor(pasteLink, source),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Couldn't turn that into a script");
      setPasteScript(data.script as string);
      // The summariser also returns a question-form headline. Only used when
      // the title field is still empty — a title the user typed themselves is
      // theirs, and overwriting it would undo work they can't see happening.
      const suggested = String(data.title ?? "").trim();
      if (suggested && !pasteTitle.trim()) setPasteTitle(suggested);
      const words = Number(data.words ?? 0);
      setPasteSummarised(words);
      toast.success(`Script ready — ${words.toLocaleString()} words, about ${data.minutes} min. Read it over before you generate.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't turn that into a script");
    } finally {
      setPasteBlogGenerating(false);
    }
  }

  async function handleCameraUrlExtract() {
    if (!cameraPdfUrlInput.trim()) return;
    setCameraPdfUrlExtracting(true);
    try {
      const res = await fetch("/api/ai/extract-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: cameraPdfUrlInput.trim(), maxChars: SOURCE_CHAR_LIMIT }),
      });
      const body = await safeJson(res);
      if (!res.ok) throw new Error((body?.error as string) || "Failed to fetch URL");
      setCameraPdfText(body.text as string);
      setCameraLink({ url: String(body.url || cameraPdfUrlInput.trim()), text: String(body.text ?? "") });
      setCameraPdfUrl(body.url as string);
      try { setCameraPdfName(new URL(body.url as string).hostname.replace("www.", "")); } catch { setCameraPdfName("URL"); }
      const found = (Array.isArray(body.photoUrls) ? body.photoUrls as string[] : []);
      if (found.length > 0) {
        // Scraped photos live on the listing site's domain, which makes them
        // unusable as b-roll — the recorder cannot draw a cross-origin image
        // without tainting the canvas and breaking the recording outright.
        // Copy them into our own storage first; failures come back unchanged
        // and simply won't appear as b-roll.
        const usable = await rehostPhotos(found);
        setCameraPhotos((prev) => {
          const room = 12 - prev.length;
          const add = usable.slice(0, room).map((url) => ({ url, name: "From page", preview: url }));
          return [...prev, ...add];
        });
      }
      toast.success(found.length > 0 ? `URL content extracted, ${found.length} photo${found.length > 1 ? "s" : ""} found!` : "URL content extracted!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to fetch URL");
    } finally {
      setCameraPdfUrlExtracting(false);
    }
  }

  async function handleGenerateScriptFromPasteUploads() {
    setPasteUploadGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-camera-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Market goes with the request, not just onto the project afterwards.
        // It is asked above the script for exactly this reason — a script that
        // names no town cannot be given one by the CTA alone.
        body: JSON.stringify({
          pdfText: pastePdfText || undefined,
          sourceUrl: linkFor(pasteLink, pastePdfText),
          // The optional focus line (2026-10-24); the writer reads a topic
          // given with a source as "focus the script on this".
          ...(pasteAiTopic.trim() && { topic: pasteAiTopic.trim() }),
          photoCount: pastePhotos.length,
          length: pasteScriptLength,
          city: pasteCity.trim() || undefined,
          state: pasteState.trim() || undefined,
          ...briefFields(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Failed to generate script");
      setPasteScript(data.script as string);
      toast.success("Script ready. Review and edit before generating your video.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate script");
    } finally {
      setPasteUploadGenerating(false);
    }
  }

  /**
   * Cut a pasted script down to what the renderer will actually speak.
   *
   * Offered only past the long-video maximum, where there is no longer a
   * length to switch to: the render-time clamp stops at a sentence boundary
   * and drops everything after it, so the choice is between cutting on purpose
   * and being cut silently.
   *
   * The script in the box is replaced, and the toast carries an Undo — these
   * are the user's own words, and a rewrite they did not like should cost one
   * click to reverse rather than a retype.
   */
  async function shortenPastedScript() {
    const original = pasteScript;
    setPasteShortening(true);
    try {
      const res = await fetch("/api/ai/shorten-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The budget, not the raw cap — the CTA is appended to the narration
        // and counted against the same limit, so cutting to the cap would
        // still lose the tail once it is added.
        body: JSON.stringify({
          script: original,
          length: pasteScriptLength,
          budget: pasteScriptBudget,
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Couldn't shorten the script");
      setPasteScript(data.script as string);
      const removed = Number(data.removed ?? 0);
      toast(
        (t) => (
          <span className="text-sm">
            Shortened by {removed.toLocaleString()} words.{" "}
            <button
              onClick={() => { setPasteScript(original); toast.dismiss(t.id); }}
              className="font-semibold underline"
            >
              Undo
            </button>
          </span>
        ),
        { duration: 10000 },
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't shorten the script");
    } finally {
      setPasteShortening(false);
    }
  }

  /**
   * Teleprompter script from a topic the agent spoke, rather than from
   * uploads. Same endpoint — it already accepts either.
   *
   * `spoken` carries the market straight from the voice session for the same
   * reason handleGenerateScript takes it: onSlots and onReady fire in the same
   * tick, so locCity read back from state here would be a render behind.
   */
  async function handleCameraScriptFromTopic(
    topic: string,
    spoken?: { city?: string | null; state?: string | null },
  ) {
    if (!topic.trim()) return;
    const city = (spoken?.city ?? locCity).trim();
    const state = (spoken?.state ?? locState).trim();
    setCameraScriptGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-camera-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic,
          length: cameraScriptLength,
          city: city || undefined,
          state: state || undefined,
          // Half of "unbranded" is the spoken call to action, and only the
          // script writer can leave that out. The recorder sent this; these
          // two page-level routes did not, so a ticked box suppressed the
          // overlays and still produced a script ending in "give me a call".
          unbranded: cameraUnbranded,
          ...briefFields(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Failed to generate script");
      setCameraGeneratedScript(data.script as string);
      toast.success("Script ready. It's loaded in your teleprompter.");
      // The topic is at the top of the page and the button is in the bar at
      // the bottom; the script lands in between, usually off screen.
      setTimeout(() => {
        document.getElementById("camera-script")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 150);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate script");
    } finally {
      setCameraScriptGenerating(false);
    }
  }

  async function handleGenerateScriptFromCameraUploads() {
    setCameraScriptGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-camera-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfText: cameraPdfText || undefined,
          sourceUrl: linkFor(cameraLink, cameraPdfText),
          photoCount: cameraPhotos.length,
          length: cameraScriptLength,
          city: locCity.trim() || undefined,
          state: locState.trim() || undefined,
          unbranded: cameraUnbranded,
          ...briefFields(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Failed to generate script");
      setCameraGeneratedScript(data.script as string);
      toast.success("Script ready. It's now loaded in your teleprompter below.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate script");
    } finally {
      setCameraScriptGenerating(false);
    }
  }

  async function handlePasteScript() {
    if (!pasteScript.trim()) return toast.error("Please paste or type your script first");
    setPasteGenerating(true);
    try {
      if (pastePhotos.length > 0 || pastePdfUrl) {
        try {
          sessionStorage.setItem("paste-uploads", JSON.stringify({
            photos: pastePhotos.map((p) => ({ url: p.url, name: p.name, preview: p.url })),
            pdfText: pastePdfText,
            pdfUrl: pastePdfUrl,
            pdfName: pastePdfName,
          }));
        } catch { /* sessionStorage unavailable */ }
      }
      const res = await fetch("/api/ai/paste-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: pasteTitle || undefined,
          script: pasteScript,
          hook: pasteHook.trim() || undefined,
          city: pasteCity || undefined,
          state: pasteState || undefined,
          // The length chosen here, carried to the project so the setup step
          // opens on it. Without this the editor always preset Shorts, and a
          // 1,100-word pasted script landed on a 400-word format that would
          // trim it — the choice made on this screen reaching nothing.
          length: pasteScriptLength,
          // Their own finished words (word for word): My voice learns from them.
          ownWords: pasteSource === "own",
          // The page the script came from: linked at the top of the description.
          sourceUrl: linkFor(pasteLink, pasteScript, pasteBlogText, pastePdfText),
          // From Spark Studio only: what Publish pre-ticks.
          ...(studioPasteRef.current && { postPlatforms: studioPlatforms }),
          ...briefFields(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || `Failed (${res.status})`);
      router.push(`/create/${(data.project as { id: string }).id}?source=paste${studioPasteRef.current?.web ? "&web=1" : ""}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setPasteGenerating(false);
    }
  }

  async function handleAiWriteForPaste() {
    if (!pasteAiTopic.trim()) return;
    setPasteAiGenerating(true);
    try {
      const res = await fetch("/api/ai/generate-camera-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: pasteAiTopic,
          length: pasteScriptLength,
          city: pasteCity.trim() || undefined,
          state: pasteState.trim() || undefined,
          ...briefFields(),
        }),
      });
      const data = await safeJson(res);
      if (!res.ok) throw new Error((data.error as string) || "Failed");
      setPasteScript(data.script as string);
      if (!pasteTitle) setPasteTitle(pasteAiTopic);
      toast.success("Script ready. Review and edit before generating your video.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate script");
    } finally {
      setPasteAiGenerating(false);
    }
  }


  // The full template browser is collapsed until asked for — the design leads
  // with trending and formats, not all 29 templates at once.
  const [templatesOpen, setTemplatesOpen] = useState(false);
  // The unresolved "{city}, {state}" form of a picked template. Kept so that
  // choosing a template before filling the location still ends up with the
  // real place in it rather than a literal "your city".
  const [topicTemplateRaw, setTopicTemplateRaw] = useState<string | null>(null);
  // filter(Boolean) matters: "".split(/\s+/) is [""], which counts as one word
  // and made an empty box read "1 / 500".
  const pasteWordCount = pasteScript.trim().split(/\s+/).filter(Boolean).length;

  function openTemplates() {
    setTemplatesOpen(true);
    // Points at the spark panel, which now holds the full list in its picker —
    // the old expanding browser and its #topic-templates anchor are gone.
    setTimeout(
      () => document.getElementById("spark-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      0,
    );
  }

  const readyToContinue = step === "input" && inputMode === "camera" && !!uploadedFile;
  const locationSet = !!(locCity.trim() && locState.trim());
  // Admins may leave the city and state empty (2026-10-21, the owner's ask):
  // their own videos are often not about a town. Everyone else still needs one.
  const locationOk = locationSet || !!allowance?.isAdmin;
  useEffect(() => { if (marketLoaded && !locationOk) setTownNeeded(true); }, [marketLoaded, locationOk]);
  const isMarketSaved = savedMarkets.some(
    m => (m.city ?? "").toLowerCase() === locCity.trim().toLowerCase() && (m.state ?? "").toUpperCase() === locState.trim().toUpperCase()
  );
  // The two things step 1 actually needs before it can hand over. An attached
  // article counts as the topic: it already says what the piece is about, and
  // asking someone to summarise in a sentence what they just handed over is
  // asking twice.
  const blogSourceReady = blogOnly && !!blogSrcText.trim();
  /**
   * The four ways in, described once. The blog route and the video route show
   * the same control over the same attachment, so a piece attached on one is
   * still attached, and still visible, on the other.
   */
  const sourceDoc: DocAttachment = {
    mode: blogSrcMode,
    onModeChange: setBlogSrcMode,
    attached: !!blogSrcText,
    attachedName: blogSrcName,
    onClear: clearSource,
    uploading: blogSrcUploading,
    onUploadPdf: handleBlogSrcPdf,
    urlInput: blogSrcUrlInput,
    onUrlInputChange: setBlogSrcUrlInput,
    onFetchUrl: handleBlogSrcUrl,
    fetching: blogSrcFetching,
    onPickEmail: handleBlogSrcEmail,
    // Here it means "write from this", on either route. Pasting into the
    // script tab means "speak these words", which is a different job for the
    // same gesture and why that tab does not offer it.
    onPasteText: handleBlogSrcText,
  };
  /** Publishing what they attached, rather than writing something new from it. */
  const importingAsIs = blogSourceReady && blogSrcUse === "asis";
  const canContinue = locationOk && (!!locCustomTopic.trim() || !!blogSrcText.trim())
    && !locGenerating && !blogImporting;

  // Feeds the topbar's step chip and gradient rail. Deliberately mode-agnostic:
  // paste, listing and camera all move through the same processing states, and
  // "Step 1" is the page's own existing language for where you are.
  // Every tab writes a script; they just start from different material. The
  // rail read only the AI tab's state before, so it sat at "Step 1 · 10%"
  // through an entire paste or camera brief however much had been filled in.
  const anyGenerating =
    locGenerating || pasteGenerating || pasteUploadGenerating || cameraScriptGenerating;
  const tabReady =
    inputMode === "script" ? canContinue
      : inputMode === "camera" ? readyToContinue || !!cameraVoiceTopic.trim() || !!cameraGeneratedScript.trim()
        : inputMode === "paste" ? !!pasteScript.trim()
          : false;

  /**
   * A finished take never moves `step` — it stays "input" for the whole camera
   * flow — so the rail sat at "Step 1 · 10%" beside a recording that was saved
   * and on screen. cameraPhase is the thing that knows.
   */
  const cameraDone = inputMode === "camera" && cameraPhase === "done";
  const railLabel =
    step === "uploading" ? "Uploading"
      : step === "transcribing" ? "Transcribing"
        : step === "done" || cameraDone ? "Ready"
          : anyGenerating ? "Sparking"
            : "Step 1";
  const railPercent =
    step === "done" || cameraDone ? 100
      : step === "transcribing" ? 75
        : anyGenerating ? 60
          : step === "uploading" ? 50
            : tabReady ? 25
              : 10;
  usePublishCreateProgress(railLabel, railPercent);

  // Row 2 stays on screen once you start recording, or once you switch to
  // branding a clip you already shot — dimmed rather than unmounted. It used
  // to disappear, which was fine when it lived mid-card but moves the whole
  // page now that it sits at the top: everything below jumped up at the exact
  // moment you reached for Open Camera. Dimming also keeps the answer visible
  // while you record, where before there was nothing on screen saying where
  // your script had come from.
  const cameraSourceLocked =
    cameraPhase !== "script" || (cameraMode === "brand" && canBrandClips);

  // Recording yourself from a topic: "AI writes it" on the camera side.
  const cameraFromTopic = inputMode === "camera" && cameraSource === "speak";
  // Whether section 1, the topic box, feeds the route that is chosen. Only
  // "AI writes it" starts from a topic, on either side of row 2: rendered, or
  // filmed yourself. An attached piece, a listing and the camera's other
  // sources each say what the thing is about themselves. The camera side had
  // a topic box of its own in the camera card, a second one on the page, until
  // this one moved to the top and could do both jobs.
  // A Scenes Reel is the reel builder's third kind, shown as a card of its own.
  const scenesRoute = inputMode === "listing" && listingMode === "scenes" && !blogOnly;
  // Which of the box's four the page is on, for the strip under the box to
  // name. A listing or a photo reel is none of them: the box is off there.
  const selectedMake: BriefMake | null =
    inputMode === "listing" ? (scenesRoute ? "scenes" : null)
      : blogOnly ? "blog"
        : inputMode === "camera" ? "camera"
          : "video";

  /** A Scenes Reel from this brief: its form writes the script and stops for it to be read. */
  /** Makes the kind of video chosen, from the brief given or the page's own fields. */
  function runVideoKind(kind: "avatar" | "circle" | "scenes", sl: BriefSlots | null) {
    if (kind === "scenes") { startScenes(sl); return; }
    void handleGenerateScript({
      ...(sl ?? {}),
      onScreen: "avatar",
      ...(kind === "circle" && { avatarStyle: "circle" as const }),
    });
  }

  /**
   * Send or Next reached the point where the kind of video matters. Goes on
   * if one is chosen; otherwise holds the brief and shows where to choose.
   */
  function askVideoKind(sl: BriefSlots | null) {
    if (videoKind) { runVideoKind(videoKind, sl); return; }
    waitingSince.current = Date.now();
    setVideoKindOpen(true);
    setVideoChooser({ slots: sl });
    setTimeout(() => document.getElementById("video-kind")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
  }

  /** One of the three kinds was pressed. */
  function chooseVideoKind(kind: "avatar" | "circle" | "scenes") {
    setVideoKind(kind);
    const waiting = videoChooser;
    if (waiting) {
      setVideoChooser(null);
      // Only a brief that was just sent. One left waiting while the page was
      // changed around it is dropped: this press marks the choice, and the
      // next Send carries what the page says now.
      if (Date.now() - waitingSince.current < 2 * 60 * 1000) {
        runVideoKind(kind, waiting.slots);
        return;
      }
    }
    // Nothing waiting: this only marks the choice. Leaving a Scenes Reel
    // for an avatar video goes back to the script route.
    if (kind !== "scenes" && scenesRoute) {
      setInputMode("script");
      setLastSparkTab("script");
    }
  }

  /** Next, from the button at the bottom or from saying "Spark it". */
  /**
   * Make my video / Make my blog, from the topic chat. A version other than
   * the first means the article written with the first is out of date, so it
   * is rewritten from the chosen script: waited for when the blog is what
   * they asked for, in the background when it is the video.
   */
  async function makeFromChat(kind: "video" | "blog", changed: boolean, opts?: { setup?: boolean; web?: boolean }) {
    if (!topicChat || chatMaking) return;
    const { projectId, hadBlog } = topicChat;
    const rewrite = () => fetch("/api/ai/blog", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, force: true }), keepalive: true,
    }).catch(() => null);
    if (kind === "video" && topicChat.draftId) {
      // Sparklee's draft: she makes the video herself, as before, from the
      // version picked here. It comes back as a card to watch and approve.
      setChatMaking(true);
      try {
        const res = await fetch("/api/halo/approve", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftId: topicChat.draftId, make: true }),
        });
        const out = await safeJson(res);
        if (!res.ok) throw new Error((out.error as string) || "Couldn't start the video.");
        if (changed && hadBlog) void rewrite();
        toast.success("On it. I'm making the video now. It takes about 5 to 30 minutes, depending on the style, and I'll let you know. Watch it, then approve it to post.", { duration: 7000 });
        setTopicChat(null);
        setChatReady({ ready: false, changed: false });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Couldn't start the video.");
      } finally {
        setChatMaking(false);
      }
      return;
    }
    if (kind === "video") {
      if (changed && hadBlog) void rewrite();
      // From Spark Studio's Review the script is read already: on to the look.
      router.push(`/create/${projectId}?source=location${opts?.setup ? "&step=3" : ""}${opts?.web ? "&web=1" : ""}`);
      return;
    }
    setChatMaking(true);
    // Not written yet, or written for a version they passed on. The Share Kit
    // writes it on arrival when it is missing, so a refusal here is not fatal.
    if (changed || !hadBlog) await rewrite();
    router.push(`/create/${projectId}?source=location&step=5`);
  }

  function goNext() {
    // "Spark it" said, or Send pressed, in Spark Studio's topic box: next step.
    if (studioRef.current === "speak" || studioRef.current === "topic") {
      if (locCustomTopic.trim()) setStudio("you");
      return;
    }
    if (topicChat) {
      if (chatReady.ready) void makeFromChat(topicChat.asBlog ? "blog" : "video", chatReady.changed);
      return;
    }
    if (inputMode !== "script" || !canContinue) return;
    if (importingAsIs) { void handleImportArticleAsIs(); return; }
    // Which kind of video, where that is a question.
    if (!blogOnly && locLength !== "long" && !blogSrcText.trim()) { askVideoKind(null); return; }
    void handleGenerateScript();
  }

  function startScenes(sl: BriefSlots | null) {
    setBlogOnly(false);
    setInputMode("listing");
    setListingMode("scenes");
    if (sl?.topic) { setLocCustomTopic(sl.topic); setTopicTemplateRaw(null); }
    setScenesWriting(true);
    setScenesWrite(Date.now());
    setTimeout(() => document.getElementById("scenes-reel")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  }
  const topicApplies =
    (inputMode === "script" && !(blogOnly && blogSrcOpen))
    || (cameraFromTopic && !cameraSourceLocked)
    // A Scenes Reel starts from a topic too, and has no topic box of its own.
    || scenesRoute;
  // For the parts of section 1 that switch off when it does not apply: out of
  // reach of the pointer and, with `inert`, out of the tab order too. React 18
  // drops `inert={true}` and only passes the attribute through as a string,
  // while its types ask for a boolean.
  const topicOffClass = topicApplies ? "" : "pointer-events-none select-none opacity-45";
  /**
   * Two columns only while section 1 is in use. On a route that does not
   * take a topic (a listing, your own content, a camera script from a
   * document) section 1 goes away entirely, at the owner's ask (2026-10-15),
   * and the page goes back to one centred column.
   */
  /**
   * Camera / Teleprompter, Blog and Listings & photos each open a page of
   * their own, at the owner's ask (2026-10-15): the tab's name at the top,
   * only its sections, one column, and Back on the bottom bar. They used to
   * open underneath Spark Studio's two columns. Video / Reel is Spark Studio
   * itself.
   */
  const tabPage = step === "input" && !cameraHandoff
    && (blogOnly || inputMode === "camera" || (inputMode === "listing" && !scenesRoute));
  const tabTitle = blogOnly ? "Blog" : inputMode === "camera" ? "Camera / Teleprompter" : "Listings & photos";
  const twoCols = step === "input" && !cameraHandoff && topicApplies && !tabPage;

  /**
   * Section 2 starts level with the top of the topic (mic) card beside it,
   * with 3 straight under it, at the owner's markup (2026-10-15). The card's
   * place is measured rather than guessed, since the lines above it change
   * size with the window. The card never stretches with the column (the
   * ideas under it do), so this cannot feed back into itself.
   */
  const createSourceRef = useRef<HTMLDivElement>(null);
  const studioLineRef = useRef<HTMLParagraphElement>(null);
  // fitStudioLine: on a computer the studio line is as large as fits on one
  // line, up to 28px; on a phone it wraps at 20px, from its classes.
  useEffect(() => {
    if (!twoCols) return;
    const el = studioLineRef.current;
    if (!el) return;
    const fit = () => {
      if (window.innerWidth < 1024) { el.style.fontSize = ""; return; }
      let size = 28;
      el.style.fontSize = `${size}px`;
      while (el.scrollWidth > el.clientWidth && size > 14) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.parentElement ?? el);
    void document.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, [twoCols]);
  const [besideCard, setBesideCard] = useState<{ top: number } | null>(null);
  useEffect(() => {
    if (!twoCols) { setBesideCard(null); return; }
    const card = document.getElementById("spark-composer")?.nextElementSibling as HTMLElement | null;
    const box = createSourceRef.current;
    if (!card || !box) return;
    const measure = () => {
      const col = box.parentElement;
      if (!col || window.innerWidth < 1024) { setBesideCard(null); return; }
      const c = card.getBoundingClientRect();
      const top = Math.max(0, Math.round(c.top - col.getBoundingClientRect().top));
      setBesideCard((prev) => (prev && prev.top === top ? prev : { top }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [twoCols]);
  /**
   * The sections this route shows, in order. The steps at the top and the
   * numbers on the sections both come from this, so they always match
   * (2026-10-15: the owner found "Topic, Format, Details, Video" over
   * sections called Topic, Create, Script Source and Details). A section
   * the route does not use drops out and the rest renumber.
   */
  const showCreate = step === "input" && !cameraHandoff && !tabPage;
  /**
   * The take's setup waits for a script on the routes that write one
   * (2026-10-21, the owner's simpler Camera page): AI writes it, or from a
   * document. Pasting your own and no script set up straight away; a voice
   * memo keeps today's screen.
   */
  const cameraSetupHidden = inputMode === "camera" && cameraPhase === "script" && !cameraHandoff
    && cameraMode !== "brand" && !cameraGeneratedScript
    && (cameraSource === "speak" || cameraSource === "uploads" || cameraSource === "like");
  /**
   * Behind you, in the take's setup right after the teleprompter (2026-10-21):
   * Just me, your photos, your own footage (plays behind you), or AI scenes.
   */
  const behindChoice: "me" | "photos" | "clip" | "scenes" = behindClip
    ? (behindClip.isScenes ? "scenes" : "clip")
    : !behindJustMe && cameraPhotos.length > 0 ? "photos" : "me";
  const behindTile = (on: boolean) =>
    `rounded-xl border p-3 text-left ${on ? "border-spark-amber bg-spark-amber-tint" : "border-spark-rule bg-white"}`;
  const behindYouBox = (
    <div className="rounded-2xl border border-spark-rule bg-white p-3.5">
      <p className="text-[14px] font-bold text-spark-ink">Behind you</p>
      <p className="mb-2.5 text-xs text-spark-ink-muted">What fills the screen while you talk in a circle.</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_1.5fr]">
        <button
          type="button"
          onClick={() => { chooseBehindClip(null); setBehindJustMe(true); }}
          className={behindTile(behindChoice === "me")}
        >
          <span className="block text-sm font-bold text-spark-ink">🙂 Just me</span>
          <span className="mt-0.5 block text-[11.5px] text-spark-ink-muted">You, full screen</span>
        </button>
        <div className={behindTile(behindChoice === "photos")}>
          <p className="text-sm font-bold text-spark-ink">🖼 Your photos</p>
          <p className="mt-0.5 text-[11.5px] text-spark-ink-muted">
            {cameraPhotos.length ? `${cameraPhotos.length} added · free` : `Up to ${DIRECT_PHOTO_LIMIT} · free`}
          </p>
          <button
            type="button"
            onClick={() => behindPhotoRef.current?.click()}
            disabled={cameraPhotoUploading || cameraPhotos.length >= DIRECT_PHOTO_LIMIT}
            className="mt-2 rounded-lg border border-spark-rule bg-white px-2.5 py-1 text-xs font-semibold text-spark-ink disabled:opacity-50"
          >
            {cameraPhotoUploading ? "Uploading…" : "Add photos"}
          </button>
          <input
            ref={behindPhotoRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) { chooseBehindClip(null); setBehindJustMe(false); void handleCameraPhotosUpload(e.target.files); }
              e.target.value = "";
            }}
          />
          {cameraPhotos.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {cameraPhotos.map((ph, i) => (
                <span key={ph.url} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ph.preview} alt="" className="h-9 w-9 rounded object-cover" />
                  <button
                    type="button"
                    onClick={() => removeCameraPhoto(i)}
                    aria-label="Remove this photo"
                    className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-slate-800 text-[10px] leading-none text-white"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {cameraPhotos.length > 0 && behindChoice !== "photos" && (
            <button type="button" onClick={() => { chooseBehindClip(null); setBehindJustMe(false); }} className="mt-1.5 text-[11px] font-semibold text-[#A3660F]">
              Use these
            </button>
          )}
        </div>
        <div className={behindTile(behindChoice === "clip")}>
          <p className="text-sm font-bold text-spark-ink">🎞 Your own footage</p>
          <p className="mt-0.5 text-[11.5px] text-spark-ink-muted">Plays behind you · free · silent, loops</p>
          {behindChoice === "clip" && behindClip ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-spark-rule bg-white px-2 py-1 text-xs">
              <span className="min-w-0 truncate text-spark-ink">{behindClip.name}</span>
              <button type="button" onClick={() => chooseBehindClip(null)} className="shrink-0 text-spark-ink-faint underline">Remove</button>
            </div>
          ) : (
            <label className="mt-2 inline-block cursor-pointer rounded-lg border border-spark-rule bg-white px-2.5 py-1 text-xs font-semibold text-spark-ink">
              Choose a clip
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) chooseBehindClip({ url: URL.createObjectURL(f), name: f.name, isScenes: false });
                }}
              />
            </label>
          )}
        </div>
        <div className={behindTile(behindChoice === "scenes")}>
          <p className="text-sm font-bold text-spark-ink">✨ AI scenes</p>
          {/* Free on paid plans, 5 a day; not on the free plan (2026-12-07). */}
          <p className="mt-0.5 text-[11.5px] text-spark-ink-muted">
            {account && !account.paid ? "Made from your script · paid plans" : "Made from your script · free"}
          </p>
          {account && !account.paid ? (
            <Link
              href={UPGRADE_HREF}
              className="mt-2 inline-block rounded-lg border border-spark-rule bg-white px-2.5 py-1 text-xs font-semibold text-spark-ink"
            >
              See plans
            </Link>
          ) : behindChoice === "scenes" && behindClip ? (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-spark-rule bg-white px-2 py-1 text-xs">
              <span className="min-w-0 truncate text-spark-ink">{behindClip.name}</span>
              <button type="button" onClick={() => chooseBehindClip(null)} className="shrink-0 text-spark-ink-faint underline">Remove</button>
            </div>
          ) : (
            <>
              {/* Optional (2026-12-10, the owner's mockup): their photos brought
                  to life among the AI scenes. Off until ticked. */}
              <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-spark-ink select-none">
                <input
                  type="checkbox"
                  checked={scenesUsePhotos}
                  onChange={(e) => setScenesUsePhotos(e.target.checked)}
                  disabled={scenesBusy}
                  className="h-4 w-4 accent-[#C07A1E]"
                />
                Bring my photos to life
              </label>
              {scenesUsePhotos && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {cameraPhotos.slice(0, 6).map((ph) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={ph.url} src={ph.preview} alt="" className="h-9 w-12 rounded object-cover ring-2 ring-spark-amber" />
                  ))}
                  {cameraPhotos.length < 6 && (
                    <button
                      type="button"
                      onClick={() => scenesPhotoRef.current?.click()}
                      disabled={cameraPhotoUploading || scenesBusy}
                      aria-label="Add photos"
                      className="flex h-9 w-12 items-center justify-center rounded border border-dashed border-spark-rule text-base text-spark-ink-muted disabled:opacity-50"
                    >
                      {cameraPhotoUploading ? "…" : "+"}
                    </button>
                  )}
                  <input
                    ref={scenesPhotoRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) void handleCameraPhotosUpload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => setScenesRequest((n) => n + 1)}
                disabled={scenesBusy || cameraScriptWords < 20 || cameraPhotoUploading}
                className="mt-2 rounded-lg border border-spark-rule bg-white px-2.5 py-1 text-xs font-semibold text-spark-ink disabled:opacity-60"
              >
                {scenesBusy ? "Making scenes, about 3 min…" : "Make scenes"}
              </button>
            </>
          )}
        </div>
      </div>
      <p className="mt-2 text-[11px] text-spark-ink-faint">Footage or scenes turn on Branded Look, which draws the background.</p>
    </div>
  );
  const showSource = step === "input" && (inputMode === "camera" ? !cameraHandoff : (blogOnly || inputMode !== "listing"));
  const showDetails = inputMode === "script" && step === "input";
  const sectionList = [
    step === "input" && !cameraHandoff && topicApplies ? "Topic" : null,
    showCreate ? "Create" : null,
    showSource ? "Script Source" : null,
    showDetails ? "Details" : null,
  ].filter((x): x is string => !!x);
  /**
   * The steps bar names only the sections on screen: More options folds the
   * rest. Details stays on screen while the town is missing (Next needs it).
   * The sections are numbered as the bar numbers them.
   */
  const stepsShown = twoCols && !moreOpen
    ? sectionList.filter((n) => n === "Topic" || n === "Create" || (n === "Details" && townNeeded))
    : sectionList;
  const sectionNo = (name: string) => (stepsShown.includes(name) ? stepsShown : sectionList).indexOf(name) + 1;
  /** Four ideas for the folded ideas row, with the town filled in. */
  const ideaTown = locCity.trim() || ctaProfile?.location_city || "";
  const ideaSeason = (() => { const m = new Date().getMonth(); return m < 2 || m === 11 ? "Winter" : m < 5 ? "Spring" : m < 8 ? "Summer" : "Fall"; })();
  // SparkReels mode (2026-11-01): the demo account's ideas are SparkReels topics.
  const quickIdeas = account?.sparkreelsMode ? SPARKREELS_CHIPS : [
    ideaTown ? `${ideaTown} market this month` : "My market this month",
    `3 questions buyers ask AI${ideaTown ? ` in ${ideaTown}` : " in my town"}`,
    "My open house this weekend",
    `${ideaSeason} home tips`,
  ];
  /** Each section's name, the same words on the steps and on the section. */
  const sectionLabel = (name: string) =>
    name === "Topic" ? "Topic" : name === "Script Source" && blogOnly ? "Source" : name;
  const topicOffProps = topicApplies
    ? {}
    : ({ inert: "", "aria-hidden": true } as unknown as { inert: boolean; "aria-hidden": boolean });
  // Tapping the mic while the box is off is asking to start from a topic, so
  // it switches to the route that does, wherever switching loses nothing.
  // Recording yourself stays recording yourself, with AI writing the script.
  // Not mid-take, and not over an attached piece: the first would drop the
  // recorder and the second puts the attachment away.
  const topicWake: (() => void) | undefined =
    topicApplies ? undefined
      : inputMode === "camera"
        ? (cameraSourceLocked ? undefined : () => setCameraSource("speak"))
        : blogOnly && blogSrcOpen
          ? undefined
          : () => { setInputMode("script"); setLastSparkTab("script"); };
  /**
   * Take someone to where a part of the brief is set, and show them which
   * control it is.
   *
   * For the four chips in the topic card. Each route draws its own town,
   * audience and format controls, further down the page, and whichever one is
   * on screen carries the id; the ring is on for a moment because after a
   * scroll it is not obvious which of a row of fields was meant.
   */
  function showBriefControl(id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const ring = ["ring-2", "ring-spark-amber", "ring-offset-4", "ring-offset-transparent", "rounded-lg"];
    el.classList.add(...ring);
    setTimeout(() => el.classList.remove(...ring), 1800);
    // Once the scroll has had time to land. Focused at once, a phone opens its
    // keyboard mid-scroll and the page settles somewhere else.
    setTimeout(() => el.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true }), 450);
  }
  // What the camera script is written from. Section 1 keeps both in step, and
  // a picked idea only sets the first, so the first is the newer of the two.
  const cameraTopicText = locCustomTopic.trim() || cameraVoiceTopic.trim();

  // Which of the three ways in you are on. Shown on every tab: they are all
  // step 1 of the same five, and only the AI tab said so.
  const tabLabel =
    inputMode === "camera" ? "Camera/Teleprompter"
      : inputMode === "script" ? "AI writes it"
        : inputMode === "listing" ? "Listings & photos"
          : inputMode === "like" ? "Like a video I love"
          : "My Content/Forwarded in";

  /**
   * Out of videos, and said before the work rather than after it.
   *
   * Only for the routes that actually spend one — filming yourself is free,
   * and so is the photo reel, so neither should be warned off.
   */
  /**
   * The article is inside the same free window (14 days since 2026-10-23) as camera recording and
   * the AI Tools — unlocked by generating the free video, then 30 days.
   * Null while the allowance is still loading, so the tile does not flash
   * "locked" at a paying customer on every page load.
   */
  const trialLocked = !!allowance?.trialLocked;
  /**
   * Locked because the 30 days ran out, or because they have not begun.
   *
   * The same boolean said both, and every tile read it as the first — so an
   * account minutes old was told its trial had ended and sent to billing,
   * past the free video that would have unlocked everything.
   */
  const trialNotStarted = trialLocked && allowance?.trialStarted === false;
  /**
   * The Blog and Record yourself cards, each with its own lock.
   *
   * They shared `trialLocked`, which was the whole rule: no free video, no
   * blog and no camera. A new account now has one free blog and one free
   * recording before that video, so each is locked only once its free one is
   * used, or once the 30 days have run out. `free…Left` is null wherever it
   * is not counted, which reads as "not the free one" here.
   */
  const freeBlogNow = trialNotStarted && (allowance?.freeBlogLeft ?? 0) > 0;
  const freeRecordingNow = trialNotStarted && (allowance?.freeRecordingLeft ?? 0) > 0;
  const blogLocked = trialLocked && !freeBlogNow;
  const cameraLocked = trialLocked && !freeRecordingNow;
  // Said when the free one is gone and the free video has not been made.
  const BLOG_SPENT = "You've used your free blog. Make your free video — it unlocks unlimited blogs, tools and the camera for 14 days.";
  const CAMERA_SPENT = "You've used your free recording. Make your free video — it unlocks unlimited recordings for 14 days.";

  const outOfVideos = !!allowance && !allowance.unlimited
    && allowance.short === 0 && allowance.long === 0
    // Producer can still make today's free AI Avatar in Circle video (2026-11-22).
    && !allowance.circleFreeToday
    && inputMode !== "camera";

  const showActionBar = inputMode === "script" && step === "input";

  /**
   * Forwarded emails, counted for the badge on the content tile.
   *
   * They had a tile of their own, "Imported content", at the end of the source
   * row, opening a list with Make a blog and Make a video on each. The owner
   * found a second tile confusing beside one that already said "email", and
   * had the two made one: "My Content/Forwarded in". The emails are inside
   * it, under From email, on every route.
   */
  const newEmails = emails.fresh;
  /** Opening the content tile is reading what was forwarded. */
  const sawEmails = () => { if (!emails.open) emails.toggle(); };

  /**
   * Who it is for, how it sounds, what it is for: one row, three tabs.
   *
   * It lived only on the AI-writes-it tab, so a camera recording or a pasted
   * script was saved with no brief, and everything written about it later
   * (the blog, the Spark Tools) was written for nobody in particular. The
   * values are page state, so a choice made on one tab carries to the others.
   * The call to action stays on the AI tab: the camera has its own unbranded
   * switch, and a pasted script's ending is the agent's own.
   */
  function renderBriefPickers(withCta: boolean) {
    return (
      <div className={`grid grid-cols-1 gap-2.5 ${communities.length ? (withCta ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2") : withCta ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
          {[
            {
              // Custom audiences join the list. Saying "people
              // relocating" used to land nowhere: the value was not one
              // of the six, so the select showed blank and the answer
              // was silently lost. Anything spoken or saved is an
              // option here, and persists for next time.
              //
              // Typing one had no way in at all: the list was the eight
              // built-ins plus whatever had been spoken. The last option
              // opens a box for it.
              label: "Audience",
              value: audienceAdding ? ADD_AUDIENCE : locAudience,
              set: (v: string) => {
                if (v === ADD_AUDIENCE) { setAudienceAdding(true); return; }
                setAudienceAdding(false);
                setAudienceDraft("");
                setLocAudience(v);
              },
              options: [
                ["", "Any"],
                ...BASE_AUDIENCES.map((a) => [a, a] as [string, string]),
                ...customAudiences.map((a) => [a, a] as [string, string]),
                // One that is chosen but not listed yet (spoken a moment ago,
                // or carried in from another screen) still shows as chosen.
                ...(locAudience && ![...BASE_AUDIENCES, ...customAudiences].includes(locAudience)
                  ? [[locAudience, locAudience] as [string, string]]
                  : []),
                [ADD_AUDIENCE, "Add your own…"],
              ] as [string, string][],
            },
            // Community you serve (2026-12-04), when Settings has one.
            ...(communities.length ? [{
              label: "Community",
              value: locCommunity ?? communities[0],
              set: (v: string) => setLocCommunity(v),
              options: [...communities.map((c) => [c, c] as [string, string]), ["", "None"]] as [string, string][],
            }] : []),
            {
              // "Tone" is what the field is — the voice the script is
              // written in. "Style" reads as a visual setting on a
              // screen whose other controls are all visual.
              label: "Tone", value: locTone, set: setLocTone,
              options: [["", "Any"], ["Friendly", "Friendly"], ["Modern", "Modern"], ["Luxury", "Luxury"], ["High-Energy", "High-Energy"], ["Educational", "Educational"]],
            },
            {
              label: "Why", value: locPurpose, set: setLocPurpose,
              options: [
                ["", "Any"],
                ["found", "Get found"],
                ["answer", "Answer a question they keep asking"],
                ["appointment", "Win the appointment"],
                ["topofmind", "Stay top of mind"],
                ["announce", "Announce something"],
              ] as [string, string][],
            },
            {
              label: "Call to action", value: locCta, set: setLocCta,
              // "None" is a real choice now, not just an unset dropdown
              // — it tells the script to skip the CTA section entirely
              // rather than fall back to a generic "reach out today".
              options: [["", "Default"], ["none", "None"], ["call", "Call"], ["text", "Text"], ["website", "Website"], ["consultation", "Consult"]],
            },
          ].filter(({ label }) => withCta || label !== "Call to action").map(({ label, value, set, options }) => (
            <div key={label} id={label === "Audience" ? "brief-audience" : undefined} className="scroll-mt-24">
              {/* All three are optional and every one of them defaults
                  to a usable answer. Saying so on the label is what
                  stops the row reading as three more things to fill
                  in before the button will work. */}
              <label className="mb-1.5 block text-[13px] font-medium text-spark-ink-soft lg:mb-1">
                {label} <span className="font-normal text-spark-ink-faint">(optional)</span>
              </label>
              <div className="relative">
                <select
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  className="w-full appearance-none rounded-[9px] border border-spark-rule bg-white px-3 py-2.5 pr-8 text-[15px] lg:py-2 text-spark-ink focus:outline-none focus:ring-2 focus:ring-spark-amber"
                >
                  {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <ChevronDown size={15} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-spark-ink-faint" />
              </div>
              {/* Only for one they added themselves: a typo would otherwise
                  sit in the list until twelve newer names pushed it out. */}
              {label === "Audience" && !audienceAdding && customAudiences.includes(locAudience) && (
                <button
                  type="button"
                  onClick={() => {
                    removeAudience(locAudience);
                    toast.success(`Removed “${locAudience}” from your audiences.`);
                    setLocAudience("");
                  }}
                  className="mt-1.5 text-left text-[13px] font-medium text-spark-ink-muted underline-offset-2 hover:text-spark-ink hover:underline"
                >
                  Remove &ldquo;{locAudience}&rdquo; from my list
                </button>
              )}
              {label === "Community" && (
                <p className="mt-1.5 text-[13px] text-spark-ink-faint">⚖ Fair housing rules apply</p>
              )}
              {label === "Audience" && audienceAdding && (
                <div className="mt-2">
                  <div className="flex items-center gap-2">
                    {/* 16px, not the 15 the selects use: iPhone zooms the
                        whole page in on a text box any smaller than that. */}
                    <input
                      type="text"
                      value={audienceDraft}
                      onChange={(e) => setAudienceDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); commitAudience(); }
                        if (e.key === "Escape") { setAudienceAdding(false); setAudienceDraft(""); }
                      }}
                      maxLength={MAX_AUDIENCE_LENGTH}
                      placeholder="e.g. First responders"
                      aria-label="Your own audience"
                      autoFocus
                      className="min-w-0 flex-1 rounded-[9px] border border-spark-rule bg-white px-3 py-2.5 text-[16px] text-spark-ink placeholder:text-spark-ink-faint focus:outline-none focus:ring-2 focus:ring-spark-amber"
                    />
                    <button
                      type="button"
                      onClick={commitAudience}
                      disabled={!audienceDraft.trim()}
                      className="rounded-[9px] spark-cta-gradient px-3.5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAudienceAdding(false); setAudienceDraft(""); }}
                      className="px-1 py-2.5 text-[13px] font-medium text-spark-ink-muted hover:text-spark-ink"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="mt-1.5 text-[13px] leading-snug text-spark-ink-faint">
                    Saved to your account, so it&rsquo;s here next time on any device.
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>
    );
  }

  /** Back from a listing or Scenes Reel page: to the start of Spark Studio
   *  (the topic, or the blog's own start on the blog route). */
  function backToStart() {
    setBlogOnly(false);
    setBlogSrcOpen(false);
    setCameraKindOpen(false);
    setInputMode("script");
    if (listingMode === "scenes") setListingMode("listing");
    window.scrollTo({ top: 0 });
  }

  /** The brief as request fields, sent with every script write and save. */
  function briefFields() {
    return {
      audience: locAudience || undefined,
      tone: locTone || undefined,
      purpose: locPurpose || undefined,
      // Only when Settings has one; "" = none for this video.
      community: communities.length ? (locCommunity ?? communities[0]) : undefined,
    };
  }
  /** A Create card was pressed: Video / Reel, Camera/Teleprompter, Blog or Listings & photos. Shared with Spark Studio's tiles (2026-12-12). */
  function pickCreateCard(key: "spark" | "film" | "blog" | "listing") {
    if (key !== "spark") window.scrollTo({ top: 0 });
    // Each card shows what belongs to it. For Video / Reel that
    // is the three kinds; any other card puts them away.
    setVideoKindOpen(key === "spark");
    setCameraKindOpen(key === "film" && screenCapable && !cameraLocked);
    if (key === "blog") {
      if (blogLocked) {
        /**
         * Where the lock actually points.
         *
         * Billing is the answer to "my 30 days ran out". To an
         * account that has not started them it is the wrong
         * shop: the thing that unlocks this is the free video,
         * which is the tile immediately to the left of the one
         * they just pressed.
         */
        if (trialNotStarted) {
          toast(BLOG_SPENT);
          setBlogOnly(false);
          setInputMode("script");
          setLastSparkTab("script");
          return;
        }
        router.push("/billing");
        return;
      }
      setBlogOnly(true);
      // Something attached on the video route comes with it, and
      // comes in view: this route only shows an attachment under
      // its own source tile.
      if (blogSrcText.trim()) setBlogSrcOpen(true);
      // The format picker is hidden on this route, so a Longform
      // pick made before switching must not carry over unseen.
      setLocLength("standard");
      // Neither of the two routes a blog cannot come from. The
      // camera records rather than writes, and a pasted script
      // is words you already have — nothing to research, nothing
      // to expand.
      if (inputMode === "camera" || inputMode === "paste") {
        setInputMode("script");
        setLastSparkTab("script");
      }
      setCardPick({ kind: "blog", n: Date.now() });
      return;
    }
    if (key === "film" && cameraLocked) {
      if (trialNotStarted) {
        toast(CAMERA_SPENT);
        setBlogOnly(false);
        setInputMode("script");
        setLastSparkTab("script");
        return;
      }
      router.push("/billing");
      return;
    }
    setBlogOnly(false);
    if (key === "spark" && scenesRoute) {
      // Already a video, of the kind chosen on the page after.
      setCardPick({ kind: "scenes", n: Date.now() });
      return;
    }
    if (key === "listing") {
      // lastSparkTab is left alone: it is where the avatar card
      // returns to, and that is no longer here.
      setInputMode("listing");
      // The Scenes Reel has its own card; this one is the two
      // things made from property pictures.
      if (listingMode === "scenes") setListingMode("listing");
      return;
    }
    setInputMode(
      key === "film"
        ? "camera"
        // A listing named to the mic sets lastSparkTab too.
        : lastSparkTab === "camera" || lastSparkTab === "listing" ? "script" : lastSparkTab
    );
    setCardPick({ kind: key === "film" ? "camera" : "video", n: Date.now() });
  }

  /** The mic and the topic box (VoiceBriefSession), or the topic chat once a draft is written. Moved out of the page's JSX (2026-12-12) so Spark Studio's steps use the same block. */
  function renderComposer(opts?: { studio?: boolean }) {
    // In Spark Studio's steps the draft is read on Review, not in a chat here.
    const chat = opts?.studio ? null : topicChat;
    return (
          <ComposerCard
            // One card with the topics under it (2026-10-18): open at the
            // bottom, unless the topics are hidden on this page.
            standalone={tabPage}
            disabled={!topicApplies}
            // The four reminder chips (Topic, Town, Audience, Format) and
            // the line under them came off at the owner's direction: each
            // thing they pointed to has its own control further down.
            chips={[]}
          >
            {/* One card: the big mic, and under it the box its words land in.
                The mic belongs to the session now rather than sitting above it
                and handing a finished sentence down, so what is said shows in
                the box and can be corrected before it is sent. */}
            {chat ? (
              <TopicChat
                key={chat.projectId}
                projectId={chat.projectId}
                topic={chat.topic}
                first={chat.first}
                asBlog={chat.asBlog}
                onReady={onChatReady}
                onMake={(kind, changed) => void makeFromChat(kind, changed)}
                onClose={() => { setTopicChat(null); setChatReady({ ready: false, changed: false }); }}
              />
            ) : (
            <VoiceBriefSession
              // The Try examples, inside the box now (2026-10-15).
              tryLines={account?.sparkreelsMode ? SPARKREELS_TRY : TRY_LINES}
              // Held while the next page is open, so closing it frees the box again.
              disabled={locGenerating || cameraScriptGenerating || scenesWriting}
              // Asked for when a video has none: its script's length follows it.
              formatSet={formatTouched}
              off={!topicApplies}
              onWake={topicWake}
              settled={inputMode === "camera" && !!cameraGeneratedScript.trim()}
              picked={cardPick}
              selected={selectedMake}
              // Asked once, in the cards of section 2. The strip under the box
              // names the one that is lit, and Change goes to them.
              choicesOnPage
              onShowChoices={() => showBriefControl("make-cards")}
              // The cards in section 2 follow what the box is making, read
              // from the words or tapped there, before anything is sent. A
              // locked kind is left alone here; pressing Send says why.
              onMakeChange={(kind) => {
                if ((kind === "blog" && blogLocked) || (kind === "camera" && cameraLocked)) return;
                if (kind === "blog") {
                  if (blogOnly && inputMode === "script") return;
                  setBlogOnly(true);
                  // As the Blog card does: the format picker is hidden there.
                  setLocLength("standard");
                  if (inputMode !== "script") { setInputMode("script"); setLastSparkTab("script"); }
                } else if (kind === "camera") {
                  if (inputMode === "camera" && cameraSource === "speak" && !blogOnly) return;
                  setBlogOnly(false);
                  setInputMode("camera");
                  setCameraSource("speak");
                } else if (kind === "scenes") {
                  if (scenesRoute) return;
                  setBlogOnly(false);
                  setInputMode("listing");
                  setListingMode("scenes");
                } else if (kind === "video") {
                  // Either kind of video is already this card.
                  if (!blogOnly && (inputMode === "script" || (inputMode as InputMode) === "paste" || (inputMode as InputMode) === "like" || scenesRoute)) return;
                  setBlogOnly(false);
                  if (inputMode !== "script") { setInputMode("script"); setLastSparkTab("script"); }
                } else {
                  if (!blogOnly && inputMode === "script") return;
                  setBlogOnly(false);
                  if (inputMode !== "script") { setInputMode("script"); setLastSparkTab("script"); }
                }
              }}
              // The same lock the cards in section 2 carry, with the same two
              // answers: the free video first, or billing.
              canMake={(kind) => {
                // A Scenes Reel is checked against the plan when it is built.
                if (kind === "video" || kind === "avatar" || kind === "scenes") return true;
                if (!(kind === "blog" ? blogLocked : cameraLocked)) return true;
                if (trialNotStarted) {
                  toast(kind === "blog" ? BLOG_SPENT : CAMERA_SPENT);
                } else {
                  router.push("/billing");
                }
                return false;
              }}
              onSwitchToTyping={() => { /* the box already takes typing */ }}
              // Only ever fills blanks it has an answer for — a null slot
              // must not wipe something already typed or picked from a chip.
              onSlots={(s) => {
                if (s.city) setLocCity(s.city);
                if (s.state) setLocState(s.state);
                // Both topics, so the camera side has it whichever route this
                // was said on.
                if (s.topic) { setLocCustomTopic(s.topic); setTopicTemplateRaw(null); setCameraVoiceTopic(s.topic); }
                if (s.audience) setLocAudience(rememberAudience(s.audience));
                if (s.tone) setLocTone(s.tone);
                if (s.length) {
                  setLocLength(s.length);
                  setFormatTouched(true);
                  // The brief speaks in standard/long; the teleprompter has
                  // four lengths. Map onto the nearest and leave the four-way
                  // picker for anything finer.
                  setCameraScriptLength(s.length === "long" ? "full" : "standard");
                }
                if (s.platform) { setLocPlatform(s.platform); setFormatTouched(true); }
                if (s.purpose) setLocPurpose(s.purpose);
                // "With my avatar" or "voice over only": the choice under the
                // Video / Reel card, so Next does not have to ask.
                if (s.onScreen === "avatar") setVideoKind("avatar");
                if (s.onScreen === "scenes" || (s.onScreen === "voice_only" && s.length !== "long")) setVideoKind("scenes");
                // "Create a blog" and "make a video" pick the route out loud,
                // the same as pressing its tile.
                // Not while recording yourself: there the route only changes
                // once the brief is done (onReady below), as it did when the
                // camera had a topic box of its own.
                if (s.output && inputMode !== "camera") setBlogOnly(s.output === "blog");
                // "From my Ambler market report email": attached to the page,
                // so the button at the bottom writes from it as well, and it
                // can be seen and taken off again.
                if (s.emailId && s.emailId !== blogSrcEmailId && inputMode !== "camera") {
                  openEmail(s.emailId)
                    .then((article) => attachEmail(article, { quiet: true }))
                    .catch(() => { /* said when it is written, in handleGenerateScript */ });
                }
                // Long form renders landscape only. Said together, "long reel"
                // has to resolve to something buildable, and the length is the
                // half that changes the script.
                if (s.length === "long") setLocPlatform("youtube");
              }}
              onReady={(sl) => {
                if (locGenerating || cameraScriptGenerating) return;
                // Spark Studio: what was said fills the steps (onSlots above),
                // and it goes on to "How do you want to show up?".
                if (studioRef.current === "speak" || studioRef.current === "topic") {
                  if (sl.onScreen === "camera") setStudioWho("camera");
                  else if (sl.onScreen === "scenes" || sl.onScreen === "voice_only") setStudioWho("voice");
                  else if (sl.onScreen === "avatar") setStudioWho("avatar");
                  setStudio("you");
                  return;
                }
                // A Scenes Reel, by name or as "voice only", which is the same
                // thing up to ninety seconds.
                if ((sl.onScreen === "scenes" || (sl.onScreen === "voice_only" && sl.length !== "long")) && sl.output !== "blog") {
                  startScenes(sl);
                  return;
                }
                if (inputMode === "camera") {
                  // What was asked for wins over which route the page happened
                  // to be on: a blog, or a video with the avatar or voice
                  // only, leaves the camera route and is made. Without this,
                  // "create a blog about…" said here came back as a script to
                  // read on camera and the blog was never written.
                  if (sl.output === "blog" || sl.onScreen === "avatar" || sl.onScreen === "voice_only") {
                    setInputMode("script");
                    setLastSparkTab("script");
                    setBlogOnly(sl.output === "blog");
                    void handleGenerateScript({ ...sl, topic: sl.topic ?? cameraTopicText });
                    return;
                  }
                  void handleCameraScriptFromTopic(sl.topic ?? cameraTopicText, sl);
                  return;
                }
                // "I'll record it myself" is the camera route: the script goes
                // to the teleprompter, not to a render.
                if (sl.onScreen === "camera" && sl.output !== "blog" && sl.topic) {
                  setInputMode("camera");
                  setCameraSource("speak");
                  setCameraVoiceTopic(sl.topic);
                  void handleCameraScriptFromTopic(sl.topic, sl);
                  return;
                }
                // A video, and nothing said about who is in it: asked on the
                // next page. Not for a long one, which only the avatar makes,
                // or with something attached, which the script is written from.
                if (sl.output !== "blog" && !blogOnly && !sl.onScreen && sl.length !== "long" && !sl.emailId && !blogSrcText.trim()) {
                  askVideoKind(sl);
                  return;
                }
                handleGenerateScript(sl);
              }}
              // This panel's button and the one in the footer call the same
              // handler, so they have to agree on what it does.
              mode={blogOnly ? "blog" : "script"}
              // The words in the box are the topic the moment they are there,
              // on both routes, so Next never waits on them being read. What
              // is understood from them (the town, the format, a tidier
              // topic) arrives after, through onSlots above.
              onText={(text) => {
                setBriefWords(text);
                setLocCustomTopic(text);
                setCameraVoiceTopic(text);
                setTopicTemplateRaw(null);
              }}
              // "Spark it": the same as the button at the bottom.
              onGo={goNext}
              seed={sparkSeed}
              command={voiceCommand}
              onReply={() => setCommandPending(false)}
            />
            )}
            {/* The idea chips, straight under the box on one line, with More
                ideas opening the full list below (2026-10-31, the owner's
                mockup). They were under the card before. Not while the topic
                chat is open: it has its own quick changes. */}
            {!tabPage && !chat && !opts?.studio && (
              <div className={`mt-2.5 flex flex-wrap gap-1.5 ${topicOffClass}`} {...topicOffProps}>
                {quickIdeas.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    onClick={() => {
                      setLocCustomTopic(idea);
                      setBriefWords(idea);
                      setTopicTemplateRaw(null);
                      setSparkSeed((x) => ({ text: idea, n: x.n + 1 }));
                    }}
                    className="rounded-full border border-spark-rule bg-white px-3 py-1.5 text-[13.5px] text-spark-ink hover:border-spark-amber"
                  >
                    {idea}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setShowIdeas((v) => !v);
                    setTimeout(() => document.getElementById("all-ideas")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
                  }}
                  className="shrink-0 whitespace-nowrap rounded-full border border-spark-amber bg-spark-amber-tint px-3 py-1.5 text-[13.5px] font-semibold text-[#A3660F]"
                >
                  {showIdeas ? "Fewer ideas" : "More ideas →"}
                </button>
              </div>
            )}
            {/* Sparklee makes it herself (2026-10-26, usability sweep #11). */}
            {/* In Spark Studio, Do it for me on the Start screen is this. */}
            {!opts?.studio && !blogOnly && inputMode === "script" && !topicChat && (
              <div className="mt-3">
                <SparkleeAgent
                  words={briefWords || locCustomTopic}
                  userId={userId}
                  disabled={locGenerating}
                  // Into the topic chat before she makes it (2026-11-18).
                  onChat={(c) => {
                    setTopicChat({ projectId: c.projectId, topic: c.topic, first: c.first, asBlog: false, hadBlog: c.hadBlog, draftId: c.draftId });
                    setTimeout(() => document.getElementById("spark-composer")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
                  }}
                />
              </div>
            )}
          </ComposerCard>
    );
  }

  /** Every topic idea: the first-video banner, buyer questions and the idea panel. Moved out of the page's JSX (2026-12-12) so Spark Studio's steps use the same block. */
  function renderIdeasInner() {
    return (
      <>
          {showIdeas && account?.sparkreelsMode && (
            <SparkreelsIdeas
              onClose={() => setShowIdeas(false)}
              onPick={(idea) => {
                setLocCustomTopic(idea);
                setBriefWords(idea);
                setTopicTemplateRaw(null);
                setSparkSeed((x) => ({ text: idea, n: x.n + 1 }));
              }}
            />
          )}
          {!showIdeas || account?.sparkreelsMode ? null : (<>
          <div id="all-ideas" className="scroll-mt-24 border-t border-spark-rule" />
          <button type="button" onClick={() => setShowIdeas(false)} className="self-end text-[13px] font-medium text-spark-ink-muted underline">
            Fewer ideas
          </button>
          <FirstSparkBanner
            city={locCity.trim() || ctaProfile?.location_city || ""}
            state={locCity.trim() ? locState : (ctaProfile?.location_state || "")}
            onUse={(text) => {
              setLocCustomTopic(text);
              setTopicTemplateRaw(null);
              setSparkSeed((s) => ({ text, n: s.n + 1 }));
            }}
          />
          {/* What buyers here are asking AI, as topics: AI Answer Blocks'
              questions, moved up from the tenth tab of Spark Tools to where a
              topic is chosen (2026-10-14). Straight under the box, above
              Need a topic idea?, at the owner's direction, as a strip of the
              same block rather than a card of its own. */}
          <BuyerQuestions
            city={locCity.trim() || ctaProfile?.location_city || ""}
            state={locCity.trim() ? locState : (ctaProfile?.location_state || "")}
            onPick={(text) => {
              setLocCustomTopic(text);
              setTopicTemplateRaw(null);
              setSparkSeed((s) => ({ text, n: s.n + 1 }));
            }}
            className="lg:flex-1"
          >
            <SparkPanel
              variant="inline"
              city={locCity || undefined}
              state={locState || undefined}
              leadChip={{ label: "👋 Agent Intro", title: "A short video introducing you", onClick: () => setIntroOpen(true) }}
              onSelect={(topic, raw) => {
                setLocCustomTopic(topic);
                setTopicTemplateRaw(raw);
                setSparkSeed((s) => ({ text: topic, n: s.n + 1 }));
              }}
            />
            {introOpen && (
              <AgentIntroPanel
                defaults={{
                  name: ctaProfile?.full_name,
                  brokerage: ctaProfile?.company_name,
                  city: locCity || ctaProfile?.location_city,
                  state: locState || ctaProfile?.location_state,
                  years: ctaProfile?.market_years,
                }}
                townOptional={!!allowance?.isAdmin}
                onClose={() => setIntroOpen(false)}
              />
            )}
          </BuyerQuestions>
          </>)}
      </>
    );
  }

  /** Make one like this. Moved out of the page's JSX (2026-12-12) so Spark Studio's steps use the same block. */
  function renderLikePanel() {
    return (
          <LikeVideoPanel
            mode="render"
            city={locCity.trim()}
            state={locState.trim()}
            brief={briefFields()}
            initialTopic={locCustomTopic.trim()}
            // Made as a reel (2026-12-12): that maker opens with the script and look.
            onMakeAs={(maker, h) => {
              setLikeHandoff({ ...h, maker, n: Date.now() });
              setInputMode("listing");
              setListingMode(maker === "photo" ? "reel" : "scenes");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
    );
  }

  /** My Content/Forwarded in: a script, article, PDF, link or email. Moved out of the page's JSX (2026-12-12) so Spark Studio's steps use the same block. */
  function renderPastePanel() {
    return (
        <div id="spark-source" className="mt-7 max-w-3xl scroll-mt-20">
          {/* Fourth section of this page, counted with the other three. The step
              count it used to carry belongs to the whole page and is in the
              topbar; the tab name is the lit tile directly above. */}
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-spark-amber">
            4 · Your script
          </p>
          {/* One column, top to bottom.
              Two columns asked which side to begin on and answered neither:
              the script on the left, the material that feeds it on the right,
              and no reading order between them. Now the page IS the order —
              choose how the script gets written, give it what it needs, read
              what came back. */}
          <div className="flex flex-col gap-3 min-w-0 mt-2">
          <div className="rounded-xl border border-spark-rule bg-spark-paper px-3 py-3">
            <p className="mb-2.5 text-[12.5px] text-spark-ink-soft">
              <span className="font-semibold text-spark-ink">Who&apos;s it for?</span>{" "}
              Used for your blog article, titles and descriptions, and for any script you ask AI to write.
              Your own script stays word for word.
            </p>
            {renderBriefPickers(false)}
          </div>
          <Card padding="sm" className="p-3 border-t-4 border-t-spark-amber">
            <div className="flex items-center gap-2.5 mb-3">
              <span className="w-9 h-9 rounded-full bg-gradient-to-br from-spark-amber to-spark-amber-glow text-white flex items-center justify-center text-base font-bold shrink-0 shadow-sm">1</span>
              <div>
                <p className="text-base font-bold text-brand-text">Your Script</p>
                <p className="text-sm text-spark-ink-muted">Spoken exactly as written</p>
              </div>
            </div>

            {/* Which way in — asked before anything else, the way the listings
                tab asks how you want to get the details in. */}
            <div className="mb-4">
              {/* One question first: are these the words to be spoken, or the
                  material to write from? It was three options side by side,
                  two of which were AI doing the writing, so the real choice
                  had to be worked out from the small print. The second
                  question is asked only of people it applies to. */}
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { ai: false, label: "Speak it word for word", sub: "your finished script · nothing is rewritten" },
                  { ai: true, label: "Have AI write from it", sub: "an article, PDF, link or email" },
                ]).map(({ ai, label, sub }) => {
                  const on = (pasteSource !== "own") === ai;
                  return (
                    <button
                      key={label}
                      type="button"
                      // Into AI: the kind chosen last time is kept, and the
                      // first time it is a new script, the commoner of the two.
                      onClick={() => setPasteSource(ai ? (pasteSource === "own" ? "ai" : pasteSource) : "own")}
                      aria-pressed={on}
                      className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                        on
                          ? "border-spark-amber bg-spark-amber-tint"
                          : "border-spark-rule bg-white hover:border-spark-rule-dim"
                      }`}
                    >
                      <span className="block text-[14px] font-bold text-brand-text">{label}</span>
                      <span className="block text-[12px] text-spark-ink-muted">{sub}</span>
                    </button>
                  );
                })}
              </div>
              {pasteSource !== "own" && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-spark-ink-muted">What should AI do?</span>
                  {([
                    { key: "ai" as const, label: "Write a new script from it" },
                    // Their own words, cut to length, with nothing added.
                    { key: "blog" as const, label: "Shorten my own article" },
                  ]).map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPasteSource(key)}
                      aria-pressed={pasteSource === key}
                      className={`rounded-full border px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                        pasteSource === key
                          ? "border-spark-amber bg-spark-amber-tint text-brand-text"
                          : "border-spark-rule bg-white text-spark-ink-muted hover:border-spark-rule-dim"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Where the words come from, directly under the choice of how to
                start — because it is an INPUT to the script, not an accessory
                to it. It used to live in the media card at the very bottom of
                the page, below the empty script box it exists to fill and under
                a heading about photos, which is the last place someone looking
                for "I already wrote this" would think to look.
                Shown for word for word too (2026-11-11): there it fills Your
                Script with the article exactly as written. */}
            {(
              <ArticleSource
                doc={{
                  mode: pastePdfMode,
                  onModeChange: setPastePdfMode,
                  attached: !!pastePdfUrl,
                  attachedName: pastePdfName,
                  onClear: () => {
                    setPastePdfUrl(""); setPastePdfText(""); setPastePdfName(""); setPastePdfUrlInput("");
                  },
                  uploading: pastePdfUploading,
                  onUploadPdf: handlePastePdfUpload,
                  urlInput: pastePdfUrlInput,
                  onUrlInputChange: setPastePdfUrlInput,
                  onFetchUrl: handlePasteUrlExtract,
                  fetching: pastePdfUrlExtracting,
                  onPickEmail: handlePasteEmailPick,
                }}
              />
            )}

            {/* Video length, asked once for all three ways in, and before
                anything that uses it: the summariser and the AI writer both
                take it as their target, and it used to sit below the buttons
                that consume it.

                It also used to live inside the AI panel, so on the tab's own
                path — your words, pasted — there was no length control at all,
                while the warning under the script box said "Pick Longform
                above", naming a thing that was not on screen.

                The renderer's two lengths, not the teleprompter's five: this
                script goes to HeyGen and is clamped there, so offering 4- and
                15-minute options meant writing a script the user picked and
                then cutting it. */}
            <div className="mb-4 pb-4 border-b border-spark-rule-soft">
              <p className="text-sm font-bold text-spark-ink-soft mb-1">Video Length</p>
              <div className="grid grid-cols-2 gap-1.5">
                {RENDERED_SCRIPT_LENGTHS.map((l) => {
                  const isLong = l.key === "rendered_long";
                  /**
                   * Shorts and Longform spend separate balances that never
                   * mix, so having shorts left says nothing about whether a
                   * long one can be made.
                   *
                   * Not a refusal, though: the next step offers to read the
                   * script yourself on camera, which spends neither balance.
                   * Saying "none left" flat would turn a choice about who is
                   * on screen into a wall.
                   */
                  // Long AI videos retired 2026-11-13: Longform is always read
                  // on camera, so it never says "none left".
                  const none = !isLong && !!allowance && !allowance.unlimited && allowance.short === 0 && !allowance.circleFreeToday;
                  return (
                    <button
                      key={l.key}
                      type="button"
                      onClick={() => setPasteScriptLength(l.key)}
                      aria-pressed={pasteScriptLength === l.key}
                      className={`px-2 py-1.5 rounded-lg border text-center transition-colors ${
                        pasteScriptLength === l.key
                          ? "border-spark-amber bg-spark-amber-tint"
                          : "border-spark-rule bg-white hover:border-spark-rule-dim"
                      }`}
                    >
                      <span className="block text-[11px] font-bold text-brand-text">{l.label}</span>
                      <span className="block text-[10px] text-spark-ink-muted">
                        up to {ceilMinutesFor(l.words)} min{isLong ? " · on camera" : ""}
                      </span>
                      {/* Said here rather than discovered at Generate — and
                          said as what it is, which is that the avatar render
                          needs one, not that this length is closed. */}
                      {none && (
                        <span className="block text-[10px] font-medium text-amber-600">
                          none left — read it yourself
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[10.5px] leading-[1.45] text-spark-ink-faint">
                Shorts can be read by your avatar, which uses one video, or by you on
                camera. Longform is read by you on camera. Camera is free.
              </p>
              {/* Said before the choice, not discovered after an eight-minute
                  render. Stock footage is composited inside a serverless
                  function with a hard time limit, and a script past ~600 words
                  is skipped rather than risking a timeout that would take the
                  whole job down — so on Longform the photos are the visuals,
                  and with none attached it is the presenter throughout. */}
              {/* The Longform photo note went with long AI videos (2026-11-13):
                  Longform is now read on camera. */}
            </div>

            {/* Market for THIS video, asked before either way of writing the
                script rather than after both. Sitting at the foot of the card
                it was answered last, so every AI route — the topic spark and
                the write-from-uploads button — ran with the town still blank
                and wrote to the profile's home city. The script names the
                place, so the place has to be known first.

                Not just metadata either: this becomes the project's
                city/state, which the editor's CTA falls back off. Left blank
                it uses the profile's home city, so a Willow Grove listing went
                out saying Blue Bell. */}
            <div className="mb-4 pb-4 border-b border-spark-rule-soft">
              <p className="text-sm font-bold text-spark-ink-muted uppercase tracking-wide mb-1">Market For This Video</p>
              <p className="text-xs text-spark-ink-faint mb-2 normal-case font-normal">
                Spoken in your channel CTA and used for titles and tags. Set it to the property&apos;s town, not your office.
              </p>
              <div className="flex gap-2">
                <div className="flex-1">
                  <input
                    type="text"
                    value={pasteCity}
                    onChange={(e) => setPasteCity(e.target.value)}
                    placeholder="City"
                    className="w-full text-sm px-3 py-2 border border-spark-rule rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber"
                  />
                </div>
                <div className="w-20">
                  <input
                    type="text"
                    value={pasteState}
                    onChange={(e) => setPasteState(e.target.value)}
                    placeholder="ST"
                    maxLength={2}
                    className="w-full text-sm px-3 py-2 border border-spark-rule rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber uppercase"
                  />
                </div>
              </div>
            </div>

            {/* One way to write once something is attached (2026-10-24, the
                owner's mockup). There were two: "Write the script from these"
                (the attachment) and "Let AI Spark The Script" (a topic, which
                ignored the attachment entirely), side by side. Now one button
                writes from the attachment, and an optional focus line steers
                it (sent as the topic, which the writer reads as "focus on"). */}
            {pasteSource === "ai" && pastePdfText && (
              <div className="mb-4 pb-4 border-b border-spark-rule-soft">
                <label className="text-sm font-bold text-spark-ink-soft block mb-1">
                  Anything to focus on? <span className="font-normal text-spark-ink-faint">(optional)</span>
                </label>
                <input
                  type="text"
                  value={pasteAiTopic}
                  onChange={(e) => setPasteAiTopic(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !pasteUploadGenerating && handleGenerateScriptFromPasteUploads()}
                  placeholder="e.g. first-time buyers, the new townhomes"
                  className="w-full text-sm px-3 py-2 border border-spark-rule rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber"
                />
                <Button
                  loading={pasteUploadGenerating}
                  onClick={handleGenerateScriptFromPasteUploads}
                  className="mt-3 gap-1.5"
                >
                  {pasteUploadGenerating
                    ? <><Loader2 size={14} className="animate-spin" /> Writing your script…</>
                    : <><Sparkles size={14} /> Write my script from the {pastePdfMode === "email" ? "email" : pastePdfMode === "url" ? "link" : "PDF"}</>}
                </Button>
                {pastePhotos.length > 0 && (
                  <p className="text-[11px] text-spark-ink-faint mt-1.5">Your photos become b-roll; they aren&apos;t read.</p>
                )}
              </div>
            )}

            {/* Summarise something already written.
                Between the two existing ways in: the words are yours, but too
                many of them to speak, so the AI shortens rather than writes.
                What comes back lands in the same box as everything else and is
                spoken exactly as it reads there — nothing renders until you
                press generate, so the review is real. */}
            {pasteSource === "blog" && (
            <div className="mb-4 pb-4 border-b border-spark-rule-soft">
              <p className="text-sm font-bold text-spark-ink-soft mb-2">Your Blog Post</p>
              <textarea
                value={pasteBlogText}
                onChange={(e) => setPasteBlogText(e.target.value)}
                placeholder="Paste your blog post here — or attach its URL above and we'll fetch the text and its images."
                rows={6}
                className="w-full text-sm px-3 py-2.5 border border-spark-rule rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber"
              />
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  loading={pasteBlogGenerating}
                  disabled={pasteBlogText.trim().length < 200}
                  onClick={handleScriptFromBlog}
                  className="whitespace-nowrap gap-1"
                >
                  <Sparkles size={13} /> Summarise into a script
                </Button>
                {pasteBlogText.trim() && (
                  <span className="text-[11px] text-spark-ink-faint">
                    {pasteBlogText.trim().split(/\s+/).length.toLocaleString()} words in
                    {pasteBlogText.length > 20000 ? " · too long, trim to 20,000 characters" : ""}
                  </span>
                )}
              </div>
              {/* Said plainly, because it is the whole promise of this option:
                  only what you wrote goes in. Nothing is researched or added. */}
              <p className="text-[11px] text-spark-ink-faint mt-1.5">
                Summarised from your text only — no statistics or facts are added.
                {pastePhotos.length > 0 ? " Your photos become b-roll." : ""}
              </p>
              {/* Only after one actually ran, and says what it produced — the
                  old version was true whenever the script box had anything in
                  it, so it appeared over untouched pasted text. */}
              {pasteSummarised !== null && !pasteBlogGenerating && (
                <p className="text-xs text-emerald-600 mt-1.5 flex items-center gap-1">
                  <CheckCircle size={11} /> Summarised to {pasteSummarised.toLocaleString()} words. Read and edit it below before generating.
                </p>
              )}
            </div>
            )}

            {/* Let AI Spark The Script: only with nothing attached (2026-10-24);
                with an attachment the one button above writes from it. */}
            {pasteSource === "ai" && !pastePdfText && (
            <div className="mb-4 pb-4 border-b border-spark-rule-soft">
              <p className="text-sm font-bold text-spark-ink-soft mb-2">Let AI Spark The Script</p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={pasteAiTopic}
                  onChange={(e) => setPasteAiTopic(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !pasteAiGenerating && handleAiWriteForPaste()}
                  placeholder="What's your Spark? Enter a topic…"
                  className="flex-1 text-sm px-3 py-2 border border-spark-rule rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber"
                />
                <Button
                  size="sm"
                  loading={pasteAiGenerating}
                  disabled={!pasteAiTopic.trim()}
                  onClick={handleAiWriteForPaste}
                  className="whitespace-nowrap gap-1"
                >
                  <Sparkles size={13} /> Spark It
                </Button>
              </div>
              {pasteScript && !pasteAiGenerating && (
                <p className="text-xs text-emerald-600 mt-1.5 flex items-center gap-1">
                  <CheckCircle size={11} /> Script Sparked. Review And Edit Below Before Generating.
                </p>
              )}
            </div>
            )}

            {/* The Video Title box came off (2026-10-24, the owner's mockup):
                the title comes from the attached page, the topic, or the
                opening line (paste-script), and is editable in the Share Kit.
                The opening line moved under the script as "+ Opening line". */}

            {/* Script textarea.
                The length of the video is not chosen here — it is picked in the
                editor — so a pasted script can't be measured against one limit.
                Both are shown, and the count says which one the script currently
                fits, rather than asserting 500 at someone writing an 8-minute
                video. Limits come from video-length.ts, not from a number typed
                in here, so they follow the caps. */}
            <div className="mb-4">
              <label className="flex items-center gap-1.5 text-sm font-bold text-spark-ink-soft mb-1">
                Your Script *
                {/* This tab had no mic at all — the one way in that was
                    typing only. Dictation appends rather than replaces: it is
                    for adding a paragraph to what is already there, and a
                    script someone pasted must never be wiped by a stray tap.

                    The words are taken down as spoken and not sent anywhere
                    to be rewritten. What this tab promises is that the avatar
                    reads the script exactly as written, and that promise has
                    to survive the script being spoken rather than typed. */}
                <FieldMic
                  title="Dictate. Adds to the end of your script"
                  // A whole script, dictated. The short window would end the
                  // turn every time you drew breath.
                  silenceMs={PROSE_SILENCE_MS}
                  onInterim={setPasteInterim}
                  onTranscript={(t) =>
                    setPasteScript((prev) => (prev.trim() ? `${prev.trimEnd()} ${t}` : t))
                  }
                />
                {pasteWordCount > 0 && (
                  <span
                    className={`ml-2 font-normal ${
                      pasteWordCount > LONG_MAX_WORDS
                        ? "text-red-500"
                        : pasteWordCount > SHORT_MAX_WORDS
                          ? "text-amber-600"
                          : "text-spark-ink-faint"
                    }`}
                  >
                    {pasteWordCount.toLocaleString()} words · ~{minutesFor(pasteWordCount)} min
                  </span>
                )}
              </label>
              <textarea
                value={pasteScript}
                onChange={(e) => setPasteScript(e.target.value)}
                placeholder={`Paste or type your script here. Up to ${SHORT_MAX_WORDS} words for your avatar to read, or ${LONG_MAX_WORDS.toLocaleString()} to read yourself on camera.`}
                rows={10}
                className="w-full text-sm px-3 py-2.5 border border-spark-rule rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber resize-none leading-relaxed"
              />
              {/* Under the box rather than in it: dictation appends here, so
                  live text written into the value would land in the script if
                  a session ended unexpectedly. */}
              {pasteInterim && (
                <p className="mt-1 text-xs italic leading-snug text-spark-ink-faint">
                  {pasteInterim}
                </p>
              )}

              {pasteWordCount === 0 ? (
                <p className="text-xs text-spark-ink-faint mt-1">
                  Avatar: up to {SHORT_MAX_WORDS} words (~{minutesFor(SHORT_MAX_WORDS)} min) ·
                  On camera: up to {LONG_MAX_WORDS.toLocaleString()} words (~{minutesFor(LONG_MAX_WORDS)} min)
                </p>
              ) : pasteWordCount <= pasteScriptBudget ? (
                <p className="text-xs text-spark-ink-faint mt-1">
                  Fits {pasteIsLong ? "a Longform script for camera" : "a standard video"} ({pasteWordCap.toLocaleString()} words
                  max){pasteIsLong ? "." : `. On camera, Longform takes up to ${LONG_MAX_WORDS.toLocaleString()}.`}
                </p>
              ) : (
                /* One rule instead of two.
                   The offer to cut used to appear only past the long-video
                   maximum, so the ordinary case — a script too long for the
                   Shorts you actually picked — got a sentence telling you to
                   count out 712 words by hand. It is measured against the
                   length chosen above, whichever that is. */
                <div className="mt-1 flex flex-col items-start gap-1.5">
                  <p className={`text-xs flex items-start gap-1 ${pasteIsLong ? "text-red-500" : "text-amber-600"}`}>
                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                    <span>
                      {pasteIsLong ? (
                        <>
                          Over the {LONG_MAX_WORDS.toLocaleString()}-word maximum even for Longform.
                          The last {(pasteWordCount - pasteScriptBudget).toLocaleString()} words will be cut
                          before rendering.
                        </>
                      ) : (
                        <>
                          Too long for a standard video. Pick <strong>Longform</strong> above to read it
                          on camera, or cut {(pasteWordCount - pasteScriptBudget).toLocaleString()} words to fit.
                        </>
                      )}
                    </span>
                  </p>
                  <Button
                    onClick={shortenPastedScript}
                    loading={pasteShortening}
                    variant="outline"
                    size="sm"
                  >
                    {pasteShortening
                      ? "Shortening…"
                      : `Shorten it to fit (~${pasteScriptBudget.toLocaleString()} words)`}
                  </Button>
                </div>
              )}

              {/* The closing ask is appended to the narration and counted
                  against the same cap, so a script written right up to the
                  limit loses its last sentences to make room for it — after
                  the video is made, with nothing on screen having said so. */}
              {pasteCtaWords > 0 && (
                <p className="text-[11px] text-spark-ink-faint mt-1.5">
                  Your call to action is spoken after this, adding about{" "}
                  {pasteCtaWords.toLocaleString()} words (~{minutesFor(pasteCtaWords)} min) to the
                  video. It doesn&apos;t come out of the {pasteWordCap.toLocaleString()} above. You
                  can edit it on the next step.
                </p>
              )}

              {/* Opening line, tucked under the script (2026-10-24, the
                  owner's mockup): optional, so a link until it's wanted. */}
              {pasteHookOpen || pasteHook.trim() ? (
                <div className="mt-3">
                  <label className="text-sm font-bold text-spark-ink-soft block mb-1">
                    Opening line <span className="font-normal text-spark-ink-faint">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={pasteHook}
                    onChange={(e) => setPasteHook(e.target.value)}
                    placeholder="e.g. Why Austin Buyers Are Moving Fast Right Now"
                    autoFocus={!pasteHook.trim()}
                    className="w-full text-sm px-3 py-2.5 border border-spark-rule rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-spark-amber"
                  />
                  <p className="text-[11px] text-spark-ink-faint mt-1">Spoken first, and used as the video&apos;s title.</p>
                </div>
              ) : (
                <button type="button" onClick={() => setPasteHookOpen(true)} className="mt-2.5 text-[13px] font-semibold text-spark-amber hover:underline">
                  + Opening line
                </button>
              )}
            </div>

            {/* Photos only. Optional, and an output rather than an input — they
                become b-roll over a script that already exists — so they sit
                after it. The way IN moved to the top of this card, next to the
                choice of how to start. */}
            <div className="mt-4 pt-4 border-t border-spark-rule-soft">
              <MediaAndDocs
                photos={pastePhotos}
                onAddPhotos={handlePastePhotosUpload}
                onRemovePhoto={removePastePhoto}
                onReorderPhotos={(from, to) => setPastePhotos((p) => reorder(p, from, to))}
                photosUploading={pastePhotoUploading}
                // Says plainly what the fallback is. Stock footage is a free
                // general-purpose library — it has clips of houses, not clips
                // of your township — so photos are the only b-roll that shows
                // the actual place the script is about. Left unsaid, the stock
                // clips read as a broken attempt at local footage rather than
                // as the generic filler they are.
                blurb="Photos become b-roll in the video. Your own are the only footage that shows your actual area — without them we fall back to generic stock."
              />
            </div>
          </Card>

          {/* The button itself is in the fixed footer — this column is long
              enough that the primary action was below the fold on arrival. */}
          </div>
        </div>
    );
  }

  // ═══════════════════ Spark Studio (2026-12-12) ═══════════════════
  // Every route the steps don't cover is the page as it was, with
  // "Back to choices" at its top.
  const studioOn = studio !== "off" && step === "input" && !cameraHandoff && !blogOnly
    && inputMode !== "camera" && inputMode !== "listing";
  const firstName = (ctaProfile?.full_name ?? "").trim().split(/\s+/)[0] ?? "";
  const studioVertical = locPlatform === "reel";
  const studioWhoPreview: "circle" | "full" | "camera" | "voice" =
    studioWho === "camera" ? "camera" : studioWho === "voice" ? "voice" : videoKind === "avatar" ? "full" : "circle";
  const studioWhoLabel = studioWho === "camera" ? "Me on camera" : studioWho === "voice" ? "Just my voice"
    : videoKind === "avatar" ? "My AI avatar · Full screen" : "My AI avatar · In a circle";
  const studioScriptLabel = inputMode === "paste" ? "My own script" : inputMode === "like" ? "Like a video I love" : "Sparklee writes it";
  const studioShapeLabel = studioVertical ? "Vertical 9:16" : "Horizontal 16:9";
  // Pictures on the steps (2026-12-13): their own headshot, and one that fits the topic.
  const studioPhoto = studioVertical
    ? ctaProfile?.photo_tall_url || ctaProfile?.avatar_url || ctaProfile?.photo_wide_url || null
    : ctaProfile?.photo_wide_url || ctaProfile?.avatar_url || ctaProfile?.photo_tall_url || null;
  const pickedIdea = studioIdea && studioIdea.text === locCustomTopic.trim() ? STUDIO_IDEAS.find((i) => i.id === studioIdea.id) : undefined;
  const studioScene = pickedIdea ? catImg(pickedIdea.cat) : "/studio/cat-market.webp";
  const studioWhoImg = studioWho === "camera" ? "/studio/camera.webp" : studioWho === "voice" ? "/studio/voice.webp" : "/studio/avatar.webp";
  const studioScriptImg = inputMode === "paste" ? "/studio/paste-own.webp" : inputMode === "like" ? "/studio/copy-video.webp" : "/studio/sparklee-writes.webp";
  const firstSentence = (s: string) => (s.trim().match(/^[^.!?]+[.!?]?/)?.[0] ?? "").trim();
  const reviewValue: ReviewText = inputMode === "paste"
    ? { title: pasteTitle, hook: pasteHook, script: pasteScript, caption: "", tags: "" }
    : reviewText;
  const studioLine = reviewValue.hook.trim() || firstSentence(reviewValue.script);
  const studioTitle = (inputMode === "paste" ? pasteTitle : reviewText.title).trim() || locCustomTopic.trim();
  /** What the draft on Review was written from; a change means writing it again. */
  const studioSig = (topic: string) => JSON.stringify([
    topic, locCity.trim(), locState.trim(), locAudience, locTone, locPurpose, locCta,
    locCommunity, locPlatform, videoKind === "avatar" ? "avatar" : "circle",
  ]);

  function backToChoices() {
    backToStart();
    setStudio("start");
  }

  function setPlatforms(next: StudioPlatform[]) {
    setStudioPlatforms(next);
    try { localStorage.setItem("sr_studio_platforms", JSON.stringify(next)); } catch { /* storage unavailable */ }
  }

  function setShape(vertical: boolean) {
    setLocPlatform(vertical ? "reel" : "youtube");
    setLocLength("standard");
    setFormatTouched(true);
  }

  useEffect(() => {
    if (studio !== "you" || studioWho !== "avatar" || studioLooks) return;
    let live = true;
    fetch("/api/avatar/looks").then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (live && b) setStudioLooks(readyLooks(b)); })
      .catch(() => {});
    return () => { live = false; };
  }, [studio, studioWho, studioLooks]);
  /** The look that starts picked: the headshot made for the shape, as the video page picks it. */
  const studioDefaultLook = studioLooks
    ? ((locPlatform === "reel" ? studioLooks.formatLooks.tall : studioLooks.formatLooks.wide)
      ?? studioLooks.looks.find((l) => l.shape === (locPlatform === "reel" ? "portrait" : "landscape"))?.id
      ?? studioLooks.looks[0]?.id ?? null)
    : null;

  /** How they show up: each runs what its Create card does today. */
  function pickWho(who: "camera" | "avatar" | "voice", kind?: "avatar" | "circle") {
    setStudioWho(who);
    if (who === "avatar") setVideoKind(kind ?? (videoKind === "avatar" ? "avatar" : "circle"));
  }

  /** Next, step by step. Camera and Just my voice leave for their own pages here. */
  function studioNext() {
    if (studio === "topic" || studio === "speak" || studio === "ideas") {
      if (!locCustomTopic.trim()) { toast.error("Say or pick what the video is about."); return; }
      setStudio("you");
      return;
    }
    if (studio === "you") {
      if (studioWho === "camera") { pickCreateCard("film"); return; }
      if (studioWho === "voice") { startScenes(null); return; }
      setStudio("script");
      return;
    }
    if (studio === "script") {
      if (inputMode === "paste" && !pasteScript.trim()) { toast.error("Paste or write your script first."); return; }
      setStudio("where");
      return;
    }
    if (studio === "where") { goReview(); return; }
  }

  /** On to Review, writing the draft first when there is none for this brief. */
  function goReview(topicOverride?: string) {
    if (inputMode === "paste") { setStudio("review"); return; }
    if (!locationOk) {
      setStudioCustomize(true);
      setStudio("where");
      toast.error("Add your city and state first.");
      return;
    }
    const topic = (topicOverride ?? locCustomTopic).trim();
    if (!topic) { setStudio("topic"); return; }
    setStudio("review");
    const sig = studioSig(topic);
    if (topicChat && reviewSig.current === sig) return;
    reviewSig.current = sig;
    setTopicChat(null);
    setChatReady({ ready: false, changed: false });
    // The same writer as Next on the Create page, with the kind of avatar chosen.
    void handleGenerateScript({
      topic,
      onScreen: "avatar",
      ...(videoKind !== "avatar" && { avatarStyle: "circle" as const }),
      platform: locPlatform,
      length: "standard",
    });
  }

  /** An idea from the library: into the topic box, or to Listings & photos for the ones made from photos. */
  function pickStudioIdea(idea: StudioIdea, advance: boolean) {
    if (idea.how === "listing") {
      pickCreateCard("listing");
      // An idea with an effect opens the Photo reel with it chosen.
      if (idea.look) {
        setIdeaLook({ look: { ...DEFAULT_LOOK, ...idea.look }, n: Date.now() });
        setListingMode("reel");
      }
      return;
    }
    const text = ideaText(idea.topic, ideaTown);
    setStudioIdea({ id: idea.id, text });
    setInputMode("script");
    setLastSparkTab("script");
    setLocCustomTopic(text);
    setBriefWords(text);
    setTopicTemplateRaw(null);
    setSparkSeed((x) => ({ text, n: x.n + 1 }));
    if (advance) setStudio("you");
  }

  /**
   * Do it for me: an idea from the library it hasn't used in the last 20,
   * the agent's saved choices, straight to Review. Not always the market
   * update (the owner's ask, 2026-12-12).
   */
  function doItForMe() {
    if (locGenerating) return;
    let recent: string[] = [];
    try { recent = JSON.parse(localStorage.getItem("sr_forme_recent") ?? "[]") as string[]; } catch { /* none */ }
    const [pick] = shuffleIdeas(1, recent, STUDIO_IDEAS.filter((i) => i.how === "topic"));
    const idea = ideaText(pick.topic, ideaTown);
    setStudioIdea({ id: pick.id, text: idea });
    try { localStorage.setItem("sr_forme_recent", JSON.stringify([pick.id, ...recent.filter((r) => r !== pick.id)].slice(0, 20))); } catch { /* storage unavailable */ }
    setInputMode("script");
    setLastSparkTab("script");
    setLocCustomTopic(idea);
    setBriefWords(idea);
    setTopicTemplateRaw(null);
    setStudioWho("avatar");
    if (videoKind !== "avatar") setVideoKind("circle");
    goReview(idea);
  }

  async function studioSpark() {
    if (inputMode === "paste") {
      studioPasteRef.current = { web: studioWebsite };
      try { await handlePasteScript(); } finally { studioPasteRef.current = null; }
      return;
    }
    if (!topicChat || studioSparking) return;
    setStudioSparking(true);
    try {
      // The idea goes with it only while the topic is still its words; null clears an old one.
      const ideaId = studioIdea && studioIdea.text === locCustomTopic.trim() ? studioIdea.id : null;
      const withComps = !!ideaId && STUDIO_IDEAS.find((i) => i.id === ideaId)?.card === "comps";
      if (!(await saveReviewText(topicChat.projectId, reviewText, studioPlatforms, ideaId, withComps ? studioCompsRef.current : null,
        studioWho === "avatar" ? studioLookId : null))) return;
      await makeFromChat("video", reviewText.script.trim() !== reviewOriginal.script.trim(), { setup: true, web: studioWebsite });
    } finally {
      setStudioSparking(false);
    }
  }

  function renderStudio() {
    const stepNo = { topic: 1, speak: 1, ideas: 1, you: 2, script: 3, where: 4, review: 5 } as Record<string, number>;
    const at = studio === "speak" || studio === "ideas" ? "topic" : (studio as StudioStep);
    const preview = (
      <StudioPreview
        title={studioTitle}
        line={studioLine}
        who={studioWhoPreview}
        vertical={studioVertical}
        platforms={studioPlatforms}
        shapeLabel={studioShapeLabel}
        photo={studioPhoto}
        scene={studioScene}
      />
    );
    const wantsVertical = !studioVertical && studioPlatforms.some((p) => p === "instagram" || p === "tiktok");
    return (
      <div className="min-h-full bg-[#fbf3e4]">
        <div className="mx-auto w-full max-w-[1180px] px-4 pb-32 pt-5 sm:px-6">
          {onboardingDone === false && (
            <button type="button" onClick={() => router.push("/settings")}
              className="mb-4 flex w-full items-center gap-3 rounded-[18px] bg-[#151517] px-4 py-3 text-left">
              <span className="font-display text-[17px] font-bold text-[#D4A24C]">Set up your profile first</span>
              <span className="ml-auto text-[14px] font-bold text-[#D4A24C]">Go to Settings →</span>
            </button>
          )}

          {studio === "start" ? (
            <StudioStart
              name={firstName}
              onSpeak={() => { setInputMode("script"); setLastSparkTab("script"); setStudio("speak"); }}
              onForMe={doItForMe}
              onMyself={() => { setInputMode("script"); setLastSparkTab("script"); setStudio("topic"); }}
              forMeBusy={locGenerating}
              others={[
                { key: "blog", title: "Blog", desc: "A full article for your site.", img: "/studio/blog.webp", onClick: () => pickCreateCard("blog"), locked: blogLocked },
                { key: "listing", title: "Listings & photos", desc: "A reel from your photos.", img: "/studio/listings.webp", onClick: () => pickCreateCard("listing") },
                ...(account?.sparkPodcast ? [{ key: "podcast", title: "Spark Podcast", desc: "You at the desk, talking.", img: "/studio/podcast.webp", onClick: () => router.push("/podcast") }] : []),
                ...(account?.videoTemplates ? [{ key: "templates", title: "Quick Reels", desc: "Ready-made templates.", img: "/studio/quick-reels.webp", onClick: () => router.push("/templates") }] : []),
              ] satisfies StartTile[]}
            />
          ) : (
            <>
              <BackToChoices onClick={backToChoices} />
              <StudioStepper current={at} onJump={(s) => (s === "review" ? goReview() : setStudio(s))} />
              <StudioLayout preview={preview}>
                {(studio === "speak" || studio === "topic") && (
                  <div className="flex flex-col gap-4">
                    {studio === "speak" ? (
                      <div className="rounded-[28px] bg-[#151517] p-5 sm:p-7">
                        <h2 className="font-display text-[28px] font-bold text-[#D4A24C] sm:text-[32px]">Just talk. Sparklee listens.</h2>
                        <p className="mb-4 mt-1 text-[16px] text-[#f3e6cf]">Say the topic, the town, and who it&apos;s for.</p>
                        <div className="rounded-[20px] bg-[#fffdf8] p-2">{renderComposer({ studio: true })}</div>
                      </div>
                    ) : (
                      <section className="overflow-hidden rounded-[24px] border-2 border-[#ecdcbd] bg-[#fffdf8] sm:grid sm:grid-cols-[220px_minmax(0,1fr)]">
                        <span className="relative block aspect-[16/9] w-full bg-[#f3e2bd] sm:aspect-auto sm:h-full">
                          <Image src="/studio/speak-it.webp" alt="" fill sizes="(min-width: 640px) 220px, 100vw" className="object-cover" priority />
                        </span>
                        <div className="min-w-0 p-5 sm:p-[26px]">
                          <h2 className="font-display text-[26px] font-bold leading-tight text-[#151517] sm:text-[30px]">What&apos;s your video about?</h2>
                          <p className="mb-[18px] mt-1.5 text-[16px] text-[#6b6254]">Type it, say it, or pick an idea.</p>
                          {renderComposer({ studio: true })}
                        </div>
                      </section>
                    )}
                    <StudioCard>
                      <IdeasForWeek town={ideaTown} selectedText={locCustomTopic}
                        onPick={(i) => pickStudioIdea(i, false)} onBrowse={() => setStudio("ideas")} />
                    </StudioCard>
                  </div>
                )}

                {studio === "ideas" && (
                  <IdeasLibrary
                    town={ideaTown}
                    onPick={(i) => pickStudioIdea(i, true)}
                    onBack={() => setStudio("topic")}
                    more={<>
                      {!showIdeas && (
                        <button type="button" onClick={() => setShowIdeas(true)} className="self-start text-[15px] font-bold text-[#BA7517] hover:underline">
                          More ideas for {ideaTown || "your town"} →
                        </button>
                      )}
                      {renderIdeasInner()}
                    </>}
                  />
                )}

                {studio === "you" && (
                  <StudioCard title="How do you want to show up?" lead="Pick one. You can change it later.">
                    <div className="grid grid-cols-1 items-stretch gap-3.5 sm:grid-cols-3">
                      <ChoiceCard selected={studioWho === "camera"} img="/studio/camera.webp" title="Me on camera"
                        desc={cameraLocked ? "Locked on your plan." : "Read it on the teleprompter."} onClick={() => pickWho("camera")} />
                      <ChoiceCard selected={studioWho === "avatar"} img="/studio/avatar.webp" title="My AI avatar"
                        desc="Your avatar says it for you." onClick={() => pickWho("avatar")}>
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          <StudioPill small selected={studioWho === "avatar" && videoKind !== "avatar"} onClick={() => pickWho("avatar", "circle")}>In a circle</StudioPill>
                          <StudioPill small selected={studioWho === "avatar" && videoKind === "avatar"} onClick={() => pickWho("avatar", "avatar")}>Full screen</StudioPill>
                        </div>
                      </ChoiceCard>
                      <ChoiceCard selected={studioWho === "voice"} img="/studio/voice.webp" title="Just my voice"
                        desc="Your voice over scenes." onClick={() => pickWho("voice")} />
                    </div>
                    {studioWho === "avatar" && studioLooks && studioLooks.looks.length > 0 && (
                      <div className="mt-5 rounded-[18px] border-2 border-[#ecdcbd] bg-[#fffaf0] px-4 py-3.5">
                        <h3 className="mb-2.5 font-display text-[22px] font-bold text-[#151517]">Which you?</h3>
                        <div className="flex flex-wrap items-start gap-2.5">
                          <LookPicker looks={looksForShape(studioLooks.looks, locPlatform === "reel" ? "portrait" : "landscape", studioLooks.twinLookIds)} twinLookId={studioLooks.twinLookId} twinLookIds={studioLooks.twinLookIds}
                            fitShape={locPlatform === "reel" ? "portrait" : "landscape"}
                            value={studioLookId ?? studioDefaultLook} onChange={setStudioLookId} />
                        </div>
                      </div>
                    )}
                    <p className="mb-2 mt-5 text-[13px] font-bold text-[#6b6254]">Or make something different</p>
                    <div className="flex flex-wrap gap-2">
                      <StudioPill onClick={() => { setInputMode("like"); setLastSparkTab("like"); setStudio("script"); }}>Like a video I love</StudioPill>
                      <StudioPill onClick={() => pickCreateCard("listing")}>Listing photo reel</StudioPill>
                      <StudioPill onClick={() => pickCreateCard("blog")}>Blog article</StudioPill>
                    </div>
                  </StudioCard>
                )}

                {studio === "script" && (
                  <div className="flex flex-col gap-4">
                    <StudioCard title="Who writes the script?" lead="Sparklee can write it, or bring your own.">
                      <div className="grid grid-cols-1 items-stretch gap-3.5 sm:grid-cols-3">
                        <ChoiceCard selected={inputMode === "script"} img="/studio/sparklee-writes.webp" title="Sparklee writes it"
                          desc="From your topic and town." onClick={() => { setInputMode("script"); setLastSparkTab("script"); }} />
                        <ChoiceCard selected={inputMode === "paste"} img="/studio/paste-own.webp" title="Paste my own"
                          desc="A script, article, PDF or link." onClick={() => { setInputMode("paste"); setLastSparkTab("paste"); }} />
                        <ChoiceCard selected={inputMode === "like"} img="/studio/copy-video.webp" title="Copy a video I love"
                          desc="Same style, your words." onClick={() => { setInputMode("like"); setLastSparkTab("like"); }} />
                      </div>
                    </StudioCard>
                    {inputMode === "paste" && <div className="rounded-[22px] border border-[#ecdcbd] bg-[#fffdf8] p-3 sm:p-5">{renderPastePanel()}</div>}
                    {inputMode === "like" && <div className="rounded-[22px] border border-[#ecdcbd] bg-[#fffdf8] p-3 sm:p-5">{renderLikePanel()}</div>}
                  </div>
                )}

                {studio === "where" && (
                  <StudioCard title="Where will it post?" lead="Pick every place it goes.">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                      {STUDIO_PLATFORMS.map((p) => {
                        const on = studioPlatforms.includes(p.id);
                        return (
                          <button key={p.id} type="button" aria-pressed={on}
                            onClick={() => setPlatforms(on ? studioPlatforms.filter((x) => x !== p.id) : [...studioPlatforms, p.id])}
                            className={`relative flex flex-col items-center gap-2 rounded-[16px] border-2 px-2 py-3 text-[14px] font-bold text-[#151517] ${
                              on ? "border-[#BA7517] bg-[#fff4dc] shadow-[0_0_0_3px_rgba(212,162,76,.35)]" : "border-[#ecdcbd] bg-[#fffdf8] hover:border-[#D4A24C]"
                            }`}>
                            {/* Its own shape: tall, wide or square. */}
                            <span className="flex h-[60px] items-center">
                              <span className={`relative block overflow-hidden rounded-[6px] bg-[#f3e2bd] ${
                                p.id === "instagram" || p.id === "tiktok" ? "h-[58px] w-[33px]" : p.id === "linkedin" ? "h-[46px] w-[46px]" : "h-[38px] w-[66px]"
                              }`}>
                                <Image src={studioScene} alt="" fill sizes="66px" className="object-cover" />
                              </span>
                            </span>
                            <span className="inline-flex items-center gap-1.5"><PlatformLogo id={p.id} size={18} />{p.label}</span>
                          </button>
                        );
                      })}
                      <button type="button" aria-pressed={studioWebsite}
                        onClick={() => { const on = !studioWebsite; setStudioWebsite(on); try { localStorage.setItem("sr_studio_website", on ? "1" : "0"); } catch { /* storage unavailable */ } }}
                        className={`relative flex flex-col items-center gap-2 rounded-[16px] border-2 px-2 py-4 text-[14px] font-bold text-[#151517] ${
                          studioWebsite ? "border-[#BA7517] bg-[#fff4dc] shadow-[0_0_0_3px_rgba(212,162,76,.35)]" : "border-[#ecdcbd] bg-[#fffdf8] hover:border-[#D4A24C]"
                        }`}>
                        <span className="flex h-[60px] items-center">
                          <span className="relative block h-[38px] w-[66px] overflow-hidden rounded-[6px] bg-[#f3e2bd]">
                            <Image src="/studio/website.webp" alt="" fill sizes="66px" className="object-cover" />
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1.5"><Globe size={18} className="text-[#BA7517]" />Website</span>
                        <span className="-mt-1.5 text-[11.5px] font-semibold text-[#6b6254]">Halo or BoldTrail</span>
                      </button>
                    </div>

                    <p className="mb-2 mt-6 text-[13px] font-bold text-[#6b6254]">Shape</p>
                    <div className="grid grid-cols-2 items-stretch gap-3">
                      {([false, true] as const).map((v) => (
                        <ChoiceCard key={String(v)} selected={studioVertical === v} onClick={() => setShape(v)}
                          title={v ? "Vertical" : "Horizontal"} desc={v ? "Reels, Shorts, TikTok" : "YouTube, Facebook, websites"}
                          media={<div className="flex h-full items-center justify-center">
                            <span className={`relative overflow-hidden rounded-[8px] border-[3px] border-[#151517] bg-[#2a2a2e] ${v ? "h-[104px] w-[59px]" : "h-[66px] w-[118px]"}`}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={(v ? ctaProfile?.photo_tall_url : ctaProfile?.photo_wide_url) || studioPhoto || "/studio/avatar.webp"} alt="" className="h-full w-full object-cover" />
                            </span>
                          </div>} />
                      ))}
                    </div>
                    {wantsVertical && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-[#fff4dc] px-4 py-3 text-[14px] text-[#151517]">
                        <span className="flex-1">Posting to {studioPlatforms.includes("instagram") ? "Instagram" : "TikTok"}? Vertical fits best.</span>
                        <button type="button" onClick={() => setShape(true)} className="rounded-full bg-[#151517] px-3.5 py-1.5 text-[13px] font-bold text-[#D4A24C]">Use vertical</button>
                      </div>
                    )}

                    <button type="button" onClick={() => setStudioCustomize((o) => !o)} aria-expanded={studioCustomize}
                      className="mt-6 flex w-full items-center justify-between rounded-[14px] border-2 border-[#ecdcbd] bg-[#fffaf0] px-4 py-3 text-left text-[15px] font-bold text-[#151517]">
                      <span>Town, audience and tone{locationSet ? <span className="ml-2 font-medium text-[#6b6254]">{locCity}, {locState.toUpperCase()}</span> : null}</span>
                      <ChevronDown size={18} className={studioCustomize ? "rotate-180" : ""} />
                    </button>
                    {studioCustomize && (
                      <div className="mt-3 flex flex-col gap-3 rounded-[14px] border-[1.5px] border-[#ecdcbd] bg-[#fffdf8] p-4">
                        <div className="flex gap-3">
                          <label className="flex-1 text-[13px] font-bold text-[#6b6254]">City or area
                            <input value={locCity} onChange={(e) => setLocCity(e.target.value)} placeholder="Your city or area"
                              className="mt-1 block w-full rounded-[12px] border-2 border-[#ecdcbd] bg-white px-3 py-2.5 text-[16px] font-normal text-[#151517] focus:border-[#D4A24C] focus:outline-none" />
                          </label>
                          <label className="w-24 text-[13px] font-bold text-[#6b6254]">State
                            <input value={locState} onChange={(e) => setLocState(e.target.value)} placeholder="ST" maxLength={2}
                              className="mt-1 block w-full rounded-[12px] border-2 border-[#ecdcbd] bg-white px-3 py-2.5 text-[16px] font-normal uppercase text-[#151517] focus:border-[#D4A24C] focus:outline-none" />
                          </label>
                        </div>
                        {renderBriefPickers(true)}
                      </div>
                    )}
                  </StudioCard>
                )}

                {studio === "review" && (
                  <div className="flex flex-col gap-4">
                    {outOfVideos && (
                      <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-[#151517] px-4 py-3 text-[14px] text-[#f3e6cf]">
                        <span className="flex-1">You have no videos left this month. Filming it yourself is still free.</span>
                        <a href="/billing" className="font-bold text-[#D4A24C] underline">Get more videos</a>
                      </div>
                    )}
                    {inputMode !== "paste" && !topicChat && !locGenerating ? (
                      <StudioCard title="That didn't work" lead="Sparklee couldn't write it this time.">
                        <button type="button" onClick={() => { reviewSig.current = ""; goReview(); }}
                          className="rounded-full bg-[linear-gradient(135deg,#D4A24C,#BA7517)] px-6 py-3 text-[16px] font-bold text-[#151517]">
                          Try again
                        </button>
                      </StudioCard>
                    ) : (
                    <StudioReview
                      rows={[
                        { label: "Topic", value: studioTitle || "—", step: "topic", img: studioScene },
                        { label: "You", value: studioWhoLabel, step: "you", img: studioWhoImg },
                        { label: "Script", value: studioScriptLabel, step: "script", img: studioScriptImg },
                        { label: "Where", value: `${[...studioPlatforms.map((p) => STUDIO_PLATFORMS.find((s) => s.id === p)?.label), ...(studioWebsite ? ["Website"] : [])].join(", ") || "Nowhere yet"} · ${studioShapeLabel}`, step: "where", img: "/studio/website.webp" },
                      ]}
                      onEdit={(s) => setStudio(s)}
                      projectId={inputMode === "paste" ? null : topicChat?.projectId ?? null}
                      writing={inputMode !== "paste" && locGenerating}
                      value={reviewValue}
                      original={inputMode === "paste" ? reviewValue : reviewOriginal}
                      onChange={(v) => {
                        if (inputMode === "paste") { setPasteTitle(v.title); setPasteHook(v.hook); setPasteScript(v.script); }
                        else setReviewText(v);
                      }}
                      platforms={studioPlatforms}
                      withPosts={inputMode !== "paste"}
                      onSpark={() => void studioSpark()}
                      sparking={studioSparking || chatMaking || pasteGenerating}
                      withComps={inputMode !== "paste" && pickedIdea?.card === "comps"}
                      onComps={(c) => { studioCompsRef.current = c; }}
                    />
                    )}
                  </div>
                )}
              </StudioLayout>

              {studio !== "review" && !(studio === "script" && inputMode === "like") && (
                <StudioActionBar
                  onBack={() => setStudio(
                    studio === "ideas" ? "topic"
                      : studio === "speak" || studio === "topic" ? "start"
                      : studio === "you" ? "topic" : studio === "script" ? "you" : "script",
                  )}
                  info={`Step ${stepNo[studio] ?? 1} of 5`}
                  onNext={studioNext}
                  nextDisabled={(studio === "topic" || studio === "speak" || studio === "ideas") && !locCustomTopic.trim()}
                  busy={locGenerating}
                  nextLabel={studio === "you" && studioWho === "camera" ? <>Open the camera <ArrowRight size={17} /></>
                    : studio === "you" && studioWho === "voice" ? <>Write my scenes <ArrowRight size={17} /></>
                    : studio === "where" ? <>Review <ArrowRight size={17} /></> : undefined}
                />
              )}
              {studio === "review" && (
                <StudioActionBar onBack={() => setStudio("where")} info="Step 5 of 5" />
              )}
              {studio === "script" && inputMode === "like" && (
                <StudioActionBar onBack={() => setStudio("you")} info="Step 3 of 5 · Spark It is in the panel" />
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  // Listings keep their own submit inside ListingVideoForm, which owns that
  // form's validity; the other three tabs put their primary action on the bar.
  const anyActionBar =
    step === "input" && (inputMode === "script" || inputMode === "paste" || inputMode === "like" || inputMode === "camera" || inputMode === "listing");

  if (studioOn) return renderStudio();

  return (
    // Every tab fills the full content width — the AI-script step lays out as
    // two equal columns, the other tabs flow full-width single column.
    // The bottom padding clears the fixed action bar so the last card is not
    // trapped underneath it.
    // One centred column with its own gutters, matching the design and the
    // step footer's width. The route opts out of the shared page padding, so
    // without this the content ran edge to edge — flush against the sidebar on
    // desktop and touching both screen edges on a phone.
    <div className="studio-skin">
    <div className={`mx-auto w-full max-w-3xl px-4 pt-4 sm:px-6 ${twoCols ? "lg:max-w-none lg:px-6" : ""} ${anyActionBar ? "pb-28" : "pb-6"}`}>

      {/* Settings banner — shown until profile is saved. Sparklee says it
          since 2026-10-15 (the owner's pick from the mock): she shakes hello
          when it appears, and "Ask me how" starts a conversation with her so
          she can talk them through Settings. */}
      {onboardingDone === false && (
        <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-[#0f0d0b] py-2.5 pl-2.5 pr-4">
          <span className="sparklee-badge sparklee-buzz block h-[56px] w-[56px] shrink-0">
            <Image src="/sparklee.webp" alt="" width={56} height={56} className="h-full w-full" unoptimized />
          </span>
          <div className="min-w-0 flex-1 basis-[240px]">
            <p className="bg-gradient-to-b from-[#ffe39a] via-[#e7a92c] to-[#b9780f] bg-clip-text font-display text-[19px] font-bold leading-[1.15] text-transparent">
              Hi, I&apos;m Sparklee! Let&apos;s set up your profile first.
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#f3e6cf]">
              Your headshot, avatar photo, voice, logo and contact info go into every video.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event(ASK_SPARKLEE_EVENT))}
              className="whitespace-nowrap rounded-[10px] border border-[#e7a92c] px-3 py-[7px] text-[13px] font-semibold text-[#e7a92c] transition-colors hover:bg-white/5"
            >
              Ask me how
            </button>
            <button
              type="button"
              onClick={() => router.push("/settings")}
              className="whitespace-nowrap rounded-[10px] bg-gradient-to-r from-[#e7a92c] to-[#a3660f] px-3.5 py-2 text-[13px] font-bold text-white transition-opacity hover:opacity-90"
            >
              Go to Settings →
            </button>
          </div>
        </div>
      )}

      {/* Voice clone prompt.
          Cloning is opt-in and buried in Settings, and a video renders fine
          without it — just in a stock voice — so agents had no way to discover
          the feature or to notice they were missing it. Held back until the
          profile banner above is gone so a new user only ever sees one nudge. */}
      {onboardingDone !== false && hasVoiceClone === false && (
        <button
          type="button"
          onClick={() => router.push("/settings#voice")}
          className="w-full text-left flex items-start gap-3 bg-spark-blue/10 border border-spark-blue/25 rounded-xl px-4 py-3 mb-5 hover:bg-spark-blue/10 transition-colors group"
        >
          <Mic size={17} className="text-spark-blue shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-spark-ink">Your videos are using a stock voice</p>
            <p className="text-xs text-spark-blue mt-0.5">
              Record about 30 seconds once, and every video you make from then on speaks in your own voice.
            </p>
          </div>
          <span className="text-spark-blue text-sm font-semibold shrink-0 group-hover:underline">Clone my voice →</span>
        </button>
      )}

      {/* ── Step 1 · the whole brief ──
          Mode, place, optional audience and tone, and the topic are one step.
          They are all answers to "what video am I making", so splitting them
          across screens made the flow feel longer than the work. Next carries
          on to format, avatar and music in the editor. */}
      {/* ── Hero ──
          The one display-type moment on the page. Playfair is opted into here
          rather than inherited by every heading, per the brand guide, and the
          three tagline verbs carry the four-stop gradient.
          It asks the question the two rows below it answer. "Hit the Mic. Be
          Visible." was a slogan sitting above a set of controls it did not
          introduce — and it named the microphone, which is one route in out
          of several. */}
      {/* Centred as a block, headline and subhead together. Centring the
          headline alone over left-aligned lines reads as a mistake rather
          than a choice. The rows below stay left-aligned — a centred hero
          over left-aligned controls is the ordinary shape. */}
      {/* Not when a script arrived with the agent. The hero asks what they
          will make and offers a mic to say it — a question already answered,
          and a second brief that would overwrite the script they came to
          record. */}
      {/* Back to Spark Studio's Start screen (2026-12-12). */}
      {step === "input" && !cameraHandoff && <BackToChoices onClick={backToChoices} />}
      {tabPage && (
        <h1 className="font-display text-[28px] font-bold leading-[1.15] text-[#A3660F] sm:text-[34px]">
          {tabTitle}
        </h1>
      )}
      {twoCols && (
        <div>
          {/* Only where a topic is asked for: on Listings & photos, your own
              content or a document the owner found them out of place
              (2026-10-15). */}
          {/* From the owner's mock (2026-10-15): her two lines as one, above
              the steps; the steps; then the question, in the display face. */}
          {/* The studio tagline line was here; the owner removed it
              (2026-10-31): "What do you want to create?" says it. */}
          {/* The steps bar, and Ask Sparklee beside it rather than inside it
              (the owner's markup, 2026-10-15): the bar loses the height her
              card gave it, and the steps are bigger. */}
          {/* Centred and only as wide as the steps, with less padding
              (2026-10-20, the owner's ask): stretched across the page the
              last step sat far off at the right edge. */}
          <div className="mt-2 flex justify-center">
          <div className="inline-flex min-w-0 max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-[12px] border border-spark-rule bg-[#faf7f0] px-3 py-1 text-[15px]">
            {stepsShown.map((label, i) => (
              <span key={label} className="contents">
                {i > 0 && <span className="hidden h-px w-8 bg-spark-rule sm:block" />}
                <span className={`flex items-center gap-2 ${i === 0 ? "font-semibold text-spark-ink" : "text-spark-ink-muted"}`}>
                  <span className={`flex h-7 w-7 items-center justify-center rounded-full text-[13px] ${
                    i === 0 ? "bg-[#A3660F] text-white" : "border border-spark-rule-dim text-spark-ink-muted"
                  }`}>{i + 1}</span>
                  {sectionLabel(label)}
                </span>
              </span>
            ))}
          </div>
            {/* Ask Sparklee moved up into the top bar (2026-10-18, the owner's
                mockup), so the steps use the full width. */}
          </div>
          {/* "What do you want to Spark today?" came off (2026-10-21, the
              owner's ask: the top felt busy); the steps bar and section 1
              say it. Named for screen readers only. */}
          <h1 className="sr-only">What do you want to Spark today?</h1>
        </div>
      )}

      {/* Phones only: put SparkReels on the Home Screen (2026-10-17). */}
      <HomeScreenTip />

      {/* ── Your topic ──
          One card, per the v2 composer. The speak-or-type choice used to be
          two large tiles in a section of their own, above a second section
          holding the actual input — two headings and a rule between the
          decision and the thing it changed. It is now a segmented control in
          this card's header, next to the input it switches.

          Trending and templates stay below the card rather than inside it:
          they are other ways to fill the same field, not part of the composer,
          and folding them in would have made the card the whole page. */}
      {/* First, at the owner's ask, directly under the hero mic. It was the
          third section, under the cards and the source row, which put the box
          the mic fills two rows of tiles away from the mic. Only the box and
          the ideas moved: where, who and what shape stay at the bottom as
          section 4, or the four cards would sit two screens down. */}
      {/* It only feeds the route where AI writes from a topic. On the others
          (your own content, your camera, a listing) it used to disappear,
          which was fine at the bottom of the page. Up here it would vanish
          above the tile just pressed and pull the page up under the finger, so
          it stays where it is, dimmed, with a line saying why. */}
      {/* Two columns on a computer, at the owner's ask (2026-10-14): section 1
          on the left, sections 2 to 4 on the right. The right is the wider of
          the two so the four Create cards still fit on one line. Stacked, in
          the same order, below that width.
          Then even, at the owner's markup (2026-10-14): the same width, and the
          same height, the topic card running down to meet the bottom of the
          right-hand column. */}
      <div className={twoCols ? "lg:grid lg:grid-cols-2 lg:gap-6" : ""}>
      <div className="min-w-0 lg:flex lg:flex-col">
      {step === "input" && !cameraHandoff && topicApplies && (
        // Less space above (2026-10-21): 28px → 12px under the steps bar.
        <div className="mt-3 flex flex-col gap-3 lg:mt-3 lg:flex-1">
          <SectionHead
            // The owner's name for it, and no question under it any more.
            eyebrow={`${sectionNo("Topic")} · Topic`}
          />
          {!topicApplies && (
            <p className="text-[14px] leading-[1.4] text-spark-ink-muted">
              {inputMode === "camera"
                ? (cameraSource !== "speak"
                    ? "Not used with this script source. Choose AI writes it in step 3 to start from a topic."
                    : cameraMode === "brand" && canBrandClips
                      ? "Not used while you're branding a clip you already shot."
                      : "Set for this take. Start over to change the topic.")
                : inputMode === "listing"
                  ? "Not needed here. Your listing sets the topic."
                  : "Not needed here. Your content sets the topic."}
            </p>
          )}
          {/* Dimmed part by part, not as a block: the mic in the card can
              stay live when the box under it is switched off. */}
          <div className="flex flex-col gap-3 lg:flex-1">
          {/* Named so the hero mic can bring what it heard into view. */}
          <div id="spark-composer" className="-mb-3 scroll-mt-20" />
          {renderComposer()}

          {/* The six quick chips used to sit here, above the panel — a second
              template picker stacked on the one below it, under a label
              ("Start with a template or idea") that said almost exactly what
              the panel's own title says. Every one of the six was already
              inside it, one tab away. They are in the panel now, under its
              title; the label moved up to the section question, where it
              points at them. */}

          {/* ── Spark an idea ──
              Flush against the composer above it. The -mt-3 cancels this
              column's gap: the card rounds at the top, the panel rounds at the
              bottom, and between them there is a single shared rule. They fill
              the same field, so a gap made choosing an idea look like a
              different exercise from typing one. */}
          {/* Under the mic card, from the owner's mock (2026-10-14): the
              first-video quick win, then what buyers ask AI with the topic
              ideas at its foot. */}
          {/* The bottom half of step 1's one card (2026-10-18, the owner's
              option A): the composer above is open at the bottom, -mt-3
              cancels the column's gap, and a thin line divides the two. */}
          <div className={`-mt-3 flex flex-col gap-3 rounded-b-[22px] border-[1.5px] border-t-0 border-spark-rule bg-white px-4 pb-4 shadow-[0_2px_14px_rgba(44,44,42,0.05)] lg:flex-1 ${topicOffClass} ${tabPage ? "hidden" : ""}`} {...topicOffProps}>
          {/* Folded: the chips are up under the box now, so this is just the
              card's rounded foot. Open: every idea (More ideas). */}
          {/* SparkReels mode (2026-11-01): every feature as an idea instead. */}
          {renderIdeasInner()}
          </div>

          {/* Something they already have, on the video route.
              The blog route has had this since it had a source tile; a video
              could only start from a topic, so a forwarded market report could
              become an article and never a script. Same control, same
              attachment. One line until it is wanted: opened, its first tab is
              a box to paste into, and a second empty box under the topic box
              reads as a second thing to fill in. */}
          {/* Something attached while this topic box is up: an email named to
              the mic ("from my Ambler market report email"), or a piece
              carried over from the other route. Shown so it can be seen and
              taken off. There is no way to ATTACH from here any more: on the
              video route that lives in "Use my content", and on
              the blog route under its own source tile. Offering it here as
              well was the same thing in two places. */}
          {blogSrcText && topicApplies && (
            <div className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 p-3">
              <Mail size={16} className="shrink-0 text-green-600" />
              <span className="min-w-0 flex-1 truncate text-sm text-green-800">
                Writing from: {blogSrcName}
              </span>
              <button type="button" onClick={clearSource} aria-label="Remove attachment" className="rounded p-0.5 hover:bg-green-100">
                <X size={14} className="text-green-700" />
              </button>
            </div>
          )}
          </div>

        </div>
      )}

      </div>
      {/* Both columns always the same width and height, at the owner's
          repeated ask (2026-10-15). The grid makes them the same height; the
          spacers below share the right column's spare room out between its
          sections, so its last section ends level with the left card. */}
      <div className={`min-w-0 ${twoCols ? "lg:flex lg:flex-col" : ""}`}>
      {/* Sections 2 and 3 as one block, its top level with the topic card. */}
      <div ref={createSourceRef} style={besideCard ? { marginTop: besideCard.top } : undefined}>
      {/* ── Row 1 · how it gets made ──
          One row used to ask two questions: three tiles chose where the words
          come from and the fourth chose who does the filming. That mix is why
          the camera tab had to ask about the script a second time once you
          were inside it. Split in two, each row asks one thing.

          It is you either way, live or as your avatar speaking in your cloned
          voice. What differs is whether you press record or we render it —
          which is also the whole of what it costs, so each tile says so. */}
      {/* Now that the nav verb is Create, this row is what you are creating
          rather than only how you appear — so the blog belongs in it, beside
          the two videos, not in the source row below where it was the odd one
          out among three answers to "where do the words come from". */}
      {/* "Sparking", not "making" — the product's own verb, the one in the
          headline above and on the button at the end. */}
      {/* Back in a section of their own. They were moved into the Topic card,
          between the box and Send, and the owner found that too busy. */}
      {/* Setup left for later (2026-10-23, the owner's ask): a reminder until it's done. */}
      {showCreate && ctaProfile?.onboarding_done === false && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f1d29a] bg-spark-amber-tint px-4 py-3">
          <p className="text-[13.5px] leading-[1.45] text-spark-ink">
            Your studio isn&apos;t finished. Add your headshot, market and voice so your videos look and sound like you.
          </p>
          <Link href="/onboarding" className="shrink-0 rounded-lg bg-spark-amber px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90">
            Finish setup →
          </Link>
        </div>
      )}
      {showCreate && <SectionHead className={besideCard ? "mt-0" : "mt-7 lg:mt-4"} eyebrow={`${sectionNo("Create")} · Create`} />}
      {showCreate && (
        <div id="make-cards" className="mt-2.5 flex scroll-mt-24 flex-wrap gap-2 rounded-[14px] lg:flex-nowrap lg:gap-1.5">
          {/* One line on a computer (2026-10-21, the owner's markup): the
              lines under the names made the row too wide, and Listings &
              photos dropped to a row of its own. The four now share the width
              and their names wrap inside them; phones still wrap the cards. */}
          {/* Avatar first, because avatar is what the page opens on.
              inputMode starts at "script", so this tile is already lit when
              you arrive — and a selected control sitting second, to the right
              of an unselected one, reads as something you changed rather than
              the default you were given. First position and highlighted say
              the same thing; second position and highlighted disagree. */}
          {([
            {
              key: "spark" as const,
              // Both video tiles share the "Video —" prefix so they read as two
              // kinds of one thing, which is what they are. They stay separate
              // tiles because what differs is cost and gating, not format: this
              // one spends a video from the plan, the other is free, and the
              // trial lock hits one and not the other. A single Video tile
              // would push that choice into a second step and move the price
              // away from the moment of choosing.
              // Named as things you do, not as kinds of video. "Video — My
              // Avatar" and "Video — My Camera" shared a prefix so they would
              // read as two of one thing; as verbs each says what happens
              // when you choose it, which is what someone arriving wants.
              // Short, at the owner's choice: four across leaves each card
              // about 174px, and the longer names ("Create an avatar video")
              // each wrapped to two or three lines.
              // One card for both kinds of rendered video, at the owner's ask
              // (2026-10-10): which of the two is chosen on the page after.
              label: "Video / Reel",
              Icon: Clapperboard,
              desc: "Avatar or voice over",
              free: false,
              cost: "Uses 1 video",
            },
            {
              key: "film" as const,
              // The owner's name for it (2026-10-13). It was "Record yourself"
              // with "Camera + teleprompter" under it; this says both.
              // Broken after the slash on purpose. With no space in it the
              // name could not wrap, and on a wide screen it ran over its
              // arrow and into the card beside it.
              label: "Camera/\nTeleprompter",
              Icon: Camera,
              // Said here because the alternative is finding out at the end.
              // Nothing checks the window before the camera opens, so a locked
              // user could record fifteen minutes, watch the upload succeed,
              // and meet the 403 only at the save — with the take gone and no
              // copy anywhere but the tab they are about to close.
              // "Your voice" rather than "your camera": the camera is implied
              // by the label, and what actually differs from the other tile is
              // whose voice comes out of the video.
              desc: !cameraLocked
                ? "Camera + teleprompter"
                : trialNotStarted ? "More with your free video" : "Free trial ended — pick a plan",
              free: true,
              // "1 free" before the free video: the one take a new account has.
              cost: cameraLocked ? "Locked" : freeRecordingNow ? "1 free" : "Free",
            },
            {
              key: "blog" as const,
              label: "Blog",
              Icon: FileText,
              // Said on the tile, before a minute is spent writing a script
              // that arrives with no article attached and nothing explaining
              // the gap. The 30-day window is the same one camera recording
              // and the AI Tools run on.
              // Kept as "Blog post" rather than given a "Video —" prefix: it is
              // the one output on this row that is not a video, and the odd one
              // out is the point.
              desc: !blogLocked
                ? "New, or paste your own"
                : trialNotStarted ? "More with your free video" : "Free trial ended — pick a plan",
              free: true,
              cost: blogLocked ? "Locked" : freeBlogNow ? "1 free" : "Included",
            },
            {
              // A fourth thing to create, at the owner's direction. It sat in
              // the row below as an answer to "How should your script begin?",
              // which it is not: a photo reel has no script at all, and a
              // listing video's is written from the listing, not chosen here.
              key: "listing" as const,
              label: "Listings & photos",
              Icon: Building2,
              desc: "Listing video or photo reel",
              free: true,
              // Not "Free". A Classic reel is; a Cinematic reel and a listing
              // video each use one video. The card under it says which.
              // Short enough for one of five cards: "Free or 1 video" ran
              // under the arrow beside it.
              cost: "From free",
            },
          ]).map(({ key, label, Icon, free, cost }) => {
            const active = key === "blog"
              ? blogOnly
              : blogOnly ? false
                : key === "film" ? inputMode === "camera"
                  : key === "listing" ? inputMode === "listing" && listingMode !== "scenes"
                    // Video / Reel: the avatar route, or a Scenes Reel under way.
                    : scenesRoute || (inputMode !== "camera" && inputMode !== "listing");
            return (
              <button
                key={key}
                type="button"
                onClick={() => pickCreateCard(key)}
                aria-pressed={active}
                // As wide as its name. They were four equal columns, which
                // left a short name like "Blog" in a card mostly of white
                // space; the owner asked for only enough room to fit the word.
                // Trimmed so the four sit on one line in this column. At
                // the sizes before, they added up to about 739px in a 720px
                // column and "Listings & photos" dropped to a row of its own.
                // Measured from the owner's screenshot, they now come to
                // about 685. On a phone they still wrap, as they must.
                className={`flex min-w-0 items-center rounded-[14px] px-2.5 py-2.5 text-left transition-colors lg:flex-1 lg:justify-between lg:rounded-[12px] lg:px-2.5 lg:py-1.5 ${
                  active
                    ? "border-[1.5px] border-spark-amber bg-white"
                    : "border-[1.5px] border-spark-rule bg-white/60 hover:border-spark-rule-dim"
                }`}
              >
                {/* An icon again, at the owner's request, but in the line with
                    the name rather than above it. Above, three glyphs were a
                    row of decoration competing with the labels and pushing
                    them down the card. Beside the name, each one is part of
                    the label it belongs to and costs no height. */}
                {/* The name, and nothing under it. Each card had a line saying
                    what it was and a tag saying what it cost; the owner struck
                    both on all four (2026-10-13), with the reasoning that what
                    How It Works explains does not need saying here too. The
                    one tag kept is "Locked", which is not an explanation: it
                    is the only sign that pressing this card will not open it. */}
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex min-w-0 items-center gap-2 text-[15px] font-bold leading-[1.2] text-spark-ink sm:text-[16px] lg:text-[14.5px]">
                    <Icon strokeWidth={1.9} className="h-[18px] w-[18px] flex-none text-[#A3660F]" aria-hidden />
                    <span className="min-w-0">
                      <span className="block whitespace-pre-line">{label}</span>
                      {/* What makes each video, under its name (2026-10-21, the
                          owner's words). */}
                      {(key === "spark" || key === "film") && (
                        <span className="mt-0.5 block text-[11px] font-medium leading-tight text-spark-ink-muted">
                          {key === "spark" ? "Avatar + cloned voice" : "You Live"}
                        </span>
                      )}
                    </span>
                  </span>
                  {cost === "Locked" && <CostPill free={free} emphasis>{cost}</CostPill>}
                  <ArrowRight strokeWidth={2} className="h-[15px] w-[15px] flex-none text-[#A3660F]" aria-hidden />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {/* Spark Podcast, for the accounts it's switched on for (2026-10-30). */}
      {step === "input" && account?.sparkPodcast && (
        <Link href="/podcast" className="mt-2 inline-flex items-center gap-1.5 rounded-[12px] border-[1.5px] border-spark-rule bg-white/60 px-3 py-1.5 text-[14.5px] font-bold text-spark-ink hover:border-spark-amber">
          🎙 Spark Podcast <span className="text-[12px] font-medium text-spark-ink-muted">you and a co-host</span>
        </Link>
      )}
      {/* Video templates, while being tested (2026-11-02). */}
      {step === "input" && account?.videoTemplates && (
        <Link href="/templates" className="ml-2 mt-2 inline-flex items-center gap-1.5 rounded-[12px] border-[1.5px] border-spark-rule bg-white/60 px-3 py-1.5 text-[14.5px] font-bold text-spark-ink hover:border-spark-amber">
          🏷 Quick Reels Templates <span className="text-[12px] font-medium text-spark-ink-muted">Just Listed, Market Update…</span>
        </Link>
      )}

      {/* Which kind of video, under the Video / Reel card it belongs to.
          It was a page of its own after Send ("Choose your video"); the owner
          asked for it here. Shown where the question applies: a video written
          from a topic, not a long one (only the avatar makes those) and not
          one written from something attached. Pressing one marks it, and if
          Send or Next is waiting on the answer, goes straight on. */}
      {step === "input" && !cameraHandoff && !blogOnly && videoKindOpen
        && ((inputMode === "script" && locLength !== "long" && !blogSrcText.trim()) || scenesRoute) && (
        <div
          id="video-kind"
          className={`mt-2 scroll-mt-24 rounded-[14px] border-[1.5px] bg-[#f4f2e8] px-3 py-3 ${
            videoChooser ? "border-spark-amber" : "border-spark-rule"
          }`}
        >
          {videoChooser && (
            <p className="mb-2 text-[13.5px] font-semibold text-[#A3660F]">Choose your video to continue</p>
          )}
          <div className="flex flex-wrap gap-2">
            {([
              // The owner's names for the three (2026-10-10).
              // Names only. "Avatar full video" lost its "full", and each lost
              // the line under it, at the owner's direction (2026-10-13).
              // AI Avatar in Circle first (2026-11-25, the owner's ask).
              { kind: "circle" as const, Icon: CircleUser, label: "AI Avatar in Circle" },
              { kind: "avatar" as const, Icon: SquareUser, label: "Full AI Avatar" },
              { kind: "scenes" as const, Icon: Clapperboard, label: "Voice over only" },
            ]).map(({ kind, Icon, label }) => {
              const on = scenesRoute ? kind === "scenes" : videoKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  disabled={locGenerating || scenesWriting}
                  onClick={() => chooseVideoKind(kind)}
                  aria-pressed={on}
                  className={`flex items-center rounded-[12px] border-[1.5px] bg-white px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${
                    on ? "border-spark-amber" : "border-spark-rule hover:border-spark-rule-dim"
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-[15px] font-bold leading-tight text-spark-ink">
                    <Icon strokeWidth={1.9} className="h-[18px] w-[18px] flex-none text-[#A3660F]" aria-hidden />
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
          {locGenerating && (
            <p className="mt-2.5 flex items-center gap-2 text-[14px] font-medium text-spark-ink">
              <Loader2 size={15} className="animate-spin" /> Writing your script, about a minute.
            </p>
          )}
        </div>
      )}

      {/* "Record yourself / Record your screen" came off (2026-10-21, the
          owner's simpler Camera page): the Camera/Teleprompter card already
          means you, and the screen is a link under the script choices. */}

      {/* What has been emailed in used to be a line of its own here, under the
          cards. It is the last tile of the source row below now (emailTile),
          at the owner's ask. The one place that leaves it out of reach is a
          listing on the video route, which has no source row. */}

      {/* ── Row 2 · where the script comes from ──
          Filming it yourself. This is the row that used to sit inside the
          camera card, under a heading about the script, one level below the
          tab that had already been chosen — up here it stops reading as the
          same question asked twice. Once you are recording it dims instead of
          disappearing — see cameraSourceLocked. */}
      {step === "input" && inputMode === "camera" && !cameraHandoff && (
        <>
          <SectionHead className={besideCard ? "mt-6" : "mt-7 lg:mt-4"} eyebrow={`${sectionNo("Script Source")} · Script Source`} />
          <div className={`mt-2.5 flex flex-wrap gap-2 ${cameraSourceLocked ? "opacity-45" : ""}`}>
            {/* Chips with plain names (2026-10-21, the owner's simpler Camera
                page): "A recording of me" read like "Brand a clip". */}
            {([
              { key: "speak" as const,     label: "AI writes it" },
              { key: "uploads" as const,   label: "From a document" },
              { key: "audio" as const,     label: "From a voice memo" },
              { key: "own" as const,       label: "Paste my own script" },
              { key: "like" as const,      label: "Like a video I love" },
              { key: "freestyle" as const, label: "No script" },
            ]).map(({ key, label }) => (
              <button
                key={key}
                type="button"
                disabled={cameraSourceLocked}
                onClick={() => setCameraSource(key)}
                aria-pressed={cameraSource === key}
                className={`rounded-full border px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors disabled:cursor-default ${
                  cameraSource === key
                    ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]"
                    : "border-spark-rule bg-white text-spark-ink hover:border-spark-rule-dim"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {/* The two other ways to record: your screen, or a video you
              already shot posted as it is. Chips on their own row since
              2026-10-22 (the owner's ask); tap again to go back to recording
              yourself. Computers only. */}
          {cameraPhase === "script" && (
            canBrandClips ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {([
                  // Record my screen: paid plans only (2026-10-28, the owner's
                  // call); the save route refuses it for a free account too.
                  ...(account?.paid ? [{
                    key: "screen",
                    label: "Record my screen",
                    on: screenRecord && cameraMode !== "brand",
                    toggle: () => { setCameraMode("record"); setScreenRecord((v) => !v); },
                  }] : []),
                  {
                    key: "brand",
                    label: "Post a video as is",
                    on: cameraMode === "brand",
                    toggle: () => { setScreenRecord(false); setCameraMode(cameraMode === "brand" ? "record" : "brand"); },
                  },
                ]).map(({ key, label, on, toggle }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={toggle}
                    aria-pressed={on}
                    className={`rounded-full border px-3.5 py-1.5 text-[13.5px] font-semibold transition-colors ${
                      on
                        ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]"
                        : "border-spark-rule bg-white text-spark-ink hover:border-spark-rule-dim"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[11.5px] text-spark-ink-faint">
                Record your screen, or post a video you already shot, on a computer.
              </p>
            )
          )}
          {/* Dimmed type on its own says "unavailable" but not why. One line,
              and only while it is actually locked. */}
          {cameraSourceLocked && (
            <p className="mt-1.5 text-[11px] leading-[1.4] text-spark-ink-faint">
              {cameraMode === "brand" && canBrandClips
                ? "Not used while you're branding a clip you already shot."
                : "Set for this take. Start over to change where the script comes from."}
            </p>
          )}

        </>
      )}

      {/* The same question on the render-it-for-me side. Three of the four
          original tabs, minus the camera one that row 1 now owns. */}
      {/* Not for a listing on the video route: that card above is the whole
          choice, and the panel it opens asks its own (listing video or photo
          reel). On the blog route a listing is still a source, so it stays. */}
      {twoCols && (moreOpen || townNeeded) && (
        <button
          type="button"
          onClick={() => setMoreOpen((o) => !o)}
          aria-expanded={moreOpen}
          className="mt-5 flex w-full items-center justify-between gap-3 rounded-[14px] border border-spark-rule bg-white px-4 py-3 text-left hover:border-spark-amber"
        >
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-spark-ink">More options</span>
            <span className="block truncate text-[12.5px] text-spark-ink-muted">Topic ideas · script source · town · shape · length · audience · tone</span>
          </span>
          <span className="shrink-0 text-[13px] font-semibold text-[#A3660F]">{moreOpen ? "Hide ▴" : "Show ▾"}</span>
        </button>
      )}
      {twoCols && moreOpen && !showIdeas && (
        <button type="button" onClick={() => setShowIdeas(true)} className="mt-2 text-[13px] font-semibold text-[#A3660F] underline">
          Show all topic ideas
        </button>
      )}
      {step === "input" && inputMode !== "camera" && (blogOnly || inputMode !== "listing") && (!twoCols || moreOpen) && (
        <>
        <SectionHead
          className={besideCard ? "mt-6" : "mt-7 lg:mt-4"}
          eyebrow={`${sectionNo("Script Source")} · ${blogOnly ? "Source" : "Script Source"}`}
        />
        <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {([
            // Its blog subtitle used to read "From a topic, or from an
            // article you already have" — back when the second half had no
            // tile of its own. It has one now, two across, so the subtitle
            // stops describing its neighbour.
            // The name only: "Fastest" over it and the line under it were
            // struck by the owner (2026-10-13).
            { mode: "script" as InputMode, label: "AI writes it" },
            // Only the two routes that write an article. A pasted script is
            // words you already have, so there is nothing for us to research
            // and nothing to expand — and it is the one route that has never
            // produced a blog.
            ...(blogOnly ? [] : [
              // The one home for material that already exists. It was called
              // "Paste my script", which named one of the three things it does
              // and hid the other two: it has always taken an article to
              // shorten, and a PDF, link or email for AI to write from.
              // "Use my content" and "Imported content" in one, under the
              // owner's name for it. What it takes is said under the name,
              // where it was over it.
              { mode: "paste" as InputMode, label: "My Content/Forwarded in", desc: "Script, article, PDF, URL or email", content: true },
              // Make one like this (2026-11-16, the owner's mockup).
              { mode: "like" as InputMode, label: "Like a video I love", desc: "Upload it or paste a link", isNew: true },
            ]),
            // Blog route only. On the video route this was "My listings/My
            // photos", and it is now the fourth card in the row above: a reel
            // or a listing video is a thing you make, not where a script
            // begins. A property article does begin with the listing.
            ...(blogOnly ? [
              { mode: "listing" as InputMode, kicker: "Zillow or MLS", label: "My listings", desc: "Turn a listing into a property article" },
            ] : []),
            // The third answer to "where should the article come from", which
            // for months was true of the page and absent from the row. It runs
            // the same route as the first tile — hence the shared mode — and
            // differs only in what it starts from.
            ...(blogOnly ? [{
              mode: "script" as InputMode,
              label: "My Content/Forwarded in",
              desc: "PDF, URL or email",
              source: true,
              content: true,
            }] : []),
          ] as { mode: InputMode; label: string; kicker?: string; desc?: string; source?: boolean; content?: boolean; isNew?: boolean }[]).map(({ mode, kicker, label, desc, ...rest }) => {
            // Two tiles share a mode on the blog route, so `active` cannot be
            // the mode alone: without this, picking either lights both.
            const isSource = "source" in rest;
            const active = blogOnly && mode === "script"
              ? inputMode === "script" && blogSrcOpen === isSource
              : inputMode === mode;
            return (
            <SourceTile
              // Not the mode: two blog tiles share one.
              key={label}
              kicker={kicker}
              label={label}
              desc={desc}
              // Something forwarded in since the last look, on the tile that
              // now holds it. The "Free" tag the blog tiles carried went the
              // way of the cost tags on the cards above.
              cost={rest.content && newEmails > 0 ? <CostPill free={false}>{newEmails} new</CostPill>
                : rest.isNew ? <CostPill free={false}>New</CostPill> : undefined}
              active={active}
              onClick={() => {
                setInputMode(mode);
                setLastSparkTab(mode);
                if (rest.content) {
                  // With something new forwarded in, open on it rather than
                  // on an empty paste box with the email two taps away.
                  if (newEmails > 0) {
                    if (blogOnly) setBlogSrcMode("email");
                    else { setPasteSource("ai"); setPastePdfMode("email"); }
                  }
                  sawEmails();
                }
                if (!blogOnly) return;
                setBlogSrcOpen(isSource);
                // Leaving this route puts the attachment away with it.
                // Attached-but-hidden is the worst of both: the page would
                // still write from a document nobody can see or clear.
                if (!isSource) clearSource();
              }}
            />
            );
          })}
          {/* The blog tile lived here for one commit. It is in row 1 now,
              beside the two videos: this row answers where the WORDS come
              from, and "a blog post" is not an answer to that — it is what
              comes out at the other end. */}
        </div>
        </>
      )}

      {/* Puts the price beside the choice that sets it — otherwise it only
          surfaces three steps later, after a script has been written.

          Row 1 is now almost the whole rule: filming it yourself is free,
          rendering spends from your plan. The photo reel is the one
          exception, and it is named rather than left to be discovered.

          "Costs one credit" was this screen's own word for it. Billing has
          never sold credits — plans hold a short-video allowance and a long-
          video allowance, counted separately — so the only place the word
          appeared was the one place it would set the wrong expectation. */}
      {/* Nothing on the blog route uses a video, so the line explaining what
          "uses 1 video" means has nothing to explain there. Nor on a handed-off
          take: the pills it explains are hidden, recording is free, and the
          banner above already says so. */}
      {/* A line explaining "Uses 1 video" sat here. Taken out at the owner's
          request (2026-10-10), with the section questions: too much text. */}

      {/* What the lit tile cannot say: what you actually end up with. Leaving
          the mode needs no instructions now that it is one of three tiles in
          a row — pressing another one is the way out. */}
      {step === "input" && blogOnly && (
        <p className="mt-2 text-[12.5px] leading-[1.45] text-spark-ink-muted">
          <strong className="font-semibold text-spark-ink">No video will be made.</strong>{" "}
          You&rsquo;ll get an article of usually 1,000 to 1,500 words with headings and six FAQs, ready to paste into your site — plus
          the title, description and hashtags to go with it.
        </p>
      )}

      {/* What the third tile opens.
          It used to sit at the bottom of the topic section, six hundred
          pixels below the row that asks where the article comes from — so
          the answer "from something I already have" was not among the
          answers, it was a footnote under a question about topics. It is a
          tile now, and this is what that tile reveals, directly under it. */}
      {blogOnly && blogSrcOpen && (
        <div id="spark-source" className="mt-2 scroll-mt-20 rounded-[18px] border border-spark-rule bg-white px-5 py-4">
          <ArticleSource
            purpose="article"
            // The tile above already made this offer by name, so the block
            // does not make it again.
            heading={false}
            doc={sourceDoc}
          />
          {/* Said where it is decided, not discovered in the output. The
              writer is told to keep the source's facts and angle and to
              write its own sentences — this is that promise, in the words
              an agent would use for it. */}
          {/* The question the attachment raises and the page used to answer
              for you: an article already written does not need a second one
              writing about it. Asked here, once something is attached,
              because before that it is a choice about nothing. */}
          {blogSrcText && (
            <div className="mt-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {([
                  {
                    key: "asis" as const,
                    label: "Use it as it is",
                    desc: "Published unchanged. We add the headline, description, hashtags and header image.",
                    note: "Seconds",
                  },
                  {
                    key: "rewrite" as const,
                    label: "Write a new article from it",
                    desc: `Covers the same ground, researched and written fresh for ${locCity.trim() || "your market"}.`,
                    note: "About a minute",
                  },
                ]).map(({ key, label, desc, note }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBlogSrcUse(key)}
                    aria-pressed={blogSrcUse === key}
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      blogSrcUse === key
                        ? "border-spark-amber bg-spark-amber-tint"
                        : "border-spark-rule bg-white hover:border-spark-rule-dim"
                    }`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-bold text-brand-text">{label}</span>
                      <span className="text-[10px] uppercase tracking-[0.08em] text-spark-ink-faint">{note}</span>
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-[1.45] text-spark-ink-muted">{desc}</span>
                  </button>
                ))}
              </div>

              {blogSrcUse === "asis" ? (
                /* The one way this feature could put an agent in real
                   trouble, said where the decision is made rather than in
                   terms nobody reads. Quiet on purpose: most of what lands
                   here is their own writing. The button is the footer's —
                   two primaries for one action is how a page gets pressed
                   twice. */
                <p className="mt-2 text-[11px] leading-[1.5] text-spark-ink-faint">
                  Your words are kept exactly as they are
                  {blogSrcMode === "text" ? "" : ", and headings are added only if it has none"}.
                  Publish it as your own only if you wrote it — a newsletter someone else
                  wrote is theirs, and <strong>Write a new article from it</strong> is the
                  option for those. Press <strong>Save the article</strong> below.
                </p>
              ) : (
                <p className="mt-2 text-[11px] leading-[1.5] text-spark-ink-muted">
                  Your article will cover what this covers, written for{" "}
                  {locCity.trim() ? `${locCity.trim()}${locState.trim() ? `, ${locState.trim().toUpperCase()}` : ""}` : "your market"}
                  {/* Somebody else's piece and your own draft need different
                      promises. "Not a copy of the original" is reassurance
                      about a newsletter and an insult about your own writing. */}
                  {blogSrcMode === "text"
                    ? " — built out into a full article with headings, not just tidied up."
                    : " in your voice — not a copy of the original."}
                  {" "}Press <strong>Write the blog</strong> below when the rest is set.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      </div>
      {/* ══════════════════════════════════════════
          AI SCRIPT TAB
      ══════════════════════════════════════════ */}
      {twoCols && inputMode === "script" && step === "input" && (moreOpen || townNeeded) && <div aria-hidden className="hidden lg:block lg:flex-1" />}
      {/* Folded (2026-10-26, usability sweep #6): what's already chosen, in one
          card that runs down to end level with the topic card beside it. */}
      {twoCols && inputMode === "script" && step === "input" && !moreOpen && !townNeeded && (
        <div className="mt-5 flex flex-col rounded-[22px] border-[1.5px] border-spark-rule bg-white px-5 py-4 shadow-[0_2px_14px_rgba(44,44,42,0.05)] lg:flex-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[15px] font-semibold text-spark-ink">More options</span>
            <button type="button" onClick={() => setMoreOpen(true)} className="text-[13px] font-semibold text-[#A3660F]">
              Show ▾
            </button>
          </div>
          <p className="mt-0.5 text-[12.5px] text-spark-ink-muted">Already set. Change any of it under More options.</p>
          <dl className="mt-2">
            {([
              ["Script", "AI writes it"],
              ["Town", locCity.trim() ? `${locCity.trim()}${locState.trim() ? `, ${locState.trim().toUpperCase()}` : ""}` : "Not set"],
              ["Shape", locLength === "long" ? "Longform 16:9" : locPlatform === "reel" ? "Vertical 9:16" : "Horizontal 16:9"],
              ["Audience", locAudience || "Any"],
              ["Tone", locTone || "Any"],
              ["Call to action", locCta ? "Your choice" : "Your default"],
            ] as const).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 border-t border-spark-rule/60 py-1.5 text-[13.5px]">
                <dt className="text-spark-ink-muted">{k}</dt>
                <dd className="truncate font-medium text-spark-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {inputMode === "script" && step === "input" && (!twoCols || moreOpen || townNeeded) && (
        <div className={`mt-7 flex flex-col gap-3 lg:mt-4 lg:gap-2 ${twoCols ? "lg:flex-1" : ""}`}>

          {/* What is left of the old third section now that its topic box is
              section 1: the place, the audience and the shape. It had no
              heading of its own because it sat directly under that box. */}
          <SectionHead eyebrow={`${sectionNo("Details")} · Details`} />

          {/* ── Where / Who / What ──
              One shaded panel of questions, as in the design, rather than a
              two-column grid of loose fields.

              Where is per video, not per account: one agent covers several
              areas and will make a different video for each, so this is a
              question the page has to ask rather than a profile setting it can
              assume. It seeds the trending list too. */}
          {/* White like step 1's card (2026-10-18, the owner's ask); was paper. */}
          <section className={`rounded-[22px] border-[1.5px] border-spark-rule bg-white px-5 py-5 shadow-[0_2px_14px_rgba(44,44,42,0.05)] lg:px-4 lg:py-3 ${twoCols ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
          <div id="brief-town" className="flex scroll-mt-24 flex-col gap-3 lg:gap-2">
            {/* A "City + State" heading sat here, over two fields labelled
                "City or area" and "State". Taken off by the owner as saying
                it twice. Whether the town is set shows on its chip above. */}

            {/* The saved markets were a row of chips here. Crossed out by the owner
                with the rest, and confirmed (2026-10-10). The towns are still
                saved: typing one of them fills in its state. */}

            <div className="flex gap-3">
              <div className="flex-1">
                <label className="mb-1.5 block text-[13px] font-medium text-spark-ink-soft lg:mb-1">City or area</label>
                <div className="flex items-center rounded-[9px] border border-spark-rule bg-white focus-within:ring-2 focus-within:ring-spark-amber">
                  <input
                    type="text"
                    value={locCity}
                    onChange={(e) => setLocCity(e.target.value)}
                    // Deliberately not a real town. Naming one puts a single
                    // market in front of every user in the country, and this
                    // field is the whole subject of the video.
                    placeholder="Your city or area"
                    className="min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-[15px] text-spark-ink placeholder:text-spark-ink-faint lg:py-2 focus:outline-none"
                  />
                  <FieldMic onTranscript={(t) => setLocCity(t.replace(/[.,]\s*$/, "").trim())} title="Say the city" />
                </div>
              </div>
              <div className="w-24">
                <label className="mb-1.5 block text-[13px] font-medium text-spark-ink-soft lg:mb-1">State</label>
                <div className="flex items-center rounded-[9px] border border-spark-rule bg-white focus-within:ring-2 focus-within:ring-spark-amber">
                  <input
                    type="text"
                    value={locState}
                    onChange={(e) => setLocState(e.target.value)}
                    placeholder="ST"
                    maxLength={2}
                    className="min-w-0 flex-1 bg-transparent px-3.5 py-2.5 text-[15px] uppercase text-spark-ink lg:py-2 placeholder:text-spark-ink-faint focus:outline-none"
                  />
                  <FieldMic onTranscript={(t) => setLocState(toStateAbbr(t))} title="Say the state" />
                </div>
              </div>
            </div>

            {locationSet && !isMarketSaved && (
              <button
                type="button"
                onClick={() => addMarket(locCity, locState)}
                className="self-start text-[13px] font-medium text-spark-amber hover:text-spark-blue"
              >
                + Save {locCity}, {locState.toUpperCase()} so it is one tap next time
              </button>
            )}
          </div>
          {twoCols && <div aria-hidden className="hidden lg:block lg:flex-1" />}

          {/* Audience, style and CTA are optional and Length is the only
              required one (it already defaults to Standard, so it is never
              empty) — but all four stay visible and pickable up front rather
              than behind an Edit toggle. Hiding them made "optional" read as
              "hidden", and the user should see what they can set without a
              click to find out.

              No card of its own now: these sit inside the shaded ask panel
              with Where, so the page asks its questions in one place. */}
          <div className={`mt-6 lg:mt-4 ${twoCols ? "lg:flex lg:flex-1 lg:flex-col" : ""}`}>
            <div className={`flex flex-col gap-3 ${twoCols ? "lg:flex-1 lg:gap-0" : ""}`}>
              {renderBriefPickers(true)}
              {twoCols && !blogOnly && <div aria-hidden className="hidden lg:block lg:flex-1" />}

                {/* ── What? · Shorts or Longform ──
                    Shape and length together, because they are one decision
                    to say out loud ("a short vertical one", "a longform video")
                    and because the script is written to the length — by the
                    time you reach the editor the words already exist.

                    Shorts run either way up; longform is horizontal only. That
                    is not a UI choice — the render refuses long form for
                    vertical (see isLongForm in api/video/create-blog), so a
                    vertical longform tile would quietly clamp the script back
                    to the three-minute short cap. */}
                {/* Not on the blog route: no video is made there, and this
                    choice was quietly deciding how long the hidden script got.
                    A Longform script can be written from the article later. */}
                {!blogOnly && (
                <div id="brief-format" className={`mt-6 scroll-mt-24 ${twoCols ? "lg:mt-4" : "lg:mt-1"}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-spark-ink-muted">
                      Choose format
                    </p>
                  </div>
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {([
                      // Where it gets posted, not just what shape it is. Both
                      // Shorts tiles are called Shorts, so the sub-line is the
                      // only thing telling them apart — and "9:16" says less
                      // about which to pick than "Reels, Shorts + TikTok".
                      // "+ TikTok" came off: it pushed this one tile onto a
                      // second line, which made it taller than its neighbours
                      // and dropped their titles out of line with it.
                      { p: "reel", l: "standard", title: "Vertical 9:16", sub: "Reels, Shorts", w: "11px", h: "17px" },
                      { p: "youtube", l: "standard", title: "Horizontal 16:9", sub: "YouTube + websites", w: "20px", h: "12px" },
                      // Long AI videos retired 2026-11-13: Longform is read on camera.
                      { p: "youtube", l: "long", title: "Longform 16:9", sub: "Up to 8 min · you on camera", w: "20px", h: "12px" },
                    ] as const).map(({ p, l, title, sub, w, h }) => {
                      const on = locPlatform === p && locLength === l;
                      return (
                        <button
                          key={`${p}-${l}`}
                          type="button"
                          onClick={() => { setLocPlatform(p); setLocLength(l); setFormatTouched(true); }}
                          aria-pressed={on}
                          // From the top, not centred: if a line ever does wrap,
                          // the titles still sit level across the row.
                          className={`relative flex min-h-[58px] flex-col justify-start gap-1 rounded-[12px] border bg-white px-3 py-2.5 text-left transition-colors lg:min-h-0 lg:gap-0.5 lg:py-2 ${
                            on ? "border-spark-amber" : "border-spark-rule hover:border-spark-rule-dim"
                          }`}
                        >
                          {on && (
                            <span className="pointer-events-none absolute -inset-px rounded-[13px] border-[2.5px] border-spark-amber" />
                          )}
                          <span className="flex items-center gap-1.5">
                            {/* One box for all three shapes. The tall one is
                                17px high and the wide ones 12, which gave the
                                title rows different heights and the titles
                                different left edges. */}
                            <span className="flex h-[18px] w-[22px] flex-none items-center justify-center">
                              <span
                                className={`rounded-[3px] border-[1.5px] ${on ? "border-spark-amber" : "border-spark-ink-faint"}`}
                                style={{ width: w, height: h }}
                              />
                            </span>
                            <span className="text-[14px] font-semibold leading-[1.1] text-spark-ink">{title}</span>
                          </span>
                          <span className="text-[12px] leading-[1.2] text-spark-ink-muted">{sub}</span>
                        </button>
                      );
                    })}
                  </div>
                  {locLength === "long" && (
                    <p className="mt-2 text-[12.5px] leading-[1.4] text-spark-ink-faint">
                      Longform runs up to 8 minutes and you read it yourself on camera. It
                      doesn&apos;t use a video from your plan. Horizontal only.
                    </p>
                  )}
                </div>
                )}
              </div>
            </div>
          </section>

          {/* The Next button itself now lives in the fixed footer below, so it
              stays reachable without scrolling to the bottom of the brief.
              This spacer keeps the last card clear of it. */}
          <div className="h-2 lg:hidden" />

        </div>
      )}

      </div>
      </div>

      {/* Everything below the two columns (each route's own forms, the
          camera, a listing) keeps the reading width it was designed at. */}
      <div className="mx-auto w-full max-w-3xl">
      {/* ── Fixed action bar ──
          v2 pins the primary action to the bottom of the screen with the
          status line beside it, so "what do I do next" never scrolls away.
          The Back slot is held open but empty: this page is step 1, and step 2
          is a different route, so there is nowhere back to go yet. */}
      {showActionBar && (
        <StepFooter
          wide={twoCols}
          onBack={tabPage ? backToStart : undefined}
          hint={
            // Nothing to run out of on the blog route, so the out-of-videos
            // warning does not belong on it.
            topicChat
              ? (chatReady.ready ? "" : "Pick a version, or tell Sparklee what to change.")
              : outOfVideos && !blogOnly
              ? "You have no videos left this month. Filming it yourself is still free."
              : locGenerating
                ? "Researching the area and writing. This takes about a minute."
                : !locationOk
                  // Said nothing here since the owner took the line out. The
                  // button beside it stays dim until there is a city and state.
                  ? ""
                  // The import route has no topic field on screen — the
                  // attachment is the topic — so the line has to ask for the
                  // thing that is actually missing.
                  : blogOnly && blogSrcOpen && !blogSourceReady
                    ? "Paste, upload, link or forward the piece above to carry on."
                  : !locCustomTopic.trim() && !blogSrcText.trim()
                    ? `Say or pick what the ${blogOnly ? "article" : "video"} is about to carry on.`
                    : blogOnly
                      // What this button is about to do, which is now two
                      // different things: publish what they attached, or write
                      // something new.
                      // Shorter than they were: the bar is a status line beside
                      // a button, not a paragraph, and the detail is already on
                      // the cards above.
                      ? (importingAsIs
                          ? "Saved as you wrote it. We add the headline, description and hashtags."
                          : "1,000 to 1,500 words with headings and FAQs, ready to paste into your site.")
                      : "We'll write the script first, then you pick how it looks."
          }
        >
          <Button
            // Wrapped: bare, the click event would arrive as the spoken overrides.
            // On the blog route with an article attached and "use it as it is"
            // chosen, the primary action is saving that article — the footer
            // has to do what the panel above says, or the two disagree about
            // what pressing the big button means.
            onClick={goNext}
            loading={locGenerating || blogImporting || chatMaking}
            disabled={topicChat ? !chatReady.ready : !canContinue}
            size="lg"
            className="gap-2"
          >
            {topicChat && !chatMaking
              ? (topicChat.asBlog || topicChat.draftId
                  ? <>{topicChat.asBlog ? "Make my blog" : "Make my video"} <ArrowRight size={18} /></>
                  : <>Next<span className="hidden sm:inline"> · video setup</span> <ArrowRight size={18} /></>)
              : locGenerating || blogImporting
              ? <>Sparking<span className="hidden sm:inline"> your {blogOnly ? "article" : "script"}</span>…</>
              : importingAsIs
                ? <>Save<span className="hidden sm:inline"> the article</span> <ArrowRight size={18} /></>
                : blogOnly
                  ? <>Write<span className="hidden sm:inline"> the blog</span> <ArrowRight size={18} /></>
                  : <>Next<span className="hidden sm:inline"> · video setup</span> <ArrowRight size={18} /></>}
          </Button>
          {/* The way out, beside the thing they cannot do. Sending someone to
              billing as a redirect is a worse welcome than offering it here. */}
          {outOfVideos && (
            <a
              href="/billing"
              className="text-[13px] font-semibold text-spark-blue underline underline-offset-2 hover:text-spark-blue-deep"
            >
              Get more videos
            </a>
          )}
        </StepFooter>
      )}

      {/* My Material. Its CTA sat at the bottom of a two-column page that is
          taller than the viewport on arrival, so the thing you came to press
          was never on screen when you needed it. */}
      {inputMode === "paste" && step === "input" && (
        <StepFooter
          wide={twoCols}
          // Back to Spark Studio with "AI writes it" (2026-10-18, the owner's
          // ask): this was the one Create screen without a Back.
          onBack={pasteGenerating ? undefined : backToStart}
          hint={
            pasteGenerating
              ? "Saving your script…"
              : !pasteScript.trim()
                ? "Paste or write your script above to carry on."
                : `${pasteWordCount} words. We'll set the video up next.`
          }
        >
          <Button
            onClick={handlePasteScript}
            loading={pasteGenerating}
            disabled={!pasteScript.trim()}
            size="lg"
            className="gap-2"
          >
            {pasteGenerating
              ? <>Saving…</>
              : <>Next<span className="hidden sm:inline"> · video setup</span> <ArrowRight size={18} /></>}
          </Button>
        </StepFooter>
      )}

      {/* My Camera. Four ways in, and the bar follows whichever was chosen
          rather than offering one action that is wrong for the other three.
          Each route keeps its own sub-action inside its own card; the bar is
          for the step, not for the card. */}
      {inputMode === "camera" && step === "input" && (
        <StepFooter
          wide={twoCols}
          onBack={backToStart}
          hint={
            // Uploading footage is the one route with no script and no Open
            // Camera, so every hint below it was wrong there — the bar told
            // you to type a script and press a button that isn't on screen.
            // Recorded already. Every hint below names something still to do,
            // so the bar was telling someone to press Open Camera underneath
            // the video they had just made with it.
            cameraPhase === "done"
              ? "Saved to My Sparks. Download it, share it, or record another take."
              : cameraMode === "brand" && canBrandClips
              ? "Pick a clip above, choose what gets burned in, then render it."
              // Nothing to write and nothing to wait for — the only hint this
              // route needs is that the button below is already the next step.
              : cameraSource === "freestyle"
              ? "No script to write. Set your shape and branding below, then press Open Camera and talk."
              : cameraScriptGenerating
              ? "Writing your teleprompter script…"
              : readyToContinue
                ? "We'll transcribe your recording, then you can edit it."
                : cameraGeneratedScript.trim()
                  ? "Script ready. Press Open Camera to record it."
                  : cameraSource === "speak"
                    ? (cameraTopicText
                        ? "We'll write your teleprompter script from your topic."
                        : "Say or type what the video is about in step 1, and we'll write the script.")
                    : cameraSource === "uploads"
                      ? "Attach a PDF or URL, then write the script from it."
                      : cameraSource === "audio"
                        ? "Drop a recording of yourself talking, audio or video, and we'll turn what you said into a script."
                        : cameraSource === "like"
                          ? "Add a video you love and your topic, then Read the video."
                          : "Type your script below, then press Open Camera."
          }
        >
          {/* Three ways into this tab, and the footer used to know about two.
              With a script already written from uploads there is no topic to
              spark from, so it showed a disabled Spark script — a dead primary
              beside a hint telling you to look elsewhere. It now carries an
              action only when it has one, and Open Camera in the card below is
              left to be the next step it already is. */}
          {/* Nothing for this bar to do on the upload route either: the render
              button lives in the card, and Spark script was appearing beside a
              clip brander with no topic to spark from. */}
          {/* Transcribe & continue is the only action this bar owns.
              It used to carry a second Spark script button as well — on the
              spoken route, which is the one route where the brief panel
              already has one. Two amber primaries with the same label and the
              same effect were on screen together, one of them a full page
              away from the brief it acted on. The panel's stays, because it
              sits beside the thing it reads. */}
          {/* And one more, on the topic route. The brief panel's own button
              went when the footer on the avatar side took the job over, which
              left this side with a brief that said "That's everything I need"
              and no button anywhere: the go-ahead words were the only way to
              get a script. The panel is at the top of the page now, so the bar
              is the one place this is always in reach. Only until a script
              exists — after that it would overwrite one that may have been
              edited, a tap away from Open Camera. */}
          {cameraMode === "brand" && canBrandClips ? null : readyToContinue ? (
            <Button onClick={handleContinue} size="lg" className="gap-2">
              Transcribe<span className="hidden sm:inline"> &amp; continue</span>{" "}
              <ArrowRight size={18} />
            </Button>
          ) : cameraFromTopic && cameraPhase === "script" && !cameraGeneratedScript.trim() ? (
            <Button
              onClick={() => void handleCameraScriptFromTopic(cameraTopicText)}
              loading={cameraScriptGenerating}
              disabled={!cameraTopicText}
              size="lg"
              className="gap-2"
            >
              {cameraScriptGenerating
                ? <>Writing<span className="hidden sm:inline"> your script</span>…</>
                : <>Write<span className="hidden sm:inline"> my script</span> <ArrowRight size={18} /></>}
            </Button>
          ) : null}
        </StepFooter>
      )}

      {/* ══════════════════════════════════════════
          LIKE A VIDEO I LOVE (Make one like this, 2026-11-16)
          The panel carries its own Read the video and Spark It; the bar
          below is for Back.
      ══════════════════════════════════════════ */}
      {inputMode === "like" && step === "input" && (
        <div className="mt-3 max-w-3xl">
          {renderLikePanel()}
        </div>
      )}
      {inputMode === "like" && step === "input" && (
        <StepFooter wide={twoCols} onBack={backToStart}>{null}</StepFooter>
      )}

      {/* ══════════════════════════════════════════
          PASTE SCRIPT TAB
      ══════════════════════════════════════════ */}
      {inputMode === "paste" && step === "input" && renderPastePanel()}

      {/* ══════════════════════════════════════════
          LISTING TAB
      ══════════════════════════════════════════ */}
      {inputMode === "listing" && (
        <div className="grid lg:grid-cols-2 gap-3 items-start">
          <Card padding="sm" className="p-3 min-w-0 border-t-4 border-t-emerald-500">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-9 h-9 bg-gradient-to-br from-spark-amber to-spark-amber-glow rounded-xl flex items-center justify-center shadow-sm">
                <Building2 size={17} className="text-white" />
              </div>
              <div>
                <p className="text-base font-bold text-brand-text">
                  {blogOnly ? "Property Article" : listingMode === "scenes" ? "Scenes Reel" : listingMode === "reel" ? "Photos Only Reel" : "Listing Video"}
                </p>
                <p className="text-sm text-spark-ink-muted">
                  {blogOnly
                    ? "Import from Zillow · Upload photos · Enter manually"
                    : listingMode === "scenes"
                      ? "No photos, no camera · your voice over scenes matched to each sentence · up to 3 minutes · uses 1 short video"
                    : listingMode === "reel"
                      ? "Your photos, with music or your voice · Classic is free, Cinematic uses 1 short video"
                      : "Upload Photos · Import From Zillow · Enter Manually"}
                </p>
              </div>
              {/* The form's mic is drawn here, beside the heading: say what
                  you want picked and the choices below move. Empty for a form
                  that has none yet. */}
              <span id={PAGE_MIC_SLOT} className="ml-auto flex-none self-start" />
            </div>

            {/* Two things you can make from the same listing: a scripted tour
                that renders with your avatar or voice, and a reel built
                straight out of the photos. They share this tab because they
                share their input — a set of property pictures.
                Not on the blog route: a reel is a video, and this card sat
                directly under "No video will be made". */}
            {!blogOnly && listingMode !== "scenes" && (
            <div className="mb-3 grid grid-cols-2 gap-1.5">
              {([
                { key: "listing" as const, label: "Listing video", sub: "we write the tour" },
                // "free" alone was true until Cinematic, which uses a video.
                { key: "reel" as const, label: "Photos only reel", sub: "photos into a video · Classic is free" },
                // The Scenes Reel was a third tab here. It has a card of its
                // own in section 2 now, and this card shows only its form.
              ]).map(({ key, label, sub }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setListingMode(key)}
                  aria-pressed={listingMode === key}
                  className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    listingMode === key
                      ? "border-spark-amber bg-spark-amber-tint"
                      : "border-spark-rule bg-white hover:border-spark-rule-dim"
                  }`}
                >
                  <span className="block text-[12px] font-bold text-brand-text">{label}</span>
                  <span className="block text-[10.5px] text-spark-ink-muted">{sub}</span>
                </button>
              ))}
            </div>
            )}

            {/* The reel starts from whatever the Listing form has gathered.
                Both live under this one tab and read as two ways to use the
                same listing, but the reel could only see photos uploaded into
                its own grid — so importing a Zillow URL left the one feature
                built to turn photos into a video unable to see them.
                Kept mounted only while selected, so each switch is a fresh
                mount that re-reads the listing's current photos. */}
            {listingMode === "scenes" && !blogOnly && (
              <div id="scenes-reel" className="scroll-mt-24">
                <ScenesReelForm
                  key={likeHandoff?.maker === "scenes" ? likeHandoff.n : "scenes"}
                  city={locCity || undefined}
                  state={locState || undefined}
                  topic={locCustomTopic}
                  writeSignal={scenesWrite}
                  onWriting={setScenesWriting}
                  footer={{ onBack: backToStart }}
                  // Follows the page's format, which starts on Horizontal
                  // (2026-11-12, was vertical until a format was picked).
                  vertical={likeHandoff?.maker === "scenes" ? likeHandoff.vertical : locPlatform === "reel"}
                  {...(likeHandoff?.maker === "scenes" && {
                    initialScript: likeHandoff.script, initialTitle: likeHandoff.title, initialLook: likeHandoff.look,
                  })}
                />
              </div>
            )}
            {listingMode === "reel" && !blogOnly && (
              <PhotoReelForm
                key={likeHandoff?.maker === "photo" ? likeHandoff.n : ideaLook ? `idea-${ideaLook.n}` : "reel"}
                city={locCity || undefined}
                state={locState || undefined}
                initialPhotos={listingPhotos}
                initialAddress={listingAddress}
                initialPrice={listingPrice}
                {...(ideaLook && likeHandoff?.maker !== "photo" && { initialLook: ideaLook.look })}
                footer={{ onBack: backToStart }}
                {...(likeHandoff?.maker === "photo" && {
                  initialScript: likeHandoff.script, initialTitle: likeHandoff.title, initialLook: likeHandoff.look,
                  initialVertical: likeHandoff.vertical,
                })}
              />
            )}
            {/* "Read it myself on camera" crosses to the camera tab rather
                than the editor's teleprompter. Only this tab's recorder
                composites photos, and the rehost below is what makes that
                possible at all: a canvas cannot record a third-party image,
                so scraped listing photos have to be copied into our storage
                first or the recording fails outright. */}
            {(listingMode === "listing" || blogOnly) && (
            <ListingVideoForm
              blogOnly={blogOnly}
              footer={{ onBack: backToStart }}
              onListingPhotos={(photoUrls, address, price) => {
                setListingPhotos(photoUrls);
                setListingAddress(address);
                setListingPrice(price);
              }}
              onRecordYourself={async (script, photoUrls) => {
                setCameraGeneratedScript(script);
                setInputMode("camera");
                window.scrollTo({ top: 0, behavior: "smooth" });
                if (photoUrls.length === 0) return;
                const safe = await rehostPhotos(photoUrls.slice(0, DIRECT_PHOTO_LIMIT));
                setCameraPhotos(
                  safe.map((url, i) => ({ url, name: `Listing photo ${i + 1}`, preview: url })),
                );
              }}
            />
            )}
          </Card>

          {/* What you get — keeps the right column balanced.
              Two lists, because there are two things under this tab. This was
              written when there was only the listing video, and the reel was
              added underneath it without the panel ever learning: with Photo
              reel selected it promised an AI script, an avatar, a logo and
              Fair-Housing wording, none of which a reel has, and tipped the
              Zillow import, which is not even mounted in that mode. */}
          <Card padding="sm" className="p-3 min-w-0 lg:sticky lg:top-4 border-t-4 border-t-spark-blue">
            <p className="text-base font-bold text-brand-text mb-3">
              {blogOnly
                ? "What Your Property Article Includes"
                : listingMode === "scenes" ? "What Your Scenes Reel Includes"
                : listingMode === "reel" ? "What Your Photos Only Reel Includes" : "What Your Listing Video Includes"}
            </p>
            {/* A third list for the blog route, which had been showing the
                listing video's — b-roll, a narrator, an avatar — beside a card
                headed "Property Article" and under "No video will be made". */}
            <ul className="text-sm text-spark-ink-soft space-y-2.5">
              {blogOnly ? (<>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Usually 800 to 1,200 words with headings, ready to paste into your site</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Written from the listing: price, beds, baths and standout features</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Fair Housing-safe wording</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Title, description &amp; hashtags for publishing</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Nothing spent. Turn it into a video afterwards if you want one</li>
              </>) : listingMode === "scenes" ? (<>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> A script from 30 seconds to 2 minutes, written from your topic or typed by you</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Your voice clone reading it</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> A realistic scene for each sentence, made with AI and on screen while it is spoken. Any people are seen from behind or at a distance</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Captions, music, and a closing card with your ask and phone number</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Title, description &amp; hashtags auto-generated for publishing, labelled as made with AI</li>
              </>) : listingMode === "reel" ? (<>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Your photos in the shape you pick, with Ken Burns motion and dissolves between them</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Music only, your cloned voice reading a script you write, or a recording of you</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Text cards on the photos you write one for, and captions burned in if you want them</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> A closing card with your ask, the property and your phone number</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Title, description &amp; hashtags auto-generated for publishing</li>
              </>) : (<>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Your listing photos as cinematic b-roll with Ken Burns motion</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> AI script highlighting price, beds/baths, and standout features</li>
                {/* Stated unconditionally until the form grew a Who's On Screen
                    choice — on Voice only there is no avatar at all, which is
                    the better option for a tour where the photos carry it. */}
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Your cloned voice narrating. With your AI avatar on screen, or the photos full-frame</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Your logo, contact card, and Fair-Housing-safe wording built in</li>
                <li className="flex items-start gap-2"><CheckCircle size={15} className="text-spark-amber mt-0.5 shrink-0" /> Title, description &amp; hashtags auto-generated for publishing</li>
              </>)}
            </ul>
            <p className="text-sm text-spark-ink-faint mt-3 pt-3 border-t border-spark-rule-soft">
              {blogOnly
                ? "Tip: Zillow import fills in the details in seconds. Just paste the listing URL."
                : listingMode === "scenes"
                  ? "Tip: the scenes are generic on purpose. For a real property, use Listings & photos with its own photos."
                : listingMode === "reel"
                  ? "Tip: photo 1 opens the reel. Use the arrows to put your strongest shot first."
                  : "Tip: Zillow import fills everything in seconds. Just paste the listing URL."}
            </p>
          </Card>
        </div>
      )}

      {/* ══════════════════════════════════════════
          CAMERA TAB

          One card, one top-to-bottom order: market → photos → script →
          prompter → branded look → record. Split across two columns this read
          as two competing forms. Width is capped so the script and tips don't
          stretch into unreadable lines on a wide monitor.
      ══════════════════════════════════════════ */}
      {inputMode === "camera" && step === "input" && (
        <div className="mt-7 max-w-3xl">
          {/* The way back to the questions this mode hides. Without it, an
              agent who arrived by mistake — or changed their mind about what
              they were making — has no route to the rest of the page. */}
          {sellerReturn && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-dashed border-[#e7a92c] bg-[#fdf3e2] px-3.5 py-2.5">
              <p className="flex items-center gap-2 text-[14px] text-spark-ink">
                <Video size={16} className="text-[#A3660F]" />
                <span>Recording a video update for <strong>{sellerReturn.address || "your listing"}</strong></span>
              </p>
              {sellerTakeId ? (
                <button
                  type="button"
                  disabled={sellerAdding}
                  onClick={async () => {
                    setSellerAdding(true);
                    try {
                      const res = await fetch("/api/seller-listings/video", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ listingId: sellerReturn.listingId, updateOn: sellerReturn.updateOn, videoId: sellerTakeId }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || "Couldn't add the video.");
                      sessionStorage.removeItem(SELLER_VIDEO_RETURN);
                      router.push(`/tools?tab=seller&listing=${sellerReturn.listingId}&on=${sellerReturn.updateOn}`);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Couldn't add the video.");
                      setSellerAdding(false);
                    }
                  }}
                  className="spark-cta-gradient flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-[13.5px] font-bold text-white disabled:opacity-60"
                >
                  {sellerAdding && <Loader2 size={14} className="animate-spin" />} Add to the seller update →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    sessionStorage.removeItem(SELLER_VIDEO_RETURN);
                    router.push(`/tools?tab=seller&listing=${sellerReturn.listingId}&on=${sellerReturn.updateOn}`);
                  }}
                  className="rounded-[10px] border border-spark-rule bg-white px-3.5 py-2 text-[13px] font-semibold text-spark-ink"
                >
                  Back to Seller Update
                </button>
              )}
            </div>
          )}
          {cameraHandoff && !sellerReturn && cameraPhase !== "done" && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-spark-rule bg-spark-paper px-3 py-2">
              <p className="text-[12.5px] text-spark-ink-soft">
                Recording a script you already have.{" "}
                <span className="text-spark-ink-faint">Nothing here uses a video from your plan.</span>
              </p>
              <button
                type="button"
                onClick={() => setCameraHandoff(false)}
                className="text-[11.5px] font-semibold text-spark-amber hover:text-spark-blue"
              >
                Start something else instead
              </button>
            </div>
          )}
          {/* No eyebrow of its own. This tab's card carries two numbered
              sections inside it — 3 and 4, continuing the page's count — so a
              third amber label above them naming the tab and the step would
              have been a heading for a heading. */}
          <Card padding="sm" className="p-3 min-w-0 border-t-4 border-t-emerald-500">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-9 h-9 bg-gradient-to-br from-spark-amber to-spark-amber-glow rounded-xl flex items-center justify-center shadow-sm">
                <Video size={17} className="text-white" />
              </div>
              <div>
                {/* The card used to be headed "Your script" whatever was in
                    it — including the clip brander, which has no teleprompter
                    and, on the keep-the-audio route, no script at all. */}
                <p className="text-base font-bold text-brand-text">
                  {cameraMode === "brand" && canBrandClips
                    ? "Your footage"
                    // Once it is filmed, the card is about the take rather
                    // than about the words it was read from.
                    : cameraPhase === "done" ? "Your take" : "Your script"}
                </p>
                <p className="text-sm text-spark-ink-muted">
                  {/* The subtitle promised the script while the first control
                      under it asked about the picture. It now describes the
                      screen: write it, then set up the take. */}
                  {cameraMode === "brand" && canBrandClips
                    ? "Add your branding to a clip you already shot"
                    : cameraPhase === "done"
                      ? "Recorded and saved to My Sparks"
                      : cameraHandoff
                        // Written elsewhere and carried here. Saying "first we
                        // write it" over a full teleprompter describes a step
                        // that already happened.
                        ? "Your script came with you — set up the take and record it"
                        : "First we write it, then you set up the take"}
                </p>
              </div>
            </div>

            {/* ── Spoken brief ──
                The camera tab's only AI path was "write from my uploads", so
                an agent with nothing to upload had no way to get a script.
                Speaking one fills the market above and writes the
                teleprompter. Same session component and endpoint as the
                AI-writes-it tab — the brief is the same brief. */}
            {cameraMode === "brand" && canBrandClips ? (
              <ClipBrander
                photos={cameraPhotos.map((p) => p.url)}
                onAddPhotos={(files) => { chooseBehindClip(null); setBehindJustMe(false); void handleCameraPhotosUpload(files); }}
                photosUploading={cameraPhotoUploading}
                photoLimit={DIRECT_PHOTO_LIMIT}
                title={locCity ? `${locCity} clip` : "Camera clip"}
                brief={briefFields()}
              />
            ) : (<>

            {cameraPhase === "script" && (<>
            {/* "Where your script comes from" used to be asked here, a level
                below the tab that had already been chosen. It is row 2 at the
                top of the page now — the same control, asked once. Two
                uploads still live on this screen and they do opposite things:
                the one above keeps your footage and publishes it, the one row
                2 calls "a recording of me talking" throws the file away and
                keeps only the words. */}

            {/* ── What the script gets written from ──
                Everything above the writing happens here, in the order the
                writer reads it: where, how long, what about, and what it has
                to work with. The market and the length used to sit BELOW the
                button that writes — the length four sections below, inside
                "Your teleprompter" — so the script was written to whatever
                the default was and the picker you scrolled past afterwards
                did nothing until you regenerated it. */}
            {/* The numbers continue the page's own count, so they only mean
                something when sections 1 and 2 are on screen. On a handed-off
                take those are hidden, and a page that opens at "3" reads as
                one you have lost your place in. */}
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-spark-amber">
              {cameraHandoff ? "Where it's set" : "Details"}
            </p>

            {/* Market for THIS video. Without it the CTA and end card silently
                fell back to the profile's home city — a Willow Grove listing
                went out saying Blue Bell. Above the brief now: the spoken
                brief fills it in as you talk, so watching it populate is the
                confirmation that we heard the town right. */}
            <div id="brief-town" className="mb-3 scroll-mt-24">
              <p className="text-xs font-semibold text-spark-ink-muted uppercase tracking-wide mb-1.5">
                Market For This Video
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={locCity}
                  onChange={(e) => setLocCity(e.target.value)}
                  placeholder="City"
                  className="flex-1 min-w-0 text-sm px-3 py-2 border border-spark-rule rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
                <input
                  type="text"
                  value={locState}
                  onChange={(e) => setLocState(toStateAbbr(e.target.value))}
                  placeholder="ST"
                  maxLength={2}
                  className="w-16 shrink-0 text-sm px-3 py-2 border border-spark-rule rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 uppercase"
                />
              </div>
              <p className="text-xs text-spark-ink-faint mt-1">
                Used by your channel CTA and the end card. Set it to the property&apos;s town, not your office.
              </p>
            </div>

            {/* Only where something is about to be written to this length. On
                the transcribe and type-it-yourself routes the length is
                whatever you said or wrote, so a picker there would be a
                setting that changes nothing. */}
            {(cameraSource === "speak" || cameraSource === "uploads") && (
              <div id="brief-format" className="mb-3 scroll-mt-24">
                <ScriptLengthPicker
                  value={cameraScriptLength}
                  onChange={setCameraScriptLength}
                  disabled={cameraScriptGenerating}
                  hint="How long the AI writes for. Recording is free, so pick whatever the subject needs."
                />
              </div>
            )}

            {/* Audience, tone and why, folded away until wanted (2026-10-21). */}
            {!cameraHandoff && cameraSource !== "freestyle" && (
              <div className="mb-3">
                <button
                  type="button"
                  onClick={() => setCameraMoreOpen((v) => !v)}
                  aria-expanded={cameraMoreOpen}
                  className="text-[13px] font-semibold text-[#A3660F]"
                >
                  More options {cameraMoreOpen ? "▾" : "▸"}{" "}
                  <span className="font-normal text-spark-ink-faint">audience, tone, why</span>
                </button>
                {cameraMoreOpen && <div className="mt-2">{renderBriefPickers(false)}</div>}
              </div>
            )}

            {/* The audio a recording already exists in — transcribed into a
                script. It used to live below Open Camera, under the tips
                list, at the bottom of the page: a way IN, placed after the
                way out. */}
            {cameraSource === "audio" && (
              <div className="mb-4">
                <VoiceUploader onFileSelected={handleFileSelected} />
              </div>
            )}
            {/* Make one like this (2026-11-16): the script follows a video
                the agent loves, then loads into the teleprompter. */}
            {cameraSource === "like" && (
              <div className="mb-4">
                <LikeVideoPanel
                  mode="camera"
                  city={locCity.trim()}
                  state={locState.trim()}
                  brief={briefFields()}
                  initialTopic={cameraTopicText}
                  onUse={(s) => {
                    setCameraGeneratedScript(s);
                    toast.success("Script ready. It's now loaded in your teleprompter below.");
                    setTimeout(() => document.getElementById("camera-script")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
                  }}
                />
              </div>
            )}
            {/* Videos already on the YouTube channel (2026-10-25). */}
            {cameraSource === "uploads" && (
              <div className="mb-4">
                <YouTubePicker />
              </div>
            )}

            {/* Photos & docs. Sits above the script because it feeds it — the AI
                  writes from these, and they become the b-roll. */}
            {cameraSource === "uploads" && (
            <div className="mb-4 rounded-xl border border-spark-rule p-3.5">
              {/* First in the box, above the photos. On this route the
                  attachment IS the script — the button below writes from it —
                  while the photos are what plays behind you afterwards. */}
              {cameraSource === "uploads" && (
                <ArticleSource
                  doc={{
                    mode: cameraPdfMode,
                    onModeChange: setCameraPdfMode,
                    attached: !!cameraPdfUrl,
                    attachedName: cameraPdfName,
                    onClear: () => {
                      setCameraPdfUrl(""); setCameraPdfText(""); setCameraPdfName(""); setCameraPdfUrlInput("");
                    },
                    uploading: cameraPdfUploading,
                    onUploadPdf: handleCameraPdfUpload,
                    urlInput: cameraPdfUrlInput,
                    onUrlInputChange: setCameraPdfUrlInput,
                    onFetchUrl: handleCameraUrlExtract,
                    fetching: cameraPdfUrlExtracting,
                    onPickEmail: handleCameraEmailPick,
                  }}
                />
              )}
              {/* A sub-action of this card, styled like one. Full-width and
                  filled, it read as the step's primary and competed with Open
                  Camera further down — three buttons on the screen looked
                  equally like the next thing to press. */}
              {cameraSource === "uploads" && (cameraPdfText || cameraPhotos.length > 0) && (
                <div className="mt-3">
                  <Button
                    size="sm"
                    variant="outline"
                    loading={cameraScriptGenerating}
                    onClick={handleGenerateScriptFromCameraUploads}
                    className="gap-1.5"
                  >
                    {cameraScriptGenerating
                      ? <><Loader2 size={13} className="animate-spin" /> Generating Script…</>
                      : <><Sparkles size={13} /> Write the script from these</>}
                  </Button>
                  <p className="text-[11px] text-spark-ink-faint mt-1.5">Loads into your teleprompter below.</p>
                </div>
              )}
            </div>
            )}
            </>)}

            {/* ── How it records ──
                The line the page was missing. Above it, everything that
                changes what gets WRITTEN; below it, everything that changes
                what gets FILMED — and none of the second half means anything
                until the first half has produced a script. Stated rather than
                implied, because eleven unlabelled sections in a row read as
                eleven equally urgent things rather than two halves. */}
            {/* Where a freshly written script is brought into view. */}
            <div id="camera-script" className="scroll-mt-20" />
            {cameraPhase === "script" && !cameraSetupHidden && (
              <p className="mb-2 mt-5 border-t border-spark-rule-soft pt-4 text-[10px] font-semibold uppercase tracking-[0.16em] text-spark-amber">
                Set up your take
              </p>
            )}

            <CameraRecorder
              initialScreen={screenRecord}
              brief={briefFields()}
              // Only for a script written from the attached page (2026-12-07).
              sourceUrl={cameraSource === "uploads" && cameraGeneratedScript ? linkFor(cameraLink, cameraPdfText) : undefined}
              // The idea it's for, while the topic is still its words: its cards go on the take.
              studioIdea={studioIdea && studioIdea.text === locCustomTopic.trim() ? studioIdea.id : undefined}
              onPhaseChange={setCameraPhase}
              onSaved={sellerReturn ? (s) => setSellerTakeId(s.videoId) : undefined}
              city={locCity || undefined}
              state={locState || undefined}
              initialScript={cameraGeneratedScript || undefined}
              initialUnbranded={cameraUnbranded}
              freestyle={cameraSource === "freestyle"}
              // The spoken brief and the write-from-uploads button are both on
              // this page, above. Without this the recorder drew its own
              // "Spark with AI" panel underneath them — a second topic box for
              // the same script.
              scriptSourceAbove={cameraSource === "speak" || cameraSource === "uploads" || cameraSource === "like"}
              // A script carried here from a Spark is the one thing on this
              // screen that cannot be written again — there is no writer on
              // this page to redo it, and the Share Kit it came from is two
              // navigations away.
              noRewrite={cameraHandoff}
              // The shape chosen on the screen that sent the script. This
              // picker belongs to the recorder, so the page's own format state
              // never reached it — which is why a 16:9 take arrived vertical.
              initialShape={
                cameraHandoff ? (locPlatform === "reel" ? "vertical" : "horizontal") : undefined
              }
              scriptLength={cameraScriptLength}
              onScriptLengthChange={setCameraScriptLength}
              photos={cameraPhotos.map((p) => p.url)}
              behindClip={behindClip}
              onBehindClipChange={chooseBehindClip}
              setupHidden={cameraSetupHidden}
              brollOff={behindJustMe}
              behindYou={behindYouBox}
              scenesRequest={scenesRequest}
              scenesPhotoUrls={scenesUsePhotos ? cameraPhotos.map((p) => p.url) : []}
              onScenesBusy={setScenesBusy}
              onScriptWords={setCameraScriptWords}
            />
            </>)}

          </Card>

        </div>
      )}

      {/* ── Shared processing states (uploading / transcribing / done) ── */}
      {(inputMode === "script" || inputMode === "camera") && step !== "input" && (
        <>
          {/* Progress */}
          <div className="flex items-center gap-2 mb-6">
            {(["input", "uploading", "transcribing", "done"] as Step[]).map((s, i, arr) => {
              const steps: Step[] = ["input", "uploading", "transcribing", "done"];
              const labels = ["Input", "Uploading", "Transcribing", "Ready"];
              const ci = steps.indexOf(step), ti = steps.indexOf(s);
              const isActive = ti === ci, isDone = ti < ci;
              return (
                <div key={s} className="flex items-center gap-2">
                  <div className={`flex items-center gap-1.5 text-xs font-medium ${isActive ? "text-spark-blue" : isDone ? "text-spark-amber" : "text-spark-rule-dim"}`}>
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs ${isActive ? "bg-spark-amber text-white" : isDone ? "bg-spark-amber text-white" : "bg-spark-rule text-spark-ink-faint"}`}>
                      {isDone ? <CheckCircle size={12} /> : i + 1}
                    </span>
                    <span className="hidden sm:inline">{labels[i]}</span>
                  </div>
                  {i < arr.length - 1 && <div className={`h-px w-8 ${isDone ? "bg-emerald-400" : "bg-spark-rule"}`} />}
                </div>
              );
            })}
          </div>

          {step === "uploading" && (
            <Card className="flex flex-col items-center py-12 gap-4 text-center">
              <div className="w-14 h-14 bg-spark-blue/10 rounded-2xl flex items-center justify-center">
                <Loader2 className="w-7 h-7 text-spark-blue animate-spin" />
              </div>
              <div>
                {/* A video spends this step being decoded in the browser, not
                    uploaded — saying "uploading" over a file that has not left
                    the machine reads as a stalled upload. */}
                <p className="font-semibold text-brand-text">
                  {uploadedFile && isVideoFile(uploadedFile)
                    ? "Reading The Speech From Your Video…"
                    : "Uploading Your Recording…"}
                </p>
                <p className="text-sm text-spark-ink-faint mt-1">
                  {uploadedFile && isVideoFile(uploadedFile)
                    ? "The footage stays on your machine. Only the words are sent"
                    : "Securely Storing Your Audio"}
                </p>
              </div>
              <Skeleton className="h-1.5 w-48" />
            </Card>
          )}

          {step === "transcribing" && (
            <Card className="flex flex-col items-center py-12 gap-4 text-center">
              <div className="w-14 h-14 bg-spark-amber-tint rounded-2xl flex items-center justify-center">
                <FileText className="w-7 h-7 text-spark-amber animate-pulse" />
              </div>
              <div>
                <p className="font-semibold text-brand-text">Transcribing Your Voice…</p>
                <p className="text-sm text-spark-ink-faint mt-1">Converting Speech To Text</p>
              </div>
              <Skeleton className="h-1.5 w-40" />
            </Card>
          )}

          {step === "done" && (
            <div className="flex flex-col gap-4">
              <Card>
                <div className="flex items-center gap-2 mb-3">
                  <CheckCircle className="w-5 h-5 text-spark-amber" />
                  <h3 className="font-semibold text-brand-text">Transcript Ready</h3>
                  <span className="ml-auto text-xs text-spark-ink-faint">{transcript.split(" ").length} words</span>
                </div>
                <div className="bg-spark-paper rounded-xl p-4 max-h-52 overflow-y-auto">
                  <p className="text-sm text-spark-ink-soft leading-relaxed whitespace-pre-wrap">
                    {transcript || "No Transcript Generated. Please Try Again."}
                  </p>
                </div>
              </Card>
              <Button onClick={handleGenerateVideo} size="lg" className="w-full gap-2">
                Generate My Video <ArrowRight size={16} />
              </Button>
            </div>
          )}
        </>
      )}

      {/* Error for mic/audio */}
      {false && (
        <div className="flex items-start gap-2 bg-red-50 text-red-600 text-sm rounded-xl px-4 py-3">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <p>Microphone error. Please check your browser permissions.</p>
        </div>
      )}
      </div>

    </div>
    </div>
  );
}

export default function CreatePage() {
  return (
    <Suspense fallback={<div className="max-w-xl mx-auto h-64 animate-pulse bg-spark-rule-soft rounded-2xl" />}>
      <CreatePageInner />
      {/* Once, for a new account that reaches here without seeing it on setup (2026-12-03). */}
      <WelcomeVideoPopup on="studio" />
    </Suspense>
  );
}
