"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Search, Shuffle } from "lucide-react";
import { ARTICLE_IDEAS, IDEA_CATS, STUDIO_IDEAS, ideaText, shuffleIdeas, type IdeaCat, type StudioIdea } from "@/lib/studio/ideas";
import { StudioCard } from "./studio-ui";

/**
 * Spark Studio's ideas (2026-12-12, Grok's design): six for this week with
 * Shuffle on the Topic step, and the whole library with topics and search.
 */

const catLabel = (c: IdeaCat) => IDEA_CATS.find((x) => x.id === c)?.label ?? "";
export const catImg = (c: IdeaCat) => IDEA_CATS.find((x) => x.id === c)?.img ?? "/studio/cat-market.webp";

export function IdeasForWeek({ town, selectedText, onPick, onBrowse, article }: {
  town: string;
  /** On Blog: only the ideas that work as an article. */
  article?: boolean;
  /** The topic as it stands, to show which idea is picked. */
  selectedText: string;
  onPick: (idea: StudioIdea) => void;
  onBrowse: () => void;
}) {
  // After mount: a shuffle on the server would not match the browser's.
  const [ideas, setIdeas] = useState<StudioIdea[]>([]);
  const pool = article ? ARTICLE_IDEAS : STUDIO_IDEAS;
  useEffect(() => { setIdeas(shuffleIdeas(6, [], pool)); }, [pool]);
  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h3 className="font-display text-[20px] font-bold text-[#151517]">Ideas for this week</h3>
        <button type="button" onClick={() => setIdeas((cur) => shuffleIdeas(6, cur.map((i) => i.id), pool))}
          className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#ecdcbd] bg-[#fffdf8] px-3 py-1.5 text-[13px] font-bold text-[#151517] hover:border-[#D4A24C]">
          <Shuffle size={14} /> Shuffle
        </button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {ideas.map((idea) => {
          const on = ideaText(idea.topic, town) === selectedText.trim();
          return (
            <button key={idea.id} type="button" onClick={() => onPick(idea)} aria-pressed={on}
              className={`flex items-center gap-3 rounded-[14px] border-2 p-2 pr-3.5 text-left ${
                on ? "border-[#BA7517] bg-[#fff4dc]" : "border-[#ecdcbd] bg-[#fffdf8] hover:border-[#D4A24C]"
              }`}>
              <span className="relative h-[54px] w-[68px] flex-none overflow-hidden rounded-[10px] bg-[#f3e2bd]">
                <Image src={catImg(idea.cat)} alt="" fill sizes="68px" className="object-cover" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold text-[#151517]">{idea.title}</span>
                <span className="block text-[12.5px] text-[#6b6254]">{catLabel(idea.cat)}</span>
              </span>
              {on && <span className="flex-none text-[15px] font-bold text-[#BA7517]">✓</span>}
            </button>
          );
        })}
      </div>
      <button type="button" onClick={onBrowse} className="mt-3 text-[15px] font-bold text-[#BA7517] hover:underline">
        {article ? "Browse all ideas" : "Browse 50+ ideas"} →
      </button>
    </div>
  );
}

export function IdeasLibrary({ town, onPick, onBack, more, article }: {
  town: string;
  /** On Blog: only the ideas that work as an article, without what a video shows on screen. */
  article?: boolean;
  onPick: (idea: StudioIdea) => void;
  onBack: () => void;
  /** The ideas Create already had (buyer questions, the topic panel). */
  more?: React.ReactNode;
}) {
  const [cat, setCat] = useState<IdeaCat | "all">("all");
  const [q, setQ] = useState("");
  const pool = article ? ARTICLE_IDEAS : STUDIO_IDEAS;
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    return pool.filter((i) => (cat === "all" || i.cat === cat)
      && (!words || `${i.title} ${ideaText(article ? i.topic : i.desc, town)} ${catLabel(i.cat)} ${article ? "" : i.format}`.toLowerCase().includes(words)));
  }, [cat, q, town, pool, article]);

  return (
    <StudioCard title={article ? "Article ideas" : "Video ideas"} lead={article ? "Tap one to use it as your topic." : "Tap one and Sparklee takes it from there."}>
      <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 text-[14px] font-bold text-[#BA7517] hover:underline">
        <ArrowLeft size={15} /> Back to topic
      </button>
      <label className="mb-4 flex items-center gap-2 rounded-[14px] border-2 border-[#ecdcbd] bg-white px-3.5 py-2.5 focus-within:border-[#D4A24C]">
        <Search size={17} className="text-[#6b6254]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={article ? "Search ideas, like closing costs or taxes" : "Search ideas, like open house or taxes"}
          className="min-w-0 flex-1 bg-transparent text-[16px] text-[#151517] outline-none placeholder:text-[#a59a86]" />
      </label>
      <div className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-7">
        <button type="button" onClick={() => setCat("all")} aria-pressed={cat === "all"}
          className={`flex flex-col items-center justify-center rounded-[14px] border-2 p-2 text-center text-[13px] font-bold ${
            cat === "all" ? "border-[#151517] bg-[#151517] text-[#D4A24C]" : "border-[#ecdcbd] bg-[#fffdf8] text-[#151517]"
          }`}>
          All ideas<span className="text-[12px] font-semibold opacity-80">{pool.length}</span>
        </button>
        {IDEA_CATS.map((c) => (
          <button key={c.id} type="button" onClick={() => setCat(c.id)} aria-pressed={cat === c.id}
            className={`overflow-hidden rounded-[14px] border-2 text-left ${cat === c.id ? "border-[#BA7517] shadow-[0_0_0_3px_rgba(212,162,76,.35)]" : "border-[#ecdcbd]"} bg-[#fffdf8]`}>
            <span className="relative block aspect-[4/3] w-full bg-[#f3e2bd]">
              <Image src={c.img} alt="" fill sizes="140px" className="object-cover" />
            </span>
            <span className="block px-2 py-1.5 text-[12px] font-bold leading-tight text-[#151517]">{c.label}</span>
          </button>
        ))}
      </div>
      <p className="mb-2 text-[13px] font-bold text-[#6b6254]">{shown.length} ideas</p>
      <div className="grid grid-cols-1 items-stretch gap-2.5 sm:grid-cols-2">
        {shown.map((i) => (
          <button key={i.id} type="button" onClick={() => onPick(i)}
            className="flex flex-col gap-1 rounded-[16px] border-2 border-[#ecdcbd] bg-[#fffdf8] px-4 py-3 text-left hover:border-[#D4A24C]">
            <span className="flex items-start justify-between gap-2">
              <span className="text-[16px] font-bold text-[#151517]">{i.title}</span>
              {!article && <span className="flex-none rounded-full bg-[#efe3c8] px-2 py-0.5 text-[11.5px] font-bold text-[#151517]">{i.format}</span>}
            </span>
            <span className="text-[14px] leading-snug text-[#6b6254]">{ideaText(article ? i.topic : i.desc, town)}</span>
            <span className="text-[12px] font-semibold text-[#BA7517]">{catLabel(i.cat)}{i.how === "listing" ? " · uses your photos" : ""}</span>
          </button>
        ))}
      </div>
      {more && <div className="mt-6 flex flex-col gap-3 border-t border-[#ecdcbd] pt-5">{more}</div>}
    </StudioCard>
  );
}
