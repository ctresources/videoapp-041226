import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getViewer } from "@/lib/community/store";
import { nextOccurrence, readLink } from "@/lib/community/schedule";
import { getTrainings, seriesOf, type TrainingRow } from "@/lib/community/trainings";
import { isValidTimeZone, zonedToUtc } from "@/lib/utils/time-zone";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const REPEATS = ["once", "weekly", "monthly"];

/** GET /api/community/trainings → { me, live, recordings } and, for the owner, toRecord. */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  try {
    return NextResponse.json({ me: viewer.me, ...(await getTrainings(createAdminClient(), viewer.isOwner)) });
  } catch (e) {
    console.error("[trainings] not loaded:", e instanceof Error ? e.message : e);
    return fail("Trainings didn't load. Please try again.", 500);
  }
}

/** POST { id?, title, date, time, timeZone, minutes, repeats, link } — the owner adds one, or changes the one with that id. */
export async function POST(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const title = String(b.title ?? "").trim().slice(0, 140);
  const date = String(b.date ?? ""), time = String(b.time ?? ""), repeats = String(b.repeats ?? "once");
  const minutes = Number(b.minutes);
  if (!title) return fail("Add a title.", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || !isValidTimeZone(b.timeZone)) return fail("Pick a date and time.", 400);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480 || !REPEATS.includes(repeats)) return fail("Check the length and how often it repeats.", 400);
  const startsAt = zonedToUtc(date, time, b.timeZone);
  if (Number.isNaN(startsAt.getTime())) return fail("Pick a date and time.", 400);
  if (repeats === "once" && startsAt.getTime() + minutes * 60_000 < Date.now()) {
    return fail("That time has passed. To share a past training, use Add a recording.", 400);
  }
  const link = readLink(String(b.link ?? ""));
  if (!link) return fail("Paste the Zoom or Google Meet link. It starts with https://", 400);

  const row = { title, starts_at: startsAt.toISOString(), minutes, repeats, time_zone: b.timeZone, join_url: link.url, passcode: link.passcode };
  const admin = createAdminClient();
  const id = typeof b.id === "string" && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null;
  if (id) {
    // Day and time left as they were: the series keeps its own start, so "the
    // last Tuesday" stays the last one, and finished dates still ask for a recording.
    const { data: old } = await admin.from("community_trainings").select("*").eq("id", id).maybeSingle();
    const was = old as TrainingRow | null;
    if (was && was.repeats === repeats && was.time_zone === b.timeZone
      && nextOccurrence(seriesOf(was))?.getTime() === startsAt.getTime()) row.starts_at = was.starts_at;
  }
  const { data, error } = id
    ? await admin.from("community_trainings").update(row).eq("id", id).select("id")
    : await admin.from("community_trainings").insert(row).select("id");
  if (error || !data?.length) {
    console.error("[trainings] not saved:", error?.message ?? "no such training");
    return fail("It didn't save. Please try again.", 500);
  }
  return NextResponse.json({ ok: true });
}

/** DELETE { id } — the owner takes one off. Its recordings stay. */
export async function DELETE(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return fail("That training isn't here anymore.", 404);
  const { error } = await createAdminClient().from("community_trainings").delete().eq("id", id);
  if (error) {
    console.error("[trainings] not removed:", error.message);
    return fail("It wasn't removed. Please try again.", 500);
  }
  return NextResponse.json({ ok: true });
}
