"use client";

import type { Occasion, Upcoming } from "@/lib/templates/celebrations";

/**
 * Occasion, holiday and the person's details on Celebrations (2026-12-01, the
 * owner's approved mockup): the next eight holidays as buttons with their
 * dates, the rest under More holidays.
 */
const chip = (on: boolean) => `rounded-xl border px-3.5 py-2 text-[15px] font-semibold ${on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft hover:border-spark-amber"}`;
const input = "w-full rounded-[10px] border border-spark-rule bg-[#fdfbf7] px-3 py-2 text-[16px] text-spark-ink outline-none focus:border-[#A3660F]";
const OCCASIONS: { id: Occasion; name: string }[] = [
  { id: "holiday", name: "Holiday" }, { id: "home", name: "Home anniversary" }, { id: "birthday", name: "Birthday" },
];

export function CelebrationPicker({ occ, hol, first, years, upcoming, onOcc, onHol, onFirst, onYears }: {
  occ: Occasion; hol: string; first: string; years: string; upcoming: Upcoming[];
  onOcc: (o: Occasion) => void; onHol: (id: string) => void; onFirst: (v: string) => void; onYears: (v: string) => void;
}) {
  const shown = upcoming.slice(0, 8), more = upcoming.slice(8);
  return (
    <>
      <p className="mb-1.5 text-[17px] font-bold text-spark-ink">Occasion</p>
      <div className="flex flex-wrap gap-2">
        {OCCASIONS.map((o) => <button key={o.id} type="button" className={chip(occ === o.id)} onClick={() => onOcc(o.id)}>{o.name}</button>)}
      </div>
      {occ === "holiday" ? (
        <>
          <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Holiday</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {shown.map(({ holiday: h, when }) => (
              <button key={h.id} type="button" onClick={() => onHol(h.id)} className={`${chip(hol === h.id)} text-left leading-tight`}>
                {h.name}
                {when && <span className="mt-0.5 block text-[13px] font-medium text-spark-ink-muted">{when}</span>}
              </button>
            ))}
          </div>
          <select className={`${input} mt-2`} aria-label="More holidays" value={more.some((u) => u.holiday.id === hol) ? hol : ""} onChange={(e) => e.target.value && onHol(e.target.value)}>
            <option value="">More holidays</option>
            {more.map(({ holiday: h, when }) => <option key={h.id} value={h.id}>{h.name}{when ? ` · ${when}` : ""}</option>)}
          </select>
        </>
      ) : (
        <div className="mt-1 grid gap-x-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 mt-2 block text-[14px] font-semibold text-spark-ink-soft">First name (optional)</span>
            <input className={input} value={first} placeholder="Maria" maxLength={30} onChange={(e) => onFirst(e.target.value)} />
          </label>
          {occ === "home" && (
            <label className="block">
              <span className="mb-1 mt-2 block text-[14px] font-semibold text-spark-ink-soft">Years in the home</span>
              <input className={input} value={years} inputMode="numeric" maxLength={2} onChange={(e) => onYears(e.target.value.replace(/\D/g, ""))} />
            </label>
          )}
        </div>
      )}
    </>
  );
}
