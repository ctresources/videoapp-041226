"use client";

import Image from "next/image";
import { useState } from "react";
import toast from "react-hot-toast";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import { FieldMic, PROSE_SILENCE_MS } from "@/components/ui/field-mic";
import { PlatformLogo, STUDIO_PLATFORMS, StudioCard, type StudioPlatform, type StudioStep, goldGradient } from "./studio-ui";

/**
 * Spark Studio's Review (2026-12-12, Grok's design): what was chosen, with
 * Edit on each, then the script and the post, editable before anything is
 * made. Rewrites go through /api/ai/topic-chat (refine), the same service
 * the topic chat uses; typed changes are saved with its "edit" action.
 */

export interface ReviewText { title: string; hook: string; script: string; caption: string; tags: string }

export const tagsToList = (s: string) => s.split(/[\s,]+/).map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
export const listToTags = (l: string[]) => l.map((t) => `#${t.replace(/^#/, "")}`).join(" ");
const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Saves the Review's text onto the draft. False when it could not. */
export async function saveReviewText(projectId: string, v: ReviewText, platforms?: StudioPlatform[], idea?: string | null): Promise<boolean> {
  const res = await fetch("/api/ai/topic-chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "edit", projectId,
      edit: { title: v.title, hook: v.hook, script: v.script, caption: v.caption, hashtags: tagsToList(v.tags), ...(platforms && { platforms }), ...(idea !== undefined && { idea }) },
    }),
  }).catch(() => null);
  if (!res?.ok) {
    const d = await res?.json().catch(() => ({}));
    toast.error((d as { error?: string })?.error || "Couldn't save your changes.");
    return false;
  }
  return true;
}

const QUICK = ["Shorter", "More casual", "Stronger hook"];

