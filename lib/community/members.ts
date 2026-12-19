import type { SupabaseClient } from "@supabase/supabase-js";
import { getAccessLevel, type AccessLevel } from "@/lib/access";
import { PROFILE_COLS, memberAuthor, type ProfileRow } from "@/lib/community/store";
import type { MemberPerson, MembersList } from "@/lib/community/types";

/**
 * Who asked to join, who is in, and who was turned away, for the owner
 * (2026-12-19). Each with what tells an active agent from an idle one: the
 * plan, how many videos, and the last day they were here.
 */
interface Row {
  user_id: string; consented_at: string | null; requested_at: string | null; join_note: string | null;
  approved_at: string | null; declined_at: string | null;
}

const PLAN: Record<AccessLevel, string> = {
  visitor: "", free: "Free account", creator: "Creator plan", producer: "Producer plan", influencer: "Influencer plan", admin: "SparkReels Team",
};

export async function getMembers(admin: SupabaseClient): Promise<MembersList> {
  const { data, error } = await admin.from("community_members")
    .select("user_id, consented_at, requested_at, join_note, approved_at, declined_at")
    .or("requested_at.not.is.null,declined_at.not.is.null").order("requested_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];
  if (!rows.length) return { asking: [], members: [], out: [] };

  const ids = rows.map((r) => r.user_id);
  const [{ data: profiles }, { data: days }, counts] = await Promise.all([
    admin.from("profiles").select(`${PROFILE_COLS}, last_active_at`).in("id", ids),
    admin.from("app_time_daily").select("user_id, last_seen").in("user_id", ids).order("last_seen", { ascending: false }).limit(5000),
    Promise.all(ids.map(async (id) => {
      const { count } = await admin.from("generated_videos").select("id", { count: "exact", head: true }).eq("user_id", id);
      return [id, count ?? 0] as const;
    })),
  ]);
  const people = new Map(((profiles ?? []) as (ProfileRow & { last_active_at: string | null })[]).map((p) => [p.id, p]));
  const videos = new Map(counts);
  const seen = new Map<string, string>();
  for (const d of (days ?? []) as { user_id: string; last_seen: string }[]) if (!seen.has(d.user_id)) seen.set(d.user_id, d.last_seen);

  const shape = (r: Row): MemberPerson => {
    const p = people.get(r.user_id);
    const { town, photo, name } = memberAuthor(p);
    return {
      userId: r.user_id,
      // Only the owner sees this list, so the whole name and the email.
      name: p?.full_name?.trim() || name,
      email: p?.email ?? "",
      town, photo,
      plan: PLAN[getAccessLevel(p ?? {})],
      videos: videos.get(r.user_id) ?? 0,
      lastHere: seen.get(r.user_id) ?? p?.last_active_at ?? null,
      note: r.join_note ?? "",
    };
  };
  return {
    asking: rows.filter((r) => r.requested_at && r.consented_at && !r.approved_at && !r.declined_at).map(shape).reverse(),
    members: rows.filter((r) => r.approved_at && !r.declined_at).map(shape),
    out: rows.filter((r) => r.declined_at).map(shape),
  };
}
