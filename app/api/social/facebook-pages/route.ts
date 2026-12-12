/**
 * The Facebook Pages an admin account posts to (2026-12-12, mockups/
 * two-facebook-pages.html).
 *
 * GET  — every Page the connected Facebook account manages, and the ones ticked.
 * POST { pages: string[] } — the ticked Pages, default first.
 *
 * Two or more: the posting service's saved Page is cleared, since it would
 * override the Page each post names. One: it becomes the saved Page again,
 * exactly as the "Posts to" picker did.
 */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SocialPublishError, getDestinations, profileUsername, setDestination, uploadPostConfigured } from "@/lib/api/upload-post";
import { savedFacebookPages } from "@/lib/social/facebook-pages";
import { hasAdminPerks } from "@/lib/utils/roles";

export const dynamic = "force-dynamic";

async function adminUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("profiles").select("role, social_profile_created_at").eq("id", user.id).maybeSingle();
  const p = data as { role: string | null; social_profile_created_at: string | null } | null;
  if (!hasAdminPerks(p?.role) || !p?.social_profile_created_at || !uploadPostConfigured()) return { user, admin, ok: false };
  return { user, admin, ok: true };
}

export async function GET() {
  const me = await adminUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!me.ok) return NextResponse.json({ options: [], chosen: [] });
  try {
    const dest = await getDestinations(profileUsername(me.user.id), "facebook");
    const saved = await savedFacebookPages(me.admin, me.user.id);
    const chosen = saved.length ? saved.map((p) => p.id) : dest.selected ? [dest.selected] : [];
    return NextResponse.json({ options: dest.options, chosen });
  } catch (err) {
    console.error("[social/facebook-pages] read:", err instanceof SocialPublishError ? err.raw ?? err.message : err);
    return NextResponse.json({ options: [], chosen: [] });
  }
}

export async function POST(req: NextRequest) {
  const me = await adminUser();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!me.ok) return NextResponse.json({ error: "Not available on this account." }, { status: 403 });

  const body = await req.json().catch(() => ({})) as { pages?: unknown };
  const asked = Array.from(new Set((Array.isArray(body.pages) ? body.pages : []).filter((p): p is string => typeof p === "string" && !!p)));
  if (!asked.length) return NextResponse.json({ error: "Tick at least one Page." }, { status: 400 });

  const username = profileUsername(me.user.id);
  try {
    const { options } = await getDestinations(username, "facebook");
    const pages = asked.map((id) => options.find((o) => o.id === id)).filter((o): o is { id: string; name: string } => !!o);
    if (pages.length !== asked.length) {
      return NextResponse.json({ error: "That isn't one of your Pages. Refresh the page and choose again." }, { status: 400 });
    }
    if (pages.length >= 2) {
      await setDestination(username, "facebook", null);
      await me.admin.from("profiles").update({ facebook_pages: pages }).eq("id", me.user.id);
    } else {
      await setDestination(username, "facebook", pages[0].id);
      await me.admin.from("profiles").update({ facebook_pages: null }).eq("id", me.user.id);
    }
    return NextResponse.json({ ok: true, chosen: pages.map((p) => p.id) });
  } catch (err) {
    console.error("[social/facebook-pages] save:", err instanceof SocialPublishError ? err.raw ?? err.message : err);
    return NextResponse.json({ error: "That couldn't be saved. Try again in a moment." }, { status: 502 });
  }
}
