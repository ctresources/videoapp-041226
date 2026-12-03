/**
 * The welcome video (2026-12-03, the owner's approved mockup and script): her
 * newest Digital Twin walks a new account through Spark Studio and the rest of
 * the app. Two cuts from one recording: free accounts skip AutoSparks, Spark
 * Calendar and Spark Insights, which they can't open.
 *
 * Made by scripts/how-to-videos (welcome.json → twin → record → combine →
 * welcome-publish.mjs, which writes the WELCOME_VIDEO line below).
 */
export interface WelcomeChapter { label: string; at: number }
export interface WelcomeCut { src: string; poster: string; seconds: number; chapters: WelcomeChapter[] }
export interface WelcomeVideos { paid: WelcomeCut; free: WelcomeCut; emailImage: string }

/** Accounts made from this moment on get the pop-up on their first sign-in. */
export const WELCOME_SINCE = "2026-12-03T00:00:00Z";

export const WELCOME_VIDEO: WelcomeVideos | null = {"paid":{"src":"https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/videos/how-to/welcome-mx83ol6x.mp4","poster":"https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/how-to/welcome-mx83ol6x.jpg","seconds":73,"chapters":[{"label":"Spark Studio","at":7.8},{"label":"My Sparks","at":26.3},{"label":"AutoSparks","at":36.8},{"label":"Spark Tools","at":42.9},{"label":"Calendar","at":49.1},{"label":"Settings","at":55.2},{"label":"Getting help","at":63.7}]},"free":{"src":"https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/videos/how-to/welcome-free-mx83ol6x.mp4","poster":"https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/how-to/welcome-mx83ol6x.jpg","seconds":61,"chapters":[{"label":"Spark Studio","at":7.8},{"label":"My Sparks","at":26.3},{"label":"Spark Tools","at":36.8},{"label":"Settings","at":43},{"label":"Getting help","at":51.5}]},"emailImage":"https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/assets/how-to/welcome-email-mx83ol6x.jpg"};

export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
