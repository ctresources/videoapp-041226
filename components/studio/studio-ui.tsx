"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, Loader2 } from "lucide-react";

/**
 * Spark Studio's look (2026-12-12, Grok's design the owner chose:
 * docs/mockups/spark-studio-redesign.html). Gold #D4A24C, amber #BA7517,
 * near-black #151517, cream #fbf3e4, Playfair headlines over Inter.
 * These are only the pieces; every button they hold calls the Create page's
 * existing handlers.
 */

export const STUDIO = {
  gold: "#D4A24C", amber: "#BA7517", ink: "#151517", cream: "#fbf3e4",
  card: "#fffdf8", line: "#ecdcbd", muted: "#6b6254", soft: "#fff4dc", track: "#efe3c8",
};

export type StudioStep = "topic" | "you" | "script" | "where" | "review";
// A picture on every step (2026-12-13, docs/mockups/studio-steps-visual.html).
export const STUDIO_STEPS: { id: StudioStep; label: string; img: string }[] = [
  { id: "topic", label: "Topic", img: "/studio/speak-it.webp" },
  { id: "you", label: "You", img: "/studio/avatar.webp" },
  { id: "script", label: "Script", img: "/studio/sparklee-writes.webp" },
  { id: "where", label: "Where", img: "/studio/website.webp" },
  { id: "review", label: "Review", img: "/studio/quick-reels.webp" },
];

export const goldGradient = "bg-[linear-gradient(135deg,#D4A24C,#BA7517)]";

