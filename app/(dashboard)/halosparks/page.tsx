"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StepFooter } from "@/components/create/step-footer";
import { useAuth } from "@/providers/supabase-provider";
import { useHalo } from "@/components/halo/use-halo";
import { HaloDrafts, haloSiteDrafts, isHaloDone } from "@/components/halo/halo-drafts";
import { HaloLeadsSection } from "@/components/halo/halo-leads-section";
import { OutOfVideosModal } from "@/components/out-of-videos-modal";

/**
 * HaloSparks (2026-12-07, the owner's approved mockup): the videos made from
 * the agent's Halo posts, and their Halo leads, on a page of their own. These
 * were near the bottom of AutoSparks. The cards are the same ones
 * (components/halo/halo-drafts.tsx), split into To do and Posted.
 */
type Tab = "todo" | "posted" | "leads";

export default function HaloSparksPage() {
  const { user } = useAuth();
  const router = useRouter();
  const halo = useHalo(user?.id);
  const [tab, setTab] = useState<Tab>("todo");
  const [allowance, setAllowance] = useState<{ unlimited: boolean; short: number; tier: string } | null>(null);
  const [outOfVideos, setOutOfVideos] = useState(false);
  const loadAllowance = useCallback(() => {
    fetch("/api/profile/allowance")
      .then((r) => (r.ok ? r.json() : null))
      .then((a) => { if (a) setAllowance(a); })
      .catch(() => {});
  }, []);

  // A video was approved, so one was used: show the new count (as on AutoSparks).
  const approved = halo.drafts.filter((d) => d.status !== "draft" && d.status !== "writing").length;
  useEffect(() => { loadAllowance(); }, [approved, loadAllowance]);

  const drafts = haloSiteDrafts(halo);
  // The drafts past the videos left this month: "Needs 1 more video".
  const needsVideo = new Set<string>();
  if (allowance && !allowance.unlimited) {
    drafts
      .filter((d) => d.status === "draft" && !d.madeVideo)
      .sort((a, b) => Date.parse(a.slot_at) - Date.parse(b.slot_at))
      .slice(Math.max(0, allowance.short))
      .forEach((d) => needsVideo.add(d.id));
  }

  const posted = drafts.filter(isHaloDone).length;
  const todo = drafts.length - posted;
  const tabs: { id: Tab; label: string }[] = [
    { id: "todo", label: `To do · ${todo}` },
    { id: "posted", label: `Posted · ${posted}` },
    { id: "leads", label: "Halo leads" },
  ];

  return (
    <div className="flex w-full flex-col gap-4 pb-28">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-[28px] font-bold leading-tight text-[#A3660F]">HaloSparks</h1>
        <Link href="/settings/crm#halo" className="text-[13px] font-semibold text-[#A3660F] hover:underline">
          Halo settings →
        </Link>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-full border px-3.5 py-1.5 text-[15px] font-semibold transition-colors ${
              tab === t.id ? "border-spark-ink bg-spark-ink text-white" : "border-spark-rule bg-white text-spark-ink-muted hover:border-spark-amber"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!halo.loaded ? (
        <div className="flex justify-center py-10"><Loader2 className="animate-spin text-spark-amber" /></div>
      ) : tab === "leads" ? (
        <HaloLeadsSection emptyText="No Halo leads yet." />
      ) : !halo.sites.length ? (
        <div className="rounded-2xl border border-dashed border-spark-rule bg-white/60 px-5 py-10 text-center">
          <p className="text-sm font-medium text-spark-ink">Add your Halo website to get started.</p>
          <Link href="/settings/crm#halo"><Button className="mt-4">Halo settings</Button></Link>
        </div>
      ) : (
        <HaloDrafts halo={halo} needsVideo={needsVideo} onOutOfVideos={() => setOutOfVideos(true)} view={tab} />
      )}

      {outOfVideos && (
        <OutOfVideosModal kind="short" tier={allowance?.tier ?? "free"} onClose={() => setOutOfVideos(false)} />
      )}

      <StepFooter onBack={() => (window.history.length > 1 ? router.back() : router.push("/create"))}>
        <Button size="lg" onClick={() => router.push("/create")} className="gap-2">
          Done <ArrowRight size={17} />
        </Button>
      </StepFooter>
    </div>
  );
}
