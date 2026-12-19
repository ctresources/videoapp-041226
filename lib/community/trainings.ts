import type { SupabaseClient } from "@supabase/supabase-js";
import { nextOccurrence, pastOccurrences, type Repeats, type Series } from "@/lib/community/schedule";
import type { LiveTraining, Recording, TrainingToRecord } from "@/lib/community/types";

/** Trainings on the server: every signed-in account reads them, only the owner changes them (2026-12-19). */
export interface TrainingRow {
  id: string; title: string; starts_at: string; minutes: number; repeats: Repeats; time_zone: string;
  join_url: string; passcode: string | null;
}
interface RecordingRow { id: string; training_id: string | null; title: string; held_at: string; url: string | null; passcode: string | null }

/** How long the owner is reminded to add a recording. */
const REMIND_DAYS = 30;

export const seriesOf = (t: TrainingRow): Series =>
  ({ startsAt: new Date(t.starts_at), minutes: t.minutes, repeats: t.repeats, timeZone: t.time_zone });

export async function getTrainings(admin: SupabaseClient, isOwner: boolean): Promise<{
  live: LiveTraining[]; recordings: Recording[]; toRecord?: TrainingToRecord[];
}> {
  const [{ data: t, error: e1 }, { data: r, error: e2 }] = await Promise.all([
    admin.from("community_trainings").select("*").limit(200),
    admin.from("community_recordings").select("*").order("held_at", { ascending: false }).limit(300),
  ]);
  if (e1 || e2) throw new Error((e1 ?? e2)!.message);
  const trainings = (t ?? []) as TrainingRow[];
  const recordings = (r ?? []) as RecordingRow[];

  const live = trainings.flatMap((x): LiveTraining[] => {
    const next = nextOccurrence(seriesOf(x));
    return next ? [{
      id: x.id, title: x.title, startsAt: x.starts_at, next: next.toISOString(), minutes: x.minutes, repeats: x.repeats,
      timeZone: x.time_zone, link: x.join_url, passcode: x.passcode,
    }] : [];
  }).sort((a, b) => a.next.localeCompare(b.next));

  const shaped = recordings.filter((x) => x.url)
    .map((x): Recording => ({ id: x.id, title: x.title, at: x.held_at, link: x.url!, passcode: x.passcode }));
  if (!isOwner) return { live, recordings: shaped };

  const done = new Set(recordings.map((x) => `${x.training_id}|${Date.parse(x.held_at)}`));
  const toRecord = trainings.flatMap((x) =>
    pastOccurrences(seriesOf(x), REMIND_DAYS).filter((at) => !done.has(`${x.id}|${at.getTime()}`))
      .map((at): TrainingToRecord => ({ trainingId: x.id, title: x.title, at: at.toISOString() })),
  ).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
  return { live, recordings: shaped, toRecord };
}
