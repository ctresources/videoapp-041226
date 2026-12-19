"use client";

import { useCallback, useEffect, useState } from "react";
import { Star } from "lucide-react";
import toast from "react-hot-toast";
import { CommunityHeader } from "@/components/community/community-header";
import { Avatar } from "@/components/community/post-card";
import { ReviewCards, Stars } from "@/components/community/review-cards";
import { CARD, DARK_BTN, GOLD_BTN, HEAD, TEXT_BTN, send } from "@/components/community/styles";
import { MAX_REVIEW, REVIEW_CONSENT_TEXT } from "@/lib/community/consent";
import type { MyReview, OwnerReview } from "@/lib/community/types";
import { cn } from "@/lib/utils/cn";

interface Data { me: { isOwner: boolean }; mine: MyReview | null; all?: OwnerReview[] }

function ReviewForm({ start, onSaved, onCancel }: { start: MyReview | null; onSaved: (r: MyReview) => void; onCancel?: () => void }) {
  const [stars, setStars] = useState(start?.stars ?? 0);
  const [body, setBody] = useState(start?.body ?? "");
  const [mayShow, setMayShow] = useState(start?.mayShow ?? false);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={CARD}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await send("/api/community/reviews", "POST", { stars, body, mayShow });
        setBusy(false);
        if (!r.ok) { toast.error(r.error); return; }
        onSaved(r.data.mine as MyReview);
      }}
    >
      <p className="text-[17px] font-bold text-spark-ink">How is SparkReels working for you?</p>
      <div role="radiogroup" aria-label="Stars" className="mb-3 mt-2 flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n === 1 ? "" : "s"}`} onClick={() => setStars(n)} className="rounded-lg p-1">
            <Star size={32} fill="currentColor" className={n <= stars ? "text-[#BA7517]" : "text-[#d9d3c3]"} />
          </button>
        ))}
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
        maxLength={MAX_REVIEW}
        aria-label="Your review"
        placeholder="What changed for you? A lead, a listing, time saved…"
        className="w-full resize-y rounded-xl border border-spark-rule bg-[#fffdf8] px-3.5 py-3 text-[16px] leading-relaxed text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber"
      />
      <label className="mt-3.5 flex cursor-pointer items-start gap-3 text-[15.5px] font-medium leading-relaxed text-spark-ink">
        <input type="checkbox" checked={mayShow} onChange={(e) => setMayShow(e.target.checked)} className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-[#BA7517]" />
        {REVIEW_CONSENT_TEXT}
      </label>
      <p className="mt-2.5 text-[14.5px] text-spark-ink-muted">Not ticked? Only the SparkReels Team sees it. You can change or delete it anytime.</p>
      <div className="mt-4 flex items-center justify-end gap-2">
        {onCancel && <button type="button" onClick={onCancel} className={TEXT_BTN}>Cancel</button>}
        <button type="submit" disabled={!stars || !body.trim() || busy} className={GOLD_BTN}>{busy ? "Sending…" : "Send review"}</button>
      </div>
    </form>
  );
}

function Mine({ review, onChange, onDeleted }: { review: MyReview; onChange: () => void; onDeleted: () => void }) {
  return (
    <section className={CARD}>
      <p className="mb-2 text-[17px] font-bold text-spark-ink">Thank you! Here&apos;s your review.</p>
      <Stars n={review.stars} size={22} />
      <p className="mt-2.5 whitespace-pre-line break-words text-[16px] leading-relaxed text-spark-ink">{review.body}</p>
      <p className="mt-2.5 text-[14.5px] text-spark-ink-muted">
        {review.onSite ? "It's on our website." : review.mayShow ? "You said it can be shown on our website." : "Only the SparkReels Team can see it."}
      </p>
      <div className="-ml-3 mt-2 flex gap-1">
        <button type="button" onClick={onChange} className={TEXT_BTN}>Change it</button>
        <button
          type="button"
          className={`${TEXT_BTN} !text-red-700`}
          onClick={async () => {
            if (!window.confirm("Delete your review? This can't be undone.")) return;
            const r = await send("/api/community/reviews", "DELETE");
            if (!r.ok) { toast.error(r.error); return; }
            onDeleted();
          }}
        >
          Delete it
        </button>
      </div>
    </section>
  );
}

