import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAvatarConsentUrl } from "@/lib/api/heygen";
import { notifyTwinSlotsFull } from "@/lib/email";
import { NextRequest, NextResponse } from "next/server";

/** Shown to the customer when the shared workspace has no free twin slot. */
const SLOTS_FULL_MESSAGE =
  "Your Digital Twin is ready, but we need to finish one step on our side before you can approve it. We've been told and will email you soon. Nothing was charged.";

/**
 * POST /api/avatar/consent
 * Initiates the HeyGen consent flow for the user's avatar group.
 * Returns { url } — open this in a new tab for the user to approve.
 * Body: { reroute_url?: string }
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("heygen_photo_id, heygen_digital_twin_group_id, heygen_twin2_group_id")
    .eq("id", user.id)
    .single();

  const body = await req.json().catch(() => ({}));
  // Which twin, for the support email: Settings sends the group itself.
  let twinSlot: 1 | 2 = String(body.slot) === "2" ? 2 : 1;
  try {
    // Allow caller to override the group (e.g., Digital Twin group vs photo avatar group)
    // { twin: true } asks for the Digital Twin's own group (2026-10-23);
    // { twin: true, slot: 2 } the second twin's (2026-10-29).
    const p = profile as { heygen_photo_id: string | null; heygen_digital_twin_group_id: string | null; heygen_twin2_group_id: string | null } | null;
    const twinGroup = String(body.slot) === "2" ? p?.heygen_twin2_group_id : p?.heygen_digital_twin_group_id;
    const groupId = (body.group_id as string | undefined)
      || (body.twin === true ? twinGroup : null)
      || p?.heygen_photo_id;
    if (!groupId) return NextResponse.json({ error: "No avatar group found" }, { status: 400 });
    // Only this account's own avatars (2026-10-29): every customer's are on one HeyGen account.
    const own = [p?.heygen_photo_id, p?.heygen_digital_twin_group_id, p?.heygen_twin2_group_id].filter(Boolean);
    if (!own.includes(groupId)) return NextResponse.json({ error: "That avatar isn't on your account." }, { status: 403 });
    if (groupId === p?.heygen_twin2_group_id) twinSlot = 2;
    const url = await getAvatarConsentUrl(groupId, body.reroute_url);
    return NextResponse.json({ url });
  } catch (err) {
    console.error("[avatar-consent] Error:", err);
    const raw = err instanceof Error ? err.message : String(err);

    /**
     * Every verified twin slot on the shared workspace is in use (2026-12-04,
     * Abby Vellucci, who saw the provider's raw error three times). The
     * customer gets a plain message; support hears once a day per customer,
     * since the fix is ours: free a slot or buy one.
     */
    if (/resource_limit_reached|verified avatar slots/i.test(raw)) {
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const { count } = await admin.from("api_usage_log").select("id", { count: "exact", head: true })
        .eq("user_id", user.id).eq("endpoint", "twin-slots-full").gte("created_at", since);
      if (!count) {
        await admin.from("api_usage_log").insert({
          user_id: user.id, api_provider: "heygen", endpoint: "twin-slots-full", credits_used: 0, response_status: 409,
        });
        // Awaited: a serverless reply can end the function before a fire-and-forget send.
        await notifyTwinSlotsFull({ userEmail: user.email ?? user.id, slot: twinSlot, detail: raw });
      }
      return NextResponse.json({ error: SLOTS_FULL_MESSAGE, code: "twin_slots_full" }, { status: 409 });
    }

    return NextResponse.json(
      { error: "We couldn't open the approval just now. Try again in a minute." },
      { status: 422 },
    );
  }
}
