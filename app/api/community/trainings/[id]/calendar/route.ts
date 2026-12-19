import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { calendarFile } from "@/lib/community/calendar-file";
import { nextOccurrence } from "@/lib/community/schedule";
import { getViewer } from "@/lib/community/store";
import { seriesOf, type TrainingRow } from "@/lib/community/trainings";

export const dynamic = "force-dynamic";

/** GET /api/community/trainings/<id>/calendar → an .ics file for Apple Calendar and Outlook. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (!(await getViewer())) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { data } = /^[0-9a-f-]{36}$/i.test(params.id)
    ? await createAdminClient().from("community_trainings").select("*").eq("id", params.id).maybeSingle()
    : { data: null };
  const t = data as TrainingRow | null;
  const series = t && seriesOf(t);
  const next = series && nextOccurrence(series);
  if (!t || !series || !next) return NextResponse.json({ error: "That training isn't here anymore." }, { status: 404 });
  return new NextResponse(calendarFile({ id: t.id, title: t.title, link: t.join_url, passcode: t.passcode, next, series }), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="sparkreels-training.ics"' },
  });
}
