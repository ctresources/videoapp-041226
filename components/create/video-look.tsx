"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  LOOK_IDEAS, LOOK_ROWS, MAKER_LABEL,
  type LookMaker, type VideoLook,
} from "@/lib/video/video-look";

/**
 * The look of a video, and "Describe the style" (2026-12-12, the owner's
 * approved mockup mockups/video-style-direction.html). Used by Make one like
 * this, the Photo reel and the Scenes reel. Every choice can be changed.
 */

type RowKey = keyof VideoLook;

function chipClass(on: boolean, compact: boolean) {
  return `rounded-full border ${compact ? "px-2.5 py-1 text-[11.5px]" : "px-3 py-1.5 text-[13.5px]"} font-semibold transition-colors ${
    on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink hover:border-spark-rule-dim"
  }`;
}

/** The chips: one row per part of the look. `only` limits rows and choices to what the maker can do. */
export function LookChips({ look, onChange, only, compact = false }: {
  look: VideoLook;
  onChange: (next: VideoLook) => void;
  only?: Partial<Record<RowKey, string[]>>;
  compact?: boolean;
}) {
  const rows = LOOK_ROWS.filter((r) => !only || only[r.key]);
  return (
    <div className={`grid ${compact ? "grid-cols-[84px_1fr] gap-x-2 gap-y-1.5" : "grid-cols-[120px_1fr] gap-x-3 gap-y-2.5"} items-center`}>
      {rows.map((r) => (
        <div key={r.key} className="contents">
          <span className={compact ? "text-[11px] font-semibold text-spark-ink-muted" : "text-[14px] text-spark-ink-muted"}>{r.label}</span>
          <div className="flex flex-wrap gap-1.5">
            {r.options.filter((o) => !only?.[r.key] || only[r.key]!.includes(o.id)).map((o) => (
              <button key={o.id} type="button" aria-pressed={look[r.key] === o.id}
                onClick={() => onChange({ ...look, [r.key]: o.id })}
                className={chipClass(look[r.key] === o.id, compact)}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Best made as": the maker that can make this look, with Change. */
export function BestMadeAs({ maker, onChange }: { maker: LookMaker; onChange: (m: LookMaker) => void }) {
  const other: LookMaker = maker === "photo" ? "scenes" : "photo";
  return (
    <div className="mt-4 flex items-center gap-3 rounded-xl bg-spark-amber-tint px-3.5 py-3">
      <span className="text-[22px]">{maker === "photo" ? "🎞️" : "🎬"}</span>
      <div className="min-w-0 flex-1">
        <b className="text-[15px] text-spark-ink">Best made as: {MAKER_LABEL[maker].name}</b>
        <p className="text-[13.5px] text-spark-ink-muted">{MAKER_LABEL[maker].line}</p>
      </div>
      <button type="button" onClick={() => onChange(other)} className="text-[13px] font-semibold text-[#A3660F]">
        Use {MAKER_LABEL[other].name}
      </button>
    </div>
  );
}

/**
 * "Describe the style": the agent's own words, applied to the look. Says
 * plainly when something asked for can't be made, and what is closest.
 */
export function StyleBox({ look, onLook, compact = false }: {
  look: VideoLook;
  onLook: (next: VideoLook) => void;
  compact?: boolean;
}) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [cannot, setCannot] = useState<string | null>(null);

  async function apply(text = words) {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setCannot(null);
    try {
      const res = await fetch("/api/ai/video-look", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words: t, look }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.look) throw new Error(d.error || "Couldn't read that.");
      onLook(d.look as VideoLook);
      setCannot(typeof d.cannot === "string" ? d.cannot : null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className={compact ? "mb-1.5 text-[11px] font-semibold text-spark-ink-muted" : "mb-2 text-[16px] font-bold text-spark-ink"}>
        Describe the style <span className="font-normal text-spark-ink-faint">(optional)</span>
      </p>
      <div className="flex gap-2">
        <textarea
          value={words}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void apply(); } }}
          placeholder="Slow zoom on each photo, warm film look"
          rows={2}
          className={`min-w-0 flex-1 resize-none rounded-xl border-[1.5px] border-spark-rule px-3 py-2 ${compact ? "text-[12.5px]" : "text-[15px]"} focus:outline-none focus:ring-2 focus:ring-spark-amber`}
        />
        <button type="button" onClick={() => void apply()} disabled={!words.trim() || busy}
          className={`shrink-0 self-stretch rounded-xl bg-spark-amber px-3 font-semibold text-white disabled:opacity-50 ${compact ? "text-[12px]" : "text-[14px]"}`}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : "Use it"}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {LOOK_IDEAS.map((idea) => (
          <button key={idea} type="button" disabled={busy}
            onClick={() => { setWords(idea); void apply(idea); }}
            className={`rounded-full border border-dashed border-spark-rule-dim px-2.5 py-1 ${compact ? "text-[11px]" : "text-[13px]"} text-spark-ink-muted hover:border-spark-amber`}>
            ＋ {idea}
          </button>
        ))}
      </div>
      {cannot && (
        <p className={`mt-2 flex items-start gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 ${compact ? "text-[11.5px]" : "text-[14px]"} leading-[1.45] text-amber-900`}>
          <AlertTriangle size={compact ? 13 : 15} className="mt-0.5 shrink-0" />{cannot}
        </p>
      )}
    </div>
  );
}
