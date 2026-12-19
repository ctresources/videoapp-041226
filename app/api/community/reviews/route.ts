import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { admit } from "@/lib/community/admit";
import { MAX_REVIEW, REVIEW_CONSENT_TEXT } from "@/lib/community/consent";
import { REVIEW_COLS, allReviews, type ReviewRow } from "@/lib/community/reviews";
import { getViewer } from "@/lib/community/store";
import type { MyReview } from "@/lib/community/types";
import { sendCommunityAlert } from "@/lib/email";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const mineOf = (r: ReviewRow | null): MyReview | null =>
  r && { stars: r.stars, body: r.body, mayShow: r.may_show, onSite: r.may_show && !!r.shown_at };

/** GET → { me, mine } for a member; { me, mine: null, all } for the owner. */
export async function GET() {
  const { viewer, refused } = await admit("paid");
  if (refused) return refused;
  const admin = createAdminClient();
  try {
    if (viewer.isOwner) return NextResponse.json({ me: viewer.me, mine: null, all: await allReviews(admin) });
    const { data, error } = await admin.from("community_reviews").select(REVIEW_COLS).eq("user_id", viewer.id).maybeSingle();
    if (error) throw new Error(error.message);
    return NextResponse.json({ me: viewer.me, mine: mineOf(data as ReviewRow | null) });
  } catch (e) {
    console.error("[reviews] not loaded:", e instanceof Error ? e.message : e);
    return fail("Reviews didn't load. Please try again.", 500);
  }
}

/**
 * POST { stars, body, mayShow } — a member's review, new or changed. A changed
 * one comes off the website until the owner picks it again: what is shown is
 * always what they read and chose.
 */
export async function POST(req: NextRequest) {
  const { viewer, refused } = await admit("paid");
  if (refused) return refused;
  if (viewer.isOwner) return fail("This is the SparkReels Team's account, so it can't leave a review.", 403);
  const b = (await req.json().catch(() => ({}))) as { stars?: number; body?: string; mayShow?: boolean };
  const stars = Number(b.stars);
  const body = String(b.body ?? "").replace(/\r\n/g, "\n").trim();
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return fail("Pick how many stars.", 400);
  if (!body) return fail("Write a few words first.", 400);
  if (body.length > MAX_REVIEW) return fail(`Please keep it under ${MAX_REVIEW.toLocaleString("en-US")} characters.`, 400);

  const now = new Date().toISOString();
  const mayShow = b.mayShow === true;
  const { data, error } = await createAdminClient().from("community_reviews").upsert({
    user_id: viewer.id, stars, body, may_show: mayShow,
    consent_text: mayShow ? REVIEW_CONSENT_TEXT : null, consented_at: mayShow ? now : null,
    shown_at: null, updated_at: now,
  }, { onConflict: "user_id" }).select(REVIEW_COLS).single();
  if (error || !data) {
    console.error("[reviews] not saved:", error?.message);
    return fail("Your review didn't save. Please try again.", 500);
  }
  revalidatePath("/");
  const who = viewer.me.author.name;
  waitUntil(sendCommunityAlert({
    subject: `New review: ${stars} star${stars === 1 ? "" : "s"} from ${who}`,
    intro: `${who}${viewer.email ? ` (${viewer.email})` : ""} left a review. ${mayShow ? "They agreed to have it shown on the website." : "They didn't agree to have it shown, so it's only for you."}`,
    quote: body, url: "https://www.sparkreels.ai/community/reviews", button: "See your reviews",
  }).catch((e) => console.error("[reviews] alert:", e instanceof Error ? e.message : e)));
  return NextResponse.json({ mine: mineOf(data as ReviewRow) });
}

/** PATCH { id, show } — the owner puts one on the website, or takes it off. */
export async function PATCH(req: NextRequest) {
  const { viewer, refused } = await admit("paid");
  if (refused) return refused;
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  const { id, show } = (await req.json().catch(() => ({}))) as { id?: string; show?: boolean };
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return fail("That review isn't here anymore.", 404);
  const { data, error } = await createAdminClient().from("community_reviews")
    .update({ shown_at: show === true ? new Date().toISOString() : null }).eq("id", id).eq("may_show", true).select("id");
  if (error) {
    console.error("[reviews] not changed:", error.message);
    return fail("That didn't go through. Please try again.", 500);
  }
  if (!data?.length) return fail("They haven't agreed to have this review shown.", 409);
  revalidatePath("/");
  return NextResponse.json({ ok: true });
}

/** DELETE — a member takes back their review, whatever their plan is now; it leaves the website too. */
export async function DELETE() {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  const { error } = await createAdminClient().from("community_reviews").delete().eq("user_id", viewer.id);
  if (error) {
    console.error("[reviews] not deleted:", error.message);
    return fail("It wasn't deleted. Please try again.", 500);
  }
  revalidatePath("/");
  return NextResponse.json({ ok: true });
}
