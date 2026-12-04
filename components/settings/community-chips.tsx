"use client";

import { useState } from "react";
import { COMMUNITY_CHOICES, FAIR_HOUSING_COMMUNITY_NOTE, MAX_COMMUNITIES } from "@/lib/utils/communities";

/**
 * Community you serve (2026-12-04, the owner's approved mockup): chips to
 * pick up to five, "+ Add your own…", and the fair housing note under them.
 * The first picked is the default on Create.
 */
export function CommunityChips({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const has = (c: string) => value.some((v) => v.toLowerCase() === c.toLowerCase());
  const full = value.length >= MAX_COMMUNITIES;

  const toggle = (c: string) => {
    if (has(c)) onChange(value.filter((v) => v.toLowerCase() !== c.toLowerCase()));
    else if (!full) onChange([...value, c]);
  };
  const addOwn = () => {
    const c = draft.replace(/\s+/g, " ").trim().slice(0, 40);
    if (c && !has(c) && !full) onChange([...value, c]);
    setDraft("");
    setAdding(false);
  };

  const custom = value.filter((v) => !COMMUNITY_CHOICES.some((c) => c.toLowerCase() === v.toLowerCase()));
  const chip = (c: string) => {
    const on = has(c);
    return (
      <button
        key={c}
        type="button"
        onClick={() => toggle(c)}
        disabled={!on && full}
        aria-pressed={on}
        className={`rounded-full px-3.5 py-1.5 text-sm border transition-colors ${
          on
            ? "bg-spark-amber border-spark-amber text-white font-semibold"
            : "bg-white border-slate-200 text-slate-600 hover:border-spark-amber disabled:opacity-40"
        }`}
      >
        {c}
      </button>
    );
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {COMMUNITY_CHOICES.map(chip)}
        {custom.map(chip)}
        {adding ? (
          <input
            autoFocus
            value={draft}
            maxLength={40}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); addOwn(); }
              if (e.key === "Escape") { setDraft(""); setAdding(false); }
            }}
            onBlur={addOwn}
            placeholder="e.g. Ghanaian"
            className="rounded-full px-3.5 py-1.5 text-sm border border-spark-amber focus:outline-none w-40"
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            disabled={full}
            className="rounded-full px-3.5 py-1.5 text-sm border border-dashed border-slate-300 text-slate-400 hover:text-slate-600 disabled:opacity-40"
          >
            + Add your own…
          </button>
        )}
      </div>
      <div className="flex gap-2 items-start mt-3 px-3 py-2.5 rounded-xl bg-slate-50 text-sm text-slate-600 leading-snug">
        <span className="text-spark-amber">⚖</span>
        <span><b className="text-brand-text">Fair housing:</b> {FAIR_HOUSING_COMMUNITY_NOTE}</span>
      </div>
    </div>
  );
}
