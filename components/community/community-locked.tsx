import { LockedFeature } from "@/components/access/locked-feature";
import { HelpNow } from "@/components/community/help-now";
import { TakeBack } from "@/components/community/take-back";
import { getServerAccess } from "@/lib/access-server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Community & Support for an account without a paid plan (2026-12-19, the
 * owner's rule). Help stays open to everyone: Ask Sparklee and support@.
 * Someone whose plan ended can still take back what they posted.
 */
export async function CommunityLocked() {
  const { userId } = await getServerAccess();
  const admin = createAdminClient();
  const [{ data: m }, { data: r }] = userId
    ? await Promise.all([
        admin.from("community_members").select("consented_at").eq("user_id", userId).maybeSingle(),
        admin.from("community_reviews").select("id").eq("user_id", userId).maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const joined = !!(m as { consented_at: string | null } | null)?.consented_at;

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4 pb-10">
      <h1 className="font-display text-[28px] font-bold leading-tight text-spark-ink">Community &amp; Support</h1>
      <LockedFeature
        className="w-full !max-w-none"
        title="Available with a SparkReels plan"
        body="Meet other agents, join live trainings, watch the recordings, and get every how-to guide."
      />
      <HelpNow sparklee />
      {(joined || !!r) && <TakeBack posts={joined} review={!!r} />}
    </div>
  );
}
