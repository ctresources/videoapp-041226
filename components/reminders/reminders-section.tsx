"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Camera, Check, Loader2, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Row, Switch, tile } from "@/components/halo/halo-sites-card";
import { TIMES } from "@/components/halo/holiday-reels";
import {
  REMINDER_STATUSES, kindLabel, reelWords,
  type ReminderKind, type ReminderMode, type ReminderSettings,
} from "@/lib/reminders/settings";

/**
 * Birthdays & home anniversaries on AutoSparks (2026-12-02, the owner's
 * approved mockup, docs/mockups/boldtrail-reminders.html): who, which video
 * each card starts with, when and how it's sent; then a card for each one in
 * the next week, from BoldTrail. Same video or Personal video on any card.
 */

type Video = { id: string; ready: boolean; failed: boolean; url: string | null };
interface Card {
  id: string; kind: ReminderKind; name: string; email: string | null; years: number | null; event_date: string; slot_at: string;
  mode: ReminderMode; subject: string; note: string; also_text: boolean; status: string; video_id: string | null;
  sent_at: string | null; error: string | null; video: Video | null;
}
interface Data {
  settings: ReminderSettings; connected: boolean; syncing?: boolean;
  found?: { birthdays: number; closings: number };
  missing?: { contactId: string; name: string; date: string | null }[];
  cards?: Card[];
  recorded?: { id: string; title: string; at: string }[];
}

async function post(body: unknown) {
  const res = await fetch("/api/reminders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, out: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
const firstOf = (name: string) => name.replace(/\s*(&|and)\s*.*/i, "").trim().split(/\s+/)[0] ?? "";
const fill = (s: string, first: string) => s.replace(/\{\s*first\s*name\s*\}/gi, first).replace(/\b(Hi|Hello|Dear)\s+,/g, "$1,");
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Thumb({ c }: { c: Card }) {
  const [url, setUrl] = useState<string | null>(null);
  const kind = c.kind === "home" ? "home" : "birthday";
  const personal = c.mode === "personal";
  const words = reelWords(kind, personal ? firstOf(c.name) : "", personal ? c.years : null).words;
  const sig = JSON.stringify([words, kind]);
  useEffect(() => {
    let gone = false, made: string | null = null;
    fetch("/api/templates", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "preview", design: "celebration", shape: "vertical", fields: { ...words, occ: kind, hol: "" } }),
    }).then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b && !gone) { made = URL.createObjectURL(b); setUrl(made); } }).catch(() => {});
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  if (c.mode === "email") return null;
  return (
    <div className="h-[171px] w-[96px] shrink-0 overflow-hidden rounded-xl bg-gradient-to-b from-[#4c2d6b] to-[#1e102e]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Loader2 size={16} className="animate-spin text-white/70" /></div>}
    </div>
  );
}

