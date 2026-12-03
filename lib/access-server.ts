import { createClient } from "@/lib/supabase/server";
import { canAccessFeature, getAccessLevel, type AccessLevel, type FeatureKey } from "@/lib/access";

/**
 * The signed-in account's access level, read on the server through the
 * caller's own session (profiles RLS lets a user read their own row).
 */
export async function getServerAccess(): Promise<{ level: AccessLevel; userId: string | null; createdAt: string | null }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { level: "visitor", userId: null, createdAt: null };
  const { data } = await supabase
    .from("profiles")
    .select("subscription_tier, role, created_at")
    .eq("id", user.id)
    .single();
  // A signed-in account whose profile can't be read is treated as free, never paid.
  const row = data as { subscription_tier: string | null; role: string | null; created_at: string | null } | null;
  return { level: getAccessLevel(row ?? {}), userId: user.id, createdAt: row?.created_at ?? null };
}

export async function serverCanAccess(feature: FeatureKey): Promise<boolean> {
  const { level } = await getServerAccess();
  return canAccessFeature(level, feature);
}
