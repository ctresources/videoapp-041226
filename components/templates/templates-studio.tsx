"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { BackgroundPicker } from "@/components/templates/background-picker";
import { LookPicker } from "@/components/halo/halo-sites-card";
import { SparkleeIdeas, type Idea } from "@/components/templates/sparklee-ideas";
import { TemplateCamera } from "@/components/templates/template-camera";
import { putCameraTake } from "@/lib/utils/camera-upload";
import { CelebrationPicker } from "@/components/templates/celebration-picker";
import { OutfitPicker } from "@/components/templates/outfit-picker";
import { celebrationScript, celebrationWords, upcomingHolidays, type Choice, type Occasion } from "@/lib/templates/celebrations";

/**
 * Video templates (2026-11-02, the owner's approved mockup): pick a design,
 * check the words on screen (filled in from the listing and Settings), add
 * photos, see a live preview, then the script, then make. The words stay
 * editable after it's made (My Sparks → Edit the words).
 */
type DesignId = "just_listed" | "open_house" | "luxury" | "market_update" | "neighborhood" | "agent_intro" | "your_own" | "celebration";
interface Field { key: string; label: string; placeholder?: string }
interface Design { id: DesignId; name: string; blurb: string; photos: "listing" | "place" | "none" | "own" | "occasion"; fields: Field[]; defaults: Record<string, string> }
const GOLD = "#e7b84a";
interface Listing { id: string; address: string; price: string | number; beds: string | number; baths: string | number; sqft: string | number; photos: string[] }
interface Setup { designs: Design[]; listings: Listing[]; videosLeft: number | null; accent: string; faces?: { twin: boolean; avatar: boolean }; paid?: boolean }
interface Found { period: string; source: string; sourceUrl: string }
type LookItem = { id: string; name: string; preview_image_url: string | null; status: string | null; shape?: "landscape" | "portrait" | "square" | null };

const input = "w-full rounded-[10px] border border-spark-rule bg-[#fdfbf7] px-3 py-2 text-[16px] text-spark-ink outline-none focus:border-[#A3660F]";
const chip = (on: boolean) => `rounded-xl border px-3.5 py-2 text-[15px] font-semibold ${on ? "border-spark-amber bg-spark-amber-tint text-[#A3660F]" : "border-spark-rule bg-white text-spark-ink-soft hover:border-spark-amber"}`;
/** 160000, "160000" or "$160000" → "$160,000"; anything else as typed. */
const money = (v: string | number) => {
  const s = String(v ?? "").trim();
  return /^\$?\d{4,}$/.test(s) ? `$${Number(s.replace("$", "")).toLocaleString("en-US")}` : s;
};

