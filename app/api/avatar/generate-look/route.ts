import { hasAdminPerks } from "@/lib/utils/roles";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateAvatarLook, getAvatarLooks } from "@/lib/api/heygen";
import { canAccessFeature, getAccessLevel } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { ALLOWANCE_SELECT, availableFor, chargeOneVideo } from "@/lib/utils/video-allowance";

/** Free new looks (photo looks and twin outfits) each calendar month. */
const FREE_LOOKS = 10;

/**
 * POST /api/avatar/generate-look
 * Body: { avatarId: string, prompt: string, name?: string }  — a photo avatar look
 *    or { twin: true, prompt: string, name?: string }       — a Digital Twin outfit
 *
 * Billing:
 *   - First FREE_LOOKS (10) looks generated in a calendar month: free
 *   - Additional looks: one SHORT video from the allowance
 *   - Nothing left: 402 with { upgrade: true }
 *   - Admins bypass all billing checks
 *
 * This route used to read and write profiles.credits_remaining by hand, which
 * is only the PLAN short balance. Purchased short videos never expire and are
 * spent by every other route, so someone holding three bought videos was
 * refused here and told to upgrade — while /billing and /dashboard both
 * showed the three they owned. It now goes through the same allowance the
 * renderer uses, so what a look costs and what the app says you have are the
 * same number.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  /** A new outfit for the Digital Twin (2026-10-28) rather than the photo avatar. */
  let forTwin = body.twin === true;
  const prompt = body.prompt as string | undefined;

  if (!prompt || prompt.trim().length < 10) {
    return NextResponse.json({ error: "prompt must be at least 10 characters" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select(`role, subscription_tier, look_gen_count, look_gen_period, heygen_photo_id, heygen_digital_twin_look_id, heygen_twin2_look_id, twin_outfit_look_ids, ${ALLOWANCE_SELECT}`)
    .eq("id", user.id)
    .single();

  if (!profile) return NextResponse.json({ error: "Profile not found" }, { status: 404 });

  /**
   * The Create page's Generate new look sends whatever look is selected
   * (2026-11-10). When that is one of the twins, or an outfit made from one,
   * it becomes a twin outfit, as in Settings, instead of "not on your account".
   */
  if (!forTwin && typeof body.avatarId === "string") {
    const t = profile as unknown as { heygen_digital_twin_look_id: string | null; heygen_twin2_look_id: string | null; twin_outfit_look_ids: string[] | null };
    const asked = body.avatarId as string;
    if (asked === t.heygen_twin2_look_id) { forTwin = true; body.slot = 2; }
    else if (asked === t.heygen_digital_twin_look_id || (t.twin_outfit_look_ids ?? []).includes(asked)) { forTwin = true; body.slot = 1; }
  }
  const name = (body.name as string | undefined)
    || `${forTwin ? "Twin outfit" : "New Look"} ${new Date().toLocaleDateString()}`;

  /**
   * Which look the new one starts from, decided here and not trusted from the
   * browser (every customer's looks are on one HeyGen account). The twin's
   * outfits always start from the twin itself; a photo look must be one of
   * this account's own.
   */
  const p = profile as unknown as {
    heygen_photo_id: string | null; heygen_digital_twin_look_id: string | null;
    heygen_twin2_look_id: string | null; twin_outfit_look_ids: string[] | null;
  };
  let avatarId: string | undefined;
  if (forTwin) {
    // Twin outfits are paid plans only (2026-10-28, the owner's call).
    if (!canAccessFeature(getAccessLevel(profile as never), "twin_outfits")) {
      return NextResponse.json(
        { error: "Outfits for your Digital Twin come with a SparkReels plan. See plans in Settings → Billing.", code: "paid_plan_required" },
        { status: 403 },
      );
    }
    // From either twin (2026-10-29): { twin: true, slot: 2 } for the second.
    avatarId = (String(body.slot) === "2" ? p.heygen_twin2_look_id : p.heygen_digital_twin_look_id) ?? undefined;
    if (!avatarId) {
      return NextResponse.json({ error: "Make your Digital Twin first, then add outfits to it." }, { status: 400 });
    }
  } else {
    const asked = body.avatarId as string | undefined;
    if (!asked) return NextResponse.json({ error: "avatarId required" }, { status: 400 });
    const own = p.heygen_photo_id ? (await getAvatarLooks(p.heygen_photo_id).catch(() => [])).map((l) => l.id) : [];
    if (!own.includes(asked)) {
      return NextResponse.json({ error: "That look isn't on your account." }, { status: 403 });
    }
    avatarId = asked;
  }

  const isAdmin = hasAdminPerks(profile.role as string | null);
  const currentPeriod = new Date().toISOString().slice(0, 7); // "YYYY-MM"
  const isNewPeriod = (profile.look_gen_period as string) !== currentPeriod;
  const usedThisMonth = isNewPeriod ? 0 : (profile.look_gen_count as number);

  // FREE_LOOKS a month (10 since 2026-12-01, the owner's call: a look costs
  // about $1.32), then one short video per look — plan balance first, then
  // purchased, exactly as a render spends them.
  const isFree = usedThisMonth < FREE_LOOKS;
  if (!isAdmin && !isFree) {
    if (availableFor(profile, "short") < 1) {
      return NextResponse.json(
        {
          error:
            `You've used your ${FREE_LOOKS} free looks this month. Another one uses a short video, and you have none left.`,
          upgrade: true,
        },
        { status: 402 },
      );
    }
  }

  try {
    const look = await generateAvatarLook(avatarId, prompt.trim(), name);

    // Recorded as the twin's, so it gets the twin's approval, plan rules and
    // horizontal backgrounds. Service role: the column is server-only (089).
    if (forTwin && look?.id) {
      await admin
        .from("profiles")
        .update({ twin_outfit_look_ids: [...(p.twin_outfit_look_ids ?? []), look.id] })
        .eq("id", user.id);
    }

    // Update usage counters
    if (!isAdmin) {
      const creditCost = isFree ? 0 : 1;
      // The counter and the charge are separate writes now: the charge is
      // conditional on the balance being unchanged (see chargeOneVideo), so
      // two looks started at once cannot spend the same video twice.
      if (creditCost > 0) await chargeOneVideo(admin, user.id, "short");
      await admin
        .from("profiles")
        .update({
          look_gen_count: usedThisMonth + 1,
          look_gen_period: currentPeriod,
        })
        .eq("id", user.id);

      await admin.from("api_usage_log").insert({
        user_id: user.id,
        api_provider: "heygen",
        endpoint: "generate_look",
        credits_used: creditCost,
        response_status: 200,
      });
    }

    return NextResponse.json({
      look,
      freeUsed: isAdmin || isFree,
    });
  } catch (err) {
    console.error("[generate-look] POST error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Look generation failed" },
      { status: 422 },
    );
  }
}
