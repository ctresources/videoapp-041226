"use client";

import Image from "next/image";
import { ASK_SPARKLEE_EVENT } from "@/components/layout/ask-sparklee";
import { cn } from "@/lib/utils/cn";

/** Starts the one Ask Sparklee conversation, the same as her button under the top bar (2026-12-19, the owner's ask). */
export function AskSparkleeButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(ASK_SPARKLEE_EVENT))}
      className={cn("flex shrink-0 items-center justify-center gap-2 rounded-full border border-[#3a3226] bg-[#0f0d0b] py-1.5 pl-2 pr-5 transition-opacity hover:opacity-90", className)}
    >
      <span className="sparklee-badge block h-[34px] w-[34px] shrink-0">
        <Image src="/sparklee.webp" alt="" width={34} height={34} className="h-full w-full" unoptimized />
      </span>
      <span className="whitespace-nowrap bg-gradient-to-b from-[#ffe39a] via-[#e7a92c] to-[#b9780f] bg-clip-text font-display text-[16px] font-bold text-transparent">
        Ask Sparklee
      </span>
    </button>
  );
}