export function StudioStepper({ current, onJump }: { current: StudioStep; onJump: (s: StudioStep) => void }) {
  const at = STUDIO_STEPS.findIndex((s) => s.id === current);
  return (
    <nav aria-label="Steps" className="mb-5 grid grid-cols-5 gap-2">
      {STUDIO_STEPS.map((s, i) => {
        const done = i < at;
        const now = i === at;
        return (
          <button
            key={s.id}
            type="button"
            disabled={!done}
            onClick={() => onJump(s.id)}
            aria-current={now ? "step" : undefined}
            aria-label={s.label}
            className={`flex items-center justify-center gap-2 rounded-[14px] border-2 bg-[#fffdf8] p-1.5 text-left disabled:cursor-default sm:justify-start sm:pr-3 ${
              now ? "border-[#BA7517] shadow-[0_0_0_3px_rgba(212,162,76,.3)]" : done ? "border-[#D4A24C] hover:bg-[#fff4dc]" : "border-[#ecdcbd]"
            }`}
          >
            <span className="relative h-[40px] w-[40px] flex-none overflow-hidden rounded-[10px] bg-[#f3e2bd]">
              <Image src={s.img} alt="" fill sizes="40px" className={`object-cover ${!now && !done ? "opacity-60" : ""}`} />
              {done && (
                <span className="absolute inset-0 flex items-center justify-center bg-[rgba(21,21,23,.5)] text-[#D4A24C]">
                  <Check size={18} strokeWidth={3} />
                </span>
              )}
            </span>
            <span className={`hidden truncate text-[14.5px] sm:inline ${now ? "font-bold text-[#151517]" : done ? "font-semibold text-[#151517]" : "font-medium text-[#6b6254]"}`}>{s.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** The step's content beside the live preview (below it on a phone). */
export function StudioLayout({ children, preview }: { children: ReactNode; preview: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">{children}</div>
      <aside className="min-w-0">
        <div className="lg:sticky lg:top-20">{preview}</div>
      </aside>
    </div>
  );
}

export function StudioCard({ title, lead, children, className = "" }: { title?: ReactNode; lead?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-[22px] border border-[#ecdcbd] bg-[#fffdf8] p-5 sm:p-[26px] ${className}`}>
      {title && <h2 className="font-display text-[26px] font-bold leading-tight text-[#151517] sm:text-[30px]">{title}</h2>}
      {lead && <p className="mb-[18px] mt-1.5 text-[16px] text-[#6b6254]">{lead}</p>}
      {children}
    </section>
  );
}

/** A big picture card: one choice of a few. The Start screen's look (2026-12-13). */
export function ChoiceCard({ selected, img, imgAlt = "", media, title, desc, onClick, children, badge, disabled }: {
  selected?: boolean; img?: string; imgAlt?: string; media?: ReactNode; title: ReactNode; desc?: ReactNode;
  onClick: () => void; children?: ReactNode; badge?: ReactNode; disabled?: boolean;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={!!selected}
      aria-disabled={disabled || undefined}
      onClick={() => { if (!disabled) onClick(); }}
      onKeyDown={(e) => { if (!disabled && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onClick(); } }}
      className={`relative flex w-full cursor-pointer flex-col items-center overflow-hidden rounded-[24px] border-2 pb-5 text-center text-[#151517] transition-all ${
        selected
          ? "border-[#BA7517] bg-[#fff4dc] shadow-[0_0_0_3px_rgba(212,162,76,.35)]"
          : "border-[#ecdcbd] bg-[#fffdf8] hover:-translate-y-[3px] hover:border-[#D4A24C] hover:shadow-[0_12px_26px_rgba(186,117,23,.22)]"
      } ${disabled ? "opacity-60" : ""}`}
    >
      {selected && (
        <span className="absolute right-3 top-3 z-10 flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[#BA7517] text-white shadow">
          <Check size={17} strokeWidth={3} />
        </span>
      )}
      {badge && <span className="absolute left-3 top-3 z-10">{badge}</span>}
      <div className={`relative w-full overflow-hidden bg-[#f3e2bd] ${media ? "h-[130px]" : "aspect-[4/3]"}`}>
        {media ?? (img && <Image src={img} alt={imgAlt} fill sizes="(min-width: 1024px) 280px, 100vw" className="object-cover" />)}
      </div>
      <div className="mt-4 px-4 font-display text-[22px] font-bold leading-tight sm:text-[24px]">{title}</div>
      {desc && <div className="mt-1.5 px-4 text-[14.5px] leading-[1.45] text-[#6b6254]">{desc}</div>}
      {children && <div className="flex justify-center px-3">{children}</div>}
    </div>
  );
}

export function StudioPill({ selected, onClick, children, small }: { selected?: boolean; onClick: () => void; children: ReactNode; small?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={!!selected}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`inline-flex items-center gap-1.5 rounded-full border-2 font-semibold transition-colors ${small ? "px-3 py-1 text-[13px]" : "px-4 py-2 text-[14px]"} ${
        selected ? "border-[#151517] bg-[#151517] text-[#D4A24C]" : "border-[#ecdcbd] bg-[#fffdf8] text-[#151517] hover:border-[#D4A24C]"
      }`}
    >
      {children}
    </button>
  );
}

/** Back, where you are, and the next step: pinned to the bottom of the screen. */
export function StudioActionBar({ onBack, info, nextLabel, onNext, nextDisabled, busy, extra }: {
  onBack?: () => void; info?: ReactNode; nextLabel?: ReactNode; onNext?: () => void;
  nextDisabled?: boolean; busy?: boolean; extra?: ReactNode;
}) {
  return (
    // Past the 184px side menu on computers, as StepFooter is.
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-4 sm:px-6 md:left-[184px]">
      <div className="pointer-events-auto flex w-full max-w-[1000px] items-center gap-3 rounded-full border-2 border-[#D4A24C] bg-[#fffdf8] px-3 py-2.5 shadow-[0_10px_28px_rgba(21,21,23,.25)] sm:px-4">
        <div className="flex-1">
          {onBack && (
            <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#ecdcbd] px-4 py-2 text-[15px] font-semibold text-[#151517] hover:border-[#D4A24C]">
              <ArrowLeft size={16} /> Back
            </button>
          )}
        </div>
        {info && <div className="hidden flex-1 text-center text-[13px] text-[#6b6254] sm:block">{info}</div>}
        <div className="flex flex-1 items-center justify-end gap-2">
          {extra}
          {onNext && (
            <button
              type="button"
              onClick={onNext}
              disabled={nextDisabled || busy}
              className={`inline-flex items-center gap-2 rounded-full ${goldGradient} px-5 py-3 text-[16px] font-bold text-[#151517] shadow-[0_6px_18px_rgba(186,117,23,.35)] disabled:opacity-50 sm:px-7`}
            >
              {busy && <Loader2 size={17} className="animate-spin" />}
              {nextLabel ?? <>Next <ArrowRight size={17} /></>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export type StudioPlatform = "instagram" | "tiktok" | "facebook" | "youtube" | "linkedin";

export const STUDIO_PLATFORMS: { id: StudioPlatform; label: string; limit: number }[] = [
  { id: "instagram", label: "Instagram", limit: 2200 },
  { id: "tiktok", label: "TikTok", limit: 2200 },
  { id: "facebook", label: "Facebook", limit: 63206 },
  { id: "youtube", label: "YouTube", limit: 5000 },
  { id: "linkedin", label: "LinkedIn", limit: 3000 },
];

/** The platforms' own marks, as drawn in Grok's design. */
export function PlatformLogo({ id, size = 20 }: { id: StudioPlatform; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true } as const;
  switch (id) {
    case "instagram":
      return (
        <svg {...p}>
          <defs>
            <linearGradient id="studioIg" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#FEDA75" /><stop offset="0.25" stopColor="#FA7E1E" /><stop offset="0.5" stopColor="#D62976" /><stop offset="0.75" stopColor="#962FBF" /><stop offset="1" stopColor="#4F5BD5" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="none" stroke="url(#studioIg)" strokeWidth="2.2" />
          <circle cx="12" cy="12" r="4.6" fill="none" stroke="url(#studioIg)" strokeWidth="2.2" />
          <circle cx="17.6" cy="6.4" r="1.4" fill="url(#studioIg)" />
        </svg>
      );
    case "tiktok": {
      const d = "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z";
      return (
        <svg {...p}>
          <path d={d} fill="#25F4EE" transform="translate(-0.9,-0.9)" />
          <path d={d} fill="#FE2C55" transform="translate(0.9,0.9)" />
          <path d={d} fill="#010101" />
        </svg>
      );
    }
    case "facebook":
      return (
        <svg {...p}>
          <path fill="#0866FF" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...p}>
          <path fill="#FF0000" d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg {...p}>
          <path fill="#0A66C2" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
        </svg>
      );
  }
}

/** A sample of the video being set up. Says it is a sample. */
export function StudioPreview({ title, line, who, vertical, platforms, shapeLabel, photo, scene }: {
  title: string; line: string; who: "circle" | "full" | "camera" | "voice"; vertical: boolean;
  platforms: StudioPlatform[]; shapeLabel: string;
  /** Their own headshot, in place of the grey figure (2026-12-13). */
  photo?: string | null;
  /** A picture that fits the topic, behind them. */
  scene?: string;
}) {
  const badge = who === "camera" ? "On camera" : who === "voice" ? "Voice over" : "AI avatar";
  return (
    <div className="rounded-[22px] border border-[#ecdcbd] bg-[#fffdf8] p-[18px]">
      <p className="mb-3 text-[12px] font-bold tracking-[0.08em] text-[#BA7517]">LIVE PREVIEW</p>
      <div className={`relative mx-auto overflow-hidden rounded-[20px] border-[5px] border-[#151517] bg-[#151517] shadow-[0_10px_26px_rgba(21,21,23,.3)] ${vertical ? "aspect-[9/16] w-[190px]" : "aspect-video w-full max-w-[320px]"}`}>
        <div className="absolute inset-0 bg-[linear-gradient(160deg,#e9c88a,#8a5a1c)]">
          {scene && <Image src={scene} alt="" fill sizes="320px" className="object-cover" />}
          {(who === "full" || who === "camera") && (photo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" />
            : <Person className="absolute bottom-0 left-1/2 -translate-x-1/2" scale={vertical ? 2.4 : 1.7} />
          )}
          {who === "circle" && (
            <div className={`absolute bottom-[56px] left-2.5 flex items-end justify-center overflow-hidden rounded-full border-[3px] border-[#D4A24C] bg-[#2a2a2e] ${photo ? "h-[78px] w-[78px]" : "h-[60px] w-[60px]"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : <Person scale={1} />}
            </div>
          )}
          {who === "voice" && (
            <div className="absolute inset-x-0 top-[38%] flex h-10 items-center justify-center gap-[3px]">
              {[18, 34, 24, 38, 28, 36, 20, 32, 26, 38, 22].map((h, i) => (
                <span key={i} className="studio-wave block w-[4px] rounded bg-[#151517]" style={{ height: h, animationDelay: `${i * 0.07}s` }} />
              ))}
            </div>
          )}
          <span className="absolute right-2 top-2 rounded-full bg-[#D4A24C] px-[7px] py-[3px] text-[9px] font-bold text-[#151517]">{badge}</span>
          {line && (
            <span className="absolute inset-x-2 bottom-2 max-h-[44px] overflow-hidden rounded-lg bg-[rgba(21,21,23,.72)] px-2 py-1.5 text-[10px] leading-[1.35] text-white">{line}</span>
          )}
        </div>
      </div>
      <h3 className="mb-1.5 mt-4 font-display text-[19px] font-bold text-[#151517]">{title || "Your video"}</h3>
      {line && (
        <p className="rounded-lg border-l-4 border-[#D4A24C] bg-[#fff4dc] px-3 py-2.5 text-[14px] italic leading-normal text-[#151517]">&ldquo;{line}&rdquo;</p>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className="rounded-full bg-[#151517] px-2.5 py-1 text-[12px] font-semibold text-[#D4A24C]">{shapeLabel}</span>
        {platforms.map((id) => (
          <span key={id} className="inline-flex items-center gap-1.5 rounded-full bg-[#efe3c8] px-2.5 py-1 text-[12px] font-semibold text-[#151517]">
            <PlatformLogo id={id} size={14} />
            {STUDIO_PLATFORMS.find((p) => p.id === id)?.label}
          </span>
        ))}
      </div>
      <p className="mt-2.5 text-[12px] text-[#6b6254]">Sample preview. Your real video uses your own look and voice.</p>
    </div>
  );
}

function Person({ className = "", scale = 1 }: { className?: string; scale?: number }) {
  return (
    <div className={`relative ${className}`} style={{ width: 48 * scale, height: 52 * scale }}>
      <div className="absolute top-0 rounded-full bg-[#bdbdc4]" style={{ left: 15 * scale, width: 17 * scale, height: 20 * scale }} />
      <div className="absolute bg-[#bdbdc4]" style={{ left: 2 * scale, top: 22 * scale, width: 43 * scale, height: 30 * scale, borderRadius: `${21 * scale}px ${21 * scale}px 8px 8px` }} />
    </div>
  );
}

/** "← Back to choices", for every screen reached from the Start screen. */
export function BackToChoices({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mb-3 inline-flex items-center gap-1.5 text-[14px] font-bold text-[#BA7517] hover:underline">
      <ArrowLeft size={15} /> Back to choices
    </button>
  );
}
