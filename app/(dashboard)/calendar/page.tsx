"use client";

import { useState, useEffect, useCallback } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ChevronLeft, ChevronRight, CalendarDays, Clock,
  PlayCircle, Camera, Music2, AtSign, Globe, MapPin,
  Layers, X, ExternalLink, Plus, RefreshCw,
} from "lucide-react";
import {
  format, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday, isSameDay, addMonths, subMonths,
} from "date-fns";
import Link from "next/link";
import toast from "react-hot-toast";
import { MeetingChip, MeetingDrawer, useMeetings, type Meeting } from "@/components/meetings/meetings";

// ─── Types ───────────────────────────────────────────────────────────────────

/** One platform's post, as /api/social/schedule returns it. */
interface CalendarPost {
  id: string;
  videoId?: string;
  platform: string;
  /** When it posted, or for a scheduled post, when it will. */
  scheduledAt: string;
  status: string;
  caption?: string;
  videoTitle?: string;
  videoUrl?: string;
  /** Other platforms scheduled in the same publish. They cancel with this one. */
  alsoCancels?: string[];
}

/**
 * One video on one day (2026-12-15, the owner's ask: "one per video"). A video
 * posted to five platforms is one entry with five icons, not five entries.
 * Posted and scheduled stay apart, so a video posted now and scheduled for
 * later on the same day shows both.
 */
interface CalendarEntry {
  key: string;
  title: string;
  status: "posted" | "scheduled";
  at: string;
  posts: CalendarPost[];
}

