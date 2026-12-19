import { FeatureGate } from "@/components/access/feature-gate";
import { CommunityLocked } from "@/components/community/community-locked";

/** Community, Trainings and Reviews: paid plans only (2026-12-19, the owner's rule). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="community" fallback={<CommunityLocked />}>{children}</FeatureGate>;
}
