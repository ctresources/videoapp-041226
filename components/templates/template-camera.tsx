"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Minus, Plus, X } from "lucide-react";

/**
 * Record on Your Own (2026-11-30, the owner's approved mockup): the camera
 * with the script scrolling over it as a teleprompter. The take goes back to
 * the page, which puts it in the circle; nothing is saved from here.
 */
const TYPES = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

export function TemplateCamera({ script, onUse, onClose }: { script: string; onUse: (take: Blob) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const [phase, setPhase] = useState<"opening" | "ready" | "count" | "recording" | "done" | "blocked">("opening");
  const [count, setCount] = useState(3);
  const [speed, setSpeed] = useState(2);
  const [take, setTake] = useState<{ blob: Blob; url: string } | null>(null);

  useEffect(() => {
    let off = false;
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: { echoCancellation: true, noiseSuppression: true } })
      .then((s) => {
        if (off) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        if (videoRef.current) videoRef.current.srcObject = s;
        setPhase("ready");
      })
      .catch(() => setPhase("blocked"));
    return () => {
      off = true;
      if (recRef.current?.state === "recording") recRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // The live camera back in view after watching a take.
  useEffect(() => {
    const v = videoRef.current, s = streamRef.current;
    if (phase === "ready" && v && s && v.srcObject !== s) v.srcObject = s;
  }, [phase]);

  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);

  // The teleprompter scrolls while recording, at the chosen speed.
  useEffect(() => {
    if (phase !== "recording") return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      const el = promptRef.current;
      if (el) el.scrollTop += ((now - last) / 1000) * speed * 14;
      last = now;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, speed]);

  function start() {
    if (!streamRef.current) return;
    if (promptRef.current) promptRef.current.scrollTop = 0;
    setPhase("count");
    let n = 3;
    setCount(n);
    const t = setInterval(() => {
      n -= 1;
      if (n > 0) { setCount(n); return; }
      clearInterval(t);
      const type = TYPES.find((x) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(x)) ?? "";
      const rec = new MediaRecorder(streamRef.current!, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      rec.onstop = () => {
        const blob = new Blob(chunks.current, { type: rec.mimeType || type || "video/webm" });
        setTake({ blob, url: URL.createObjectURL(blob) });
        setPhase("done");
      };
      rec.start(1000);
      recRef.current = rec;
      setPhase("recording");
    }, 1000);
  }

  function again() {
    setTake(null);
    setPhase("ready");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3" role="dialog" aria-label="Record">
      <div className="relative w-full max-w-[720px] overflow-hidden rounded-2xl bg-black">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-2 top-2 z-20 rounded-full bg-black/60 p-1.5 text-white"><X size={16} /></button>
        {phase === "done" && take ? (
          <video src={take.url} controls playsInline className="block max-h-[78vh] w-full bg-black" />
        ) : (
          <div className="relative">
            <video ref={videoRef} autoPlay muted playsInline className="block max-h-[78vh] w-full -scale-x-100 bg-black object-cover" />
            {phase !== "blocked" && (
              <div ref={promptRef} className="absolute inset-x-0 top-0 h-[42%] overflow-hidden bg-gradient-to-b from-black/75 to-black/30 px-5 pt-4">
                <p className="whitespace-pre-wrap pb-[40vh] text-center text-[22px] font-semibold leading-snug text-white sm:text-[26px]">{script}</p>
              </div>
            )}
            {phase === "count" && <span className="absolute inset-0 flex items-center justify-center text-[90px] font-black text-white drop-shadow-lg">{count}</span>}
            {phase === "opening" && <Loader2 className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-spin text-white" />}
            {phase === "blocked" && <p className="p-10 text-center text-[15px] text-white">Allow the camera and microphone for SparkReels, then open Record again.</p>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2.5 bg-[#14100a] px-4 py-3">
          {phase === "ready" && <button type="button" onClick={start} className="rounded-[10px] spark-cta-gradient px-5 py-2 text-[15px] font-bold text-white">Start</button>}
          {phase === "recording" && <button type="button" onClick={() => recRef.current?.stop()} className="rounded-[10px] bg-red-600 px-5 py-2 text-[15px] font-bold text-white">Stop</button>}
          {(phase === "ready" || phase === "recording") && (
            <span className="flex items-center gap-1.5 text-[13px] text-white/80">
              Speed
              <button type="button" aria-label="Slower" onClick={() => setSpeed((s) => Math.max(1, s - 1))} className="rounded-md bg-white/10 p-1"><Minus size={13} /></button>
              <b className="w-4 text-center text-white">{speed}</b>
              <button type="button" aria-label="Faster" onClick={() => setSpeed((s) => Math.min(6, s + 1))} className="rounded-md bg-white/10 p-1"><Plus size={13} /></button>
            </span>
          )}
          {phase === "done" && take && (
            <>
              <button type="button" onClick={again} className="rounded-[10px] border border-white/30 px-4 py-2 text-[14px] font-semibold text-white">Record again</button>
              <button type="button" onClick={() => onUse(take.blob)} className="rounded-[10px] spark-cta-gradient px-5 py-2 text-[15px] font-bold text-white">Use this take</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