function groupByVideo(posts: CalendarPost[]): CalendarEntry[] {
  const map = new Map<string, CalendarEntry>();
  for (const p of posts) {
    const status = p.status === "scheduled" ? "scheduled" : "posted";
    const key = `${p.videoId ?? p.id}|${status}|${format(new Date(p.scheduledAt), "yyyy-MM-dd")}`;
    const e = map.get(key);
    if (e) {
      e.posts.push(p);
      if (!e.title && p.videoTitle) e.title = p.videoTitle;
      if (p.scheduledAt < e.at) e.at = p.scheduledAt;
    } else {
      map.set(key, { key, title: p.videoTitle ?? "", status, at: p.scheduledAt, posts: [p] });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.at.localeCompare(b.at));
}

// ─── Platform helpers ─────────────────────────────────────────────────────────

const PLATFORM_META: Record<string, { label: string; icon: React.ElementType; color: string; bg: string }> = {
  youtube:   { label: "YouTube",   icon: PlayCircle, color: "text-red-600",    bg: "bg-red-50" },
  instagram: { label: "Instagram", icon: Camera,     color: "text-pink-600",   bg: "bg-pink-50" },
  tiktok:    { label: "TikTok",    icon: Music2,     color: "text-slate-800",  bg: "bg-slate-100" },
  linkedin:  { label: "LinkedIn",  icon: AtSign,     color: "text-spark-blue",   bg: "bg-spark-blue/10" },
  twitter:   { label: "Twitter/X", icon: AtSign,     color: "text-spark-blue",    bg: "bg-spark-blue/10" },
  facebook:  { label: "Facebook",  icon: Globe,      color: "text-spark-blue",   bg: "bg-spark-blue/10" },
  threads:   { label: "Threads",   icon: Layers,     color: "text-slate-700",  bg: "bg-slate-100" },
  bluesky:   { label: "Bluesky",   icon: Layers,     color: "text-spark-blue",    bg: "bg-spark-blue/10" },
  pinterest: { label: "Pinterest", icon: Layers,     color: "text-red-500",    bg: "bg-red-50" },
  google:    { label: "Google",    icon: Globe,      color: "text-orange-500", bg: "bg-orange-50" },
  google_business: { label: "Google Business", icon: MapPin, color: "text-orange-500", bg: "bg-orange-50" },
};

function getPlatform(p: string) {
  return PLATFORM_META[p.toLowerCase()] ?? {
    label: p, icon: Layers, color: "text-slate-500", bg: "bg-slate-100",
  };
}

const STATUS_BADGE: Record<string, string> = {
  scheduled: "bg-spark-blue/15 text-spark-blue",
  posted: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
};

// ─── Entry pill shown on a calendar day ──────────────────────────────────────

function EntryPill({ entry, onClick }: { entry: CalendarEntry; onClick: () => void }) {
  const posted = entry.status === "posted";
  return (
    <button
      onClick={onClick}
      title={`${entry.title || "Video"} · ${posted ? "Posted" : "Scheduled"}`}
      className={`w-full flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium hover:opacity-80 transition-opacity ${
        posted ? "bg-green-50 text-green-800" : "bg-spark-blue/10 text-spark-blue border border-dashed border-spark-blue/40"
      }`}
    >
      <span className="flex shrink-0 items-center gap-0.5">
        {entry.posts.map((p) => {
          const meta = getPlatform(p.platform);
          const Icon = meta.icon;
          return <Icon key={p.id} size={10} className={meta.color} aria-label={meta.label} />;
        })}
      </span>
      <span className="truncate">{entry.title || (posted ? "Posted" : "Scheduled")}</span>
    </button>
  );
}

// ─── Entry detail drawer ─────────────────────────────────────────────────────

function EntryDrawer({ entry, onClose, onCancel }: {
  entry: CalendarEntry;
  onClose: () => void;
  onCancel: (ids: string[]) => void;
}) {
  const [cancelling, setCancelling] = useState<string | null>(null);

  async function handleCancel(post: CalendarPost) {
    setCancelling(post.id);
    try {
      const res = await fetch("/api/social/schedule", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: post.id }),
      });
      // Cancelling deletes the private video YouTube is holding. If that
      // fails the post is NOT cancelled — it still goes public on schedule —
      // so the real reason has to reach the user rather than a generic line.
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to cancel");
      }
      const body = await res.json().catch(() => ({}));
      const names: string[] = Array.isArray(body.cancelled) ? body.cancelled : [];
      toast.success(
        post.platform.toLowerCase() === "youtube"
          ? "Post cancelled and removed from YouTube"
          : names.length > 0 ? `Cancelled: ${names.join(", ")}` : "Post cancelled",
      );
      onCancel(Array.isArray(body.cancelledIds) && body.cancelledIds.length > 0 ? body.cancelledIds : [post.id]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not cancel post");
    } finally {
      setCancelling(null);
    }
  }

  const posted = entry.status === "posted";
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold text-brand-text text-sm">{entry.title || "Video"}</p>
            <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
              <Clock size={12} />
              {format(new Date(entry.at), "MMM d, yyyy 'at' h:mm a")}
              <span className={`ml-1 font-medium px-2 py-0.5 rounded-full ${STATUS_BADGE[entry.status]}`}>
                {posted ? "Posted" : "Scheduled"}
              </span>
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 shrink-0" aria-label="Close">
            <X size={16} className="text-slate-400" />
          </button>
        </div>

        {/* One row per platform */}
        <ul className="space-y-2">
          {entry.posts.map((p) => {
            const meta = getPlatform(p.platform);
            const Icon = meta.icon;
            return (
              <li key={p.id} className="rounded-xl border border-slate-100 p-2.5">
                <div className="flex items-center gap-2.5">
                  <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${meta.bg}`}>
                    <Icon size={15} className={meta.color} />
                  </span>
                  <span className="text-sm font-medium text-brand-text flex-1 min-w-0 truncate">{meta.label}</span>
                  {p.videoUrl && (
                    <a
                      href={p.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline"
                    >
                      View <ExternalLink size={12} />
                    </a>
                  )}
                  {p.status === "scheduled" && (
                    <Button
                      variant="danger"
                      size="sm"
                      loading={cancelling === p.id}
                      onClick={() => handleCancel(p)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
                {/* Platforms scheduled together are one job, so they go together. */}
                {p.status === "scheduled" && (p.alsoCancels?.length ?? 0) > 0 && (
                  <p className="text-xs text-slate-500 mt-1.5 pl-[42px]">Also cancels {p.alsoCancels!.join(" and ")}.</p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// ─── Main Calendar Page ───────────────────────────────────────────────────────

export default function CalendarPage() {
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [posts, setPosts] = useState<CalendarPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // Google Meet calls scheduled from the Meet menu (2026-10-20).
  const meetings = useMeetings();
  const [openMeeting, setOpenMeeting] = useState<Meeting | null>(null);

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/social/schedule");
      if (res.ok) {
        const data = await res.json();
        setPosts(data.posts ?? []);
      }
    } catch {
      toast.error("Could not load your posts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchPosts(); }, [fetchPosts]);

  // ─── Calendar grid computation ──────────────────────────────────────────

  const monthStart = startOfMonth(currentMonth);
  const monthEnd   = endOfMonth(currentMonth);
  const gridStart  = startOfWeek(monthStart, { weekStartsOn: 0 });
  const gridEnd    = endOfWeek(monthEnd,   { weekStartsOn: 0 });
  const days       = eachDayOfInterval({ start: gridStart, end: gridEnd });

  function handleCancelPost(ids: string[]) {
    setPosts((prev) => prev.filter((p) => !ids.includes(p.id)));
  }

  // ─── Platform filter ────────────────────────────────────────────────────

  const allPlatforms = Array.from(new Set(posts.map((p) => p.platform)));
  const [activePlatforms, setActivePlatforms] = useState<Set<string>>(new Set());

  function togglePlatform(p: string) {
    setActivePlatforms((prev) => {
      const next = new Set(prev);
      next.has(p) ? next.delete(p) : next.add(p);
      return next;
    });
  }

  const entries = groupByVideo(posts);
  // A video shows when any of its platforms is picked.
  const filteredEntries = activePlatforms.size === 0
    ? entries
    : entries.filter((e) => e.posts.some((p) => activePlatforms.has(p.platform)));
  const selectedEntry = selectedKey ? entries.find((e) => e.key === selectedKey) ?? null : null;

  // ─── Stats strip: videos, not platform posts ────────────────────────────

  const thisMonth = entries.filter((e) => isSameMonth(new Date(e.at), currentMonth));
  const postedCount = thisMonth.filter((e) => e.status === "posted").length;
  const scheduledCount = thisMonth.length - postedCount;

  return (
    <div className="space-y-5">
      {/* Page header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-brand-text flex items-center gap-2">
            <CalendarDays size={22} className="text-primary-500" />
            Spark Calendar
          </h1>
          <p className="text-slate-400 text-sm mt-0.5">
            {postedCount} posted · {scheduledCount} scheduled in {format(currentMonth, "MMMM yyyy")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => fetchPosts()}
            disabled={loading}
            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={`text-slate-400 ${loading ? "animate-spin" : ""}`} />
          </button>
          <Link href="/create">
            <Button size="sm" className="gap-2">
              <Plus size={14} /> New Video
            </Button>
          </Link>
        </div>
      </div>

      {/* Platform filter pills */}
      {allPlatforms.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-slate-400 font-medium">Filter:</span>
          {allPlatforms.map((p) => {
            const meta = getPlatform(p);
            const Icon = meta.icon;
            const active = activePlatforms.has(p);
            return (
              <button
                key={p}
                onClick={() => togglePlatform(p)}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-all ${
                  active
                    ? `${meta.bg} ${meta.color} border-transparent`
                    : "bg-white border-slate-200 text-slate-500 hover:border-slate-300"
                }`}
              >
                <Icon size={11} />
                {meta.label}
              </button>
            );
          })}
          {activePlatforms.size > 0 && (
            <button
              onClick={() => setActivePlatforms(new Set())}
              className="text-xs text-slate-400 hover:text-slate-600 underline"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Calendar card */}
      <Card className="p-0 overflow-hidden">
        {/* Month navigation */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <button
            onClick={() => setCurrentMonth((m) => subMonths(m, 1))}
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="Previous month"
          >
            <ChevronLeft size={18} className="text-slate-500" />
          </button>
          <h2 className="font-semibold text-brand-text text-base">
            {format(currentMonth, "MMMM yyyy")}
          </h2>
          <button
            onClick={() => setCurrentMonth((m) => addMonths(m, 1))}
            className="p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="Next month"
          >
            <ChevronRight size={18} className="text-slate-500" />
          </button>
        </div>

        {/* Day-of-week headers */}
        <div className="grid grid-cols-7 border-b border-slate-100">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="py-2 text-center text-xs font-semibold text-slate-400">
              {d}
            </div>
          ))}
        </div>

        {/* Calendar grid */}
        {loading ? (
          <div className="h-96 flex items-center justify-center">
            <div className="flex items-center gap-2 text-slate-400 text-sm">
              <RefreshCw size={16} className="animate-spin" /> Loading posts…
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-7">
            {days.map((day, idx) => {
              const dayEntries = filteredEntries.filter((e) => isSameDay(new Date(e.at), day));
              const inMonth  = isSameMonth(day, currentMonth);
              const today    = isToday(day);

              return (
                <div
                  key={idx}
                  className={`min-h-[90px] p-1.5 border-b border-r border-slate-100 ${
                    !inMonth ? "bg-slate-50/50" : ""
                  } ${idx % 7 === 0 ? "border-l" : ""}`}
                >
                  {/* Day number */}
                  <div className={`text-xs font-semibold mb-1 w-6 h-6 flex items-center justify-center rounded-full ${
                    today
                      ? "bg-primary-500 text-white"
                      : inMonth
                      ? "text-brand-text"
                      : "text-slate-300"
                  }`}>
                    {format(day, "d")}
                  </div>

                  {/* Video entries, after the day's meetings */}
                  <div className="space-y-0.5">
                    {meetings.filter((m) => isSameDay(new Date(m.starts_at), day)).map((m) => (
                      <MeetingChip key={m.id} meeting={m} onOpen={setOpenMeeting} />
                    ))}
                    {dayEntries.slice(0, 3).map((e) => (
                      <EntryPill key={e.key} entry={e} onClick={() => setSelectedKey(e.key)} />
                    ))}
                    {dayEntries.length > 3 && (
                      <p className="text-[10px] text-slate-400 pl-1">
                        +{dayEntries.length - 3} more
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Empty state */}
      {!loading && posts.length === 0 && meetings.length === 0 && (
        <div className="text-center py-12">
          <CalendarDays size={40} className="text-slate-200 mx-auto mb-3" />
          <p className="text-slate-500 font-medium">Nothing posted or scheduled yet</p>
          <p className="text-slate-400 text-sm mt-1">Videos you post or schedule show up here.</p>
          <Link href="/create">
            <Button size="sm" className="mt-4 gap-2">
              <Plus size={14} /> Create Your First Video
            </Button>
          </Link>
        </div>
      )}

      {openMeeting && <MeetingDrawer meeting={openMeeting} onClose={() => setOpenMeeting(null)} />}

      {/* Entry detail drawer */}
      {selectedEntry && (
        <EntryDrawer
          entry={selectedEntry}
          onClose={() => setSelectedKey(null)}
          onCancel={handleCancelPost}
        />
      )}
    </div>
  );
}
