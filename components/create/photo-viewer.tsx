"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, ArrowUp, ArrowDown, Star, Trash2, Wand2, X } from "lucide-react";

/**
 * Full-size look at a video's photos (2026-12-15, the owner's approved
 * mockup). The lists on Listings & photos and the listing video screen show
 * small thumbnails; tapping one opens this over the whole screen to check the
 * picture, flip through the rest and tidy the order without closing it.
 *
 * It owns nothing: the parent keeps the photos and the open index, and every
 * button calls the parent's own move/remove, so the order here is always the
 * order the video will use.
 */
export function PhotoViewer({
  photos,
  index,
  onIndex,
  onClose,
  onMove,
  onRemove,
  onTouchup,
  firstLabel = "Opens the video",
}: {
  photos: string[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onMove: (from: number, to: number) => void;
  onRemove: (i: number) => void;
  /** Paid accounts on the listing video screen: open Touch up for this photo. */
  onTouchup?: (i: number) => void;
  firstLabel?: string;
}) {
  const count = photos.length;
  const cur = Math.min(Math.max(index, 0), Math.max(count - 1, 0));

  useEffect(() => {
    if (count === 0) onClose();
  }, [count, onClose]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && count > 1) onIndex((cur - 1 + count) % count);
      else if (e.key === "ArrowRight" && count > 1) onIndex((cur + 1) % count);
    }
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [cur, count, onClose, onIndex]);

  if (count === 0) return null;

  function move(to: number) {
    if (to < 0 || to >= count || to === cur) return;
    onMove(cur, to);
    onIndex(to);
  }
  function remove() {
    onRemove(cur);
    if (count > 1) onIndex(Math.min(cur, count - 2));
  }

  const action =
    "inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-2.5 text-[14px] font-semibold text-white disabled:opacity-30 enabled:hover:bg-white/20";

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[#141413]/95" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="flex items-center justify-between px-4 py-3 text-[15px] text-white sm:px-6">
        <span className="flex items-center gap-2">
          Photo {cur + 1} of {count}
          {cur === 0 && (
            <span className="rounded-full bg-spark-amber px-2.5 py-0.5 text-[12px] font-bold">{firstLabel}</span>
          )}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
          aria-label="Close"
        >
          <X size={20} />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 sm:px-20" onClick={onClose}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photos[cur]}
          alt={`Photo ${cur + 1}`}
          className="max-h-full max-w-full rounded-lg object-contain"
          onClick={(e) => e.stopPropagation()}
        />
        {count > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onIndex((cur - 1 + count) % count); }}
              className="absolute left-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:left-4"
              aria-label="Previous photo"
            >
              <ChevronLeft size={26} />
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onIndex((cur + 1) % count); }}
              className="absolute right-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:right-4"
              aria-label="Next photo"
            >
              <ChevronRight size={26} />
            </button>
          </>
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-2 px-4 pb-3 pt-4">
        <button
          type="button"
          onClick={() => move(0)}
          disabled={cur === 0}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#D4A24C] px-4 py-2.5 text-[14px] font-bold text-[#151517] disabled:opacity-30"
        >
          <Star size={15} /> Make it the first photo
        </button>
        <button type="button" onClick={() => move(cur - 1)} disabled={cur === 0} className={action}>
          <ArrowUp size={15} /> Move earlier
        </button>
        <button type="button" onClick={() => move(cur + 1)} disabled={cur === count - 1} className={action}>
          <ArrowDown size={15} /> Move later
        </button>
        {onTouchup && (
          <button type="button" onClick={() => onTouchup(cur)} className={action}>
            <Wand2 size={15} /> Touch up
          </button>
        )}
        <button type="button" onClick={remove} className={`${action} text-[#ffb4a8]`}>
          <Trash2 size={15} /> Remove
        </button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto px-4 pb-5 sm:justify-center">
        {photos.map((u, i) => (
          <button
            key={`${u}-${i}`}
            type="button"
            onClick={() => onIndex(i)}
            className={`h-12 w-[72px] shrink-0 overflow-hidden rounded-md border-2 ${i === cur ? "border-[#D4A24C]" : "border-transparent opacity-50 hover:opacity-80"}`}
            aria-label={`Show photo ${i + 1}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}
