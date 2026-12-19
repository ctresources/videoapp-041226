"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Video as VideoIcon, X } from "lucide-react";
import toast from "react-hot-toast";
import { MAX_BODY, MAX_PHOTOS, type CommunityKind } from "@/lib/community/consent";
import type { CommunityMe } from "@/lib/community/types";
import { toDownscaledJpeg } from "@/lib/utils/upload-photo";
import { cn } from "@/lib/utils/cn";

const KINDS: { id: CommunityKind; label: string; hint: string }[] = [
  { id: "intro", label: "Introduce yourself", hint: "Your name, your town, how long you've been in real estate, and something fun about you." },
  { id: "question", label: "Ask a question", hint: "What would you like to ask other agents?" },
  { id: "win", label: "Share a win", hint: "What went well? A closing, a lead, your first video…" },
  { id: "support", label: "Get support", hint: "What's not working, and which page were you on?" },
];

export interface DraftPost { kind: CommunityKind; body: string; video: string; photos: Blob[] }

/** The box at the top of the Community. `seed` fills it from a search nobody had answered. */
export function Composer({ me, seed, onPost, onLeave, onEmails, onRules }: {
  me: CommunityMe;
  seed: { text: string; n: number } | null;
  onPost: (d: DraftPost) => Promise<boolean>;
  onLeave: () => void;
  onEmails: (on: boolean) => void;
  onRules: () => void;
}) {
  const [kind, setKind] = useState<CommunityKind>(me.introduced ? "question" : "intro");
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<{ blob: Blob; url: string }[]>([]);
  const [video, setVideo] = useState<{ link: string; title: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [mine, setMine] = useState<{ id: string; title: string }[] | null>(null);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!seed) return;
    setKind("question");
    setBody((b) => (b.trim() ? b : seed.text));
    box.current?.focus();
    box.current?.scrollIntoView({ block: "center" });
  }, [seed]);

  // Their own videos, asked for the first time the picker opens.
  useEffect(() => {
    if (!picking || mine) return;
    fetch("/api/community/videos").then((r) => (r.ok ? r.json() : null)).then((d) => setMine(d?.videos ?? [])).catch(() => setMine([]));
  }, [picking, mine]);

  async function addPhotos(files: FileList | null) {
    const chosen = Array.from(files ?? []);
    if (file.current) file.current.value = "";
    if (chosen.length > MAX_PHOTOS - photos.length) toast(`Up to ${MAX_PHOTOS} photos in a post.`);
    for (const f of chosen.slice(0, MAX_PHOTOS - photos.length)) {
      try {
        const blob = await toDownscaledJpeg(f, 1400, 0.8);
        setPhotos((p) => (p.length < MAX_PHOTOS ? [...p, { blob, url: URL.createObjectURL(blob) }] : p));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "That photo couldn't be read.");
      }
    }
  }

  async function post() {
    if (!body.trim() || sending) return;
    setSending(true);
    const ok = await onPost({ kind, body: body.trim(), video: kind === "win" ? video?.link ?? "" : "", photos: photos.map((p) => p.blob) });
    if (ok) {
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setBody(""); setPhotos([]); setVideo(null); setPicking(false);
      if (kind === "intro") setKind("question");
    }
    setSending(false);
  }

  if (me.blocked) {
    return (
      <section className="rounded-2xl border border-spark-rule bg-white p-5 text-[15.5px] text-spark-ink-soft shadow-brand">
        You can read the Community, but you can&apos;t post right now. Questions? Email{" "}
        <a href="mailto:support@sparkreels.ai" className="font-semibold text-[#A3660F] underline">support@sparkreels.ai</a>.
      </section>
    );
  }

  const small = "flex items-center gap-1.5 rounded-full px-3 py-2 text-[15px] font-semibold";
  return (
    <section aria-label="New post" className="rounded-2xl border border-spark-rule bg-white p-4 shadow-brand sm:p-5">
      {!me.introduced && <p className="mb-3 text-[17px] font-bold text-spark-ink">New here? Say hello and introduce yourself.</p>}
      <div className="flex flex-wrap gap-2">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            aria-pressed={kind === k.id}
            onClick={() => { setKind(k.id); if (k.id !== "win") setPicking(false); }}
            className={cn("rounded-full border px-4 py-2 text-[15px] font-semibold", kind === k.id ? "border-[#151517] bg-[#151517] text-white" : "border-spark-rule bg-white text-spark-ink-soft hover:bg-spark-amber-tint")}
          >
            {k.label}
          </button>
        ))}
      </div>
      <textarea
        ref={box}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={Math.min(12, Math.max(3, body.split("\n").length + 1))}
        maxLength={MAX_BODY}
        aria-label="Your post"
        placeholder={KINDS.find((k) => k.id === kind)!.hint}
        className="mt-3.5 w-full resize-y rounded-xl border border-spark-rule bg-[#fffdf8] px-3.5 py-3 text-[16px] leading-relaxed text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber"
      />
      {kind === "support" && (
        <p className="mt-2.5 rounded-xl bg-spark-amber-tint px-3.5 py-2.5 text-[14.5px] text-spark-ink-soft">
          Everyone can see this. For billing or account details, email{" "}
          <a href="mailto:support@sparkreels.ai" className="font-semibold text-[#A3660F] underline">support@sparkreels.ai</a>.
        </p>
      )}

      {kind === "win" && picking && (
        <div className="mt-2.5 rounded-xl border border-spark-rule bg-[#fffdf8] p-3.5">
          <p className="text-[15px] font-bold text-spark-ink">Pick a video from your YouTube</p>
          {mine === null ? <p className="mt-2 text-[14.5px] text-spark-ink-muted">Finding your videos…</p> : mine.length > 0 && (
            <div className="mt-2.5 grid grid-cols-2 items-start gap-2.5 sm:grid-cols-3">
              {mine.map((v) => {
                const link = `https://youtu.be/${v.id}`;
                const on = video?.link === link;
                return (
                  <button key={v.id} type="button" aria-pressed={on} onClick={() => setVideo(on ? null : { link, title: v.title })} className={cn("rounded-xl border-2 p-1.5 text-left", on ? "border-spark-amber bg-spark-amber-tint" : "border-transparent hover:bg-spark-amber-tint")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" className="aspect-video w-full rounded-lg bg-[#e3d5bb] object-cover" />
                    <span className="mt-1.5 line-clamp-2 text-[14px] font-semibold leading-snug text-spark-ink">{v.title}</span>
                  </button>
                );
              })}
            </div>
          )}
          <input
            type="url"
            value={video && !mine?.some((v) => video.link === `https://youtu.be/${v.id}`) ? video.link : ""}
            onChange={(e) => setVideo(e.target.value ? { link: e.target.value, title: "Your YouTube link" } : null)}
            aria-label="YouTube link"
            placeholder={mine?.length ? "Or paste a YouTube link" : "Paste a link to your YouTube video"}
            className="mt-2.5 w-full rounded-full border border-spark-rule bg-white px-4 py-2.5 text-[16px] text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber"
          />
        </div>
      )}

      {(photos.length > 0 || (kind === "win" && video && !picking)) && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          {photos.map((p, i) => (
            <span key={p.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="" className="h-20 w-20 rounded-xl object-cover" />
              <button type="button" aria-label="Remove photo" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((all) => all.filter((_, n) => n !== i)); }} className="absolute -right-1.5 -top-1.5 rounded-full bg-[#151517] p-1 text-white">
                <X size={13} />
              </button>
            </span>
          ))}
          {kind === "win" && video && !picking && <span className="text-[14.5px] text-spark-ink-muted">Video: {video.title}</span>}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {kind === "win" && (
          <button type="button" aria-expanded={picking} onClick={() => setPicking((v) => !v)} className={cn(small, "bg-[#151517] px-4 text-white hover:opacity-90")}>
            <VideoIcon size={16} /> {picking && video ? "Done" : video ? "Change video" : "Add my video"}
          </button>
        )}
        <button type="button" onClick={() => file.current?.click()} disabled={photos.length >= MAX_PHOTOS} className={cn(small, "text-[#A3660F] hover:bg-spark-amber-tint disabled:opacity-45")}>
          <ImagePlus size={17} /> Add photos
        </button>
        <input ref={file} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={(e) => void addPhotos(e.target.files)} />
        <button type="button" onClick={() => void post()} disabled={!body.trim() || sending} className="ml-auto rounded-full bg-gradient-to-br from-[#D4A24C] to-[#BA7517] text-[#151517] hover:brightness-105 px-6 py-2.5 text-[16px] font-bold disabled:opacity-45">
          {sending ? "Checking…" : "Post"}
        </button>
      </div>

      {me.agreed && (
        <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-spark-rule pt-3 text-[14px] text-spark-ink-muted">
          <span className="min-w-[220px] flex-1">Posting as {[me.author.name, me.author.town].filter(Boolean).join(", ")}. Everyone in the Community can see it.</span>
          <button type="button" onClick={onRules} className="font-semibold text-[#A3660F] hover:underline">Group rules</button>
          {!me.isOwner && (
            <>
              <label className="flex cursor-pointer items-center gap-2 font-medium text-spark-ink-soft">
                <input type="checkbox" checked={me.replyEmails} onChange={(e) => onEmails(e.target.checked)} className="h-4 w-4 accent-[#BA7517]" /> Email me replies
              </label>
              <button type="button" onClick={onLeave} className="font-semibold text-[#A3660F] hover:underline">Leave the Community</button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