export function StudioReview({ rows, onEdit, projectId, writing, value, original, onChange, platforms, withPosts, onSpark, sparking }: {
  rows: { label: string; value: string; step: StudioStep; img?: string }[];
  onEdit: (s: StudioStep) => void;
  /** The draft, once written. Null for your own pasted script (saved on Spark it). */
  projectId: string | null;
  writing: boolean;
  value: ReviewText;
  original: ReviewText;
  onChange: (v: ReviewText) => void;
  platforms: StudioPlatform[];
  /** Posts are written with the script; a pasted script gets them on Spark it. */
  withPosts: boolean;
  onSpark: () => void;
  sparking: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState("");
  const [tab, setTab] = useState<StudioPlatform | null>(platforms[0] ?? null);
  const shownTab = tab && platforms.includes(tab) ? tab : platforms[0] ?? null;
  const limit = STUDIO_PLATFORMS.find((p) => p.id === shownTab)?.limit ?? 2200;
  const post = [value.caption.trim(), value.tags.trim()].filter(Boolean).join("\n\n");
  const words = wordCount(value.script);

  async function rewrite(message: string) {
    if (!projectId || busy) return;
    setBusy("Sparklee is rewriting…");
    try {
      // Saved first: the rewrite starts from what is in the box now.
      if (!(await saveReviewText(projectId, value))) return;
      const res = await fetch("/api/ai/topic-chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refine", projectId, message }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.version) throw new Error(d.error || "Couldn't rewrite it.");
      onChange({ ...value, title: d.version.title, hook: d.version.hook, script: d.version.script });
      setAsk("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't rewrite it.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <StudioCard title="Ready to spark?" lead="Take a quick look. Tap Edit to change anything.">
      <div className="overflow-hidden rounded-[18px] border-2 border-[#ecdcbd] bg-[#fffaf0]">
        {rows.map((r, i) => (
          <div key={r.label} className={`flex items-center gap-3 px-3 py-2.5 ${i ? "border-t border-[#ecdcbd]" : ""}`}>
            {r.img && (
              <span className="relative h-[52px] w-[52px] flex-none overflow-hidden rounded-[12px] bg-[#f3e2bd]">
                <Image src={r.img} alt="" fill sizes="52px" className="object-cover" />
              </span>
            )}
            <span className="hidden w-[64px] flex-none text-[13px] font-bold text-[#6b6254] sm:block">{r.label}</span>
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-[#151517]">{r.value}</span>
            <button type="button" onClick={() => onEdit(r.step)} className="text-[14px] font-bold text-[#BA7517] underline">Edit</button>
          </div>
        ))}
      </div>

      <div className="mt-[22px] rounded-[18px] border-2 border-[#ecdcbd] bg-[#fffaf0] p-4">
        <h3 className="font-display text-[22px] font-bold text-[#151517]">Your script &amp; posts</h3>
        <p className="mb-3 text-[14px] text-[#6b6254]">Edit anything before you spark it.</p>

        {writing ? (
          <p className="flex items-center gap-2 py-6 text-[15px] font-medium text-[#151517]">
            <Loader2 size={17} className="animate-spin" /> Sparklee is writing your script…
          </p>
        ) : (
          <>
            <label className="mb-1.5 block text-[13px] font-bold text-[#6b6254]">Opening line</label>
            <input
              value={value.hook}
              onChange={(e) => onChange({ ...value, hook: e.target.value })}
              className="mb-3 block w-full rounded-[14px] border-2 border-[#ecdcbd] bg-white px-3.5 py-3 text-[16px] text-[#151517] focus:border-[#D4A24C] focus:outline-none"
            />
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label className="mb-1.5 block text-[13px] font-bold text-[#6b6254]">Video script</label>
              <span className="text-[12px] text-[#6b6254]">{words} words · about {Math.max(1, Math.round(words / 2.5))} sec read</span>
            </div>
            <textarea
              value={value.script}
              onChange={(e) => onChange({ ...value, script: e.target.value })}
              rows={9}
              className="block w-full resize-y whitespace-pre-wrap rounded-[14px] border-2 border-[#ecdcbd] bg-white px-3.5 py-3 text-[16px] leading-[1.5] text-[#151517] focus:border-[#D4A24C] focus:outline-none"
            />
            {projectId && (
              <>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={!!busy} onClick={() => void rewrite("Write it a different way: a new opening and angle, the same facts.")}
                    className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#D4A24C] bg-[#fff4dc] px-3.5 py-1.5 text-[14px] font-bold text-[#151517] disabled:opacity-50">
                    <Sparkles size={14} /> Rewrite with Sparklee
                  </button>
                  {QUICK.map((q) => (
                    <button key={q} type="button" disabled={!!busy} onClick={() => void rewrite(q)}
                      className="rounded-full border-2 border-[#ecdcbd] bg-[#fffdf8] px-3 py-1.5 text-[13px] font-semibold text-[#151517] hover:border-[#D4A24C] disabled:opacity-50">
                      {q}
                    </button>
                  ))}
                  <button type="button" disabled={!!busy} onClick={() => onChange({ ...value, title: original.title, hook: original.hook, script: original.script })}
                    className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#ecdcbd] bg-[#fffdf8] px-3 py-1.5 text-[13px] font-semibold text-[#151517] hover:border-[#D4A24C] disabled:opacity-50">
                    <RotateCcw size={13} /> Reset
                  </button>
                </div>
                <form onSubmit={(e) => { e.preventDefault(); if (ask.trim()) void rewrite(ask.trim()); }}
                  className="mt-2 flex items-center gap-2 rounded-[14px] border-2 border-[#ecdcbd] bg-white py-1.5 pl-3 pr-1.5">
                  <input value={ask} onChange={(e) => setAsk(e.target.value)} disabled={!!busy}
                    placeholder="Tell Sparklee what to change…"
                    className="min-w-0 flex-1 bg-transparent text-[15px] text-[#151517] outline-none placeholder:text-[#a59a86]" />
                  <FieldMic size="md" title="Say what to change" silenceMs={PROSE_SILENCE_MS} onTranscript={(t) => setAsk((s) => (s ? `${s} ${t}` : t))} />
                  <button type="submit" disabled={!!busy || !ask.trim()} className={`rounded-[10px] ${goldGradient} px-3 py-2 text-[13px] font-bold text-[#151517] disabled:opacity-40`}>Change it</button>
                </form>
                {busy && <p className="mt-2 flex items-center gap-2 text-[13px] text-[#6b6254]"><Loader2 size={14} className="animate-spin" /> {busy}</p>}
              </>
            )}

            {withPosts && (
              <div className="mt-5">
                <p className="mb-2 text-[13px] font-bold text-[#6b6254]">Posts for each platform</p>
                {platforms.length > 0 && (
                  <div className="mb-3 flex flex-wrap gap-2">
                    {platforms.map((id) => (
                      <button key={id} type="button" onClick={() => setTab(id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-[14px] font-bold ${
                          shownTab === id ? "border-[#151517] bg-[#151517] text-[#D4A24C]" : "border-[#ecdcbd] bg-[#fffdf8] text-[#151517]"
                        }`}>
                        <PlatformLogo id={id} size={15} /> {STUDIO_PLATFORMS.find((p) => p.id === id)?.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="rounded-[14px] border-[1.5px] border-[#ecdcbd] bg-[#fffdf8] p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <label className="text-[13px] font-bold text-[#6b6254]">Caption</label>
                    <span className={`text-[12px] ${post.length > limit ? "font-bold text-red-700" : "text-[#6b6254]"}`}>
                      {post.length.toLocaleString()} / {limit.toLocaleString()} characters
                    </span>
                  </div>
                  <textarea value={value.caption} onChange={(e) => onChange({ ...value, caption: e.target.value })} rows={4}
                    className="mt-1.5 block w-full resize-y rounded-[12px] border-2 border-[#ecdcbd] bg-white px-3 py-2.5 text-[15px] leading-[1.5] text-[#151517] focus:border-[#D4A24C] focus:outline-none" />
                  <label className="mb-1 mt-2.5 block text-[13px] font-bold text-[#6b6254]">Hashtags</label>
                  <input value={value.tags} onChange={(e) => onChange({ ...value, tags: e.target.value })}
                    className="block w-full rounded-[12px] border-2 border-[#ecdcbd] bg-white px-3 py-2.5 text-[15px] text-[#151517] focus:border-[#D4A24C] focus:outline-none" />
                  <div className="mt-2 flex justify-end">
                    <button type="button" onClick={() => onChange({ ...value, caption: original.caption, tags: original.tags })}
                      className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#6b6254] hover:text-[#151517]">
                      <RotateCcw size={13} /> Reset
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-[12px] text-[#6b6254]">One caption goes to every platform you post to.</p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="mt-6 text-center">
        <button type="button" onClick={onSpark} disabled={writing || sparking || !!busy || wordCount(value.script) < 5}
          className={`inline-flex items-center gap-2 rounded-full ${goldGradient} px-8 py-4 text-[17px] font-bold text-[#151517] shadow-[0_6px_18px_rgba(186,117,23,.35)] disabled:opacity-50`}>
          {sparking && <Loader2 size={17} className="animate-spin" />} Spark it ✨
        </button>
        <p className="mt-2 text-[13px] text-[#6b6254]">You can review it before anything posts.</p>
      </div>
    </StudioCard>
  );
}
