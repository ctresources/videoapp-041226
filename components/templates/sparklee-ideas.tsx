"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import toast from "react-hot-toast";
import { Loader2, Send } from "lucide-react";
import { FieldMic } from "@/components/ui/field-mic";

/**
 * Ask Sparklee on Your Own (2026-11-30, the owner's approved mockup): ask for
 * ideas by typing or speaking; each idea has Use this, which fills the words
 * on screen.
 */
export interface Idea { label: string; headline: string; line2: string; points: string[]; when: string; where: string }
interface Msg { role: "user" | "assistant"; content: string; ideas?: Idea[] }

export function SparkleeIdeas({ onUse }: { onUse: (idea: Idea) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);

  async function ask(q: string) {
    const said = q.trim();
    if (!said || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content: said }];
    setMsgs(next);
    setText("");
    setBusy(true);
    try {
      // The ideas go back as words, so a follow-up ("shorter", "more about the event") builds on them.
      const turns = next.map((m) => ({ role: m.role, content: m.ideas?.length ? `${m.content}\n${m.ideas.map((i) => `- ${i.headline}: ${i.line2}`).join("\n")}` : m.content }));
      const r = await fetch("/api/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ideas", design: "your_own", messages: turns }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(out.error || "Sparklee couldn't answer just now."); setMsgs(msgs); setText(said); return; }
      setMsgs([...next, { role: "assistant", content: out.reply || "", ideas: out.ideas ?? [] }]);
    } finally { setBusy(false); }
  }

  return (
    <div className="rounded-2xl border border-[#f1d9ad] bg-[#fffaf1] p-3">
      <p className="mb-2 flex items-center gap-2 text-[16px] font-bold text-spark-ink">
        <span className="h-7 w-7 overflow-hidden rounded-full"><Image src="/sparklee-face.webp" alt="" width={28} height={28} className="h-full w-full" unoptimized /></span>
        Ask Sparklee
      </p>
      {(msgs.length > 0 || busy) && (
        <div ref={listRef} className="mb-2 flex max-h-[260px] flex-col gap-2 overflow-y-auto">
          {msgs.map((m, i) => m.role === "user" ? (
            <p key={i} className="max-w-[80%] self-end rounded-[14px_14px_4px_14px] bg-[#A3660F] px-3 py-2 text-[14px] text-white">{m.content}</p>
          ) : (
            <div key={i} className="max-w-[94%] self-start rounded-[14px_14px_14px_4px] border border-spark-rule bg-white px-3 py-2 text-[14px] text-spark-ink">
              {m.content && <p className="mb-1">{m.content}</p>}
              {m.ideas?.map((idea, j) => (
                <div key={j} className="flex items-start justify-between gap-2.5 border-t border-spark-rule py-2 first:border-t-0">
                  <div>
                    <b className="block text-[14px]">{idea.headline}</b>
                    {idea.line2 && <span className="text-[12.5px] text-spark-ink-muted">{idea.line2}</span>}
                  </div>
                  <button type="button" onClick={() => onUse(idea)}
                    className="flex-none rounded-lg border border-spark-amber bg-spark-amber-tint px-2.5 py-1 text-[12.5px] font-bold text-[#7a4a08] hover:brightness-95">
                    Use this
                  </button>
                </div>
              ))}
            </div>
          ))}
          {busy && <Loader2 size={16} className="ml-1 animate-spin text-spark-amber" />}
        </div>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text); }}>
        <input className="w-full flex-1 rounded-[10px] border border-spark-rule bg-white px-3 py-2 text-[15px] text-spark-ink outline-none focus:border-[#A3660F]"
          value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask for ideas" />
        <FieldMic title="Ask Sparklee" onTranscript={(t) => void ask(t)} />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Send"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-[10px] spark-cta-gradient text-white disabled:opacity-60">
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
