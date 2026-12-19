"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronDown } from "lucide-react";
import toast from "react-hot-toast";
import { AskSparkleeButton } from "@/components/community/ask-sparklee-button";
import { CommunityHeader } from "@/components/community/community-header";
import { GroupRules, JoinCard } from "@/components/community/join-card";
import { MembersPanel } from "@/components/community/members-panel";
import { Composer, type DraftPost } from "@/components/community/composer";
import { Avatar, PostCard, type PostActions } from "@/components/community/post-card";
import { Modal } from "@/components/ui/modal";
import { CONSENT_TEXT, CONSENT_VERSION } from "@/lib/community/consent";
import type { CommunityFeed, CommunityFilter, CommunityMe, CommunityPost } from "@/lib/community/types";
import { cn } from "@/lib/utils/cn";

const FILTERS: { id: CommunityFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "intro", label: "Introductions" },
  { id: "question", label: "Questions" },
  { id: "win", label: "Wins" },
  { id: "support", label: "Support" },
  { id: "mine", label: "My posts" },
];

interface Results {
  guide: { title: string; text: string; href: string }[];
  posts: CommunityPost[];
  trainings: { title: string; at: string; live: boolean }[];
  news: { title: string; text: string; href: string }[];
}

const NO_RESULTS: Results = { guide: [], posts: [], trainings: [], news: [] };

const TRY_AGAIN = "That didn't go through. Please try again.";

