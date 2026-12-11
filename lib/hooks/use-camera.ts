"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Choosing a camera, and noticing when it sends nothing (2026-12-10).
 *
 * Abby, on Safari on a Mac, recorded two takes: one with no picture at all,
 * one solid black. The browser had handed over a camera that sent black, the
 * screen said only "it's dark where you are", and nothing let her pick
 * another camera (an iPhone nearby, or an external webcam, is often the one
 * chosen). The microphone already had both; this is the camera's half.
 */

const PREFERRED_KEY = "sparkreels.camera.preferred";

export interface CamDevice {
  deviceId: string;
  label: string;
}

/** The cameras on this device and the saved choice, without opening a stream. */
export function useCameraDevices(): {
  devices: CamDevice[];
  preferredId: string | null;
  setPreferredId: (id: string | null) => void;
  refresh: () => Promise<CamDevice[]>;
} {
  const [devices, setDevices] = useState<CamDevice[]>([]);
  const [preferredId, setPreferred] = useState<string | null>(null);

  useEffect(() => {
    try { setPreferred(window.localStorage.getItem(PREFERRED_KEY)); } catch { /* storage blocked */ }
  }, []);

  // Names only arrive once the camera has been allowed; before that they are blank.
  const refresh = useCallback(async (): Promise<CamDevice[]> => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all
        .filter((d) => d.kind === "videoinput" && d.deviceId)
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      setDevices(cams);
      return cams;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    void refresh();
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onChange = () => void refresh();
    md.addEventListener("devicechange", onChange);
    return () => md.removeEventListener("devicechange", onChange);
  }, [refresh]);

  const setPreferredId = useCallback((id: string | null) => {
    setPreferred(id);
    try {
      if (id) window.localStorage.setItem(PREFERRED_KEY, id);
      else window.localStorage.removeItem(PREFERRED_KEY);
    } catch { /* a browser with storage blocked still records */ }
  }, []);

  return { devices, preferredId, setPreferredId, refresh };
}

/**
 * Whether a camera stream is sending no picture: no video track, a track that
 * has ended, no frame within the wait, or frames that are solid black.
 *
 * Even a capped lens or a dark room carries sensor noise, so a few pixels
 * always rise above black; Abby's take was exact black from start to end.
 * Returns as soon as one real frame is seen, so a working camera costs a
 * fraction of a second.
 *
 * It reads frames back through a canvas, which on a few machines with a
 * graphics-acceleration fault also reads black. So the caller warns and lets
 * the person record anyway; it never blocks outright.
 */
export async function cameraSendsBlack(stream: MediaStream, waitMs = 3000): Promise<boolean> {
  const track = stream.getVideoTracks()[0];
  if (!track || track.readyState === "ended") return true;
  if (typeof document === "undefined") return false;

  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.srcObject = new MediaStream([track]);
  try { await el.play(); } catch { /* the frame checks below decide */ }

  const probe = document.createElement("canvas");
  probe.width = 64;
  probe.height = 36;
  const ctx = probe.getContext("2d", { willReadFrequently: true });
  const done = (black: boolean) => { el.srcObject = null; return black; };
  if (!ctx) return done(false);

  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    // Read fresh each time: it can end while we wait.
    if ((track.readyState as MediaStreamTrackState) === "ended") return done(true);
    if (el.readyState >= 2 && el.videoWidth > 0) {
      try {
        ctx.drawImage(el, 0, 0, probe.width, probe.height);
        const { data } = ctx.getImageData(0, 0, probe.width, probe.height);
        let brightest = 0;
        for (let i = 0; i < data.length; i += 4) {
          const lum = data[i] + data[i + 1] + data[i + 2];
          if (lum > brightest) brightest = lum;
        }
        if (brightest > 24) return done(false);
      } catch {
        return done(false); // can't inspect: not ours to judge
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return done(true);
}
