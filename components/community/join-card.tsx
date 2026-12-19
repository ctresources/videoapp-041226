"use client";

import { useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { HelpNow } from "@/components/community/help-now";
import { Avatar } from "@/components/community/post-card";
import { GOLD_BTN, TEXT_BTN, send } from "@/components/community/styles";
import { CONSENT_TEXT, CONSENT_VERSION, GROUP_RULES, MAX_JOIN_NOTE, RULES_VERSION } from "@/lib/community/consent";
import type { CommunityMe } from "@/lib/community/types";

export function GroupRules() {
  return (
    <ol className="m-0 list-none p-0">
      {GROUP_RULES.map((r, i) => (
        <li key={r.title} className="grid grid-cols-[30px_1fr] gap-3 border-t border-spark-rule py-3.5">
          <span aria-hidden="true" className="grid h-[30px] w-[30px] place-items-center rounded-full bg-[#151517] text-[14px] font-bold text-[#f5be46]">{i + 1}</span>
          <div>
            <p className="text-[16px] font-bold leading-snug text-spark-ink">{r.title}</p>
            <p className="mt-0.5 text-[15.5px] leading-relaxed text-spark-ink-soft">{r.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * The door to the Community (2026-12-19, the owner's approved mockup
 * docs/mockups/community-join.html): ask to join, waiting, or turned away.
 */
export function JoinCard({ me, onChanged, onRules }: { me: CommunityMe; onChanged: () => Promise<void>; onRules: () => void }) {
  const [note, setNote] = useState("");
  const [rules, setRules] = useState(false);
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    const r = await send("/api/community/member", "POST", body);
    if (r.ok) await onChanged();
    else toast.error(r.error);
    setBusy(false);
  }

  const card = "rounded-2xl border border-spark-rule bg-white p-4 shadow-brand sm:p-6";
  const title = "font-display text-[23px] font-bold leading-tight text-spark-ink";
  const check = "mt-3.5 flex cursor-pointer items-start gap-3 text-[15.5px] font-medium leading-relaxed text-spark-ink";
  const box = "mt-0.5 h-[22px] w-[22px] shrink-0 accent-[#BA7517]";

  return (
    <div className="flex flex-col gap-4">
      {me.membership === "declined" ? (
        <section className={card}>
          <h2 className={title}>We can&apos;t add you right now</h2>
          <p className="mt-2 text-[16px] leading-relaxed text-spark-ink-soft">
            Trainings, How It Works and What&apos;s New are still open to you. If you think this is a mistake, email us.
          </p>
        </section>
      ) : me.membership === "waiting" ? (
        <section className={card}>
          <h2 className={title}>Your request is in</h2>
          <p className="mt-2 text-[16px] leading-relaxed text-spark-ink-soft">
            We&apos;ll email you when you&apos;re approved. Trainings, How It Works and What&apos;s New are open to you now.
          </p>
          <div className="-ml-3 mt-3 flex flex-wrap gap-1">
            <button type="button" onClick={onRules} className={TEXT_BTN}>Read the group rules</button>
            <button type="button" disabled={busy} onClick={() => void act({ action: "leave" })} className={`${TEXT_BTN} !text-red-700`}>Cancel my request</button>
          </div>
        </section>
      ) : (
        <form className={card} onSubmit={(e) => { e.preventDefault(); void act({ action: "join", note, version: CONSENT_VERSION, rulesVersion: RULES_VERSION }); }}>
          <h2 className={title}>Ask to join the Community</h2>
          <p className="mt-2 text-[16px] leading-relaxed text-spark-ink-soft">
            Meet other agents, ask questions and share your wins. The SparkReels Team approves each person.
          </p>
          <p className="mb-2.5 mt-4 text-[16px] font-bold text-spark-ink">Group rules</p>
          <GroupRules />
          <label className="mt-1 block text-[15.5px] font-semibold text-spark-ink">
            What do you hope to get from the group? (optional)
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={MAX_JOIN_NOTE}
              className="mt-2 w-full resize-y rounded-xl border border-spark-rule bg-[#fffdf8] px-3.5 py-3 text-[16px] font-normal leading-relaxed outline-none focus:border-spark-amber"
            />
          </label>
          <p className="mt-4 text-[15.5px] font-semibold text-spark-ink">This is how you&apos;ll show in the Community:</p>
          <div className="mt-2 flex items-center gap-3 rounded-xl border border-[#efd9b0] bg-spark-amber-tint p-3">
            <Avatar author={me.author} />
            <div className="text-[15px] leading-snug">
              <p className="font-bold text-spark-ink">{me.author.name}</p>
              {me.author.town ? <p className="text-spark-ink-muted">{me.author.town}</p> : (
                <Link href="/settings" target="_blank" className="font-semibold text-[#A3660F] hover:underline">Add your town in Settings</Link>
              )}
            </div>
          </div>
          <label className={check}>
            <input type="checkbox" checked={rules} onChange={(e) => setRules(e.target.checked)} className={box} />
            I agree to the group rules.
          </label>
          <label className={check}>
            <input type="checkbox" checked={seen} onChange={(e) => setSeen(e.target.checked)} className={box} />
            {CONSENT_TEXT}
          </label>
          <div className="mt-5 flex justify-end">
            <button type="submit" disabled={!rules || !seen || busy} className={GOLD_BTN}>{busy ? "Sending…" : "Ask to join"}</button>
          </div>
        </form>
      )}
      <HelpNow />
    </div>
  );
}
