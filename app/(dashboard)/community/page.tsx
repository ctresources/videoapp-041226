import { CommunityHome } from "@/components/community/community-home";

export const metadata = { title: "Community & Support — SparkReels" };
export const dynamic = "force-dynamic";

/**
 * Community & Support (2026-12-19, the owner's approved mockup
 * docs/mockups/community-tab.html). Free and paid accounts alike. The posts
 * come from app/api/community, which decides who may see what.
 */
export default function CommunityPage({ searchParams }: { searchParams: { post?: string; q?: string; ask?: string } }) {
  const post = typeof searchParams.post === "string" && /^[0-9a-f-]{36}$/i.test(searchParams.post) ? searchParams.post : null;
  const q = typeof searchParams.q === "string" ? searchParams.q.slice(0, 200) : "";
  const ask = typeof searchParams.ask === "string" ? searchParams.ask.slice(0, 200) : "";
  // Keyed, so opening one post from a link (or going back to all) starts fresh.
  return <CommunityHome key={post ?? "all"} postId={post} startQuery={q} startAsk={ask} />;
}