/** Posts, replies and search in Community & Support (2026-12-19). */
export function CommunityHome({ postId, startQuery, startAsk }: { postId: string | null; startQuery: string; startAsk: string }) {
  const router = useRouter();
  const [me, setMe] = useState<CommunityMe | null>(null);
  const [posts, setPosts] = useState<CommunityPost[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [blocked, setBlocked] = useState<{ userId: string; name: string }[]>([]);
  const [filter, setFilter] = useState<CommunityFilter>("all");
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState(startQuery);
  const [results, setResults] = useState<Results | null>(null);
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(startAsk ? { text: startAsk, n: 0 } : null);
  const [answering, setAnswering] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(postId);

  /** The consent box: what to do once they agree, and how to tell the waiting button they didn't. */
  const [asking, setAsking] = useState<{ done: (agreed: boolean) => void } | null>(null);
  const [ticked, setTicked] = useState(false);
  const [agreeing, setAgreeing] = useState(false);

  const [rulesOpen, setRulesOpen] = useState(false);

  const loadId = useRef(0);
  const load = useCallback(async (f: CommunityFilter, before: string | null) => {
    const id = ++loadId.current;
    const params = new URLSearchParams(postId ? { post: postId } : { filter: f, ...(before && { before }) });
    const data = await fetch(`/api/community?${params}`).then((r) => (r.ok ? (r.json() as Promise<CommunityFeed>) : null)).catch(() => null);
    if (id !== loadId.current) return;
    if (!data) { setFailed(true); return; }
    setFailed(false);
    setMe(data.me);
    setNext(data.next);
    if (data.waiting !== undefined) setWaiting(data.waiting);
    if (data.blockedMembers || !before) setBlocked(data.blockedMembers ?? []);
    setPosts((old) => (before && old ? [...old, ...data.posts.filter((p) => !old.some((o) => o.id === p.id))] : data.posts));
  }, [postId]);

  useEffect(() => { setPosts(null); void load(filter, null); }, [filter, load]);

  // Search as they type, a moment after they stop.
  useEffect(() => {
    const q = query.trim();
    if (!q) { setResults(null); return; }
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/community/search?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (live) setResults(d ? { guide: d.guide, posts: d.posts, trainings: d.trainings ?? [], news: d.news } : NO_RESULTS); })
        .catch(() => { if (live) setResults(NO_RESULTS); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  const put = useCallback((p: CommunityPost) => {
    const swap = (list: CommunityPost[]) => list.map((x) => (x.id === p.id ? p : x));
    setPosts((l) => l && swap(l));
    setResults((r) => r && { ...r, posts: swap(r.posts) });
  }, []);
  const drop = useCallback((id: string) => {
    setPosts((l) => l && l.filter((x) => x.id !== id));
    setResults((r) => r && { ...r, posts: r.posts.filter((x) => x.id !== id) });
  }, []);

  const call = useCallback(async (url: string, init: RequestInit): Promise<{ ok: boolean; code?: string; post?: CommunityPost; hidden?: boolean }> => {
    const res = await fetch(url, init).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (res?.ok) return { ok: true, ...data };
    if (data?.code !== "consent") toast.error(res?.status === 413 ? "Those photos are too big. Try fewer." : data?.error ?? TRY_AGAIN);
    return { ok: false, code: data?.code };
  }, []);
  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /** Runs `send` once they have agreed; asks first when they haven't. The server checks again. */
  const withConsent = useCallback(async (send: () => Promise<{ ok: boolean; code?: string }>): Promise<boolean> => {
    const ask = () => new Promise<boolean>((done) => { setTicked(false); setAsking({ done }); });
    if (me && !me.agreed && !(await ask())) return false;
    let r = await send();
    // Their consent was for older words, or was taken back in another tab.
    if (!r.ok && r.code === "consent" && (await ask())) r = await send();
    return r.ok;
  }, [me]);

  async function agree() {
    if (!asking || !ticked) return;
    setAgreeing(true);
    const r = await call("/api/community/member", json("POST", { action: "agree", version: CONSENT_VERSION }));
    setAgreeing(false);
    if (!r.ok) return;
    setMe((m) => m && { ...m, agreed: true });
    setAsking(null);
    asking.done(true);
  }
  function decline() { asking?.done(false); setAsking(null); }

  /** Sparklee answers a support question within a minute; look for it. */
  async function waitForSparklee(id: string) {
    setAnswering(id);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 4000));
      const d = await fetch(`/api/community?post=${id}`).then((r) => (r.ok ? (r.json() as Promise<CommunityFeed>) : null)).catch(() => null);
      const p = d?.posts[0];
      if (d && !p) break;
      if (p?.replies.some((x) => x.author.who === "sparklee")) { put(p); break; }
    }
    setAnswering(null);
  }

  const submit = (d: DraftPost) => withConsent(async () => {
    const form = new FormData();
    form.set("kind", d.kind);
    form.set("body", d.body);
    if (d.video) form.set("video", d.video);
    d.photos.forEach((b, i) => form.append("photo", b, `photo-${i + 1}.jpg`));
    const r = await call("/api/community", { method: "POST", body: form });
    if (!r.ok || !r.post) return r;
    const post = r.post;
    setOpenId(post.id);
    if (post.kind === "intro") setMe((m) => m && { ...m, introduced: true });
    if (filter !== "all" && filter !== "mine" && filter !== post.kind) setFilter("all");
    else setPosts((l) => [post, ...(l ?? [])]);
    if (post.status === "live") toast.success("Posted!");
    else toast("Thanks! We'll take a quick look before everyone sees it.");
    if (post.status === "live" && post.kind === "support" && post.author.who === "member") void waitForSparklee(post.id);
    return r;
  });

  const actions: PostActions = {
    patch: async (post, action) => {
      if (action === "like" || action === "unlike") put({ ...post, liked: action === "like", likes: post.likes + (action === "like" ? 1 : -1) });
      const r = await call(`/api/community/${post.id}`, json("PATCH", { action }));
      if (!r.ok) { if (action === "like" || action === "unlike") put(post); return false; }
      if (action === "report") { toast.success("Thanks for telling us. We'll take a look."); if (r.hidden) drop(post.id); return true; }
      if (r.post) put(r.post);
      if (action === "approve") { setWaiting((n) => Math.max(0, n - 1)); if (filter === "review" && !r.post?.replies.some((x) => x.status !== "live")) drop(post.id); }
      if (action === "hide") { setWaiting((n) => n + 1); if (filter !== "review") drop(post.id); }
      return true;
    },
    remove: async (post) => {
      const r = await call(`/api/community/${post.id}`, { method: "DELETE" });
      if (!r.ok) return false;
      drop(post.id);
      const w = (post.status !== "live" ? 1 : 0) + post.replies.filter((x) => x.status !== "live").length;
      if (w) setWaiting((n) => Math.max(0, n - w));
      return true;
    },
    reply: (post, body) => withConsent(async () => {
      const r = await call(`/api/community/${post.id}/replies`, json("POST", { body }));
      if (r.post) {
        put(r.post);
        const mine = r.post.replies.filter((x) => x.mine);
        if (mine[mine.length - 1]?.status === "held") toast("Thanks! We'll take a quick look before everyone sees it.");
      }
      return r;
    }),
    patchReply: async (post, reply, action) => {
      const r = await call(`/api/community/${post.id}/replies`, json("PATCH", { id: reply.id, action }));
      if (!r.ok) return false;
      if (r.post) put(r.post);
      if (action === "report") toast.success("Thanks for telling us. We'll take a look.");
      if (action === "approve") setWaiting((n) => Math.max(0, n - 1));
      return true;
    },
    removeReply: async (post, reply) => {
      const r = await call(`/api/community/${post.id}/replies`, json("DELETE", { id: reply.id }));
      if (!r.ok) return false;
      if (r.post) put(r.post);
      if (reply.status !== "live") setWaiting((n) => Math.max(0, n - 1));
      return true;
    },
    block: async (userId, name, block) => {
      if (block && !window.confirm(`Block ${name} from posting? They can still read the Community and use SparkReels. Their posts stay until you delete them.`)) return false;
      const r = await call("/api/community/member", json("POST", { action: block ? "block" : "unblock", userId }));
      if (!r.ok) return false;
      toast.success(block ? `${name} can't post anymore.` : `${name} can post again.`);
      void load(filter, null);
      return true;
    },
  };

  async function leave() {
    if (!window.confirm("Leave the Community? Your posts, replies and photos will be deleted, and that can't be undone. To come back, you'd ask to join again.")) return;
    const r = await call("/api/community/member", json("POST", { action: "leave" }));
    if (!r.ok) return;
    toast.success("You've left the Community. Your posts are gone.");
    setPosts(null);
    void load(filter, null);
  }
  async function emails(on: boolean) {
    setMe((m) => m && { ...m, replyEmails: on });
    const r = await call("/api/community/member", json("POST", { action: on ? "emails-on" : "emails-off" }));
    if (!r.ok) setMe((m) => m && { ...m, replyEmails: !on });
  }

  const isOwner = !!me?.isOwner;
  // Not approved yet: the door, and a search without posts.
  const outside = !!me && me.membership !== "in";
  const card = (p: CommunityPost) => (
    <PostCard key={p.id} post={p} isOwner={isOwner} actions={actions} startOpen={p.id === openId || (filter === "review" && p.replies.some((r) => r.status !== "live"))} answering={answering === p.id} />
  );
  const empty = (text: string) => <p className="rounded-2xl border border-spark-rule bg-white p-8 text-center text-[15.5px] text-spark-ink-muted">{text}</p>;

  function feed() {
    if (failed) {
      return (
        <div className="rounded-2xl border border-spark-rule bg-white p-8 text-center text-[15.5px] text-spark-ink-muted">
          The Community didn&apos;t load.{" "}
          <button type="button" onClick={() => void load(filter, null)} className="font-semibold text-[#A3660F] underline">Try again</button>
        </div>
      );
    }
    if (!posts) return <div aria-label="Loading" className="flex flex-col gap-4">{[0, 1].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl border border-spark-rule bg-white" />)}</div>;
    if (!posts.length) {
      return empty(postId ? "That post isn't here anymore." : filter === "mine" ? "You haven't posted yet." : filter === "review" ? "Nothing is waiting on you." : "Nothing here yet. Be the first to post.");
    }
    return (
      <div className="flex flex-col gap-4">
        {posts.map(card)}
        {next && !postId && (
          <button type="button" disabled={more} onClick={async () => { setMore(true); await load(filter, next); setMore(false); }} className="mx-auto rounded-full border border-spark-rule bg-white px-6 py-2.5 text-[15px] font-semibold text-spark-ink-soft hover:bg-spark-amber-tint">
            {more ? "Loading…" : "Show more"}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="w-full pb-10">
      <CommunityHeader tab="community" query={query} onQuery={setQuery} />
      <div className="mx-auto w-full max-w-[820px]">
        {query.trim() && (
          <SearchResults results={results} card={card} onAsk={outside ? undefined : () => {
            // One post is open from a link: the box to ask in is on the main page.
            if (postId) { router.push(`/community?ask=${encodeURIComponent(query.trim())}`); return; }
            setSeed({ text: query.trim(), n: Date.now() });
            setQuery("");
          }} />
        )}
        {/* Hidden, not removed, while searching: a half-written post must survive a search. */}
        <div hidden={!!query.trim()}>
          {me && outside ? <JoinCard me={me} onRules={() => setRulesOpen(true)} onChanged={() => load(filter, null)} /> : (
          <>
            {postId ? (
              <Link href="/community" className="mb-4 inline-block text-[15px] font-semibold text-[#A3660F] hover:underline">← All posts</Link>
            ) : (
              <>
                {isOwner && <MembersPanel />}
                {me ? <Composer me={me} onRules={() => setRulesOpen(true)} seed={seed} onPost={submit} onLeave={() => void leave()} onEmails={(on) => void emails(on)} /> : <div className="h-[230px] animate-pulse rounded-2xl border border-spark-rule bg-white" />}
                <div className="mb-4 mt-6 flex flex-wrap gap-2">
                  {[...FILTERS, ...(isOwner ? [{ id: "review" as const, label: `To review${waiting ? ` (${waiting})` : ""}` }] : [])].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={filter === f.id}
                      onClick={() => setFilter(f.id)}
                      className={cn(
                        "rounded-full border px-4 py-1.5 text-[15px] font-semibold",
                        filter === f.id ? "border-[#151517] bg-[#151517] text-white"
                          : f.id === "review" && waiting ? "border-spark-amber bg-spark-amber-tint text-[#7d4d09]"
                          : "border-spark-rule bg-white text-spark-ink-soft hover:bg-spark-amber-tint",
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                {filter === "review" && blocked.length > 0 && (
                  <div className="mb-4 rounded-2xl border border-spark-rule bg-white px-5 py-3.5 text-[15px]">
                    <p className="font-bold text-spark-ink">Blocked from posting</p>
                    {blocked.map((b) => (
                      <p key={b.userId} className="mt-1.5 flex items-center justify-between text-spark-ink-soft">
                        {b.name}
                        <button type="button" onClick={() => void actions.block(b.userId, b.name, false)} className="font-semibold text-[#A3660F] hover:underline">Unblock</button>
                      </p>
                    ))}
                  </div>
                )}
              </>
            )}
            {feed()}
          </>
          )}
        </div>
      </div>

      <Modal open={rulesOpen} onClose={() => setRulesOpen(false)} title="Group rules"><GroupRules /></Modal>

      {/* Only when the consent wording changes after someone has joined. */}
      <Modal open={!!asking} onClose={decline} title="Before you post">
        {me && (
          <>
            <p className="text-[15.5px] text-spark-ink-soft">This is how you&apos;ll show in the Community:</p>
            <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-[#efd9b0] bg-spark-amber-tint p-3">
              <Avatar author={me.author} />
              <div className="text-[15px] leading-snug">
                <p className="font-bold text-spark-ink">{me.author.name}</p>
                {me.author.town ? <p className="text-spark-ink-muted">{me.author.town}</p> : (
                  <Link href="/settings" target="_blank" className="font-semibold text-[#A3660F] hover:underline">Add your town in Settings</Link>
                )}
              </div>
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-3 text-[15.5px] font-medium leading-relaxed text-spark-ink">
              <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="mt-0.5 h-[22px] w-[22px] shrink-0 accent-[#BA7517]" />
              {CONSENT_TEXT}
            </label>
            <p className="mt-3.5 text-[14.5px] leading-relaxed text-spark-ink-muted">
              Don&apos;t post client details or photos you don&apos;t have permission to share. You can delete your posts or leave the Community anytime.
            </p>
            <div className="mt-5 flex items-center justify-between">
              <button type="button" onClick={decline} className="rounded-full px-3 py-2 text-[15px] font-semibold text-[#A3660F] hover:bg-spark-amber-tint">Not now</button>
              <button type="button" onClick={() => void agree()} disabled={!ticked || agreeing} className="rounded-full bg-gradient-to-br from-[#D4A24C] to-[#BA7517] text-[#151517] hover:brightness-105 px-6 py-2.5 text-[16px] font-bold disabled:opacity-45">
                {agreeing ? "Saving…" : "Agree and post"}
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}

function SearchResults({ results, card, onAsk }: { results: Results | null; card: (p: CommunityPost) => React.ReactNode; onAsk?: () => void }) {
  if (!results) return <p role="status" className="py-8 text-center text-[15.5px] text-spark-ink-muted">Searching…</p>;
  const any = results.guide.length + results.posts.length + results.trainings.length + results.news.length > 0;
  const head = "mb-3 text-[18px] font-bold text-spark-ink";
  return (
    <div className="flex flex-col gap-7">
      {results.guide.length > 0 && (
        <section>
          <h2 className={head}>How It Works</h2>
          <div className="flex flex-col gap-2.5">
            {results.guide.map((g, i) => (
              <details key={g.title} open={i === 0} className="group rounded-2xl border border-spark-rule bg-white">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 text-[16px] font-semibold text-spark-ink [&::-webkit-details-marker]:hidden sm:px-5">
                  {g.title}
                  <ChevronDown size={18} className="ml-auto shrink-0 text-[#A3660F] transition-transform group-open:rotate-180" />
                </summary>
                <div className="px-4 pb-4 sm:px-5">
                  <p className="whitespace-pre-line text-[15.5px] leading-relaxed text-spark-ink-soft">{g.text}</p>
                  <Link href={g.href} className="mt-2.5 inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#A3660F] hover:underline">Open How It Works <ArrowRight size={15} /></Link>
                </div>
              </details>
            ))}
          </div>
        </section>
      )}
      {results.posts.length > 0 && (
        <section>
          <h2 className={head}>From the Community</h2>
          <div className="flex flex-col gap-4">{results.posts.map(card)}</div>
        </section>
      )}
      {results.trainings.length > 0 && (
        <section>
          <h2 className={head}>Trainings</h2>
          <div className="flex flex-col gap-2.5">
            {results.trainings.map((t) => (
              <Link key={`${t.title}${t.at}`} href="/community/trainings" className="block rounded-2xl border border-spark-rule bg-white px-4 py-3.5 hover:bg-spark-amber-tint sm:px-5">
                <p className="text-[16px] font-semibold text-spark-ink">{t.title}</p>
                <p className="mt-0.5 text-[15px] text-spark-ink-muted">{t.live ? "Live" : "Recording"} · {new Date(t.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
              </Link>
            ))}
          </div>
        </section>
      )}
      {results.news.length > 0 && (
        <section>
          <h2 className={head}>What&apos;s New</h2>
          <div className="flex flex-col gap-2.5">
            {results.news.map((n) => (
              <Link key={n.title} href={n.href} className="block rounded-2xl border border-spark-rule bg-white px-4 py-3.5 hover:bg-spark-amber-tint sm:px-5">
                <p className="text-[16px] font-semibold text-spark-ink">{n.title}</p>
                {n.text && <p className="mt-0.5 text-[15px] leading-relaxed text-spark-ink-muted">{n.text}</p>}
              </Link>
            ))}
          </div>
        </section>
      )}
      <div className="rounded-2xl border border-spark-rule bg-white p-6 text-center">
        <p className="text-[15.5px] text-spark-ink-muted">{any ? "Didn't find your answer?" : "No one has asked this yet."}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5">
        <AskSparkleeButton />
        {onAsk && <button type="button" onClick={onAsk} className="rounded-full bg-gradient-to-br from-[#D4A24C] to-[#BA7517] text-[#151517] hover:brightness-105 px-6 py-2.5 text-[16px] font-bold">Ask the Community</button>}
        </div>
      </div>
    </div>
  );
}
