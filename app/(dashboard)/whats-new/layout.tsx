import { FeatureGate } from "@/components/access/feature-gate";
import { CommunityLocked } from "@/components/community/community-locked";

/** What's New: paid plans only (2026-12-19, the owner's rule). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="whats_new" fallback={<CommunityLocked />}>{children}</FeatureGate>;
}
