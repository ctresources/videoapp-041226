"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import type { SiteReview } from "@/lib/community/types";
import { cn } from "@/lib/utils/cn";

export function Stars({ n, size = 18 }: { n: number; size?: number }) {
  return (
    <span role="img" aria-label={`${n} out of 5 stars`} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} size={size} aria-hidden="true" className={i <= n ? "text-[#BA7517]" : "text-[#d9d3c3]"} fill="currentColor" />)}
    </span>
  );
}

function Face({ review }: { review: SiteReview }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-[#e3d5bb] text-[15px] font-bold text-[#151517]">
      {review.photo && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={review.photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover object-top" />
      ) : review.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
    </span>
  );
}

/**
 * The website's "What agents say" cards (2026-12-19). The owner's preview in
 * Community & Support draws the same cards, so what they see is what goes up.
 */
export function ReviewCards({ reviews }: { reviews: SiteReview[] }) {
  return (
    <div className="flex flex-wrap justify-center gap-5">
      {reviews.map((r) => (
        <figure key={r.id} className={cn("m-0 flex w-full flex-col gap-3 rounded-2xl bg-white p-5 text-left text-[#151517] shadow-lg", reviews.length > 1 ? "max-w-[370px]" : "max-w-[560px]")}>
          <Stars n={r.stars} />
          <blockquote className="m-0 flex-1 whitespace-pre-line break-words text-[16px] leading-relaxed">{r.body}</blockquote>
          <figcaption className="flex items-center gap-3">
            <Face review={r} />
            <span className="min-w-0 leading-snug">
              <span className="block text-[16px] font-bold">{r.name}</span>
              {r.town && <span className="block text-[14px] text-[#6a6355]">{r.town}</span>}
            </span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
