import { hasAdminPerks } from "@/lib/utils/roles";

/**
 * Which plans unlock which features.
 *
 * Digital twins were switched off on 2026-09-01 on the belief that per-customer
 * twins needed HeyGen's Enterprise API, after the API refused a second twin in
 * July. On 2026-10-19 HeyGen support confirmed to the owner that API-created
 * twins need no Enterprise plan and no web slots ($2.13 each), and they are on
 * for every plan again (DIGITAL_TWIN_TIERS below).
 *
 * Photo avatars are unaffected and are what every customer's videos use: $1.00
 * per creation on this plan, available to everyone, and already set up for the
 * users who have one.
 *
 * Empty rather than deleted. The gate is applied at creation, at render time
 * and in the settings UI, and leaving one definition in place — still passing
 * for admins, who hold the account's own slot — keeps those three agreeing.
 * Restoring the feature is this list, not a hunt through three files.
 */
/**
 * Every plan since 2026-10-19, the owner's call, after HeyGen confirmed that
 * twins created through the API need no Enterprise plan and no web slots:
 * $2.13 each, rendered by the second. A twin bills like a photo avatar on
 * Avatar III ($0.99/min, measured on the owner's bill) and in Video Agent
 * ($0.097/sec). See docs/heygen-pricing.md. In July the API did refuse a
 * second twin ("resource_limit_reached"); the creation route now tells support
 * at once if that comes back.
 *
 * The list names the tiers profiles.subscription_tier really holds. It said
 * "free", "pro", "agency" until 2026-10-20, which left out Creator ("starter")
 * and Producer ("agent"): paying customers on those plans were refused a twin
 * while free accounts got one.
 */
/*
 * Producer only since 2026-12-04, the owner's call: every approved twin holds
 * one of the video provider's 5 shared slots, and they ran out. "pro" and
 * "agency" are the old higher tiers, kept so nobody above Producer loses it.
 * An account with the 'twin' plan perk (profiles.plan_perks) passes on any
 * plan; Abby has it, on Creator, because she helps build the app.
 */
export const DIGITAL_TWIN_TIERS: readonly string[] = ["agent", "pro", "agency"];

/** Extras one account has on top of its plan (profiles.plan_perks, migration 128). */
export type PlanPerks = readonly string[] | null | undefined;
// 'scenes_unlimited' and 'images_unlimited' (2026-12-10, the owner's call for
// Abby): no daily cap on AI scenes behind the camera, no monthly cap on AI images.
export const hasPerk = (perks: PlanPerks, perk: "twin" | "circle_unlimited" | "scenes_unlimited" | "images_unlimited"): boolean =>
  Array.isArray(perks) && perks.includes(perk);

/** Every paying plan: Creator, Producer, Influencer (and the old agency tier). */
export const PAID_TIERS: readonly string[] = ["starter", "agent", "pro", "agency"];

/**
 * A Digital Twin in "Avatar video" (the full-screen Video Agent video) is for
 * paid plans; on the free plan the twin works in "Avatar in circle" (2026-10-20,
 * the owner's call). Admins always pass.
 */
export function canUseTwinInFullVideo(tier: string | null | undefined, role?: string | null, perks?: PlanPerks): boolean {
  if (hasAdminPerks(role)) return true;
  if (!canUseDigitalTwin(tier, role, perks)) return false;
  return PAID_TIERS.includes(tier ?? "free");
}

/** Said when the render refuses a twin in Avatar video. No vendor names. */
export const TWIN_FULL_VIDEO_MESSAGE =
  "Your Digital Twin comes with the Producer plan. See plans in Billing.";

export function canUseDigitalTwin(tier: string | null | undefined, role?: string | null, perks?: PlanPerks): boolean {
  if (hasAdminPerks(role)) return true;
  if (hasPerk(perks, "twin")) return true;
  return DIGITAL_TWIN_TIERS.includes(tier ?? "free");
}

/** Said when a twin is refused on a plan without it (2026-12-04). No vendor names. */
export const DIGITAL_TWIN_UPGRADE_MESSAGE =
  "Your Digital Twin comes with the Producer plan. See plans in Billing.";
