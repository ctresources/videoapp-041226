"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Camera, Loader2, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VideoStatusLine } from "@/components/ui/video-status-line";
import type { Halo, HaloDraft } from "@/components/halo/use-halo";
import { LookPicker, PLATFORM_LABELS, PLATFORM_ORDER, PlatformPicker, Row, Switch, tile } from "@/components/halo/halo-sites-card";
import { DeletePost, WhenInput, cardStatus, postsAt, when } from "@/components/halo/halo-drafts";
import { holidayById, upcomingHolidays } from "@/lib/templates/celebrations";
import { DEFAULT_HOLIDAY_SETTINGS, type HolidaySettings } from "@/lib/holiday-reels/settings";

/**
 * Holiday reels on AutoSparks (2026-12-02, the owner's approved mockup,
 * docs/mockups/autosparks-holiday-drafts.html): the holidays to draft, when
 * and where they post, the outfit and shape; then a card for each holiday
 * coming up, drafted about ten days ahead. Make video → Watch → Approve to
 * post, as on every AutoSparks card. Record it myself opens Celebrations.
 */

/** How many holiday chips show before All holidays. */
const FIRST = 9;
export const TIMES = Array.from({ length: 31 }, (_, i) => {
  const m = 6 * 60 + i * 30;
  const v = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const label = new Date(2026, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return { v, label };
});

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, out: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

function Settings({ halo, s, save }: { halo: Halo; s: HolidaySettings; save: (patch: Partial<HolidaySettings>) => void }) {
  const [all, setAll] = useState(false);
  const [upcoming] = useState(() => upcomingHolidays(new Date()));
  const shown = all ? upcoming : upcoming.filter((u, i) => i < FIRST || s.holidays.includes(u.holiday.id));
  const toggle = (id: string) => save({ holidays: s.holidays.includes(id) ? s.holidays.filter((x) => x !== id) : [...s.holidays, id] });
  return (
    <div className="rounded-2xl border border-spark-rule bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <b className="text-[17px] text-spark-ink">Holiday reels</b>
        <Switch on={s.on} onClick={() => save({ on: !s.on })} label={s.on ? "On" : "Off"} />
      </div>
      {s.on && (
        <div className="flex flex-col gap-3">
          <Row label="Holidays">
            {shown.map((u) => (
              <button key={u.holiday.id} type="button" className={tile(s.holidays.includes(u.holiday.id))} aria-pressed={s.holidays.includes(u.holiday.id)}
                onClick={() => toggle(u.holiday.id)}>
                {s.holidays.includes(u.holiday.id) ? "✓ " : ""}{u.holiday.name}{u.when && <span className="ml-1 font-medium text-spark-ink-muted">{u.when}</span>}
              </button>
            ))}
            <button type="button" onClick={() => setAll((a) => !a)} className="text-[13px] font-semibold text-[#A3660F]">
              {all ? "Fewer" : "All holidays"}
            </button>
          </Row>
          <Row label="Post at">
            <select value={s.time} onChange={(e) => save({ time: e.target.value })} aria-label="Post at"
              className="rounded-lg border border-spark-rule bg-white px-2 py-1 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber">
              {TIMES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
            </select>
          </Row>
          <Row label="Post to">
            <PlatformPicker connected={halo.connected} value={s.platforms} onChange={(v) => save({ platforms: v })} />
          </Row>
          <Row label="Outfit">
            <LookPicker looks={halo.looks} twinLookId={halo.twinLookId} twinLookIds={halo.twinLookIds}
              fitShape={s.shape === "vertical" ? "portrait" : "landscape"} value={s.lookId} onChange={(id) => save({ lookId: id })} />
          </Row>
          <Row label="Shape">
            <button type="button" className={tile(s.shape === "vertical")} onClick={() => save({ shape: "vertical" })}>Vertical 9:16</button>
            <button type="button" className={tile(s.shape === "horizontal")} onClick={() => save({ shape: "horizontal" })}>Horizontal 16:9</button>
          </Row>
        </div>
      )}
    </div>
  );
}

/** The reel's picture with its words, as Celebrations previews it. */
function Thumb({ d, head }: { d: HaloDraft; head: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const h = d.setup.holiday;
  const vertical = d.setup.size !== "horizontal";
  const sig = JSON.stringify([h?.fields, d.setup.size, head]);
  useEffect(() => {
    if (!h) return;
    let gone = false, made: string | null = null;
    fetch("/api/templates", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", design: "celebration", shape: vertical ? "vertical" : "horizontal", fields: h.fields, head }),
    }).then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (!b || gone) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    }).catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return (
    <div className={`${vertical ? "h-[171px] w-[96px]" : "h-[62px] w-[110px]"} shrink-0 overflow-hidden rounded-xl bg-gradient-to-b from-[#12372a] to-[#0b1f1a]`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Loader2 size={16} className="animate-spin text-white/70" /></div>}
    </div>
  );
}

function Words({ d, onDone }: { d: HaloDraft; onDone: () => void }) {
  const h = d.setup.holiday!;
  const [title, setTitle] = useState(h.fields.title ?? "");
  const [line2, setLine2] = useState(h.fields.line2 ?? "");
  const [script, setScript] = useState(h.script);
  const [saving, setSaving] = useState(false);
  const box = "w-full rounded-lg border border-spark-rule bg-white px-2.5 py-1.5 text-[14px] text-spark-ink outline-none focus:border-spark-amber";
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-xl border border-spark-rule bg-[#faf9f5] p-3">
      <label className="text-xs font-semibold text-spark-ink-soft">Headline</label>
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={box} />
      <label className="text-xs font-semibold text-spark-ink-soft">Line 2</label>
      <input value={line2} onChange={(e) => setLine2(e.target.value)} maxLength={100} className={box} />
      <label className="text-xs font-semibold text-spark-ink-soft">What you&apos;ll say</label>
      <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={4} maxLength={600} className={box} />
      <div className="flex gap-2">
        <Button size="sm" loading={saving} onClick={async () => {
          setSaving(true);
          const r = await post("/api/holiday-reels", { action: "words", draftId: d.id, title, line2, script });
          setSaving(false);
          if (!r.ok) { toast.error(String(r.out.error ?? "Couldn't save that. Try again.")); return; }
          toast.success(d.madeVideo ? "Saved. Make it again to use the new words." : "Saved.");
          onDone();
        }}>Save</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

function HolidayCard({ d, halo, needsVideo, onOutOfVideos }: { d: HaloDraft; halo: Halo; needsVideo: boolean; onOutOfVideos: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const h = d.setup.holiday;
  if (!h) return null;
  const title = h.fields.title || holidayById(h.id)?.title || d.topic;
  const look = halo.looks.find((l) => l.id === (d.setup.lookId ?? halo.twinLookId)) ?? null;
  const plats = PLATFORM_ORDER.filter((p) => (d.setup.platforms ?? []).includes(p)).map((p) => PLATFORM_LABELS[p]);
  const done = d.status === "scheduled" || d.status === "posted";
  const chip = "rounded-lg border border-spark-rule bg-[#faf9f5] px-2 py-0.5 text-[12.5px] text-spark-ink-soft";

  async function run(kind: "make" | "remake" | "approve") {
    if (kind !== "approve" && needsVideo) { onOutOfVideos(); return; }
    if (kind !== "approve" && !window.confirm(kind === "make" ? "Make this video? It uses 1 short video." : "Make it again? It uses 1 more short video. The old one stays in My Sparks.")) return;
    if (kind === "approve" && !window.confirm(`This posts ${postsAt(d)}${plats.length ? ` to ${plats.join(", ")}` : ""}. Is that right?`)) return;
    setBusy(kind);
    const err = kind === "make" ? await halo.make(d) : kind === "remake" ? await halo.remake(d) : await halo.approve(d);
    setBusy(null);
    if (!err) return;
    if (err.code === "out_of_videos") onOutOfVideos();
    else if (err.code === "twin_consent_required") toast.error("Your Digital Twin needs your one-time approval in Settings first. Nothing was charged.", { duration: 10000 });
    else if (err.code === "no_headshot") toast.error("Add your headshot in Settings first. Nothing was charged.", { duration: 10000 });
    else toast.error(String(err.error ?? "Couldn't do that. Try again."));
  }

  return (
    <div className="rounded-2xl border border-spark-rule bg-white p-4">
      <div className="flex gap-3.5">
        <Thumb d={d} head={look?.preview_image_url ?? null} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-spark-ink-muted">
            <span className="text-[15px] font-bold text-spark-ink">{when(d.slot_at)}</span>
            <span className="rounded-full border border-[#f1d9b0] bg-spark-amber-tint px-2 py-0.5 font-semibold text-[#A3660F]">Holiday</span>
            {needsVideo && !d.madeVideo && d.status === "draft" && <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-700">Needs 1 more video</span>}
          </div>
          <p className="mt-1.5 text-base font-semibold leading-snug text-spark-ink">{title}</p>
          {!done && <p className="mt-0.5 line-clamp-2 text-sm text-spark-ink-muted">&ldquo;{h.script}&rdquo;</p>}
          {!done && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className={chip}>{d.setup.size === "horizontal" ? "Horizontal" : "Vertical"}</span>
              {look && <span className={chip}>{look.name}</span>}
              {plats.length > 0 && <span className={chip}>{plats.join(" · ")}</span>}
            </div>
          )}
          <div className="mt-2.5"><VideoStatusLine status={cardStatus(d)} compact /></div>
          {d.post_error && <p className="mt-1.5 text-[13px] text-red-600">{d.post_error}</p>}
        </div>
      </div>

      {editing && d.status === "draft" && <Words d={d} onDone={() => { setEditing(false); void halo.reloadDrafts(); }} />}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {d.status === "draft" && !d.madeVideo && (
          <>
            <Button size="sm" loading={busy === "make"} onClick={() => void run("make")}>Make video</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>Edit the words</Button>
            <Button size="sm" variant="outline" className="gap-1.5"
              onClick={() => router.push(`/templates?design=celebration&holiday=${encodeURIComponent(h.id)}&camera=1`)}>
              <Camera size={13} /> Record it myself
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void halo.skip(d)}>Skip</Button>
            <p className="w-full text-[13px] text-spark-ink-muted">Make video makes it for you to watch. Nothing posts until you approve it.</p>
          </>
        )}
        {d.status === "draft" && d.madeVideo && !d.madeVideo.ready && (
          <span className="flex items-center gap-1.5 text-xs font-medium text-spark-ink-muted"><Loader2 size={13} className="animate-spin" /> Making your video…</span>
        )}
        {d.status === "draft" && d.madeVideo?.ready && (
          <>
            {d.madeVideo.url && (
              <a href={d.madeVideo.url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="gap-1.5"><Play size={13} /> Watch</Button></a>
            )}
            <Button size="sm" loading={busy === "approve"} onClick={() => void run("approve")}>Approve to post</Button>
            <Button size="sm" variant="outline" className="gap-1.5" loading={busy === "remake"} onClick={() => void run("remake")}><RefreshCw size={13} /> Make it again</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>Edit the words</Button>
            <Button size="sm" variant="ghost" onClick={() => void halo.skip(d)}>Skip</Button>
            <div className="w-full rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-900">
              Watch it first. <strong>Approve to post</strong> and it posts by itself {postsAt(d)}.
            </div>
            <div className="w-full"><WhenInput d={d} halo={halo} /></div>
          </>
        )}
        {d.status === "approved" && (
          <div className="flex w-full flex-col gap-2.5 rounded-xl border border-spark-rule bg-[#faf9f5] px-3.5 py-3">
            <WhenInput d={d} halo={halo} />
            <div className="flex flex-wrap gap-2">
              {d.videoUrl && <a href={d.videoUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="gap-1.5"><Play size={13} /> Watch</Button></a>}
              <DeletePost d={d} halo={halo} />
            </div>
          </div>
        )}
        {done && (
          <>
            {d.videoUrl && <a href={d.videoUrl} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="gap-1.5"><Play size={13} /> Watch</Button></a>}
            {d.status === "scheduled" && Date.parse(d.slot_at) > Date.now() && <DeletePost d={d} halo={halo} />}
          </>
        )}
      </div>
    </div>
  );
}

export function HolidayReels({ halo, needsVideo, onOutOfVideos }: { halo: Halo; needsVideo: Set<string>; onOutOfVideos: () => void }) {
  const [settings, setSettings] = useState<HolidaySettings | null>(null);
  useEffect(() => {
    fetch("/api/holiday-reels").then((r) => (r.ok ? r.json() : null)).then((b) => {
      if (b?.settings) setSettings(b.settings);
      if (b?.drafted) void halo.reloadDrafts();
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!settings) return null;
  const drafts = halo.drafts.filter((d) => d.source === "holiday");

  async function save(patch: Partial<HolidaySettings>) {
    const before = settings ?? DEFAULT_HOLIDAY_SETTINGS;
    setSettings({ ...before, ...patch });
    const r = await post("/api/holiday-reels", { action: "settings", settings: { ...before, ...patch } });
    if (!r.ok) { setSettings(before); toast.error(String(r.out.error ?? "Couldn't save that. Try again.")); return; }
    setSettings(r.out.settings as HolidaySettings);
    void halo.reloadDrafts();
  }

  return (
    <div className="flex flex-col gap-3">
      <Settings halo={halo} s={settings} save={(p) => void save(p)} />
      {drafts.map((d) => <HolidayCard key={d.id} d={d} halo={halo} needsVideo={needsVideo.has(d.id)} onOutOfVideos={onOutOfVideos} />)}
    </div>
  );
}
