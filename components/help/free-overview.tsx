import Link from "next/link";
import { Lock, Mic, Sparkles, Video } from "lucide-react";
import { Card } from "@/components/ui/card";
import { UPGRADE_HREF } from "@/lib/access";
import { TrackedLink } from "@/components/access/tracked-link";

/**
 * How It Works for a free account (2026-10-28, the owner's brief, option A):
 * what SparkReels does, never how the paid workflows are set up. The locked
 * cards are names only; their guides are not in this page at all.
 *
 * Kept out of app/(dashboard)/help/page.tsx on purpose: scripts/build-guide.mjs
 * reads that file for Ask Sparklee, and this overview is not part of the guide.
 */

const BASICS = [
  {
    icon: Sparkles,
    title: "Ask Sparklee on Home",
    text: "Say or type what you want. Sparklee plans it, and nothing posts until you approve.",
  },
  {
    icon: Mic,
    title: "Create a Spark",
    text: "Start with an idea, article, URL, upload, or recording.",
  },
  {
    icon: Video,
    title: "Create Your Video",
    text: "Use your avatar or record yourself.",
  },
  {
    icon: Sparkles,
    title: "Create More From Your Spark",
    text: "Turn your Spark into more ways to connect, build trust, and stay visible.",
  },
];

// Every paid feature, by name only (2026-11-24, the owner's approved list).
const LOCKED = [
  "Cinematic AI Avatar",
  "Make Videos From Claude & ChatGPT",
  "Community & Live Trainings",
  "AutoSparks",
  "Website / Halo Content Workflow",
  "Halo Leads",
  "Seller Updates",
  "Social Auto-Publishing",
  "Advanced Publishing",
  "CRM Workflows",
  "BoldTrail Video Email",
  "Newsletter",
  "Review Video Emails",
  "Video Business Card",
  "Record My Screen",
  "Photo Touch-Up",
  "Moving Photos",
  "Outfits for Your Digital Twin",
  "AI Answer Blocks",
  "Advanced YouTube Tools",
  "Spark Insights",
  "AI Visibility",
  "Spark Calendar",
  "Affiliate Program",
];

export function FreeOverview() {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {BASICS.map(({ icon: Icon, title, text }) => (
          <Card key={title} padding="md" className="h-full">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-spark-amber-tint">
              <Icon size={18} className="text-[#A3660F]" />
            </div>
            <h2 className="font-display text-[19px] font-bold text-spark-ink">{title}</h2>
            <p className="mt-1.5 text-[15px] leading-relaxed text-spark-ink-muted">{text}</p>
          </Card>
        ))}
      </div>

      <Card padding="md">
        <h2 className="font-display text-[20px] font-bold text-spark-ink">Complete Guides With Your Plan</h2>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-spark-ink-muted">
          Upgrade your SparkReels plan to unlock complete feature guides and workflows.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LOCKED.map((name) => (
            <TrackedLink
              key={name}
              href={UPGRADE_HREF}
              event="how_it_works_locked_clicked"
              className="flex items-center justify-between gap-3 rounded-xl border border-spark-rule bg-white px-4 py-3 text-[15px] font-medium text-spark-ink transition-colors hover:bg-spark-amber-tint"
            >
              {name}
              <Lock size={15} className="shrink-0 text-[#A3660F]" />
            </TrackedLink>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <TrackedLink
            href={UPGRADE_HREF}
            event="how_it_works_locked_clicked"
            className="inline-flex rounded-xl px-5 py-2.5 text-[15px] font-semibold text-white spark-cta-gradient"
          >
            Unlock All Features
          </TrackedLink>
          <Link href="/create" className="text-[15px] font-semibold text-[#A3660F] hover:underline">
            Make your free video in Spark Studio
          </Link>
        </div>
      </Card>
    </div>
  );
}
