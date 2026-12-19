import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROFILE_COLS, memberAuthor, type ProfileRow } from "@/lib/community/store";
import type { OwnerReview, SiteReview } from "@/lib/community/types";

/**
 * Reviews members leave in Community & Support (2026-12-19). Private to the
 * owner, unless the member ticked the box to have it shown AND the owner
 * picked it; only then is it on the website, always in the member's own words.
 */
export interface ReviewRow {
  id: string; user_id: string; stars: number; body: string; may_show: boolean; shown_at: string | null; updated_at: string;
}
export const REVIEW_COLS = "id, user_id, stars, body, may_show, shown_at, updated_at";

async function withNames(admin: SupabaseClient, rows: ReviewRow[]): Promise<OwnerReview[]> {
  if (!rows.length) return [];
  const { data } = await admin.from("profiles").select(PROFILE_COLS).in("id", rows.map((r) => r.user_id));
  const people = new Map(((data ?? []) as ProfileRow[]).map((p) => [p.id, p]));
  return rows.map((r) => {
    const { name, town, photo } = memberAuthor(people.get(r.user_id));
    return { id: r.id, name, town, photo, stars: r.stars, body: r.body, mayShow: r.may_show, onSite: r.may_show && !!r.shown_at, at: r.updated_at };
  });
}

/** The owner's list, newest first. */
export async function allReviews(admin: SupabaseClient): Promise<OwnerReview[]> {
  const { data, error } = await admin.from("community_reviews").select(REVIEW_COLS).order("updated_at", { ascending: false }).limit(300);
  if (error) throw new Error(error.message);
  return withNames(admin, (data ?? []) as ReviewRow[]);
}

/** What the home page shows: both yeses, the newest picks first. Empty hides the section. */
export async function siteReviews(): Promise<SiteReview[]> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("community_reviews").select(REVIEW_COLS)
      .eq("may_show", true).not("shown_at", "is", null).order("shown_at", { ascending: false }).limit(9);
    if (error) throw new Error(error.message);
    return (await withNames(admin, (data ?? []) as ReviewRow[]))
      .map(({ id, name, town, photo, stars, body }) => ({ id, name, town, photo, stars, body }));
  } catch (e) {
    console.error("[reviews] not shown on the home page:", e instanceof Error ? e.message : e);
    return [];
  }
}
