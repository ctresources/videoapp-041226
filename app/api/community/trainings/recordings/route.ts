import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getViewer } from "@/lib/community/store";
import { readLink } from "@/lib/community/schedule";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const isId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x);

/**
 * POST { title, at, link, trainingId? } — the owner adds a recording.
 * POST { title, at, trainingId, none: true } — that training has none; stop asking.
 */
export async function POST(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  const b = (await req.json().catch(() => ({}))) as { title?: string; at?: string; link?: string; trainingId?: string; none?: boolean };
  const title = String(b.title ?? "").trim().slice(0, 140);
  const at = new Date(String(b.at ?? ""));
  if (!title) return fail("Add a title.", 400);
  if (Number.isNaN(at.getTime())) return fail("Pick the date it was held.", 400);
  const trainingId = isId(b.trainingId) ? b.trainingId : null;
  const none = b.none === true && !!trainingId;
  const link = none ? null : readLink(String(b.link ?? ""));
  if (!none && !link) return fail("Paste the recording's link. It starts with https://", 400);

  const row = { training_id: trainingId, title, held_at: at.toISOString(), url: link?.url ?? null, passcode: link?.passcode ?? null };
  const admin = createAdminClient();
  const { error } = trainingId
    ? await admin.from("community_recordings").upsert(row, { onConflict: "training_id,held_at" })
    : await admin.from("community_recordings").insert(row);
  if (error) {
    console.error("[trainings] recording not saved:", error.message);
    return fail("It didn't save. Please try again.", 500);
  }
  return NextResponse.json({ ok: true });
}

/** DELETE { id } — the owner takes a recording off the page. The file itself stays wherever it is. */
export async function DELETE(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!isId(id)) return fail("That recording isn't here anymore.", 404);
  const { error } = await createAdminClient().from("community_recordings").delete().eq("id", id);
  if (error) {
    console.error("[trainings] recording not removed:", error.message);
    return fail("It wasn't removed. Please try again.", 500);
  }
  return NextResponse.json({ ok: true });
}
