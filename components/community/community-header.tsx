"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { AskSparkleeButton } from "@/components/community/ask-sparklee-button";
import { useAccount } from "@/lib/hooks/use-account";
import { cn } from "@/lib/utils/cn";

export type CommunityTab = "community" | "trainings" | "reviews" | "help" | "whats-new";

const TABS: { id: CommunityTab; href: string; label: string }[] = [
  { id: "community", href: "/community", label: "Community" },
  { id: "trainings", href: "/community/trainings", label: "Trainings" },
  { id: "reviews", href: "/community/reviews", label: "Reviews" },
  { id: "help", href: "/help", label: "How It Works" },
  { id: "whats-new", href: "/whats-new", label: "What's New" },
];

/**
 * The top of Community & Support (2026-12-19, the owner's mockup): one search
 * and its tabs. How It Works and What's New keep their own addresses, so
 * every link to them, and to a step inside, still lands.
 *
 * On the Community tab the page passes `query` and searches as they type. On
 * the others, pressing Enter opens the results on the Community tab.
 */
export function CommunityHeader({ tab, query, onQuery }: {
  tab: CommunityTab;
  query?: string;
  onQuery?: (q: string) => void;
}) {
  const router = useRouter();
  const account = useAccount();
  const [own, setOwn] = useState("");
  const value = query ?? own;
  const change = onQuery ?? setOwn;
  // Five tabs don't fit a phone: bring the open one into view.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const open = strip.current?.querySelector<HTMLElement>("[aria-current]");
    if (strip.current && open) strip.current.scrollLeft = open.offsetLeft - (strip.current.clientWidth - open.offsetWidth) / 2;
  }, [tab]);

  return (
    <div className="mx-auto mb-6 w-full max-w-[820px]">
      <h1 className="font-display text-[28px] font-bold leading-tight text-spark-ink">Community &amp; Support</h1>
      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!onQuery && value.trim()) router.push(`/community?q=${encodeURIComponent(value.trim())}`);
        }}
        className="relative min-w-0 flex-1"
      >
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-spark-ink-faint" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={value}
          onChange={(e) => change(e.target.value)}
          aria-label="Search questions, wins and how-tos"
          placeholder="Search questions, wins and how-tos"
          className="w-full rounded-full border border-spark-rule bg-white py-3 pl-11 pr-4 [&:not(:placeholder-shown)]:pr-11 text-[16px] text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber focus:ring-2 focus:ring-spark-amber/20"
        />
        {value && (
          <button type="button" aria-label="Clear search" onClick={() => change("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-spark-ink-muted hover:bg-spark-amber-tint">
            <X size={16} />
          </button>
        )}
      </form>
      <AskSparkleeButton />
      </div>
      <nav ref={strip} aria-label="Community & Support" className="relative mt-5 flex gap-5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-b border-spark-rule sm:gap-7">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.href}
            aria-current={t.id === tab ? "page" : undefined}
            onClick={() => { if (t.id === tab && value) change(""); }}
            className={cn(
              "whitespace-nowrap border-b-[3px] pb-2.5 pt-1 text-[16px] font-semibold",
              t.id === tab ? "border-spark-amber text-spark-ink" : "border-transparent text-spark-ink-muted hover:text-spark-ink",
            )}
          >
            {t.label}
            {t.id === "whats-new" && account?.whatsNewUnread && (
              <>
                <span aria-hidden="true" className="ml-1.5 inline-block h-2 w-2 rounded-full bg-spark-amber align-middle" />
                <span className="sr-only"> (new)</span>
              </>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}
