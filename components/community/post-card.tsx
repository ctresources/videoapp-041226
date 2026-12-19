"use client";

import { useEffect, useRef, useState } from "react";
import { Heart, MoreHorizontal, Play } from "lucide-react";
import { KIND_LABEL, MAX_BODY } from "@/lib/community/consent";
import type { CommunityAuthor, CommunityPost, CommunityReply, OwnerDetails, PostStatus } from "@/lib/community/types";
import { cn } from "@/lib/utils/cn";

/** What a card can ask the page to do. Each resolves true when it worked. */
export interface PostActions {
  patch: (post: CommunityPost, action: string) => Promise<boolean>;
  remove: (post: CommunityPost) => Promise<boolean>;
  reply: (post: CommunityPost, body: string) => Promise<boolean>;
  patchReply: (post: CommunityPost, reply: CommunityReply, action: string) => Promise<boolean>;
  removeReply: (post: CommunityPost, reply: CommunityReply) => Promise<boolean>;
  block: (userId: string, name: string, block: boolean) => Promise<boolean>;
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) { const h = Math.floor(s / 3600); return `${h} hour${h === 1 ? "" : "s"} ago`; }
  const d = Math.floor(s / 86_400);
  if (d < 7) return d === 1 ? "Yesterday" : `${d} days ago`;
  const when = new Date(iso);
  return when.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(when.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}

/** The words, with web links that can be tapped. Never HTML from a member. */
function LinkedText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)])/g).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="nofollow ugc noopener noreferrer" className="break-all font-medium text-[#A3660F] underline">{part}</a>
        ) : part)}
    </>
  );
}

export function Avatar({ author, size = 44 }: { author: CommunityAuthor; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = author.who === "team" ? "SR" : author.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  return (
    <span
      style={{ width: size, height: size, fontSize: size * 0.34 }}
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full font-bold",
        author.who === "member" ? "bg-[#e3d5bb] text-spark-ink" : "bg-[#0f0d0b] text-[#f5be46]",
      )}
    >
      {author.photo && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={author.photo} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover object-top" />
      ) : initials}
    </span>
  );
}

interface MenuItem { label: string; onClick: () => void; danger?: boolean }

