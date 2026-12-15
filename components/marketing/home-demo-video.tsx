"use client";

import { useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";

/**
 * The home page's video under the hero (2026-12-14 redesign): her Montgomery
 * County market update made with a Digital Twin. Plays muted on a loop; the
 * gold button turns the sound on. Same file the old hero played.
 */
const HOME_DEMO_URL =
  "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/videos/166a6b62-d2cb-40c3-a477-a584d15e9a41/616e71c1-bbe0-4fa7-aa8d-4d5419b834a2.mp4";

export function HomeDemoVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [sound, setSound] = useState(false);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    const on = !sound;
    v.muted = !on;
    if (on) v.play().catch(() => {});
    setSound(on);
  }

  return (
    <div className="vframe">
      <video
        ref={ref}
        src={HOME_DEMO_URL}
        poster="/images/home/demo-poster.jpg"
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-label="Montgomery County market update, made with SparkReels using a Digital Twin"
      />
      <button type="button" className="sound-btn" onClick={toggle} aria-pressed={sound}>
        <span className="ico" aria-hidden="true">{sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</span>
        {sound ? "Sound on" : "Tap for sound"}
      </button>
    </div>
  );
}
