import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { CONSENT_TEXT, CONSENT_VERSION, GROUP_RULES, MAX_JOIN_NOTE, RULES_VERSION } from "@/lib/community/consent";
import { getMembers } from "@/lib/community/members";
import { afterApproval, afterJoinRequest } from "@/lib/community/notify";
import { getViewer, removePhotos } from "@/lib/community/store";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** GET → the owner's lists: who is asking, who is in, who was declined or removed. */
export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  if (!viewer.isOwner) return fail("You can't do that.", 403);
  try {
    return NextResponse.json(await getMembers(createAdminClient()));
  } catch (e) {
    console.error("[community] members not loaded:", e instanceof Error ? e.message : e);
    return fail("The member list didn't load. Please try again.", 500);
  }
}

/**
 * POST /api/community/member { action }
 *   join { note, version, rulesVersion } — asks to join: saves the rules and consent they agreed to, and emails the owner
 *   agree       — newer consent wording, for someone already in
 *   leave       — takes back the request or the consent; their posts, replies, likes and photos are deleted
 *   close-invite — hides the invitation card on Home
 *   emails-on / emails-off — emails when someone replies
 *   approve / decline { userId } — the owner only. Declining someone who is in removes them.
 *   block / unblock { userId } — the owner only: may read, not post
 */
export async function POST(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return fail("Please sign in again.", 401);
  const admin = createAdminClient();
  const b = (await req.json().catch(() => ({}))) as { action?: string; userId?: string; version?: string; rulesVersion?: string; note?: string };
  const { action, userId } = b;
  const now = new Date().toISOString();
  const save = (fields: Record<string, unknown>, id = viewer.id) =>
    admin.from("community_members").upsert({ user_id: id, ...fields }, { onConflict: "user_id" });

  // Leaving is open to anyone, whatever their plan is now: it takes back their consent.
  if (!viewer.paid && action !== "leave") return fail("Community & Support comes with a paid plan.", 403);
  // An old tab may be showing older words than the ones that would be saved.
  const stale = b.version !== CONSENT_VERSION || (action === "join" && b.rulesVersion !== RULES_VERSION);
  const about = !!userId && /^[0-9a-f-]{36}$/i.test(userId) && userId !== viewer.id ? userId : null;

  let error: { message: string } | null = null;
  switch (action) {
    case "join": {
      if (viewer.me.membership === "in") break;
      if (viewer.me.membership === "declined") return fail("We can't add you right now. Email support@sparkreels.ai if you think this is a mistake.", 403);
      if (stale) return fail("This page is out of date. Refresh it and try again.", 409);
      const note = String(b.note ?? "").trim().slice(0, MAX_JOIN_NOTE);
      ({ error } = await save({
        requested_at: now, join_note: note || null, approved_at: null, left_at: null,
        consented_at: now, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT,
        rules_version: RULES_VERSION, rules_text: GROUP_RULES.map((r, i) => `${i + 1}. ${r.title}. ${r.text}`).join("\n"),
      }));
      if (!error && viewer.me.membership === "none") {
        waitUntil(afterJoinRequest(admin, viewer.id, note).catch((e) => console.error("[community] join alert:", e instanceof Error ? e.message : e)));
      }
      break;
    }
    case "agree":
      if (viewer.me.membership !== "in") return fail("Ask to join the Community first.", 403);
      if (stale) return fail("This page is out of date. Refresh it and try again.", 409);
      ({ error } = await save({ consented_at: now, consent_version: CONSENT_VERSION, consent_text: CONSENT_TEXT }));
      break;
    case "leave": {
      // Consent first, so nothing new can be posted while the rest is removed.
      ({ error } = await save({ consented_at: null, requested_at: null, approved_at: null, join_note: null, left_at: now }));
      if (error) break;
      const { data: posts } = await admin.from("community_posts").select("photos").eq("user_id", viewer.id);
      const gone = await Promise.all([
        admin.from("community_posts").delete().eq("user_id", viewer.id),
        admin.from("community_replies").delete().eq("user_id", viewer.id),
        admin.from("community_likes").delete().eq("user_id", viewer.id),
      ]);
      error = gone.find((g) => g.error)?.error ?? null;
      if (!error) await removePhotos(admin, ((posts ?? []) as { photos: string[] }[]).flatMap((p) => p.photos));
      break;
    }
    case "close-invite":
      ({ error } = await save({ card_closed_at: now }));
      break;
    case "emails-on":
    case "emails-off":
      ({ error } = await save({ reply_emails: action === "emails-on" }));
      break;
    case "approve": {
      if (!viewer.isOwner || !about) return fail("You can't do that.", 403);
      // Only someone who asked, and hasn't taken it back since.
      const { data, error: e } = await admin.from("community_members").update({ approved_at: now, declined_at: null })
        .eq("user_id", about).not("requested_at", "is", null).not("consented_at", "is", null)
        .or("approved_at.is.null,declined_at.not.is.null").select("user_id");
      error = e;
      if (!error && !data?.length) return fail("They took back their request.", 409);
      if (!error) waitUntil(afterApproval(admin, about).catch((x) => console.error("[community] approval email:", x instanceof Error ? x.message : x)));
      break;
    }
    case "decline":
      if (!viewer.isOwner || !about) return fail("You can't do that.", 403);
      ({ error } = await admin.from("community_members").update({ declined_at: now, approved_at: null }).eq("user_id", about));
      break;
    case "block":
    case "unblock":
      if (!viewer.isOwner || !about) return fail("You can't do that.", 403);
      ({ error } = await save({ blocked_at: action === "block" ? now : null }, about));
      break;
    default:
      return fail("Unknown action.", 400);
  }
  if (error) {
    console.error(`[community] member ${action} failed:`, error.message);
    return fail("That didn't go through. Please try again.", 500);
  }
  return NextResponse.json({ ok: true });
}
