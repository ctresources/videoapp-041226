"use client";

import Image from "next/image";
import { Loader2 } from "lucide-react";

/**
 * Spark Studio's Start screen (2026-12-12, Grok's design): three ways to
 * start, then the other things to make. Each tile calls the Create page's
 * own handler for it. Speak it and Do it myself opened the same step, so
 * they are one card (2026-12-18, docs/mockups/studio-start-two-cards.html).
 */

export interface StartTile { key: string; title: string; desc: string; img: string; onClick: () => void; locked?: boolean; /** The plan it comes with, on the picture. */ tag?: string }

export function StudioStart({ name, onSpeak, onForMe, onReels, forMeBusy, others }: {
  name: string;
  onSpeak: () => void;
  onForMe: () => void;
  onReels: () => void;
  forMeBusy?: boolean;
  others: StartTile[];
}) {
  const main = [
    { key: "speak", title: "Speak it or type it", desc: "Tell Sparklee your topic, or pick an idea.", img: "/studio/speak-it.webp", onClick: onSpeak },
    { key: "forme", title: "Do it for me", desc: "Sparklee picks this week's video. You just approve.", img: "/studio/do-it-for-me.webp", onClick: onForMe },
    // Up from the small row (2026-12-18, the owner's ask).
    { key: "templates", title: "Quick Reels", desc: "Ready-made templates.", img: "/studio/quick-reels.webp", onClick: onReels },
  ];
  return (
    <div>
      <div className="mb-[26px] text-center">
        <h1 className="font-display text-[32px] font-bold leading-[1.1] text-[#151517] sm:text-[40px]">
          Let&apos;s spark a video{name ? `, ${name}` : ""}.
        </h1>
        <p className="mt-2.5 text-[18px] text-[#6b6254]">Choose how you want to start.</p>
      </div>

      <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-3">
        {main.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={c.onClick}
            disabled={c.key === "forme" && forMeBusy}
            className="flex flex-col items-center overflow-hidden rounded-[24px] border-2 border-[#ecdcbd] bg-[#fffdf8] pb-[26px] text-center transition-all hover:-translate-y-[3px] hover:border-[#D4A24C] hover:shadow-[0_12px_26px_rgba(186,117,23,.22)] disabled:opacity-70"
          >
            <span className="relative block aspect-[4/3] w-full overflow-hidden bg-[#f3e2bd]">
              <Image src={c.img} alt="" fill sizes="(min-width: 768px) 33vw, 100vw" className="object-cover" priority />
            </span>
            <span className="mt-[18px] flex items-center gap-2 px-5 font-display text-[28px] font-bold text-[#151517]">
              {c.key === "forme" && forMeBusy && <Loader2 size={22} className="animate-spin" />}
              {c.title}
            </span>
            <span className="mt-2 px-5 text-[15px] leading-[1.45] text-[#6b6254]">{c.desc}</span>
          </button>
        ))}
      </div>

      {others.length > 0 && (
        <div className="mt-[34px]">
          <div className="mb-3.5 flex items-center gap-3.5">
            <span className="h-px flex-1 bg-[#ecdcbd]" />
            <h2 className="font-display text-[22px] font-bold text-[#6b6254]">Or create something else</h2>
            <span className="h-px flex-1 bg-[#ecdcbd]" />
          </div>
          <div className={`grid grid-cols-2 gap-3 ${others.length >= 5 ? "lg:grid-cols-5" : others.length === 4 ? "lg:grid-cols-4" : others.length === 3 ? "lg:grid-cols-3" : ""}`}>
            {others.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={t.onClick}
                className="flex flex-col gap-2.5 overflow-hidden rounded-[16px] border-[1.5px] border-[#ecdcbd] bg-[#fffdf8] pb-3 text-left transition-colors hover:border-[#D4A24C]"
              >
                <span className="relative block aspect-[4/3] w-full overflow-hidden bg-[#f3e2bd]">
                  <Image src={t.img} alt="" fill sizes="(min-width: 1024px) 20vw, 50vw" className="object-cover" />
                  {(t.locked || t.tag) && <span className="absolute right-2 top-2 rounded-full bg-[#151517] px-2 py-0.5 text-[11px] font-bold text-[#D4A24C]">{t.locked ? "Locked" : t.tag}</span>}
                </span>
                <span className="block px-3">
                  <span className="block text-[15px] font-bold text-[#151517]">{t.title}</span>
                  <span className="mt-0.5 block text-[12.5px] text-[#6b6254]">{t.desc}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