function NoteEditor({ c, onDone }: { c: Card; onDone: () => void }) {
  const [subject, setSubject] = useState(c.subject);
  const [note, setNote] = useState(c.note);
  const [saving, setSaving] = useState(false);
  const box = "w-full rounded-lg border border-spark-rule bg-white px-2.5 py-1.5 text-[14px] text-spark-ink outline-none focus:border-spark-amber";
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-xl border border-spark-rule bg-[#faf9f5] p-3">
      <label className="text-xs font-semibold text-spark-ink-soft">Subject</label>
      <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} className={box} />
      <label className="text-xs font-semibold text-spark-ink-soft">Note</label>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={3000} className={box} />
      <p className="text-[12px] text-spark-ink-faint">{"{first name}"} becomes their first name.</p>
      <div className="flex gap-2">
        <Button size="sm" loading={saving} onClick={async () => {
          setSaving(true);
          const r = await post({ action: "note", id: c.id, subject, note });
          setSaving(false);
          if (!r.ok) { toast.error(String(r.out.error ?? "Couldn't save that.")); return; }
          onDone();
        }}>Save</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

function ReminderCard({ c, recorded, reload, onOutOfVideos }: { c: Card; recorded: Data["recorded"]; reload: () => void; onOutOfVideos: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const first = firstOf(c.name);
  const open = c.status === "open" || c.status === "failed";
  const v = c.video && !c.video.failed ? c.video : null;
  const same = c.mode === "same";
  const chip = (on: boolean) => `rounded-xl border px-3 py-1 text-[13.5px] font-semibold ${on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft hover:border-spark-amber"}`;

  async function act(action: string, extra: Record<string, unknown> = {}, label = action) {
    setBusy(label);
    const r = await post({ action, id: c.id, ...extra });
    setBusy(null);
    if (!r.ok) {
      if (r.out.code === "out_of_videos") onOutOfVideos();
      else toast.error(String(r.out.error ?? "Couldn't do that. Try again."));
      return false;
    }
    reload();
    return true;
  }
  const what = c.kind === "home" ? "home anniversary" : "birthday";
  const make = (remake: boolean) => {
    const ask = same
      ? `${remake ? "Make the shared" : "Make one"} ${what} video for everyone? It uses 1 short video.${remake ? " Every card using it gets the new one." : ""}`
      : `Make a personal video for ${first || c.name}? It uses 1 short video.`;
    if (window.confirm(ask)) void act("make", { remake }, remake ? "remake" : "make");
  };
  const recordHref = `/templates?design=celebration&occ=${c.kind === "home" ? "home" : "birthday"}&first=${encodeURIComponent(first)}${c.years ? `&years=${c.years}` : ""}&camera=1`;

  return (
    <div className="rounded-2xl border border-spark-rule bg-white p-4">
      <div className="flex gap-3.5">
        <Thumb c={c} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-spark-ink-muted">
            <span className="text-[15px] font-bold text-spark-ink">{when(c.slot_at)}</span>
            <span className="rounded-full border border-[#f1d9b0] bg-spark-amber-tint px-2 py-0.5 font-semibold text-[#A3660F]">{kindLabel(c.kind, c.years)}</span>
          </div>
          <p className="mt-1.5 text-base font-semibold leading-snug text-spark-ink">{c.name}</p>
          <div className="mt-2 rounded-xl border border-spark-rule bg-[#faf9f5] px-3 py-2 text-[13.5px] text-spark-ink-soft">
            <b className="text-spark-ink">{fill(c.subject, first)}</b>
            <p className="mt-0.5 line-clamp-3 whitespace-pre-line">{fill(c.note, first)}</p>
          </div>
          {open && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(["same", "personal", "email"] as ReminderMode[]).map((m) => (
                <button key={m} type="button" className={chip(c.mode === m)} disabled={!!busy}
                  onClick={() => { if (c.mode !== m) void act("mode", { mode: m }); }}>
                  {m === "same" ? "Same video" : m === "personal" ? "Personal video" : "Email only"}
                </button>
              ))}
            </div>
          )}
          {c.error && c.status === "failed" && <p className="mt-1.5 text-[13px] text-red-600">{c.error}</p>}
        </div>
      </div>

      {editing && open && <NoteEditor c={c} onDone={() => { setEditing(false); reload(); }} />}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {open && (
          <>
            {c.mode !== "email" && !v && <Button size="sm" loading={busy === "make"} onClick={() => make(false)}>Make video</Button>}
            {c.mode !== "email" && v && !v.ready && (
              <span className="flex items-center gap-1.5 text-xs font-medium text-spark-ink-muted"><Loader2 size={13} className="animate-spin" /> Making your video…</span>
            )}
            {v?.ready && v.url && (
              <a href={v.url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="gap-1.5"><Play size={13} /> Watch</Button></a>
            )}
            {(c.mode === "email" || v?.ready) && (
              <Button size="sm" loading={busy === "approve"} onClick={() => void act("approve")}>Approve to send</Button>
            )}
            {v?.ready && !c.video_id && (
              <Button size="sm" variant="outline" className="gap-1.5" loading={busy === "remake"} onClick={() => make(true)}><RefreshCw size={13} /> Make it again</Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>Edit the note</Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => router.push(recordHref)}><Camera size={13} /> Record it myself</Button>
            {!!recorded?.length && !c.video_id && (
              <select defaultValue="" aria-label="Use my recording"
                onChange={(e) => { if (e.target.value) void act("useRecording", { videoId: e.target.value }); }}
                className="rounded-lg border border-spark-rule bg-white px-2 py-1.5 text-[13px] font-semibold text-spark-ink outline-none focus:border-spark-amber">
                <option value="">Use my recording…</option>
                {recorded.map((r) => <option key={r.id} value={r.id}>{r.title} · {new Date(r.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</option>)}
              </select>
            )}
            <Button size="sm" variant="ghost" onClick={() => void act("skip")}>Skip</Button>
            <p className={`w-full rounded-xl px-3.5 py-2.5 text-[13px] ${c.mode === "email" || v?.ready ? "border border-amber-200 bg-amber-50 text-amber-900" : "text-spark-ink-muted"}`}>
              {c.mode === "email" || v?.ready
                ? <><strong>Approve to send</strong> and it emails {first || "them"} by itself {when(c.slot_at)}{c.also_text ? ", with a short text" : ""}.</>
                : "Make video makes it for you to watch. Nothing is sent until you approve it."}
            </p>
          </>
        )}
        {c.status === "approved" && (
          <>
            <span className="flex items-center gap-1 rounded-lg bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700"><Check size={13} /> Approved · sends {when(c.slot_at)}</span>
            {v?.url && <a href={v.url} target="_blank" rel="noreferrer"><Button size="sm" variant="outline" className="gap-1.5"><Play size={13} /> Watch</Button></a>}
            <Button size="sm" variant="ghost" loading={busy === "unapprove"} onClick={() => void act("unapprove")}>Undo</Button>
          </>
        )}
        {c.status === "sent" && (
          <span className="flex items-center gap-1 rounded-lg bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-700"><Check size={13} /> Sent {c.sent_at ? when(c.sent_at) : ""}</span>
        )}
      </div>
    </div>
  );
}

export function RemindersSection({ onOutOfVideos }: { onOutOfVideos: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch("/api/reminders").catch(() => null);
    if (r?.ok) setData(await r.json());
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Watch BoldTrail being read and videos being made.
  useEffect(() => {
    if (!data?.syncing && !data?.cards?.some((c) => c.video && !c.video.ready && !c.video.failed)) return;
    const t = setInterval(() => void load(), 15000);
    return () => clearInterval(t);
  }, [data, load]);
  if (!data) return null;

  const s = data.settings;
  async function save(patch: Partial<ReminderSettings>) {
    const next = { ...s, ...patch };
    setData((d) => (d ? { ...d, settings: next } : d));
    const r = await post({ action: "settings", settings: next });
    if (!r.ok) toast.error(String(r.out.error ?? "Couldn't save that."));
    void load();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-2xl border border-spark-rule bg-white p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <b className="text-[17px] text-spark-ink">Birthdays &amp; home anniversaries</b>
          {data.connected && <Switch on={s.on} onClick={() => void save({ on: !s.on })} label={s.on ? "On" : "Off"} />}
        </div>
        {!data.connected ? (
          <p className="text-[14px] text-spark-ink-muted">
            <Link href="/settings/crm" className="font-semibold text-[#A3660F]">Connect BoldTrail</Link> to get them here.
          </p>
        ) : s.on && (
          <div className="flex flex-col gap-3">
            <Row label="Who">
              {REMINDER_STATUSES.map((st) => (
                <button key={st.id} type="button" className={tile(s.statuses.includes(st.id))}
                  onClick={() => void save({ statuses: s.statuses.includes(st.id) ? s.statuses.filter((x) => x !== st.id) : [...s.statuses, st.id] })}>
                  {s.statuses.includes(st.id) ? "✓ " : ""}{st.label}
                </button>
              ))}
            </Row>
            <Row label="Video">
              {(["same", "personal", "email"] as ReminderMode[]).map((m) => (
                <button key={m} type="button" className={tile(s.mode === m)} onClick={() => void save({ mode: m })}>
                  {m === "same" ? "Same video" : m === "personal" ? "Personal video" : "Email only"}
                </button>
              ))}
              <span className="text-[13px] text-spark-ink-muted">· change it on any card</span>
            </Row>
            <Row label="Send at">
              <select value={s.time} onChange={(e) => void save({ time: e.target.value })} aria-label="Send at"
                className="rounded-lg border border-spark-rule bg-white px-2 py-1 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber">
                {TIMES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
              </select>
              <button type="button" className={tile(true)} disabled>✓ Email</button>
              <button type="button" className={tile(s.text)} onClick={() => void save({ text: !s.text })}>{s.text ? "✓ " : ""}Text</button>
            </Row>
            <Row label="From BoldTrail">
              {data.syncing
                ? <span className="flex items-center gap-1.5 text-[13.5px] text-spark-ink-muted"><Loader2 size={13} className="animate-spin" /> Reading your contacts…</span>
                : <span className="text-[13.5px] text-spark-ink-muted"><b className="text-spark-ink">{data.found?.birthdays ?? 0}</b> birthdays · <b className="text-spark-ink">{data.found?.closings ?? 0}</b> closing dates</span>}
              {!!data.missing?.length && (
                <button type="button" onClick={() => setAdding((a) => !a)} className="text-[13.5px] font-semibold text-[#A3660F]">
                  {adding ? "Close" : "Add closing dates"}
                </button>
              )}
            </Row>
            {adding && (
              <div className="flex flex-col gap-1.5 rounded-xl border border-spark-rule bg-[#faf9f5] p-3">
                {data.missing!.map((m) => (
                  <label key={m.contactId} className="flex flex-wrap items-center gap-2 text-[14px] text-spark-ink">
                    <span className="min-w-[200px] truncate">{m.name || "Closed client"}</span>
                    <input type="date" defaultValue={m.date ?? ""} max={new Date().toISOString().slice(0, 10)}
                      onChange={async (e) => {
                        const r = await post({ action: "closingDate", contactId: m.contactId, date: e.target.value || null });
                        if (!r.ok) toast.error(String(r.out.error ?? "Couldn't save that."));
                        else void load();
                      }}
                      className="rounded-lg border border-spark-rule bg-white px-2 py-1 text-[13.5px]" />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {data.connected && s.on && (data.cards ?? []).filter((c) => c.status !== "skipped").map((c) => (
        <ReminderCard key={c.id} c={c} recorded={data.recorded} reload={() => void load()} onOutOfVideos={onOutOfVideos} />
      ))}
    </div>
  );
}