function Menu({ items, label }: { items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div ref={ref} className="relative shrink-0">
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded-lg p-2 text-spark-ink-muted hover:bg-spark-amber-tint">
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-20 min-w-[190px] rounded-xl border border-spark-rule bg-white p-1.5 shadow-lg">
          {items.map((i) => (
            <button key={i.label} type="button" onClick={() => { setOpen(false); i.onClick(); }} className={cn("block w-full rounded-lg px-3 py-2 text-left text-[15px] hover:bg-spark-amber-tint", i.danger ? "text-red-700" : "text-spark-ink-soft")}>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Why something isn't showing to everyone, and the owner's two buttons. */
function Waiting({ status, owner, onApprove, onDelete }: {
  status: PostStatus; owner?: OwnerDetails; onApprove: () => void; onDelete: () => void;
}) {
  if (status === "live") return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-spark-amber-tint px-3.5 py-2.5 text-[14.5px] text-spark-ink-soft">
      <span className="min-w-[200px] flex-1">
        {owner
          ? <><strong>Only you and the writer can see this.</strong> {owner.reason}</>
          : status === "held" ? "We're taking a quick look at this. Only you can see it for now." : "Someone reported this. Only you can see it while we take a look."}
      </span>
      {owner && (
        <span className="flex gap-2">
          <button type="button" onClick={onApprove} className="rounded-full bg-[#151517] px-4 py-1.5 font-semibold text-white">Approve</button>
          <button type="button" onClick={onDelete} className="rounded-full border border-spark-rule bg-white px-4 py-1.5 font-semibold text-red-700">Delete</button>
        </span>
      )}
    </div>
  );
}

function Video({ video }: { video: NonNullable<CommunityPost["video"]> }) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="mt-3.5 overflow-hidden rounded-xl border border-spark-rule">
      <div className="relative aspect-video bg-black">
        {playing ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0&playsinline=1`}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="absolute inset-0 h-full w-full border-0"
          />
        ) : (
          <button type="button" aria-label={`Play ${video.title}`} onClick={() => setPlaying(true)} className="absolute inset-0 grid place-items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <span className="relative grid h-16 w-16 place-items-center rounded-full bg-white/95 pl-1 text-[#151517] shadow-lg"><Play size={26} fill="currentColor" /></span>
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 p-3.5">
        <div className="min-w-[200px] flex-1">
          <p className="text-[15.5px] font-bold leading-snug text-spark-ink">{video.title}</p>
          {video.channel && <p className="text-[14px] text-spark-ink-muted">{video.channel} on YouTube</p>}
        </div>
        <a href={`https://www.youtube.com/watch?v=${video.id}`} target="_blank" rel="noopener noreferrer" className="rounded-full bg-[#151517] px-4 py-2 text-[14.5px] font-semibold text-white hover:opacity-90">
          Like &amp; comment on YouTube
        </a>
        {video.channelUrl && (
          <a href={video.channelUrl} target="_blank" rel="noopener noreferrer" className="text-[14.5px] font-semibold text-[#A3660F] hover:underline">Visit channel</a>
        )}
      </div>
    </div>
  );
}

function ReplyRow({ post, reply, isOwner, actions }: { post: CommunityPost; reply: CommunityReply; isOwner: boolean; actions: PostActions }) {
  const del = () => { if (window.confirm("Delete this reply? This can't be undone.")) void actions.removeReply(post, reply); };
  const items: MenuItem[] = [];
  if (!isOwner && !reply.mine) items.push({ label: "Report reply", onClick: () => void actions.patchReply(post, reply, "report") });
  if (isOwner || reply.mine) items.push({ label: "Delete reply", onClick: del, danger: true });
  const uid = reply.owner?.userId;
  if (uid) items.push({ label: reply.owner?.blocked ? "Unblock this person" : "Block from posting", onClick: () => void actions.block(uid, reply.author.name, !reply.owner?.blocked) });
  return (
    <li className="flex gap-2.5 pt-3.5">
      <Avatar author={reply.author} size={34} />
      <div className={cn("min-w-0 flex-1 rounded-xl px-3.5 py-2.5", reply.author.who === "sparklee" ? "border border-[#efd9b0] bg-spark-amber-tint" : "bg-[#f7f5ef]")}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 pt-0.5 text-[15px] leading-snug">
            <strong className="text-spark-ink">{reply.author.name}</strong>
            <span className="text-[13.5px] text-spark-ink-muted">
              {" · "}{reply.author.who === "sparklee" ? "AI helper" : [reply.author.town, ago(reply.at)].filter(Boolean).join(" · ")}
            </span>
          </p>
          <div className="-my-1 -mr-1.5"><Menu items={items} label="Reply options" /></div>
        </div>
        <p className="mt-0.5 whitespace-pre-line break-words text-[15.5px] leading-relaxed text-spark-ink"><LinkedText text={reply.body} /></p>
        <Waiting status={reply.status} owner={reply.owner} onApprove={() => void actions.patchReply(post, reply, "approve")} onDelete={del} />
      </div>
    </li>
  );
}

export function PostCard({ post, isOwner, actions, startOpen = false, answering = false }: {
  post: CommunityPost;
  isOwner: boolean;
  actions: PostActions;
  startOpen?: boolean;
  /** Sparklee is writing her first answer. */
  answering?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => { if (startOpen) setOpen(true); }, [startOpen]);

  const del = () => {
    if (window.confirm(post.replies.length ? "Delete this post and its replies? This can't be undone." : "Delete this post? This can't be undone.")) void actions.remove(post);
  };
  const items: MenuItem[] = [];
  if ((post.kind === "question" || post.kind === "support") && (post.mine || isOwner)) {
    items.push({ label: post.answered ? "Mark as not answered" : "Mark as answered", onClick: () => void actions.patch(post, post.answered ? "unanswered" : "answered") });
  }
  if (isOwner && post.status === "live") {
    items.push({ label: post.pinned ? "Unpin" : "Pin to top", onClick: () => void actions.patch(post, post.pinned ? "unpin" : "pin") });
    if (!post.mine) items.push({ label: "Hide", onClick: () => void actions.patch(post, "hide") });
  }
  if (!isOwner && !post.mine) items.push({ label: "Report post", onClick: () => void actions.patch(post, "report") });
  if (isOwner || post.mine) items.push({ label: "Delete post", onClick: del, danger: true });
  const uid = post.owner?.userId;
  if (uid && !post.mine) items.push({ label: post.owner?.blocked ? "Unblock this person" : "Block from posting", onClick: () => void actions.block(uid, post.author.name, !post.owner?.blocked) });

  const n = post.replies.length;
  return (
    <article className="rounded-2xl border border-spark-rule bg-white p-4 shadow-brand sm:p-5">
      <div className="flex items-center gap-3">
        <Avatar author={post.author} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-bold leading-snug text-spark-ink">{post.author.name}</p>
          <p className="text-[14px] leading-snug text-spark-ink-muted">{[post.author.town, post.pinned ? "Pinned" : ago(post.at)].filter(Boolean).join(" · ")}</p>
        </div>
        {post.answered && <span className="hidden rounded-full bg-[#e5efe3] px-2.5 py-0.5 text-[13px] font-bold text-[#2c5b2a] sm:inline">Answered</span>}
        <span className={cn(
          "rounded-full px-2.5 py-0.5 text-[13px] font-bold",
          post.pinned && "hidden",
          post.kind === "support" ? "bg-[#151517] text-white" : post.kind === "win" ? "bg-spark-amber text-white" : "bg-[#fbeed8] text-[#7d4d09]",
        )}>
          {KIND_LABEL[post.kind]}
        </span>
        <div className="-mr-2"><Menu items={items} label="Post options" /></div>
      </div>

      <p className="mt-3 whitespace-pre-line break-words text-[16px] leading-relaxed text-spark-ink"><LinkedText text={post.body} /></p>
      {post.video && <Video video={post.video} />}
      {post.photos.length > 0 && (
        <div className={cn("mt-3.5 grid gap-2", post.photos.length > 1 && "grid-cols-2")}>
          {post.photos.map((src) => (
            <a key={src} href={src} target="_blank" rel="noopener noreferrer" aria-label="Open the photo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" loading="lazy" className={cn("w-full rounded-xl", post.photos.length > 1 ? "aspect-square object-cover" : "max-h-[520px] bg-[#f7f5ef] object-contain")} />
            </a>
          ))}
        </div>
      )}
      <Waiting status={post.status} owner={post.owner} onApprove={() => void actions.patch(post, "approve")} onDelete={del} />

      <div className="mt-3.5 flex items-center gap-6 border-t border-spark-rule pt-2 text-[15px] font-semibold text-spark-ink-muted">
        <button type="button" aria-pressed={post.liked} aria-label={`Like, ${post.likes}`} onClick={() => void actions.patch(post, post.liked ? "unlike" : "like")} className={cn("flex items-center gap-1.5 py-1.5 hover:text-spark-ink", post.liked && "text-[#b3261e]")}>
          <Heart size={18} fill={post.liked ? "currentColor" : "none"} /> {post.likes}
        </button>
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="py-1.5 hover:text-spark-ink">
          {n ? `${n} ${n === 1 ? "reply" : "replies"}` : "Reply"}
        </button>
        {post.answered && <span className="ml-auto text-[13.5px] font-bold text-[#2c5b2a] sm:hidden">Answered</span>}
      </div>

      {open && (
        <div>
          <ul>
            {post.replies.map((r) => <ReplyRow key={r.id} post={post} reply={r} isOwner={isOwner} actions={actions} />)}
          </ul>
          {answering && <p role="status" className="pt-3.5 text-[15px] text-spark-ink-muted">Sparklee is answering…</p>}
          <form
            className="mt-3.5 flex items-end gap-2.5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!draft.trim() || sending) return;
              setSending(true);
              if (await actions.reply(post, draft.trim())) setDraft("");
              setSending(false);
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={Math.min(6, Math.max(1, draft.split("\n").length))}
              maxLength={MAX_BODY}
              aria-label="Write a reply"
              placeholder="Write a reply"
              className="min-h-[46px] flex-1 resize-none rounded-xl border border-spark-rule bg-[#fffdf8] px-3.5 py-2.5 text-[16px] text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber"
            />
            <button type="submit" disabled={!draft.trim() || sending} className="rounded-full bg-gradient-to-br from-[#D4A24C] to-[#BA7517] text-[#151517] hover:brightness-105 px-5 py-2.5 text-[15px] font-bold disabled:opacity-45">
              {sending ? "Checking…" : "Reply"}
            </button>
          </form>
        </div>
      )}
    </article>
  );
}