function OwnerList({ all, onShow }: { all: OwnerReview[]; onShow: (r: OwnerReview) => void }) {
  const site = all.filter((r) => r.onSite);
  return (
    <div className="flex flex-col gap-8">
      <section>
        <h2 className={HEAD}>Reviews sent to you</h2>
        <div className="flex flex-col gap-4">
          {all.length === 0 && <p className="rounded-2xl border border-spark-rule bg-white p-7 text-center text-[15.5px] text-spark-ink-muted">No reviews yet. You&apos;ll get an email when one comes in.</p>}
          {all.map((r) => (
            <article key={r.id} className={CARD}>
              <div className="flex flex-wrap items-center gap-3">
                <Avatar author={{ name: r.name, town: r.town, photo: r.photo, who: "member" }} />
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-bold leading-snug text-spark-ink">{r.name}</p>
                  <p className="text-[14px] text-spark-ink-muted">{[r.town, new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })].filter(Boolean).join(" · ")}</p>
                </div>
                <Stars n={r.stars} />
              </div>
              <p className="mt-3 whitespace-pre-line break-words text-[16px] leading-relaxed text-spark-ink">{r.body}</p>
              <div className="mt-3.5 flex flex-wrap items-center gap-3 border-t border-spark-rule pt-3">
                {!r.mayShow ? <p className="text-[14.5px] text-spark-ink-muted">Private: they didn&apos;t agree to have it shown.</p> : (
                  <>
                    <button type="button" onClick={() => onShow(r)} className={r.onSite ? `${TEXT_BTN} -ml-3` : DARK_BTN}>{r.onSite ? "Take off the website" : "Show on website"}</button>
                    {r.onSite && <span className="rounded-full bg-[#e5efe3] px-2.5 py-0.5 text-[13px] font-bold text-[#2c5b2a]">On the website</span>}
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      <section>
        <h2 className={HEAD}>How it looks on the website</h2>
        <div className="rounded-2xl bg-[#151517] px-4 py-7 text-center text-white sm:px-6">
          <p className={cn("font-display text-[26px] font-bold", site.length ? "mb-5" : "mb-2")}>What agents say</p>
          {site.length ? <ReviewCards reviews={site.slice(0, 9)} /> : <p className="text-[15.5px] text-white/75">No reviews picked yet, so this part stays off the website.</p>}
        </div>
      </section>
    </div>
  );
}

/** Leave a review, or read and pick them as the owner (2026-12-19, the owner's approved mockup). */
export function ReviewsHome() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [changing, setChanging] = useState(false);

  const load = useCallback(async () => {
    const d = await fetch("/api/community/reviews").then((r) => (r.ok ? (r.json() as Promise<Data>) : null)).catch(() => null);
    setFailed(!d);
    if (d) setData(d);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function show(r: OwnerReview) {
    const res = await send("/api/community/reviews", "PATCH", { id: r.id, show: !r.onSite });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(r.onSite ? "Taken off the website." : "It's on the website.");
    void load();
  }

  const mine = data?.mine ?? null;
  return (
    <div className="w-full pb-10">
      <CommunityHeader tab="reviews" />
      <div className="mx-auto w-full max-w-[820px]">
        {!data && !failed && <div aria-label="Loading" className="h-64 animate-pulse rounded-2xl border border-spark-rule bg-white" />}
        {!data && failed && (
          <p className="rounded-2xl border border-spark-rule bg-white p-8 text-center text-[15.5px] text-spark-ink-muted">
            Reviews didn&apos;t load.{" "}
            <button type="button" onClick={() => void load()} className="font-semibold text-[#A3660F] underline">Try again</button>
          </p>
        )}
        {data && (data.all ? <OwnerList all={data.all} onShow={(r) => void show(r)} />
          : mine && !changing ? <Mine review={mine} onChange={() => setChanging(true)} onDeleted={() => { setData({ ...data, mine: null }); toast.success("Your review is deleted."); }} />
          : <ReviewForm start={mine} onCancel={mine ? () => setChanging(false) : undefined} onSaved={(r) => { setData({ ...data, mine: r }); setChanging(false); }} />)}
      </div>
    </div>
  );
}
