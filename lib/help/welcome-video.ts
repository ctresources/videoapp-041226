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

/** Accounts made from this moment on get the pop-up in Spark Studio. */
export const WELCOME_SINCE = "2026-12-03T00:00:00Z";

export const WELCOME_VIDEO: WelcomeVideos | null = null;

export function clockOf(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
