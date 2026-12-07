import { FeatureGate } from "@/components/access/feature-gate";

/** Paid plans only, like AutoSparks (lib/access.ts); a free account sees the Locked card. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="autosparks" name="HaloSparks">{children}</FeatureGate>;
}
