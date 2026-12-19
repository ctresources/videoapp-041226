"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarPlus, Play } from "lucide-react";
import toast from "react-hot-toast";
import { CommunityHeader } from "@/components/community/community-header";
import { CARD, DARK_BTN, FIELD, GOLD_BTN, HEAD, TEXT_BTN, send } from "@/components/community/styles";
import { localStamp, recurrenceRule, type Repeats, type Series } from "@/lib/community/schedule";
import type { LiveTraining, Recording, TrainingToRecord } from "@/lib/community/types";
import { browserTimeZone, dayKey, zonedParts } from "@/lib/utils/time-zone";

interface Data { me: { isOwner: boolean }; live: LiveTraining[]; recordings: Recording[]; toRecord?: TrainingToRecord[] }

const WEEKS = ["first", "second", "third", "fourth", "last"];
const weekday = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long" });

/** "Every Tuesday, 12:00 PM EST", in the reader's own time. */
function whenLine(t: LiveTraining): string {
  const at = new Date(t.next);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  if (t.repeats === "weekly") return `Every ${weekday(at)}, ${time}`;
  if (t.repeats === "monthly") {
    const week = Math.ceil(Number(dayKey(new Date(t.startsAt), t.timeZone).slice(8)) / 7);
    return `The ${WEEKS[week - 1]} ${at.toLocaleDateString("en-US", { weekday: "long", timeZone: t.timeZone })} of each month, ${time}`;
  }
  return `${weekday(at)}, ${time}`;
}

const platform = (link: string) => {
  const host = new URL(link).hostname;
  return /zoom\.(us|com)$/.test(host) ? "Zoom" : host === "meet.google.com" ? "Google Meet" : "";
};

