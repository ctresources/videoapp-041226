"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { useAccount } from "@/lib/hooks/use-account";

/**
 * The video check found a problem in the render itself (2026-11-15, the
 * owner's approved mockup #2): "Speech cuts off at 1:52 · Remake · free".
 * Remaking doesn't use one of the agent's videos. Post anyway lets a held
 * automatic post go ahead.
 *
 * Fix this part (2026-12-08): on a full AI Avatar video, only the scene with
 * the problem is redone (lib/video/scene-fix.ts). Admin accounts only for now.
 */
export function RemakeNote({ videoId, projectId, problem, held, provider, sceneFix, onFixed }: {
  videoId: string;
  projectId: string | null;
  problem: { at: string; what: string };
  held?: boolean;
  provider?: string | null;
  /** metadata.scene_fix.status, when a fix has been started. */
  sceneFix?: string | null;
  onFixed?: (videoUrl: string | null) => void;
}) {
  const account = useAccount();
  const [posting, setPosting] = useState(false);
  const [released, setReleased] = useState(false);
  const [fixing, setFixing] = useState(sceneFix === "rendering" || sceneFix === "storing");
  const [starting, setStarting] = useState(false);
  const [fixFailed, setFixFailed] = useState(false);
  const canFix = !!account?.isRealAdmin && provider === "heygen_agent" && sceneFix !== "done" && sceneFix !== "failed" && !fixFailed;
  // Held in a ref so the page re-rendering doesn't restart the polling below.
  const onFixedRef = useRef(onFixed);
  onFixedRef.current = onFixed;

  async function postAnyway() {
    setPosting(true);
    try {
      const res = await fetch("/api/video/check-action", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId, action: "post_anyway" }),
      });
      if (!res.ok) throw new Error();
      setReleased(true);
    } catch {
      toast.error("Couldn't change that. Try again.");
    } finally { setPosting(false); }
  }

  async function fixPart() {
    setStarting(true);
    try {
      const res = await fetch("/api/video/fix-scene", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "That part couldn't be fixed. Use Remake instead.");
      setFixing(true);
    } catch (e) {
      setFixFailed(true);
      toast.error(e instanceof Error ? e.message : "That part couldn't be fixed. Use Remake instead.");
    } finally { setStarting(false); }
  }

  // While a fix runs: ask every 20 s. The ask that finds the draft ready also
  // finishes it, which can take a few minutes, so asks never overlap.
  useEffect(() => {
    if (!fixing) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      try {
        const res = await fetch(`/api/video/fix-scene?videoId=${encodeURIComponent(videoId)}`);
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (body.status === "done") {
          setFixing(false);
          toast.success("Fixed.");
          onFixedRef.current?.(body.videoUrl ?? null);
          return;
        }
        if (body.status === "failed") {
          setFixing(false);
          setFixFailed(true);
          toast.error("That part couldn't be fixed. Remake is free.");
          return;
        }
      } catch { /* try again next time */ }
      if (live) timer = setTimeout(ask, 20_000);
    };
    timer = setTimeout(ask, 5_000);
    return () => { live = false; clearTimeout(timer); };
  }, [fixing, videoId]);

  if (fixing) {
    return (
      <div className="rounded-xl border border-[#F3DDA0] bg-[#FFF8E6] px-3 py-2 text-sm text-[#8A5A00]">
        Fixing this part…
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F3DDA0] bg-[#FFF8E6] px-3 py-2 text-sm text-[#8A5A00]">
      <span>{problem.what}{problem.at ? ` at ${problem.at}` : ""}</span>
      <span className="flex items-center gap-2">
        {held && !released && (
          <button type="button" onClick={postAnyway} disabled={posting} className="px-1 text-xs font-semibold underline disabled:opacity-50">
            Post anyway
          </button>
        )}
        {canFix && (
          <button type="button" onClick={fixPart} disabled={starting} className="rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#A3660F] disabled:opacity-50">
            {starting ? "Starting…" : "Fix this part · free"}
          </button>
        )}
        {projectId && (
          canFix ? (
            <Link href={`/create/${projectId}`} className="px-1 text-xs font-semibold underline">
              Remake
            </Link>
          ) : (
            <Link href={`/create/${projectId}`} className="rounded-lg bg-spark-amber px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#A3660F]">
              Remake · free
            </Link>
          )
        )}
      </span>
    </div>
  );
}
