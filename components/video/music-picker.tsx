"use client";

import { useEffect, useRef, useState } from "react";
import { Search, Check } from "lucide-react";
import { MUSIC_GROUPS, MUSIC_LIBRARY, type LibraryTrack, type MusicGroup } from "@/lib/utils/music-library";

/**
 * Pick the music (2026-12-12, the owner's approved mockup,
 * mockups/music-picker.html): our library as cards with a cover, a name and
 * its genre and mood. Tap a card to hear it and choose it; tap again to stop.
 * Search and Upbeat / Calm / Luxury / Holiday narrow the list.
 */
export function MusicPicker(props: {
  /** "lib:<id>", "none", "custom", or an older preset id. */
  selectedId: string;
  onPick: (track: LibraryTrack) => void;
  onNone: () => void;
  /** Left out where the screen takes no uploaded music. */
  onUpload?: () => void;
  uploading?: boolean;
  /** An uploaded track is chosen. */
  customChosen?: boolean;
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<MusicGroup | "all">("all");
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => { audio.current?.pause(); }, []);

  const needle = q.trim().toLowerCase();
  const shown = MUSIC_LIBRARY.filter((t) =>
    (group === "all" || t.groups.includes(group))
    && (!needle || `${t.name} ${t.genre} ${t.mood}`.toLowerCase().includes(needle)));

  function tap(t: LibraryTrack) {
    props.onPick(t);
    if (!audio.current) {
      audio.current = new Audio();
      audio.current.onended = () => setPlaying(null);
    }
    const a = audio.current;
    if (playing === t.id) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = t.url;
    void a.play().then(() => setPlaying(t.id), () => setPlaying(null));
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <label className="flex min-w-[180px] flex-1 items-center gap-2 rounded-lg border border-spark-rule bg-white px-2.5 py-1.5">
          <Search size={13} className="shrink-0 text-spark-ink-faint" aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search music"
            aria-label="Search music"
            className="w-full bg-transparent text-[12.5px] text-spark-ink outline-none"
          />
        </label>
        {MUSIC_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => setGroup(g.id)}
            className={`rounded-full px-2.5 py-1 text-[11.5px] ${group === g.id ? "bg-spark-ink text-white" : "border border-spark-rule bg-white text-spark-ink-soft"}`}
          >
            {g.label}
          </button>
        ))}
      </div>

      <div className="grid max-h-[330px] grid-cols-1 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-2">
        {shown.map((t) => {
          const on = props.selectedId === `lib:${t.id}`;
          const isPlaying = playing === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => tap(t)}
              aria-pressed={on}
              aria-label={`${t.name}, ${t.genre}, ${t.mood}. ${isPlaying ? "Stop" : "Play and choose"}`}
              className={`group flex items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors ${
                on ? "border-[1.5px] border-spark-amber bg-spark-amber-tint" : "border border-spark-rule bg-white hover:border-spark-rule-dim"
              }`}
            >
              <span
                className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg text-[20px]"
                style={{ background: `linear-gradient(135deg, ${t.colors[0]}, ${t.colors[1]})` }}
              >
                <span aria-hidden="true">{t.emoji}</span>
                <span className={`absolute inset-0 grid place-items-center bg-black/35 text-[13px] text-white transition-opacity ${isPlaying ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                  {isPlaying ? "❚❚" : "▶"}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13px] font-semibold ${on ? "text-[#A3660F]" : "text-spark-ink"}`}>{t.name}</span>
                <span className="block truncate text-[11.5px] text-spark-ink-faint">{t.genre} · {t.mood}</span>
              </span>
              {on && (
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-spark-amber text-white">
                  <Check size={12} aria-hidden="true" />
                </span>
              )}
            </button>
          );
        })}
        {shown.length === 0 && <p className="px-1 py-2 text-[12px] text-spark-ink-faint">No music matches.</p>}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => { audio.current?.pause(); setPlaying(null); props.onNone(); }}
          className={`rounded-lg px-2.5 py-1.5 text-[12px] ${props.selectedId === "none" ? "border-[1.5px] border-spark-amber bg-spark-amber-tint font-medium text-spark-ink" : "border border-spark-rule bg-white text-spark-ink-soft"}`}
        >
          🔇 No music
        </button>
        {props.onUpload && <button
          type="button"
          onClick={props.onUpload}
          disabled={props.uploading}
          className={`rounded-lg px-2.5 py-1.5 text-[12px] disabled:opacity-50 ${props.customChosen ? "border-[1.5px] border-spark-amber bg-spark-amber-tint font-medium text-spark-ink" : "border border-spark-rule bg-white text-spark-ink-soft"}`}
        >
          {props.uploading ? "Uploading…" : props.customChosen ? "✓ My music" : "⬆️ Upload my music"}
        </button>}
      </div>
    </div>
  );
}
