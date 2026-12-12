/**
 * Our music library (2026-12-12, the owner's approved mockup,
 * mockups/music-picker.html): 20 licensed tracks from the video service's
 * catalog, kept in our own storage (assets/music/library/*.mp3) so their
 * links never expire, under our own names. The renderer loops a track under
 * a longer video (lib/utils/mix-music.ts).
 *
 * Picked in the editor's Music section as "lib:<id>"; the older presets in
 * music-presets.ts still work for drafts and spoken picks.
 */
export type MusicGroup = "upbeat" | "calm" | "luxury" | "holiday";

export interface LibraryTrack {
  id: string;
  name: string;
  genre: string;
  mood: string;
  /** Which filter chips show it. */
  groups: MusicGroup[];
  emoji: string;
  /** The cover tile's gradient. */
  colors: [string, string];
  url: string;
}

export const MUSIC_LIBRARY: LibraryTrack[] = [
  { id: "morning-coffee", name: "Morning Coffee", genre: "Acoustic", mood: "gentle", groups: ["calm"], emoji: "☕", colors: ["#f6d8a8", "#b8743a"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/morning-coffee.mp3" },
  { id: "open-house", name: "Open House", genre: "Pop", mood: "bright", groups: ["upbeat"], emoji: "🏡", colors: ["#ffd36b", "#f0812a"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/open-house.mp3" },
  { id: "golden-hour", name: "Golden Hour", genre: "Cinematic", mood: "warm", groups: ["calm"], emoji: "🌅", colors: ["#ffb347", "#c2410c"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/golden-hour.mp3" },
  { id: "main-street", name: "Main Street", genre: "Indie", mood: "feel-good", groups: ["upbeat"], emoji: "🚲", colors: ["#a7d3a6", "#3f7d4e"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/main-street.mp3" },
  { id: "luxury-listing", name: "Luxury Listing", genre: "Piano", mood: "elegant", groups: ["luxury"], emoji: "🥂", colors: ["#2b2118", "#c9a14a"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/luxury-listing.mp3" },
  { id: "city-lights", name: "City Lights", genre: "Electronic", mood: "sleek", groups: ["luxury"], emoji: "🌃", colors: ["#1e1b4b", "#a855f7"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/city-lights.mp3" },
  { id: "front-porch", name: "Front Porch", genre: "Country", mood: "easygoing", groups: ["calm"], emoji: "🪕", colors: ["#e9c98f", "#7c5a2b"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/front-porch.mp3" },
  { id: "keys-in-hand", name: "Keys in Hand", genre: "Pop", mood: "uplifting", groups: ["upbeat"], emoji: "🔑", colors: ["#ffe07a", "#f97316"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/keys-in-hand.mp3" },
  { id: "sunday-brunch", name: "Sunday Brunch", genre: "Jazz", mood: "smooth", groups: ["calm","luxury"], emoji: "🎷", colors: ["#3b2a1e", "#d4a373"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/sunday-brunch.mp3" },
  { id: "big-move", name: "Big Move", genre: "Rock", mood: "driving", groups: ["upbeat"], emoji: "📦", colors: ["#3a3a3a", "#ef4444"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/big-move.mp3" },
  { id: "new-chapter", name: "New Chapter", genre: "Cinematic", mood: "hopeful", groups: ["calm"], emoji: "📖", colors: ["#fde2c7", "#c084fc"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/new-chapter.mp3" },
  { id: "market-update", name: "Market Update", genre: "Corporate", mood: "steady", groups: [], emoji: "📈", colors: ["#dbeafe", "#475569"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/market-update.mp3" },
  { id: "beach-day", name: "Beach Day", genre: "Tropical", mood: "sunny", groups: ["upbeat"], emoji: "🏖️", colors: ["#7dd3fc", "#fbbf24"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/beach-day.mp3" },
  { id: "night-drive", name: "Night Drive", genre: "Lo-fi", mood: "chill", groups: ["calm"], emoji: "🚗", colors: ["#0f172a", "#6366f1"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/night-drive.mp3" },
  { id: "just-listed", name: "Just Listed", genre: "Hip hop", mood: "bold", groups: ["upbeat"], emoji: "🎤", colors: ["#111111", "#f59e0b"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/just-listed.mp3" },
  { id: "hometown", name: "Hometown", genre: "Folk", mood: "heartfelt", groups: ["calm"], emoji: "🌻", colors: ["#fcd9b8", "#9a3412"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/hometown.mp3" },
  { id: "holiday-cheer", name: "Holiday Cheer", genre: "Holiday", mood: "festive", groups: ["holiday"], emoji: "🎄", colors: ["#14532d", "#dc2626"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/holiday-cheer.mp3" },
  { id: "little-wins", name: "Little Wins", genre: "Ukulele", mood: "playful", groups: ["upbeat"], emoji: "🎈", colors: ["#fef3c7", "#84cc16"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/little-wins.mp3" },
  { id: "grand-entrance", name: "Grand Entrance", genre: "Orchestral", mood: "epic", groups: ["luxury"], emoji: "🎻", colors: ["#1c1917", "#eab308"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/grand-entrance.mp3" },
  { id: "quiet-evening", name: "Quiet Evening", genre: "Ambient", mood: "calm", groups: ["calm"], emoji: "🌙", colors: ["#c7d2fe", "#334155"], url: "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/music/library/quiet-evening.mp3" },
];

export const MUSIC_GROUPS: { id: MusicGroup | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "upbeat", label: "Upbeat" },
  { id: "calm", label: "Calm" },
  { id: "luxury", label: "Luxury" },
  { id: "holiday", label: "Holiday" },
];

/** "lib:<id>" → the track, else null. */
export function libraryTrack(selectedId: string | null | undefined): LibraryTrack | null {
  if (!selectedId?.startsWith("lib:")) return null;
  return MUSIC_LIBRARY.find((t) => t.id === selectedId.slice(4)) ?? null;
}
