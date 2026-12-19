"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import toast from "react-hot-toast";
import { Avatar } from "@/components/community/post-card";
import { CARD, GOLD_BTN, HEAD, TEXT_BTN, send } from "@/components/community/styles";
import type { MemberPerson, MembersList } from "@/lib/community/types";

/** "Here today", "Here yesterday", "Last here Nov 2". */
function lastHere(iso: string | null): string {
  if (!iso) return "Never here";
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return "Here today";
  if (days === 1) return "Here yesterday";
  return `Last here ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) })}`;
}

function Person({ p }: { p: MemberPerson }) {
  const videos = p.videos ? `${p.videos} video${p.videos === 1 ? "" : "s"}` : "No videos yet";
  return (
    <div className="flex min-w-0 flex-[1_1_260px] items-center gap-3">
      <Avatar author={{ name: p.name, town: p.town, photo: p.photo, who: "member" }} />
      <div className="min-w-0">
        <p className="text-[16px] font-bold leading-snug text-spark-ink">{p.name}</p>
        <p className="text-[14.5px] leading-snug text-spark-ink-muted">{[p.town, p.plan, videos, lastHere(p.lastHere)].filter(Boolean).join(" · ")}</p>
        {p.email && <p className="break-all text-[14.5px] leading-snug text-spark-ink-muted">{p.email}</p>}
      </div>
    </div>
  );
}

/** The owner's side of asking to join (2026-12-19, the approved mockup): requests on top, members folded away. */
export function MembersPanel() {
  const [list, setList] = useState<MembersList | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const d = await fetch("/api/community/member").then((r) => (r.ok ? (r.json() as Promise<MembersList>) : null)).catch(() => null);
    setFailed(!d);
    if (d) setList(d);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function act(p: MemberPerson, action: "approve" | "decline", done: string) {
    setBusy(p.userId);
    const r = await send("/api/community/member", "POST", { action, userId: p.userId });
    if (r.ok) toast.success(done);
    else toast.error(r.error);
    await load();
    setBusy(null);
  }

  if (failed && !list) {
    return (
      <p className="mb-6 rounded-2xl border border-spark-rule bg-white p-5 text-center text-[15.5px] text-spark-ink-muted">
        The member list didn&apos;t load.{" "}
        <button type="button" onClick={() => void load()} className="font-semibold text-[#A3660F] underline">Try again</button>
      </p>
    );
  }
  if (!list) return null;

  const fold = (title: string, people: MemberPerson[], button: (p: MemberPerson) => React.ReactNode) => people.length > 0 && (
    <details className="group rounded-2xl border border-spark-rule bg-white shadow-brand">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 text-[16px] font-semibold text-spark-ink [&::-webkit-details-marker]:hidden sm:px-5">
        {title} ({people.length})
        <ChevronDown size={18} className="ml-auto shrink-0 text-[#A3660F] transition-transform group-open:rotate-180" />
      </summary>
      {people.map((p) => (
        <div key={p.userId} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-spark-rule px-4 py-3 sm:px-5">
          <Person p={p} />
          <div className="ml-auto">{button(p)}</div>
        </div>
      ))}
    </details>
  );

  return (
    <section className="mb-6 flex flex-col gap-4">
      {list.asking.length === 0 ? (
        <p className="rounded-2xl border border-spark-rule bg-white px-5 py-4 text-[15.5px] text-spark-ink-muted">No one is waiting. You&apos;ll get an email when someone asks.</p>
      ) : (
        <div>
          <h2 className={HEAD}>Asking to join ({list.asking.length})</h2>
          <div className="flex flex-col gap-4">
            {list.asking.map((p) => (
              <article key={p.userId} className={CARD}>
                <Person p={p} />
                {p.note && <p className="mt-3 whitespace-pre-line break-words rounded-xl bg-[#f7f5ef] px-3.5 py-2.5 text-[15.5px] leading-relaxed text-spark-ink">{p.note}</p>}
                <div className="mt-3.5 flex items-center gap-2 border-t border-spark-rule pt-3">
                  <button type="button" disabled={busy === p.userId} onClick={() => void act(p, "approve", `${p.name} is in. We emailed them.`)} className={GOLD_BTN}>Approve</button>
                  <button type="button" disabled={busy === p.userId} onClick={() => void act(p, "decline", "Declined.")} className={TEXT_BTN}>Decline</button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
      {fold("Members", list.members, (p) => (
        <button
          type="button"
          disabled={busy === p.userId}
          onClick={() => { if (window.confirm(`Remove ${p.name} from the Community? They can't read or post anymore. What they posted stays until you delete it.`)) void act(p, "decline", `${p.name} is removed.`); }}
          className={`${TEXT_BTN} !text-red-700`}
        >
          Remove
        </button>
      ))}
      {fold("Declined or removed", list.out, (p) => (
        <button type="button" disabled={busy === p.userId} onClick={() => void act(p, "approve", `${p.name} is in. We emailed them.`)} className={TEXT_BTN}>Let in</button>
      ))}
    </section>
  );
}