/** A new Google Calendar event, filled in; a series repeats there too. */
function googleUrl(t: LiveTraining): string {
  const next = new Date(t.next);
  const series: Series = { startsAt: new Date(t.startsAt), minutes: t.minutes, repeats: t.repeats, timeZone: t.timeZone };
  const end = new Date(next.getTime() + t.minutes * 60_000);
  const rule = recurrenceRule(series);
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: `SparkReels: ${t.title}`,
    dates: `${localStamp(next, t.timeZone)}/${localStamp(end, t.timeZone)}`,
    ctz: t.timeZone,
    details: `Join: ${t.link}${t.passcode ? `\nPasscode: ${t.passcode}` : ""}`,
    location: t.link,
    ...(rule && { recur: rule }),
  })}`;
}

function AddToCalendar({ t }: { t: LiveTraining }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const item = "block rounded-lg px-3 py-2 text-[15px] text-spark-ink-soft hover:bg-spark-amber-tint";
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`${TEXT_BTN} flex items-center gap-1.5`}>
        <CalendarPlus size={17} /> Add to calendar
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-[200px] rounded-xl border border-spark-rule bg-white p-1.5 shadow-lg sm:left-auto sm:right-0">
          <a href={googleUrl(t)} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)} className={item}>Google Calendar</a>
          <a href={`/api/community/trainings/${t.id}/calendar`} onClick={() => setOpen(false)} className={item}>Apple or Outlook</a>
        </div>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The owner's form: a new training, or one being changed. */
function TrainingForm({ editing, onDone, onCancel }: { editing: LiveTraining | null; onDone: () => void; onCancel: () => void }) {
  const p = editing && zonedParts(new Date(editing.next), editing.timeZone);
  const [title, setTitle] = useState(editing?.title ?? "");
  const [date, setDate] = useState(editing ? dayKey(new Date(editing.next), editing.timeZone) : "");
  const [time, setTime] = useState(p ? `${pad(p.hour)}:${pad(p.minute)}` : "");
  const [minutes, setMinutes] = useState(editing?.minutes ?? 60);
  const [repeats, setRepeats] = useState<Repeats>(editing?.repeats ?? "once");
  const [link, setLink] = useState(editing ? `${editing.link}${editing.passcode ? ` Passcode: ${editing.passcode}` : ""}` : "");
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const r = await send("/api/community/trainings", "POST", {
      ...(editing && { id: editing.id }), title, date, time, minutes, repeats, link,
      timeZone: editing?.timeZone ?? browserTimeZone(),
    });
    setSaving(false);
    if (!r.ok) { toast.error(r.error); return; }
    toast.success(editing ? "Saved." : "Training added.");
    if (!editing) { setTitle(""); setDate(""); setTime(""); setLink(""); setRepeats("once"); setMinutes(60); }
    onDone();
  }

  const label = "text-[15px] font-semibold text-spark-ink";
  const lengths = Array.from(new Set([15, 30, 45, 60, 90, 120, minutes])).sort((a, b) => a - b);
  return (
    <form onSubmit={save} className={CARD}>
      <p className="mb-3 text-[17px] font-bold text-spark-ink">{editing ? "Change this training" : "Add a training"}</p>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="Weekly Q&A" className={FIELD} required />
        </label>
        <label className={label}>Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={FIELD} required />
        </label>
        <label className={label}>Time
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={FIELD} required />
        </label>
        <label className={label}>Length
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={FIELD}>
            {lengths.map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </label>
        <label className={label}>Repeats
          <select value={repeats} onChange={(e) => setRepeats(e.target.value as Repeats)} className={FIELD}>
            <option value="once">Just once</option>
            <option value="weekly">Every week</option>
            <option value="monthly">Every month</option>
          </select>
        </label>
        <label className={`${label} sm:col-span-2`}>Zoom or Google Meet link
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the link, and the passcode if there is one" className={FIELD} required />
        </label>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        {editing && <button type="button" onClick={onCancel} className={TEXT_BTN}>Cancel</button>}
        <button type="submit" disabled={saving} className={GOLD_BTN}>{saving ? "Saving…" : editing ? "Save" : "Add"}</button>
      </div>
    </form>
  );
}

const LINK_HINT = "Paste the Zoom, Google Drive or YouTube link";

/** A finished training waiting for its recording. Only the owner sees it. */
function NeedsRecording({ t, onDone }: { t: TrainingToRecord; onDone: () => void }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(none: boolean) {
    setBusy(true);
    const r = await send("/api/community/trainings/recordings", "POST", { title: t.title, at: t.at, trainingId: t.trainingId, link, none });
    setBusy(false);
    if (!r.ok) { toast.error(r.error); return; }
    if (!none) toast.success("Recording added.");
    onDone();
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(false); }} className="rounded-2xl border border-[#efd9b0] bg-spark-amber-tint p-4 sm:p-5">
      <p className="text-[16px] font-bold text-spark-ink">{t.title}</p>
      <p className="text-[14px] text-spark-ink-muted">{day(t.at)} · Only you see this until you add the recording</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <input value={link} onChange={(e) => setLink(e.target.value)} aria-label="Recording link" placeholder={LINK_HINT} className={`${FIELD} min-w-0 flex-[1_1_260px]`} />
        <div className="ml-auto flex items-center gap-1">
          <button type="button" disabled={busy} onClick={() => void save(true)} className={TEXT_BTN}>No recording</button>
          <button type="submit" disabled={busy || !link.trim()} className={GOLD_BTN}>Add</button>
        </div>
      </div>
    </form>
  );
}

/** A recording of a training that was never listed here. */
function RecordingForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const label = "text-[15px] font-semibold text-spark-ink";
  return (
    <form
      className={CARD}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        // Noon, so the date reads the same in every US time zone.
        const r = await send("/api/community/trainings/recordings", "POST", { title, at: new Date(`${date}T12:00`).toISOString(), link });
        setBusy(false);
        if (!r.ok) { toast.error(r.error); return; }
        toast.success("Recording added.");
        onDone();
      }}
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <label className={label}>Title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} className={FIELD} required /></label>
        <label className={label}>Date it was held<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={FIELD} required /></label>
        <label className={`${label} sm:col-span-2`}>Link<input value={link} onChange={(e) => setLink(e.target.value)} placeholder={LINK_HINT} className={FIELD} required /></label>
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className={TEXT_BTN}>Cancel</button>
        <button type="submit" disabled={busy} className={GOLD_BTN}>{busy ? "Saving…" : "Add recording"}</button>
      </div>
    </form>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Live trainings and recordings in Community & Support (2026-12-19, the owner's approved mockup). */
export function TrainingsHome() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const d = await fetch("/api/community/trainings").then((r) => (r.ok ? (r.json() as Promise<Data>) : null)).catch(() => null);
    setFailed(!d);
    if (d) setData(d);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function remove(url: string, id: string, ask: string) {
    if (!window.confirm(ask)) return;
    const r = await send(url, "DELETE", { id });
    if (!r.ok) { toast.error(r.error); return; }
    void load();
  }

  const owner = !!data?.me.isOwner;
  const none = (text: string) => <p className="rounded-2xl border border-spark-rule bg-white p-7 text-center text-[15.5px] text-spark-ink-muted">{text}</p>;

  return (
    <div className="w-full pb-10">
      <CommunityHeader tab="trainings" />
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-8">
        {!data && !failed && <div aria-label="Loading" className="h-40 animate-pulse rounded-2xl border border-spark-rule bg-white" />}
        {!data && failed && (
          <p className="rounded-2xl border border-spark-rule bg-white p-8 text-center text-[15.5px] text-spark-ink-muted">
            Trainings didn&apos;t load.{" "}
            <button type="button" onClick={() => void load()} className="font-semibold text-[#A3660F] underline">Try again</button>
          </p>
        )}
        {data && (
          <>
            {owner && <TrainingForm editing={null} onDone={() => void load()} onCancel={() => {}} />}
            <section>
              <h2 className={HEAD}>Live</h2>
              <div className="flex flex-col gap-4">
                {data.live.length === 0 && none("No live trainings are planned right now.")}
                {data.live.map((t) => {
                  if (editing === t.id) {
                    return <TrainingForm key={t.id} editing={t} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); void load(); }} />;
                  }
                  const at = new Date(t.next);
                  const on = at.getTime() - 10 * 60_000 <= Date.now();
                  return (
                    <article key={t.id} className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3`}>
                      <div className="w-[62px] shrink-0 overflow-hidden rounded-xl border border-spark-rule text-center">
                        <p className="bg-[#151517] py-0.5 text-[13px] font-bold uppercase text-[#f5be46]">{at.toLocaleDateString("en-US", { month: "short" })}</p>
                        <p className="py-1 text-[24px] font-bold leading-tight text-spark-ink">{at.getDate()}</p>
                      </div>
                      <div className="min-w-0 flex-[1_1_220px]">
                        <p className="text-[16.5px] font-bold leading-snug text-spark-ink">{t.title}</p>
                        <p className="text-[14.5px] text-spark-ink-muted">{[whenLine(t), platform(t.link)].filter(Boolean).join(" · ")}</p>
                        {t.passcode && <p className="text-[14.5px] text-spark-ink-muted">Passcode: <span className="select-all font-semibold text-spark-ink">{t.passcode}</span></p>}
                        {on && <p className="mt-0.5 text-[14.5px] font-bold text-[#2c5b2a]">{at.getTime() <= Date.now() ? "On now" : "Starting soon"}</p>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <AddToCalendar t={t} />
                        <a href={t.link} target="_blank" rel="noopener noreferrer" className={GOLD_BTN}>Join</a>
                      </div>
                      {owner && (
                        <div className="-mb-1 flex w-full justify-end gap-1 border-t border-spark-rule pt-2">
                          <button type="button" onClick={() => setEditing(t.id)} className={TEXT_BTN}>Change</button>
                          <button type="button" onClick={() => void remove("/api/community/trainings", t.id, t.repeats === "once" ? "Remove this training?" : "Remove this training and every one after it? Recordings stay.")} className={`${TEXT_BTN} !text-red-700`}>Remove</button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-[18px] font-bold text-spark-ink">Recordings</h2>
                {owner && !adding && <button type="button" onClick={() => setAdding(true)} className={TEXT_BTN}>+ Add a recording</button>}
              </div>
              <div className="flex flex-col gap-4">
                {owner && (adding || !!data.toRecord?.length) && (
                  <p className="text-[14.5px] text-spark-ink-muted">Using Google Drive? Set its sharing to &ldquo;Anyone with the link&rdquo; first, or members can&apos;t open it.</p>
                )}
                {adding && <RecordingForm onCancel={() => setAdding(false)} onDone={() => { setAdding(false); void load(); }} />}
                {data.toRecord?.map((t) => <NeedsRecording key={`${t.trainingId}${t.at}`} t={t} onDone={() => void load()} />)}
                {data.recordings.length === 0 && none("Recordings will show here after each training.")}
                {data.recordings.map((r) => (
                  <article key={r.id} className={`${CARD} flex flex-wrap items-center gap-x-4 gap-y-3`}>
                    <div className="min-w-0 flex-[1_1_200px]">
                      <p className="text-[16.5px] font-bold leading-snug text-spark-ink">{r.title}</p>
                      <p className="text-[14.5px] text-spark-ink-muted">{day(r.at)}</p>
                      {r.passcode && <p className="text-[14.5px] text-spark-ink-muted">Passcode: <span className="select-all font-semibold text-spark-ink">{r.passcode}</span></p>}
                    </div>
                    {owner && <button type="button" onClick={() => void remove("/api/community/trainings/recordings", r.id, "Take this recording off the page?")} className={`${TEXT_BTN} !text-red-700`}>Remove</button>}
                    <a href={r.link} target="_blank" rel="noopener noreferrer" className={`${DARK_BTN} flex items-center gap-1.5`}><Play size={14} fill="currentColor" /> Watch</a>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