export function TemplatesStudio() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [design, setDesign] = useState<DesignId>("just_listed");
  // Horizontal first (2026-11-12): people making YouTube videos missed the
  // picker, got vertical, and spent a second video redoing it.
  const [shape, setShape] = useState<"vertical" | "horizontal">("horizontal");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<string[]>([]);
  const [listingId, setListingId] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [script, setScript] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [face, setFace] = useState<"twin" | "avatar">("twin");
  const [lookingUp, setLookingUp] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [bg, setBg] = useState("");
  const [music, setMusic] = useState(true);
  const [openWithMe, setOpenWithMe] = useState(false);
  // Moving photos (2026-11-16): paid plans, off unless turned on.
  const [moving, setMoving] = useState(false);
  // Agent Introduction: which of their looks is in the big circle (2026-11-03, the owner's ask).
  const [looks, setLooks] = useState<LookItem[] | null>(null);
  const [twinLookId, setTwinLookId] = useState<string | null>(null);
  const [twinIds, setTwinIds] = useState<string[]>([]);
  const [lookId, setLookId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Your Own (2026-11-30): who's on screen, the words color and the circle's corner.
  const [onScreen, setOnScreen] = useState<"avatar" | "camera">("avatar");
  const [wc, setWc] = useState("");
  const [side, setSide] = useState<"left" | "right">("right");
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const clipRef = useRef<HTMLInputElement>(null);
  // Celebrations (2026-12-01, the owner's approved mockup): occasion, holiday and the person.
  const [occ, setOcc] = useState<Occasion>("holiday");
  const [hol, setHol] = useState("");
  const [first, setFirst] = useState("");
  const [years, setYears] = useState("1");
  const [upcoming] = useState(() => upcomingHolidays(new Date()));
  // One of three ready scripts, so agents don't all post the same words.
  const [variant] = useState(() => Math.floor(Math.random() * 3));
  // What was last filled in for them: replaced on a new name, unless they changed it.
  const auto = useRef<Record<string, string>>({});
  const shapePicked = useRef(false);
  const own = design === "your_own";
  const cele = design === "celebration";
  const camera = (own || cele) && onScreen === "camera";

  const d = setup?.designs.find((x) => x.id === design) ?? null;
  const pickedLook = design === "agent_intro" || (cele && onScreen === "avatar") ? looks?.find((l) => l.id === lookId) ?? null : null;

  useEffect(() => {
    if ((design !== "agent_intro" && design !== "celebration") || looks !== null || !setup) return;
    fetch("/api/avatar/looks").then((r) => (r.ok ? r.json() : null)).then((b) => {
      if (!b) { setLooks([]); return; }
      const ids: string[] = Array.isArray(b.twinLookIds) ? b.twinLookIds : [];
      // Twins only when they can be used (paid plan, approved); twins first.
      const ready = ((b.looks ?? []) as LookItem[])
        .filter((l) => !l.status || l.status === "completed" || l.status === "active")
        .filter((l) => setup.faces?.twin || !ids.includes(l.id));
      setLooks([...ready.filter((l) => ids.includes(l.id)), ...ready.filter((l) => !ids.includes(l.id))]);
      setTwinIds(ids);
      const twin = typeof b.twinLookId === "string" ? b.twinLookId : null;
      setTwinLookId(twin);
      // Start on the one the video would use anyway: the twin, else the headshot for this shape.
      const tall = b.formatLooks?.tall as string | null | undefined, wide = b.formatLooks?.wide as string | null | undefined;
      const start = [setup.faces?.twin ? twin : null, shape === "vertical" ? tall : wide, wide, tall].find((x) => x && ready.some((l) => l.id === x));
      setLookId(start ?? ready[0]?.id ?? null);
    }).catch(() => setLooks([]));
  }, [design, looks, setup, shape]);
  // The background color travels with the words (fields.bg), kept across designs;
  // Your Own's words color and circle side too.
  const words: Record<string, string> = cele
    ? { ...fields, wc, side, occ, hol }
    : { ...fields, ...(bg ? { bg } : {}), ...(own ? { wc, side } : {}) };

  useEffect(() => {
    fetch("/api/templates").then((r) => (r.ok ? r.json() : null)).then((s: Setup | null) => {
      if (!s) { toast.error("Couldn't open Quick Reels Templates."); return; }
      setSetup(s);
      setFields(s.designs.find((x) => x.id === "just_listed")?.defaults ?? {});
    }).catch(() => {});
  }, []);

  function pickDesign(id: DesignId, holiday?: string, who?: { occ: Occasion; first: string; years: string }) {
    if (!setup) return;
    setDesign(id);
    setScript(null); setMade(null); setFound(null);
    const next = { ...(setup.designs.find((x) => x.id === id)?.defaults ?? {}) };
    // Keep what was already typed for words both designs share; to or from
    // Celebrations only the name and phones carry over.
    const crossing = id === "celebration" || cele;
    for (const k of Object.keys(next)) if (k !== "headline" && fields[k] && (!crossing || k === "agent" || k === "phones")) next[k] = fields[k];
    // Celebrations start vertical, for social; the rest horizontal, unless picked.
    if (!shapePicked.current) setShape(id === "celebration" ? "vertical" : "horizontal");
    if (id === "celebration") {
      const h = holiday || hol || upcoming[0]?.holiday.id || "happy_holidays";
      setHol(h);
      fillCelebration({ occ: who?.occ ?? occ, hol: h, first: who?.first ?? first, years: who?.years ?? years }, true, next);
    } else setFields(next);
  }

  /**
   * Record it myself on an AutoSparks holiday reel (2026-12-02):
   * ?design=celebration&holiday=<id>&camera=1 opens Celebrations on that
   * holiday with Me on camera picked.
   */
  const opened = useRef(false);
  useEffect(() => {
    if (!setup || opened.current) return;
    opened.current = true;
    const q = new URLSearchParams(window.location.search);
    if (q.get("design") !== "celebration" || !setup.designs.some((x) => x.id === "celebration")) return;
    const h = q.get("holiday") ?? "";
    // Birthday and home anniversary reminders (2026-12-02): &occ=birthday|home&first=…&years=…
    const o = q.get("occ");
    if (o === "birthday" || o === "home") {
      const who = { occ: o as Occasion, first: (q.get("first") ?? "").slice(0, 40), years: String(Math.max(1, Math.min(99, Number(q.get("years")) || 1))) };
      setOcc(who.occ); setFirst(who.first); setYears(who.years);
      pickDesign("celebration", undefined, who);
    } else pickDesign("celebration", upcoming.some((u) => u.holiday.id === h) ? h : undefined);
    if (q.get("camera") === "1") setOnScreen("camera");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup]);

  /** Words and script for a Celebrations choice; force on a new occasion or holiday. */
  function fillCelebration(c: Omit<Choice, "year">, force: boolean, base?: Record<string, string>) {
    const choice: Choice = { ...c, year: upcoming.find((u) => u.holiday.id === c.hol)?.year };
    const w = celebrationWords(choice);
    const sc = celebrationScript(choice, variant);
    const was = auto.current;
    setFields((f) => {
      const next = { ...(base ?? f) };
      for (const k of ["headline", "title", "line2"] as const) if (force || (f[k] ?? "") === (was[k] ?? "")) next[k] = w[k];
      return next;
    });
    setScript((s) => (force || s === null || s === was.script ? sc : s));
    auto.current = { ...w, script: sc };
    setMade(null);
  }

  function pickListing(id: string) {
    setListingId(id);
    const l = setup?.listings.find((x) => x.id === id);
    if (!l) return;
    const price = money(l.price);
    const details = [l.beds && `${l.beds} beds`, l.baths && `${l.baths} baths`, l.sqft && `${Number(l.sqft).toLocaleString("en-US")} sq ft`].filter(Boolean).join(" · ");
    setFields((f) => ({ ...f, address: l.address, price: design === "luxury" && price ? `Offered at ${price}` : price, details }));
    setPhotos(l.photos);
  }

  // The live preview, a moment after the last change.
  useEffect(() => {
    if (!setup) return;
    const t = setTimeout(async () => {
      setPreviewing(true);
      try {
        const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preview", design, shape, fields: words, photo: photos[0] ?? null, head: pickedLook?.preview_image_url ?? null }) });
        if (!r.ok) return;
        const url = URL.createObjectURL(await r.blob());
        setPreview((old) => { if (old) URL.revokeObjectURL(old); return url; });
      } finally { setPreviewing(false); }
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup, design, shape, fields, photos, bg, wc, side, occ, hol, pickedLook?.preview_image_url]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const sb = createClient();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) return;
      const added: string[] = [];
      for (const file of Array.from(files).slice(0, 12 - photos.length)) {
        if (file.size > 12 * 1024 * 1024) { toast.error(`${file.name} is over 12 MB.`); continue; }
        const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
        const p = `${user.id}/templates/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const { error } = await sb.storage.from("assets").upload(p, file, { upsert: false, contentType: file.type || undefined });
        if (error) { toast.error("Couldn't upload a photo."); continue; }
        added.push(sb.storage.from("assets").getPublicUrl(p).data.publicUrl);
      }
      setPhotos((ps) => [...ps, ...added].slice(0, 12));
    } finally { setUploading(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  async function writeScript() {
    setWriting(true); setMade(null);
    try {
      const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "script", design, shape, fields: cele ? words : fields }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(out.error || "Couldn't write the script."); return; }
      setScript(out.script);
    } finally { setWriting(false); }
  }

  async function lookUpNumbers() {
    setLookingUp(true);
    try {
      const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "numbers", design, shape, fields }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(out.error || "Couldn't look up the numbers."); return; }
      const n = out.numbers as Record<string, string>;
      setFields((f) => ({
        ...f, s1: n.s1, s1c: n.s1c, s2: n.s2, s2c: n.s2c, s3: n.s3, s3c: n.s3c,
        // The month the numbers are for, not this month.
        ...(n.period ? { headline: `Market Update · ${n.period.replace(/\s+\d{4}$/, "")}` } : {}),
        // Quoted on the video under the numbers (2026-11-03, the owner's ask).
        source: [n.source, n.period].filter(Boolean).join(" · "),
      }));
      setFound({ period: n.period, source: n.source, sourceUrl: n.sourceUrl });
      setScript(null);
    } finally { setLookingUp(false); }
  }

  async function make() {
    if (!window.confirm("Make this video? It uses 1 short video from your plan.")) return;
    setMaking(true);
    try {
      const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "make", design, shape, fields: words, photos, script, face, music, openWithMe: openWithMe && !cele, moving: moving && !!setup?.paid && d?.photos !== "none" && !cele, ...(pickedLook && { lookId: pickedLook.id }) }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(out.error || "Couldn't make the video."); return; }
      setMade(out.videoId);
      toast.success("Your video is being made.");
    } finally { setMaking(false); }
  }

  /** Sparklee's Use this: her words into the boxes; When and Where only when she gave them. */
  function applyIdea(i: Idea) {
    setFields((f) => ({
      ...f, headline: i.label, title: i.headline, line2: i.line2, points: i.points.join(", "),
      ...(i.when && { when: i.when }), ...(i.where && { where: i.where }),
    }));
    setScript(null); setMade(null);
  }

  /** Me on camera: the take into storage, then the video put together from it. Free. */
  async function makeFromTake(take: Blob) {
    setRecording(false);
    setSending(true);
    try {
      const put = await putCameraTake(take, crypto.randomUUID());
      if (!("path" in put)) throw new Error("Couldn't upload the clip. Try again.");
      const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "make", design, shape, fields: words, photos, script, music, moving: moving && !!setup?.paid && !cele, cameraPath: put.path }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(out.error || "Couldn't make the video."); return; }
      setMade(out.videoId);
      toast.success("Your video is being made.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't upload the clip.");
    } finally { setSending(false); }
  }

  if (!setup || !d) return <div className="flex justify-center py-12"><Loader2 className="animate-spin text-spark-amber" /></div>;
  const brand = setup.accent.toLowerCase() !== GOLD;
  const swatches = [{ k: "gold", c: GOLD, name: "Gold" }, { k: "white", c: "#ffffff", name: "White" }, ...(brand ? [{ k: "brand", c: setup.accent, name: "My brand" }] : [])];
  const swatchOn = (k: string) => wc === k || (!wc && k === (brand ? "brand" : "gold"));
  const needsPhotos = d.photos === "listing" && photos.length === 0;
  const needsNumbers = d.id === "market_update" && !["s1", "s2", "s3"].some((k) => (fields[k] ?? "").trim());
  const needsWhen = d.id === "open_house" && !((fields.date ?? "").trim() && (fields.time ?? "").trim());
  const needsTitle = cele && !(fields.title ?? "").trim();
  const blocked = needsPhotos ? "Add a photo of the home first." : needsNumbers ? "Add at least one number first." : needsWhen ? "Add the date and time first." : needsTitle ? "Add a headline first." : null;

  return (
    <div className="w-full">
      <h1 className="mb-4 text-[26px] font-bold text-spark-ink">Quick Reels Templates</h1>

      {/* The six designs: one row on a wide screen, two rows of three below it. */}
      <div className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
        {setup.designs.map((x) => (
          <button key={x.id} type="button" onClick={() => pickDesign(x.id)}
            className={`rounded-xl border-2 px-3 py-3 text-left ${design === x.id ? "border-spark-amber bg-white shadow-[0_0_0_3px_#fbeacc]" : "border-spark-rule bg-white hover:border-spark-amber"}`}>
            <b className="block text-[16px] text-spark-ink">{x.name}</b>
            <span className="mt-0.5 block text-[13px] leading-snug text-spark-ink-muted">{x.blurb}</span>
          </button>
        ))}
      </div>

      {/* Two columns, even: the words and photos | the preview and script. */}
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <section className="flex h-full flex-col rounded-2xl border border-spark-rule bg-white p-4">
          {d.photos === "listing" && setup.listings.length > 0 && (
            <>
              <label className="mb-1 block text-[14px] font-semibold text-spark-ink-soft">From a saved listing</label>
              <select className={`${input} mb-3`} value={listingId} onChange={(e) => pickListing(e.target.value)}>
                <option value="">Pick a listing (optional)</option>
                {setup.listings.map((l) => <option key={l.id} value={l.id}>{l.address}</option>)}
              </select>
            </>
          )}
          {cele && (
            <>
              <CelebrationPicker occ={occ} hol={hol} first={first} years={years} upcoming={upcoming}
                onOcc={(o) => { setOcc(o); fillCelebration({ occ: o, hol, first, years }, true); }}
                onHol={(h) => { setHol(h); fillCelebration({ occ, hol: h, first, years }, true); }}
                onFirst={(v) => { setFirst(v); fillCelebration({ occ, hol, first: v, years }, false); }}
                onYears={(v) => { setYears(v); fillCelebration({ occ, hol, first, years: v }, false); }} />
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">On screen</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(onScreen === "avatar")} onClick={() => setOnScreen("avatar")}>AI Avatar in Circle</button>
                <button type="button" className={chip(onScreen === "camera")} onClick={() => setOnScreen("camera")}>Me on camera</button>
              </div>
              {onScreen === "avatar" && looks && looks.length > 0 && (
                <>
                  <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Outfit</p>
                  <OutfitPicker looks={looks} twinIds={twinIds} twinLookId={twinLookId} value={lookId} onChange={setLookId}
                    canMake={!!setup.faces?.twin && !!twinLookId} onMade={() => setLooks(null)} />
                </>
              )}
              <div className="mb-4" />
            </>
          )}
          {own && (
            <>
              <SparkleeIdeas onUse={applyIdea} />
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">On screen</p>
              <div className="mb-4 flex flex-wrap gap-2">
                <button type="button" className={chip(onScreen === "avatar")} onClick={() => setOnScreen("avatar")}>AI Avatar in Circle</button>
                <button type="button" className={chip(onScreen === "camera")} onClick={() => setOnScreen("camera")}>Me on camera</button>
              </div>
            </>
          )}
          <p className="mb-1 text-[17px] font-bold text-spark-ink">Words on screen</p>
          <div className="grid gap-x-3 sm:grid-cols-2">
            {d.fields.map((f) => (
              <Fragment key={f.key}>
                {/* AI search sits right above the three numbers (2026-11-03). */}
                {d.id === "market_update" && f.key === "s1" && (
                  <div className="mt-3 sm:col-span-2">
                    {/* Filled, so it stands out (2026-11-03, the owner's ask). */}
                    <button type="button" onClick={() => void lookUpNumbers()} disabled={lookingUp}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#c98a1e] to-[#A3660F] px-4 py-2 text-[15px] font-bold text-white shadow-sm hover:brightness-105 disabled:opacity-70">
                      {lookingUp ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}AI search
                    </button>
                    {found && (
                      <p className="mt-1.5 text-[13px] text-spark-ink-muted">
                        {found.period && <>For {found.period}. </>}Source: {found.sourceUrl
                          ? <a href={found.sourceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#A3660F] underline">{found.source || "open"}</a>
                          : found.source || "not given"}. Check them before you make the video.
                      </p>
                    )}
                  </div>
                )}
                <label className={`block ${(d.id === "market_update" && /^s\d/.test(f.key)) || (d.id === "open_house" && (f.key === "date" || f.key === "time")) || (own && (f.key === "when" || f.key === "where")) || (cele && (f.key === "agent" || f.key === "phones")) ? "" : "sm:col-span-2"}`}>
                  <span className="mb-1 mt-2 block text-[14px] font-semibold text-spark-ink-soft">{f.label}</span>
                  <input className={input} value={fields[f.key] ?? ""} placeholder={f.placeholder} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} />
                </label>
              </Fragment>
            ))}
          </div>

          {cele && (
            <div className="grid gap-x-3 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Photos (optional)</p>
                <div className="flex flex-wrap gap-2">
                  {photos.map((u, i) => (
                    <div key={u + i} className="relative h-16 w-24 overflow-hidden rounded-lg bg-spark-rule">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u} alt="" className="h-full w-full object-cover" />
                      <button type="button" aria-label="Remove photo" onClick={() => setPhotos(photos.filter((_, j) => j !== i))}
                        className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"><X size={12} /></button>
                    </div>
                  ))}
                  {photos.length < 12 && (
                    <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                      className="flex h-16 w-24 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-spark-rule text-[13px] font-semibold text-[#A3660F] hover:border-spark-amber">
                      {uploading ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />} Add
                    </button>
                  )}
                  <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
                </div>
              </div>
              <div>
                <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Words color</p>
                <div className="flex flex-wrap gap-2.5">
                  {swatches.map((s) => (
                    <button key={s.k} type="button" title={s.name} aria-label={s.name} aria-pressed={swatchOn(s.k)} onClick={() => setWc(s.k)}
                      className={`h-8 w-8 rounded-full border-2 border-white ${swatchOn(s.k) ? "shadow-[0_0_0_2px_#e7a33a]" : "shadow-[0_0_0_1px_#ece3d6]"}`} style={{ background: s.c }} />
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Circle</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={chip(side === "left")} onClick={() => setSide("left")}>Bottom left</button>
                  <button type="button" className={chip(side === "right")} onClick={() => setSide("right")}>Bottom right</button>
                </div>
              </div>
              <div>
                <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Music</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={chip(music)} onClick={() => setMusic(true)}>On</button>
                  <button type="button" className={chip(!music)} onClick={() => setMusic(false)}>Off</button>
                </div>
              </div>
            </div>
          )}

          {d.photos !== "none" && !cele && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">{d.photos === "listing" ? "Photos" : own ? "Photos (optional)" : "Photo of the place (optional)"}</p>
              <div className="flex flex-wrap gap-2">
                {photos.map((u, i) => (
                  <div key={u + i} className="relative h-16 w-24 overflow-hidden rounded-lg bg-spark-rule">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt="" className="h-full w-full object-cover" />
                    <button type="button" aria-label="Remove photo" onClick={() => setPhotos(photos.filter((_, j) => j !== i))}
                      className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"><X size={12} /></button>
                  </div>
                ))}
                {photos.length < 12 && (
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading}
                    className="flex h-16 w-24 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-spark-rule text-[13px] font-semibold text-[#A3660F] hover:border-spark-amber">
                    {uploading ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />} Add
                  </button>
                )}
                <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
              </div>
              {d.photos === "place" && photos.length === 0 && <p className="mt-1.5 text-[13px] text-spark-ink-muted">{moving && setup.paid ? "None added? Moving shots of the place are made for you." : "None added? A picture of the place is made for you."}</p>}
            </>
          )}

          {/* Photos brought to life by AI, true to the photo (2026-11-16). Paid plans. */}
          {d.photos !== "none" && setup.paid && !cele && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Moving photos</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(moving)} onClick={() => setMoving(true)}>On</button>
                <button type="button" className={chip(!moving)} onClick={() => setMoving(false)}>Off</button>
              </div>
            </>
          )}

          {own && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Words color</p>
              <div className="flex flex-wrap gap-2.5">
                {swatches.map((s) => (
                  <button key={s.k} type="button" title={s.name} aria-label={s.name} aria-pressed={swatchOn(s.k)} onClick={() => setWc(s.k)}
                    className={`h-8 w-8 rounded-full border-2 border-white ${swatchOn(s.k) ? "shadow-[0_0_0_2px_#e7a33a]" : "shadow-[0_0_0_1px_#ece3d6]"}`} style={{ background: s.c }} />
                ))}
              </div>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Circle</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(side === "left")} onClick={() => setSide("left")}>Bottom left</button>
                <button type="button" className={chip(side === "right")} onClick={() => setSide("right")}>Bottom right</button>
              </div>
            </>
          )}

          <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Shape</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={chip(shape === "vertical")} onClick={() => { shapePicked.current = true; setShape("vertical"); }}>Vertical 9:16</button>
            <button type="button" className={chip(shape === "horizontal")} onClick={() => { shapePicked.current = true; setShape("horizontal"); }}>Horizontal 16:9</button>
          </div>

          {!cele && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Background</p>
              <BackgroundPicker value={bg} accent={setup.accent} onChange={setBg} />

              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Music</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(music)} onClick={() => setMusic(true)}>On</button>
                <button type="button" className={chip(!music)} onClick={() => setMusic(false)}>Off</button>
              </div>
            </>
          )}

          {/* A short cinematic shot of the agent first, talking with their twin (2026-11-03). Not on Your Own. */}
          {!own && !cele && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Open with me</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(openWithMe)} onClick={() => setOpenWithMe(true)}>On</button>
                <button type="button" className={chip(!openWithMe)} onClick={() => setOpenWithMe(false)}>Off</button>
              </div>
            </>
          )}

          {own || cele ? null : d.id === "agent_intro" && looks && looks.length > 0 ? (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">Your photo</p>
              <div className="flex flex-wrap gap-2">
                <LookPicker looks={looks} twinLookId={twinLookId} twinLookIds={twinIds} fitShape={shape === "vertical" ? "portrait" : "landscape"} value={lookId} onChange={setLookId} />
              </div>
            </>
          ) : setup.faces?.twin && setup.faces.avatar && d.id !== "agent_intro" && (
            <>
              <p className="mb-1.5 mt-4 text-[17px] font-bold text-spark-ink">On screen</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={chip(face === "twin")} onClick={() => setFace("twin")}>Digital Twin</button>
                <button type="button" className={chip(face === "avatar")} onClick={() => setFace("avatar")}>Avatar</button>
              </div>
            </>
          )}
        </section>

        <section className="flex h-full flex-col rounded-2xl border border-spark-rule bg-white p-4">
          <p className="mb-2 flex items-center gap-2 text-[17px] font-bold text-spark-ink">Preview {previewing && <Loader2 size={15} className="animate-spin text-spark-amber" />}</p>
          <div className={`mx-auto w-full overflow-hidden rounded-xl bg-[#1a1510] ${shape === "vertical" ? (cele ? "max-w-[400px]" : "max-w-[300px]") : ""}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview ? <img src={preview} alt="Preview" className="block w-full" /> : <div className={shape === "vertical" ? "aspect-[9/16]" : "aspect-video"} />}
          </div>

          {script === null ? (
            <div className="mt-auto flex flex-wrap items-center gap-3 pt-4">
              <Button onClick={() => void writeScript()} loading={writing} disabled={!!blocked}>Next · script</Button>
              <span className="text-[14px] text-spark-ink-muted">{blocked ?? (camera ? "Free" : "Uses 1 short video")}</span>
            </div>
          ) : (
            <div className="mt-4 flex flex-1 flex-col">
              <label className="mb-1 block text-[14px] font-semibold text-spark-ink-soft">Script · {script.split(/\s+/).filter(Boolean).length} words</label>
              <textarea rows={6} className={`${input} resize-y ${cele ? "min-h-[120px] flex-1" : ""}`} value={script} onChange={(e) => setScript(e.target.value)} />
              <div className="mt-auto flex flex-wrap items-center gap-3 pt-3">
                {made ? (
                  <p className="text-[15px] font-semibold text-[#0f7a52]">✓ Being made. <Link href={`/videos?highlight=${made}`} className="underline">Watch for it in My Sparks</Link></p>
                ) : camera ? (
                  // Me on camera (2026-11-30): record with the script as a teleprompter, or use a clip.
                  <>
                    <Button onClick={() => setRecording(true)} disabled={!script.trim() || sending}>Record</Button>
                    <button type="button" onClick={() => clipRef.current?.click()} disabled={sending} className={chip(false)}>
                      {sending ? <Loader2 size={15} className="inline animate-spin" /> : "Upload a clip"}
                    </button>
                    <input ref={clipRef} type="file" accept="video/*" className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void makeFromTake(f); }} />
                    <button type="button" onClick={() => void writeScript()} disabled={writing} className="text-[14px] font-semibold text-[#A3660F] underline">Write it again</button>
                  </>
                ) : (
                  <>
                    <Button onClick={() => void make()} loading={making} disabled={!script.trim() || !!blocked}>Make video</Button>
                    <button type="button" onClick={() => void writeScript()} disabled={writing} className="text-[14px] font-semibold text-[#A3660F] underline">Write it again</button>
                    <span className="text-[14px] text-spark-ink-muted">Uses 1 short video{setup.videosLeft !== null ? ` · you have ${setup.videosLeft}` : ""}</span>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
      {recording && script && <TemplateCamera script={script} onUse={(take) => void makeFromTake(take)} onClose={() => setRecording(false)} />}
    </div>
  );
}
