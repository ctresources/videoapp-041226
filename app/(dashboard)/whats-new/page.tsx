import { ArrowRight, ChevronDown } from "lucide-react";
import { whatsNewItems, type WhatsNewItem } from "@/lib/data/whats-new";
import { TrackedLink } from "@/components/access/tracked-link";
import { CommunityHeader } from "@/components/community/community-header";
import { MarkWhatsNewSeen } from "@/components/whats-new/mark-seen";

export const metadata = { title: "What's New — SparkReels" };
export const dynamic = "force-dynamic";

/**
 * What's New (2026-10-28, the owner's brief): an update center, not a blog.
 * Cards come from lib/data/whats-new.ts. Paid accounts get Learn How It Works,
 * straight to that part of the guide. Paid plans only since 2026-12-19, the
 * owner's rule (layout.tsx).
 */

function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// Weeks run Sunday to Saturday, like My Sparks (2026-12-14, the owner).
function weekStartOf(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.getTime();
}

function weekLabel(key: number): { label: string; dates: string } {
  const s = new Date(key);
  const e = new Date(key + 6 * 86_400_000);
  const md = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const year = s.getUTCFullYear() !== new Date().getUTCFullYear() ? `, ${s.getUTCFullYear()}` : "";
  const range = `${md(s)} – ${s.getUTCMonth() === e.getUTCMonth() ? e.getUTCDate() : md(e)}${year}`;
  const thisWeek = weekStartOf(new Date().toISOString().slice(0, 10));
  if (key === thisWeek) return { label: "This week", dates: range };
  if (key === thisWeek - 7 * 86_400_000) return { label: "Last week", dates: range };
  return { label: range, dates: "" };
}

function UpdateCard({ item }: { item: WhatsNewItem }) {
  return (
    <article className="flex h-full flex-col rounded-2xl border border-spark-rule bg-white p-5 shadow-brand">
      <div className="mb-2 flex items-center gap-2">
        {item.badge && (
          <span className="rounded-full bg-spark-amber px-2 py-0.5 text-[11px] font-bold tracking-wide text-white">
            {item.badge}
          </span>
        )}
        <span className="text-[12.5px] text-spark-ink-faint">{formatDate(item.releaseDate)}</span>
      </div>
      <h2 className="font-display text-[19px] font-bold leading-snug text-spark-ink">{item.title}</h2>
      <p className="mt-1.5 flex-1 text-[15px] leading-relaxed text-spark-ink-muted">{item.description}</p>

      <div className="mt-4">
        {item.howItWorksAnchor && (
          <TrackedLink
            href={`/help#${item.howItWorksAnchor}`}
            event="whats_new_item_clicked"
            className="inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-[#A3660F] hover:underline"
          >
            Learn How It Works <ArrowRight size={15} />
          </TrackedLink>
        )}
      </div>
    </article>
  );
}

export default function WhatsNewPage() {
  const byWeek = new Map<number, WhatsNewItem[]>();
  for (const item of whatsNewItems) {
    const key = weekStartOf(item.releaseDate);
    byWeek.set(key, [...(byWeek.get(key) ?? []), item]);
  }
  const weeks = Array.from(byWeek.entries()).sort((a, b) => b[0] - a[0]);

  return (
    <div className="w-full">
      <MarkWhatsNewSeen />
      {/* A tab of Community & Support since 2026-12-19, which carries the page title. */}
      <CommunityHeader tab="whats-new" />
      <header className="mb-6">
        <p className="max-w-3xl text-[16px] leading-relaxed text-spark-ink-muted">
          See the latest SparkReels features, improvements, and new ways to create, publish, and stay visible.
        </p>
        <p className="mt-1 max-w-3xl text-[15px] leading-relaxed text-spark-ink-faint">
          Select Learn How It Works for full setup and step-by-step instructions.
        </p>
      </header>

      {weeks.map(([key, items], i) => {
        const { label, dates } = weekLabel(key);
        return (
          // Only the newest week open; the rest wait to be tapped.
          <details key={key} open={i === 0} className="group mb-3 overflow-hidden rounded-2xl border border-spark-rule bg-white">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-spark-amber-tint/40 [&::-webkit-details-marker]:hidden">
              <ChevronDown size={16} className="shrink-0 -rotate-90 text-slate-400 transition-transform group-open:rotate-0" />
              <h2 className="text-[17px] font-semibold text-spark-ink">{label}</h2>
              {dates && <span className="text-sm text-slate-500">{dates}</span>}
              <span className="ml-auto rounded-full bg-[#fbeed8] px-2.5 py-0.5 text-xs font-semibold text-spark-amber">
                {items.length} update{items.length === 1 ? "" : "s"}
              </span>
            </summary>
            <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((item) => (
                <UpdateCard key={item.id} item={item} />
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
