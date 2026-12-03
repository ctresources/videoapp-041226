"use client";

import { useEffect, useRef, useState } from "react";
import { Play, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { WELCOME_SINCE, WELCOME_VIDEO, clockOf, type WelcomeCut } from "@/lib/help/welcome-video";

/**
 * The welcome video (2026-12-03, the owner's approved mockup): a pop-up the
 * first time a new account reaches Spark Studio, and a "Welcome tour" card at
 * the top of How It Works. Chips under the player jump to each part.
 */

function Player({ cut, autoPlay }: { cut: WelcomeCut; autoPlay?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  useEffect(() => { if (autoPlay) ref.current?.play().catch(() => {}); }, [autoPlay]);
  const current = [...cut.chapters].reverse().find((c) => now >= c.at - 0.25);
  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- captions are burned in */}
      <video ref={ref} src={cut.src} poster={cut.poster} controls playsInline preload="metadata"
        onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        className="aspect-video w-full rounded-xl bg-black" />
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {cut.chapters.map((c) => (
          <button key={c.label} type="button"
            onClick={() => { const v = ref.current; if (!v) return; v.currentTime = c.at; v.play().catch(() => {}); }}
            className={`rounded-full border px-3 py-1.5 text-[14px] font-semibold ${current?.label === c.label
              ? "border-spark-amber bg-[#FDF7EE] text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft hover:border-spark-amber"}`}>
            {c.label}<span className="ml-1 font-medium text-spark-ink-muted">{clockOf(c.at)}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function Modal({ cut, onClose, children }: { cut: WelcomeCut; onClose: () => void; children?: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Welcome to SparkReels"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[rgba(28,26,22,0.6)] p-3 sm:p-5">
      <div className="max-h-full w-full max-w-[820px] overflow-y-auto rounded-[20px] bg-white p-4 shadow-[0_20px_60px_rgba(0,0,0,0.3)] sm:p-5">
        <div className="relative mb-3">
          <h2 className="text-center font-display text-[26px] font-bold text-[#A3660F] sm:text-[30px]">Welcome to SparkReels</h2>
          <button type="button" onClick={onClose} aria-label="Close"
            className="absolute right-0 top-0 rounded p-1 text-spark-ink-muted hover:text-spark-ink"><X size={22} /></button>
        </div>
        <Player cut={cut} autoPlay />
        {children}
      </div>
    </div>
  );
}

/**
 * Once, on the first sign-in of an account made since the video went live
 * (the owner's call, 2026-12-03). A new account lands on setup, so it opens
 * there with Start setup; Spark Studio has it too, with Make my first video,
 * for anyone who reaches it without seeing it.
 */
export function WelcomeVideoPopup({ on }: { on: "setup" | "studio" }) {
  const [cut, setCut] = useState<WelcomeCut | null>(null);

  useEffect(() => {
    if (!WELCOME_VIDEO) return;
    const videos = WELCOME_VIDEO;
    const supabase = createClient();
    let gone = false;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("profiles")
        .select("created_at, welcome_video_seen_at, subscription_tier, role")
        .eq("id", user.id).single();
      const p = data as { created_at: string | null; welcome_video_seen_at: string | null; subscription_tier: string | null; role: string | null } | null;
      if (!p || gone || p.welcome_video_seen_at) return;
      if (!p.created_at || p.created_at < WELCOME_SINCE) return;
      // Stamped as it opens: a refresh or a second tab doesn't show it again.
      await supabase.from("profiles").update({ welcome_video_seen_at: new Date().toISOString() }).eq("id", user.id);
      if (!gone) setCut(isPaidLevel(getAccessLevel(p)) ? videos.paid : videos.free);
    })().catch(() => {});
    return () => { gone = true; };
  }, []);

  if (!cut) return null;
  const close = () => setCut(null);
  return (
    <Modal cut={cut} onClose={close}>
      <div className="mt-4 flex justify-center gap-2.5">
        <button type="button"
          onClick={() => { close(); if (on === "studio") setTimeout(() => document.getElementById("brief-box")?.focus(), 50); }}
          className="rounded-xl bg-spark-amber px-5 py-3 text-[16px] font-bold text-white hover:brightness-110">
          {on === "setup" ? "Start setup" : "Make my first video"}
        </button>
        <button type="button" onClick={close} className="px-3.5 py-3 text-[15px] font-semibold text-spark-ink-muted hover:text-spark-ink">
          Watch later
        </button>
      </div>
    </Modal>
  );
}

/**
 * "Welcome tour" at the top of How It Works, for new accounts (`show`).
 * /help?tour=1 opens it (the emails link there), so an older account that
 * follows an email link still gets it.
 */
export function WelcomeTourCard({ paid, show }: { paid: boolean; show: boolean }) {
  const [open, setOpen] = useState(false);
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tour") === "1") { setLinked(true); setOpen(true); }
  }, []);
  if (!WELCOME_VIDEO || (!show && !linked)) return null;
  const cut = paid ? WELCOME_VIDEO.paid : WELCOME_VIDEO.free;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} id="welcome-tour"
        className="mb-5 flex w-full items-center gap-3.5 rounded-2xl border border-[#f1d9b0] bg-[#FDF7EE] p-3 text-left hover:border-spark-amber">
        <span className="relative block aspect-video w-[132px] shrink-0 overflow-hidden rounded-[10px] bg-[#1d1b18]">
          {/* eslint-disable-next-line @next/next/no-img-element -- storage still */}
          <img src={cut.poster} alt="" className="h-full w-full object-cover" />
          <span className="absolute inset-0 m-auto flex h-9 w-9 items-center justify-center rounded-full bg-spark-amber/95 text-white">
            <Play size={15} fill="currentColor" className="ml-0.5" />
          </span>
        </span>
        <span>
          <b className="block text-[17px] text-spark-ink">Welcome tour</b>
          <span className="text-[14px] text-spark-ink-muted">▶ {clockOf(cut.seconds)}</span>
        </span>
      </button>
      {open && <Modal cut={cut} onClose={() => setOpen(false)} />}
    </>
  );
}
