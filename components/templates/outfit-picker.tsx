"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { TwinOutfits } from "@/components/avatar/twin-outfits";

/**
 * Outfit on Celebrations (2026-12-01, the owner's approved mockup): the
 * agent's looks as cards, Digital Twin and its outfits first, and + New
 * outfit, which opens the same outfit maker as Settings with festive ideas.
 */
type Look = { id: string; name: string; preview_image_url: string | null };
const FESTIVE = [
  { label: "Holiday red", prompt: "A festive red sweater over a white collared shirt" },
  { label: "Cozy winter", prompt: "A cozy cream knit sweater with a soft plaid scarf" },
  { label: "New Year's", prompt: "An elegant black evening outfit with a touch of gold" },
  { label: "Spring", prompt: "A light spring jacket in soft pastel colors" },
];

export function OutfitPicker({ looks, twinIds, twinLookId, value, onChange, canMake, onMade }: {
  looks: Look[]; twinIds: string[]; twinLookId: string | null; value: string | null; onChange: (id: string) => void;
  /** Only with a Digital Twin: outfits are made from it. */
  canMake: boolean;
  /** The dialog closed: load the looks again. */
  onMade: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {looks.map((l) => {
          const on = value === l.id;
          const name = l.id === twinLookId ? "Digital Twin" : l.name || (twinIds.includes(l.id) ? "Outfit" : "Photo");
          return (
            <button key={l.id} type="button" onClick={() => onChange(l.id)} title={name}
              className={`w-[88px] rounded-xl border-2 p-1.5 text-[13px] font-semibold ${on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft hover:border-spark-amber"}`}>
              <span className="mb-1 block aspect-square w-full overflow-hidden rounded-lg bg-spark-amber-tint">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {l.preview_image_url && <img src={l.preview_image_url} alt="" className="h-full w-full object-cover object-top" />}
              </span>
              <span className="block truncate">{name}</span>
            </button>
          );
        })}
        {canMake && (
          <button type="button" onClick={() => setOpen(true)}
            className="flex min-h-[112px] w-[88px] items-center justify-center rounded-xl border-2 border-dashed border-spark-rule bg-white px-2 text-[13px] font-semibold text-[#A3660F] hover:border-spark-amber">
            + New outfit
          </button>
        )}
      </div>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="New outfit" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) { setOpen(false); onMade(); } }}>
          <div className="max-h-[90vh] w-full max-w-[560px] overflow-y-auto rounded-2xl bg-white p-5">
            <div className="mb-2 flex items-center">
              <b className="text-[18px] text-spark-ink">New outfit</b>
              <button type="button" aria-label="Close" onClick={() => { setOpen(false); onMade(); }} className="ml-auto text-spark-ink-muted"><X size={18} /></button>
            </div>
            <TwinOutfits suggestions={FESTIVE} />
          </div>
        </div>
      )}
    </>
  );
}
