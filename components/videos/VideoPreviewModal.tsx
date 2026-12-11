"use client";

import { Button } from "@/components/ui/button";
import { X, Download, Send, Captions, Loader2, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { videoMimeType, downloadAsset } from "@/lib/utils/video-url";
import { TranscriptEditor } from "@/components/videos/TranscriptEditor";

interface VideoPreviewModalProps {
  videoUrl: string;
  title: string;
  videoType: string;
  videoId?: string;
  onClose: () => void;
  onPublish: () => void;
}

const typeLabel: Record<string, string> = {
  blog_long:    "YouTube (16:9)",
  reel_9x16:    "Reel / Short (9:16)",
  youtube_16x9: "YouTube (16:9)",
  short_1x1:    "Square (1:1)",
};

export function VideoPreviewModal({ videoUrl, title, videoType, videoId, onClose, onPublish }: VideoPreviewModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [srtLoading, setSrtLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  /**
   * Whether the file is still arriving.
   *
   * A freshly rendered video is being fetched from storage for the very first
   * time, so the first few seconds of this modal are a black rectangle with
   * the browser's own spinner somewhere in it — indistinguishable from a
   * player that has failed. Starts true because opening the modal starts a
   * load, and is cleared by whichever event gets there first.
   */
  const [buffering, setBuffering] = useState(true);
  /** Long enough to be worth explaining, rather than just waiting harder. */
  const [slow, setSlow] = useState(false);
  const [playError, setPlayError] = useState(false);

  useEffect(() => {
    if (!buffering) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [buffering]);

  // Cross-origin URLs ignore <a download> — fetch as a blob and save instead.
  async function handleDownloadVideo() {
    setDownloading(true);
    try {
      // Was hardcoded to .mp4, which handed the user a WebM camera
      // recording inside an .mp4 name — rejected by whatever they opened it
      // with. downloadAsset takes the extension from the URL.
      await downloadAsset(videoUrl, title || "video");
      toast.success("Video downloaded!");
    } catch {
      window.open(videoUrl, "_blank");
    } finally {
      setDownloading(false);
    }
  }

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  /**
   * Whether the video is really waiting, read from the element itself.
   *
   * It used to be set by events alone, and "stalled" put the message back.
   * Safari fires stalled when it has loaded enough and pauses the download
   * of a paused video, and nothing clears it after that: Abby (2026-12-10,
   * Safari on a Mac) watched "Buffering…" for fifteen minutes over a video
   * that was ready to play. Now: waiting means playing with nothing loaded
   * ahead, or no first frame yet. A paused video that is ready is not.
   */
  function recheck() {
    const el = videoRef.current;
    if (!el) return;
    setBuffering(el.paused ? el.readyState < 2 : el.readyState < 3);
  }

  // Events can be missed or misleading, so look again every second while the message shows.
  useEffect(() => {
    if (!buffering) return;
    const t = setInterval(recheck, 1000);
    return () => clearInterval(t);
  }, [buffering]);

  // Auto-play when opened
  useEffect(() => {
    videoRef.current?.play().catch(() => {/* autoplay blocked — user must click play */});
  }, []);

  // Transcribes the video and downloads an .srt caption file — upload it in
  // YouTube Studio for accurate captions (also boosts caption-text SEO).
  async function handleDownloadSrt() {
    if (!videoId) return;
    setSrtLoading(true);
    try {
      const res = await fetch("/api/video/captions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Caption generation failed");
      }
      const srt = await res.text();
      const blob = new Blob([srt], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title.replace(/[^\w\s-]/g, "").trim() || "captions"}.srt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success("Captions downloaded! Upload the .srt in YouTube Studio → Subtitles.", { duration: 5000 });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Caption generation failed");
    } finally {
      setSrtLoading(false);
    }
  }

  const isPortrait = videoType === "reel_9x16";

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={(e) => { if (e.target === overlayRef.current) onClose(); }}
    >
      {/**
       * Capped to the viewport, with the header pinned and the rest scrolling.
       *
       * A 9:16 video at full width on a phone is about 375x667, and with a
       * header and two rows of buttons under it the card was taller than the
       * screen. Being vertically centred, it then overflowed at BOTH ends —
       * so the header carrying the close button sat off the top edge, and the
       * card covered the whole viewport so there was no overlay left to tap
       * either. The video played and there was no way back out of it.
       */}
      <div className={`bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden w-full max-h-[92dvh] ${isPortrait ? "max-w-sm" : "max-w-4xl"}`}>
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
          <div>
            <p className="font-semibold text-brand-text text-sm truncate max-w-xs">{title}</p>
            <p className="text-xs text-slate-400 mt-0.5">{typeLabel[videoType] || videoType}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors ml-3 shrink-0">
            <X className="w-5 h-5 text-slate-400" />
          </button>
        </div>

        {/* Video player.
            Full card width, shaped by its aspect ratio, and the one part of
            the card that gives way when the screen is short: everything else
            is shrink-0, so the header and buttons always fit and the video
            takes whatever height is left.
            It was capped at 62dvh instead. With a fixed max height a 9:16 box
            narrowed to keep its shape and sat against the left edge, leaving
            a white strip down the right of the card on a phone. */}
        <div className={`relative w-full min-h-0 shrink bg-black flex items-center justify-center ${isPortrait ? "aspect-[9/16]" : "aspect-video"}`}>
          <video
            ref={videoRef}
            controls
            className="w-full h-full object-contain"
            playsInline
            crossOrigin="anonymous"
            // canPlay, not playing: autoplay is blocked often enough that
            // waiting for playback to actually start would leave the overlay
            // up over a video sitting ready behind a play button.
            onCanPlay={recheck}
            onLoadedData={recheck}
            onPlaying={() => { recheck(); setPlayError(false); }}
            onPause={recheck}
            onWaiting={recheck}
            onStalled={recheck}
            onSuspend={recheck}
            onProgress={recheck}
            onError={() => { setBuffering(false); setPlayError(true); }}
          >
            <source src={videoUrl} type={videoMimeType(videoUrl)} />
          </video>

          {/* Says which of the two black rectangles this is. Not clickable —
              the native controls underneath stay reachable through it, so
              pressing play during a stall still works. */}
          {buffering && !playError && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
              <Loader2 size={26} className="animate-spin text-white/80" />
              <p className="text-sm font-semibold text-white">Buffering…</p>
              <p className="text-xs leading-[1.45] text-white/60">
                {slow
                  ? "Still loading. A video this fresh is being fetched for the first time — it plays instantly after this."
                  : "Loading your video for the first time."}
              </p>
            </div>
          )}

          {playError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-semibold text-white">This video wouldn&apos;t play here</p>
              <p className="text-xs leading-[1.45] text-white/60">
                Download it below — the file itself is fine. Some phones refuse to play certain
                recordings in the browser.
              </p>
            </div>
          )}
          {/* The browser's own controls carry mute and fullscreen. A second
              pair drawn over the corner covered the iPhone's volume button, and
              the fullscreen one did nothing there: iPhone Safari only goes full
              screen from its own player. */}
        </div>

        {/* Action buttons.
            Two rows: publishing and downloading the file are what most visits
            are for, and the two transcript actions read as a pair rather than
            competing with them for the same row. */}
        <div className="shrink-0 px-5 pt-4 flex gap-3 border-t border-slate-100">
          <Button className="flex-1 gap-2" onClick={onPublish}>
            <Send size={14} /> Publish to Social
          </Button>
          <Button
            variant="outline"
            className="flex-1 gap-2"
            onClick={handleDownloadVideo}
            disabled={downloading}
          >
            {downloading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            {downloading ? "Downloading…" : "Download"}
          </Button>
        </div>

        {videoId && (
          <div className="px-5 pb-4 pt-3 flex gap-3 shrink-0">
            <Button
              variant="outline"
              className="flex-1 gap-2"
              onClick={() => setShowTranscript(true)}
              title="Read back what this video says and correct any mistakes in the captions"
            >
              <FileText size={14} /> Edit transcript
            </Button>
            <Button
              variant="outline"
              className="flex-1 gap-2"
              onClick={handleDownloadSrt}
              disabled={srtLoading}
              title="Download an .srt caption file for YouTube Studio"
            >
              {srtLoading ? <Loader2 size={14} className="animate-spin" /> : <Captions size={14} />}
              {srtLoading ? "Transcribing…" : "Captions (SRT)"}
            </Button>
          </div>
        )}
      </div>

      {showTranscript && videoId && (
        <TranscriptEditor
          videoId={videoId}
          title={title}
          onClose={() => setShowTranscript(false)}
        />
      )}
    </div>
  );
}
