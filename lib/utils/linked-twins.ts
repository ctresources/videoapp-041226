import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Digital Twins shared between linked accounts (2026-12-12, the owner's ask:
 * one person, two accounts, a twin on each, either usable on both).
 *
 * Only accounts linked under Settings → Your accounts, which only someone
 * signed in to both can do (lib/accounts/links.ts), and only twins already
 * approved. Every twin sits on the one HeyGen workspace, so a linked
 * account's twin renders from this account as it is: no copy, no new slot.
 */
export interface LinkedTwin {
  lookId: string;
  groupId: string | null;
  /** Filmed upright (null = not known, treated as upright). */
  upright: boolean | null;
  ownerId: string;
  ownerName: string | null;
  /**
   * One of that account's AI outfits of its twin (2026-12-16, the owner's
   * ask: the outfit she made on one account didn't show on the other). Its
   * shape is HeyGen's, as for the account's own outfits, and its group is
   * whichever of the twins' groups lists it.
   */
  outfit?: boolean;
}

export async function linkedTwins(admin: SupabaseClient, userId: string): Promise<LinkedTwin[]> {
  const { data: links } = await admin
    .from("account_links")
    .select("user_a, user_b")
    .or(`user_a.eq.${userId},user_b.eq.${userId}`);
  const ids = ((links ?? []) as { user_a: string; user_b: string }[])
    .map((r) => (r.user_a === userId ? r.user_b : r.user_a));
  if (ids.length === 0) return [];

  const { data } = await admin
    .from("profiles")
    .select("id, full_name, heygen_digital_twin_look_id, heygen_digital_twin_group_id, twin_upright, twin_consent_needed, heygen_twin2_look_id, heygen_twin2_group_id, twin2_upright, twin2_consent_needed, twin_outfit_look_ids")
    .in("id", ids);
  type Row = {
    id: string; full_name: string | null;
    heygen_digital_twin_look_id: string | null; heygen_digital_twin_group_id: string | null; twin_upright: boolean | null; twin_consent_needed: boolean | null;
    heygen_twin2_look_id: string | null; heygen_twin2_group_id: string | null; twin2_upright: boolean | null; twin2_consent_needed: boolean | null;
    twin_outfit_look_ids: string[] | null;
  };
  const out: LinkedTwin[] = [];
  for (const p of (data ?? []) as Row[]) {
    if (p.heygen_digital_twin_look_id && !p.twin_consent_needed) {
      out.push({ lookId: p.heygen_digital_twin_look_id, groupId: p.heygen_digital_twin_group_id, upright: p.twin_upright, ownerId: p.id, ownerName: p.full_name });
    }
    if (p.heygen_twin2_look_id && !p.twin2_consent_needed) {
      out.push({ lookId: p.heygen_twin2_look_id, groupId: p.heygen_twin2_group_id, upright: p.twin2_upright, ownerId: p.id, ownerName: p.full_name });
    }
    // Its outfits, once every twin it has is approved: an outfit moves with
    // its twin's motion, so it is no further along than the twin is.
    const pending = (p.heygen_digital_twin_look_id && p.twin_consent_needed) || (p.heygen_twin2_look_id && p.twin2_consent_needed);
    const hasTwin = !!(p.heygen_digital_twin_look_id || p.heygen_twin2_look_id);
    if (hasTwin && !pending) {
      for (const id of p.twin_outfit_look_ids ?? []) {
        if (id) out.push({ lookId: id, groupId: null, upright: null, ownerId: p.id, ownerName: p.full_name, outfit: true });
      }
    }
  }
  return out;
}
