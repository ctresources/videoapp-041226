"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import toast from "react-hot-toast";
import { GOLD_BTN, send } from "@/components/community/styles";

/** Home's invitation to the Community (2026-12-19, the owner's approved wording). Gone once they ask to join or close it. */
export function CommunityInvite() {
  const [closed, setClosed] = useState(false);
  if (closed) return null;

  async function close() {
    setClosed(true);
    const r = await send("/api/community/member", "POST", { action: "close-invite" });
    if (!r.ok) { setClosed(false); toast.error(r.error); }
  }

  return (
    <section className="relative mt-3 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border border-[#efd9b0] bg-spark-amber-tint py-4 pl-4 pr-14 sm:pl-5">
      <div className="min-w-0 flex-[1_1_260px]">
        <h2 className="font-display text-[20px] font-bold leading-tight text-spark-ink">Join the SparkReels Community</h2>
        <p className="mt-1 text-[15.5px] leading-relaxed text-spark-ink-soft">Meet other agents, ask questions and share your wins.</p>
      </div>
      <Link href="/community" className={GOLD_BTN}>Ask to join</Link>
      <button type="button" onClick={() => void close()} aria-label="Close this invitation" className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full text-spark-ink-muted hover:bg-white/70">
        <X size={18} />
      </button>
    </section>
  );
}
