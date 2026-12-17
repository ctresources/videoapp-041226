"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmailsTab } from "@/components/admin/emails-tab";
import { StaffTab } from "@/components/admin/staff-tab";
import { SparkreelsModeCard } from "@/components/admin/sparkreels-mode-card";
import { ExpHubCard } from "@/components/admin/exp-hub-card";
import { HaloTab } from "@/components/admin/halo-tab";
import { AiVisibilityTab } from "@/components/admin/ai-visibility-tab";
import { VideoChecksTab } from "@/components/admin/video-checks-tab";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search, Users, Video, ShieldCheck, UserX, UserCheck,
  ChevronDown, Coins, ToggleLeft, ToggleRight, ChevronRight,
  Gift, Copy, Trash2, Plus, RefreshCw, ArrowLeft, DollarSign, Mail, Share2, Sparkles, CheckCircle, Globe,
} from "lucide-react";
import Link from "next/link";
import { WELCOME_VIDEO } from "@/lib/help/welcome-video";
import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";

interface InviteCode {
  id: string;
  code: string;
  label: string | null;
  credits: number;
  used_by: string | null;
  used_at: string | null;
  expires_at: string | null;
  created_at: string;
  profiles?: { email: string; full_name: string | null } | null;
}

/** Dollars, with a minus sign rather than brackets — this table has negatives. */
function money(n: number): string {
  return `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
}

interface CostRow {
  userId: string;
  email: string | null;
  name: string | null;
  tier: string;
  role: string | null;
  videosPriced: number;
  videoUsdMeasured: number;
  videosEstimated: number;
  videoUsdEstimated: number;
  images: number;
  imageUsd: number;
  aiCalls: number;
  aiTextUsd: number;
  totalUsd: number;
  revenueUsd: number;
  marginUsd: number;
}

interface CostsResponse {
  scope: "month" | "all";
  rows: CostRow[];
  totals: {
    cost: number; revenue: number; videoCost: number; imageCost: number; aiCost: number;
    videos: number; measuredVideos: number; payingUsers: number; activeUsers: number; underwater: number;
  };
  rates: { fallbackPerRenderSecond: number; blendedPerVideo: number; blendedFrom: number };
}

interface AffiliateRow {
  id: string;
  full_name: string;
  email: string;
  website_or_social: string | null;
  promotion_plan: string | null;
  ref_code: string | null;
  status: "pending" | "approved" | "rejected";
  rejection_reason: string | null;
  connect_onboarding_status: string;
  commission_rate: number;
  commission_duration_months: number;
  created_at: string;
  /** When it was approved or rejected; null while pending. */
  reviewed_at: string | null;
}

/** "5 min ago", "3 h ago", "Oct 12". */
function agoText(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 2) return "Now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  if (m < 7 * 24 * 60) return `${Math.round(m / 1440)} days ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
/** "0", "45 min", "3 h 20 min". */
function minutesText(min: number): string {
  if (!min) return "0";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

interface UserRow {
  id: string;
  email: string;
  full_name: string | null;
  company_name: string | null;
  role: string;
  subscription_tier: string;
  credits_remaining: number;
  onboarding_done: boolean;
  created_at: string;
  video_count?: number;
  /** Time in the app (2026-10-30). */
  last_sign_in_at?: string | null;
  last_seen_at?: string | null;
  minutes_30d?: number;
  /** Its own column now — it used to be the string "suspended" in role,
   *  which destroyed the role and which nothing in the app ever read. */
  suspended?: boolean;
  /** A staff account's monthly video cap (2026-10-23). */
  staff_video_cap?: number;
  /** When the welcome email went to this paying customer (2026-10-23). */
  welcome_email_sent_at?: string | null;
  /** pending | approved | rejected, or null when they never applied. */
  affiliate_status?: string | null;
  /** Free-account follow-ups the owner sends by hand (2026-10-23). */
  first_video_generated_at?: string | null;
  followup1_sent_at?: string | null;
  followup2_sent_at?: string | null;
  followup3_sent_at?: string | null;
  followup_opt_out_at?: string | null;
  /** Send welcome tour (2026-12-03). */
  welcome_tour_sent_at?: string | null;
  /** Created after 2026-10-23: the daily job sends their follow-ups. */
  followup_auto?: boolean;
}

const FOLLOWUPS = [
  { n: 1, day: 2, key: "followup1_sent_at" },
  { n: 2, day: 5, key: "followup2_sent_at" },
  { n: 3, day: 10, key: "followup3_sent_at" },
] as const;
/** A free account that hasn't made its free video gets the follow-ups. */
const wantsFollowup = (u: UserRow) => u.subscription_tier === "free" && !u.first_video_generated_at && u.role === "user";
const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "numeric", day: "numeric" });

const TIERS = ["free", "starter", "agent", "pro", "agency"] as const;
/** The plan names customers see (2026-10-23, the owner's ask); the keys stay as stored. */
const TIER_NAMES: Record<string, string> = {
  free: "Free", beta: "Beta", starter: "Creator", agent: "Producer", pro: "Influencer", agency: "Agency",
};
const tierName = (t: string | null | undefined) => (t ? TIER_NAMES[t] ?? t : "Free");
const TIER_COLORS: Record<string, "default" | "info" | "success" | "warning" | "purple"> = {
  free: "default", starter: "warning", agent: "success", pro: "info", agency: "purple",
};

export default function AdminPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterTier, setFilterTier] = useState("all");
  const [stats, setStats] = useState({ totalUsers: 0, totalVideos: 0, proUsers: 0 });
  /** How full the social publishing plan is; null until it has loaded. */
  const [social, setSocial] = useState<{
    configured: boolean; reachable?: boolean; keyRefused?: boolean;
    used?: number; limit?: number; plan?: string | null; ours?: number;
  } | null>(null);
  const socialNearCap = !!social?.limit && (social.used ?? 0) >= social.limit * 0.8;
  /** Ask Sparklee this month: conversations, minutes, an estimated cost. */
  const [sparklee, setSparklee] = useState<{
    conversations: number; people: number; today: number; minutes: number; estimatedCost: number; costPerMinute: number;
  } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [creditInputs, setCreditInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});

  // Invite codes state
  const [adminTab, setAdminTab] = useState<"users" | "invites" | "affiliates" | "waitlist" | "costs" | "emails" | "halo" | "staff" | "aivis" | "vchecks">("users");

  // ── Cost per user ────────────────────────────────────────────────────────
  const [costs, setCosts] = useState<CostsResponse | null>(null);
  const [costsLoading, setCostsLoading] = useState(false);
  const [costScope, setCostScope] = useState<"month" | "all">("month");
  const [waitlist, setWaitlist] = useState<{ id: string; email: string; full_name: string | null; source: string | null; created_at: string }[]>([]);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [capacity, setCapacity] = useState<{ open: boolean; count: number; max: number; remaining: number } | null>(null);
  const [affiliates, setAffiliates] = useState<AffiliateRow[]>([]);
  const [affiliatesLoading, setAffiliatesLoading] = useState(false);
  const [affiliateBusy, setAffiliateBusy] = useState<Record<string, boolean>>({});
  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [genCount, setGenCount] = useState("5");
  const [genLabel, setGenLabel] = useState("");
  const [genCredits, setGenCredits] = useState("1");
  const [genCustomCode, setGenCustomCode] = useState("");
  const [genMaxUses, setGenMaxUses] = useState("50");
  const [generating, setGenerating] = useState(false);

  const loadUsers = useCallback(async () => {
    const res = await fetch("/api/admin/users");
    if (!res.ok) return;
    const { users: data, stats: s } = await res.json();
    setUsers(data || []);
    setStats(s || { totalUsers: 0, totalVideos: 0, proUsers: 0 });
    setLoading(false);
  }, []);

  useEffect(() => { loadUsers(); }, [loadUsers]);
  useEffect(() => {
    fetch("/api/admin/social-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setSocial(d); })
      .catch(() => { /* the card simply does not appear */ });
    fetch("/api/admin/sparklee-usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d) setSparklee(d); })
      .catch(() => { /* the card simply does not appear */ });
  }, []);

  async function patch(userId: string, payload: Record<string, unknown>, successMsg: string) {
    setSaving((s) => ({ ...s, [userId]: true }));
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, ...payload }),
    });
    setSaving((s) => ({ ...s, [userId]: false }));
    if (res.ok) {
      toast.success(successMsg);
      // Merge the row the SERVER wrote, not the request payload. Suspending
      // sent { suspended: true }, which is not what the badge reads, so the
      // badge never changed and admins clicked Suspend a second time.
      const { user: saved } = await res.json().catch(() => ({ user: null }));
      setUsers((prev) => prev.map((u) => u.id === userId ? { ...u, ...(saved ?? payload) } : u));
    } else {
      const { error } = await res.json();
      toast.error(error || "Update failed");
    }
  }

  function handleRoleChange(userId: string, newRole: string) {
    patch(userId, { role: newRole }, `Role updated to ${newRole}`);
  }

  function handleTierChange(userId: string, tier: string) {
    patch(userId, { subscription_tier: tier }, `Plan changed to ${tierName(tier)}`);
  }

  function handleSuspend(userId: string, suspend: boolean) {
    patch(userId, { suspended: suspend }, suspend ? "User suspended" : "User reactivated");
  }

  function handleCreditsSet(userId: string) {
    const val = parseInt(creditInputs[userId] || "");
    if (isNaN(val) || val < 0) { toast.error("Enter a valid number"); return; }
    patch(userId, { credits_remaining: val }, `Credits set to ${val}`);
  }

  function handleCreditsAdjust(userId: string, delta: number) {
    const user = users.find((u) => u.id === userId);
    if (!user) return;
    const newVal = Math.max(0, user.credits_remaining + delta);
    patch(userId, { credits_remaining: newVal }, `Credits ${delta > 0 ? "added" : "removed"}: now ${newVal}`);
  }

  const filtered = users.filter((u) => {
    const matchSearch = !search ||
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      (u.full_name || "").toLowerCase().includes(search.toLowerCase());
    const matchTier = filterTier === "all" || u.subscription_tier === filterTier;
    return matchSearch && matchTier;
  });

  const isSuspended = (u: UserRow) => !!u.suspended;

  const loadInvites = useCallback(async () => {
    setInvitesLoading(true);
    const res = await fetch("/api/admin/invite-codes");
    if (res.ok) { const { codes } = await res.json(); setInvites(codes); }
    setInvitesLoading(false);
  }, []);

  useEffect(() => { if (adminTab === "invites") loadInvites(); }, [adminTab, loadInvites]);

  async function generateCodes() {
    setGenerating(true);
    const res = await fetch("/api/admin/invite-codes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        count: parseInt(genCount) || 1,
        label: genLabel || undefined,
        credits: parseInt(genCredits) || 1,
        customCode: genCustomCode.trim() || undefined,
        maxUses: parseInt(genMaxUses) || 50,
      }),
    });
    if (res.ok) { toast.success("Codes generated!"); loadInvites(); }
    else { const { error } = await res.json(); toast.error(error || "Failed"); }
    setGenerating(false);
  }

  /** A code is spent when its uses reach its cap — not when it has been used
   *  once. used_by records only the most recent redeemer. */
  function isCodeFull(inv: InviteCode) {
    const row = inv as unknown as { uses_count?: number; max_uses?: number };
    return (row.uses_count ?? 0) >= (row.max_uses ?? 1);
  }

  async function deleteCode(id: string, code: string) {
    // A 13px trash icon destroyed a distributed code on one misclick, and a
    // failed request showed the same success toast — so the code came back on
    // the next refresh with no explanation.
    if (!window.confirm(`Delete invite code ${code}? Anyone still holding it will not be able to redeem it.`)) return;
    const res = await fetch("/api/admin/invite-codes", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: null }));
      toast.error(error || "Could not delete that code");
      return;
    }
    setInvites((prev) => prev.filter((c) => c.id !== id));
    toast.success("Code deleted");
  }

  function copyCode(code: string) {
    navigator.clipboard.writeText(code);
    toast.success(`Copied ${code}`);
  }

  const loadAffiliates = useCallback(async () => {
    setAffiliatesLoading(true);
    const res = await fetch("/api/admin/affiliates");
    if (res.ok) { const { affiliates } = await res.json(); setAffiliates(affiliates); }
    setAffiliatesLoading(false);
  }, []);

  useEffect(() => { if (adminTab === "affiliates") loadAffiliates(); }, [adminTab, loadAffiliates]);

  const loadWaitlist = useCallback(async () => {
    setWaitlistLoading(true);
    const res = await fetch("/api/admin/waitlist");
    if (res.ok) {
      const { entries, capacity } = await res.json();
      setWaitlist(entries);
      setCapacity(capacity);
    }
    setWaitlistLoading(false);
  }, []);

  useEffect(() => { if (adminTab === "waitlist") loadWaitlist(); }, [adminTab, loadWaitlist]);

  const loadCosts = useCallback(async (scope: "month" | "all") => {
    setCostsLoading(true);
    const res = await fetch(`/api/admin/costs?scope=${scope}`);
    if (res.ok) setCosts(await res.json());
    else toast.error("Could not load costs");
    setCostsLoading(false);
  }, []);

  useEffect(() => { if (adminTab === "costs") loadCosts(costScope); }, [adminTab, costScope, loadCosts]);

  /** Sends an approved affiliate's welcome email again (2026-10-17). */
  async function resendAffiliateEmail(id: string, email: string) {
    if (!confirm(`Send the approval email to ${email} again?`)) return;
    setAffiliateBusy((p) => ({ ...p, [id]: true }));
    try {
      const res = await fetch("/api/admin/affiliates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ affiliateId: id, resendApproval: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.emailed) {
        if (data.affiliate) setAffiliates((prev) => prev.map((a) => (a.id === id ? data.affiliate : a)));
        toast.success(`Approval email sent to ${email}`);
      } else {
        toast.error(data.error || "The email didn't send. Try again in a minute.");
      }
    } finally {
      setAffiliateBusy((p) => ({ ...p, [id]: false }));
    }
  }

  async function updateAffiliate(id: string, status: "approved" | "rejected") {
    if (status === "rejected" && !confirm("Reject this affiliate application?")) return;
    setAffiliateBusy((p) => ({ ...p, [id]: true }));
    const res = await fetch("/api/admin/affiliates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ affiliateId: id, status }),
    });
    if (res.ok) {
      const { affiliate, emailed } = await res.json();
      setAffiliates((prev) => prev.map((a) => (a.id === id ? affiliate : a)));
      if (status === "approved" && emailed === false) {
        toast.error("Approved, but the email didn't send. Use Resend approval email.", { duration: 8000 });
      } else {
        toast.success(status === "approved" ? "Affiliate approved — link emailed" : "Application rejected");
      }
    } else {
      const { error } = await res.json();
      toast.error(error || "Failed");
    }
    setAffiliateBusy((p) => ({ ...p, [id]: false }));
  }

  return (
    <div className="w-full px-4 py-6 sm:px-6">
      <div className="flex items-center gap-3 mb-6">
        <Link href="/dashboard">
          <button className="p-1.5 rounded-xl hover:bg-slate-100 transition-colors">
            <ArrowLeft size={18} className="text-slate-400" />
          </button>
        </Link>
        <div>
          <h2 className="text-2xl font-bold text-brand-text">Admin Panel</h2>
          <p className="text-sm text-slate-500 mt-0.5">Manage users and monitor system activity</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 mb-6">
        {[
          { label: "Total Users", value: stats.totalUsers, icon: Users, color: "text-primary-500", bg: "bg-primary-50" },
          { label: "Videos Generated", value: stats.totalVideos, icon: Video, color: "text-secondary-500", bg: "bg-purple-50" },
          { label: "Subscribed Users", value: stats.proUsers, icon: ShieldCheck, color: "text-accent-500", bg: "bg-teal-50" },
        ].map(({ label, value, icon: Icon, color, bg }) => (
          <Card key={label} className="flex items-center gap-4">
            <div className={`w-11 h-11 ${bg} rounded-xl flex items-center justify-center shrink-0`}>
              <Icon size={20} className={color} />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-text">{loading ? "—" : value}</p>
              <p className="text-sm text-slate-500">{label}</p>
            </div>
          </Card>
        ))}
        {/* How full the social publishing plan is. Each customer who connects
            an account takes a slot, and at the cap the next one is refused.
            Amber from 80%, which is where the partner's own warning starts. */}
        {social?.configured && (
          <Card className="flex items-center gap-4">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
              social.reachable === false || socialNearCap ? "bg-amber-50" : "bg-blue-50"
            }`}>
              <Share2 size={20} className={social.reachable === false || socialNearCap ? "text-amber-600" : "text-blue-500"} />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-text">
                {social.reachable === false
                  ? "—"
                  : social.limit ? `${social.used} / ${social.limit}` : `${social.used ?? social.ours ?? 0}`}
              </p>
              <p className="text-sm text-slate-500">Social Slots Used</p>
              {social.reachable === false && (
                <p className="text-xs font-medium text-amber-700 mt-0.5">
                  {social.keyRefused ? "The publishing key was refused" : "Couldn't reach the publishing service"}
                </p>
              )}
              {social.reachable !== false && socialNearCap && (
                <p className="text-xs font-medium text-amber-700 mt-0.5">Nearly full — new agents will be refused at the limit</p>
              )}
            </div>
          </Card>
        )}
        {/* Ask Sparklee this month. The cost is an estimate from minutes;
            OpenAI bills by audio tokens (see /api/admin/sparklee-usage). */}
        {sparklee && (
          <Card className="flex items-center gap-4">
            <div className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 bg-amber-50">
              <Sparkles size={20} className="text-amber-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-brand-text">
                {sparklee.minutes} min · ${sparklee.estimatedCost.toFixed(2)}
              </p>
              <p className="text-sm text-slate-500">Ask Sparklee This Month</p>
              <p className="text-xs text-slate-400 mt-0.5">
                {sparklee.conversations} conversation{sparklee.conversations === 1 ? "" : "s"} · {sparklee.people} {sparklee.people === 1 ? "person" : "people"} · {sparklee.today} today
              </p>
              <p className="text-[11px] text-slate-400">Estimate at ${sparklee.costPerMinute.toFixed(2)}/min</p>
            </div>
          </Card>
        )}
      </div>

      {/* Tab switcher */}
      <div className="flex flex-wrap gap-2 mb-5">
        {([["users", Users, "Users"], ["costs", Coins, "Costs"], ["invites", Gift, "Beta Invites"], ["affiliates", DollarSign, "Affiliates"], ["waitlist", Mail, "Waitlist"], ["emails", Mail, "Emails"], ["halo", Globe, "Halo"], ["staff", Users, "Staff activity"], ["aivis", Sparkles, "AI Visibility"], ["vchecks", CheckCircle, "Video checks"]] as const).map(([tab, Icon, label]) => (
          <button key={tab} onClick={() => setAdminTab(tab)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
              adminTab === tab ? "bg-blue-600 text-white shadow-sm" : "bg-white border border-slate-200 text-slate-600 hover:border-blue-300"
            }`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* ── EMAILS TAB (2026-10-24, the owner's mockup) ── */}
      {adminTab === "emails" && <EmailsTab />}
      {/* ── HALO TAB (2026-10-24): who pressed Get Halo ── */}
      {adminTab === "halo" && <HaloTab />}
      {/* ── STAFF ACTIVITY (2026-10-30, the owner's mockup) ── */}
      {adminTab === "staff" && <StaffTab />}
      {/* ── AI VISIBILITY (2026-11-14, the owner's mockup) ── */}
      {adminTab === "aivis" && <AiVisibilityTab />}
      {adminTab === "vchecks" && <VideoChecksTab />}

      {/* ── INVITE CODES TAB ── */}
      {adminTab === "invites" && (
        <div className="flex flex-col gap-4">
          {/* Generator */}
          <Card>
            <p className="text-sm font-bold text-brand-text mb-3 flex items-center gap-2"><Gift size={15} /> Generate Invite Codes</p>
            <div className="flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[160px]">
                <label className="text-xs font-semibold text-slate-500 block mb-1">Custom Code (optional)</label>
                <input type="text" value={genCustomCode} onChange={(e) => setGenCustomCode(e.target.value)} placeholder="e.g. WELCOME2026"
                  className="w-full text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono uppercase" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 block mb-1">Max Uses</label>
                <input type="number" min="1" max="1000" value={genMaxUses} onChange={(e) => setGenMaxUses(e.target.value)}
                  className="w-20 text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 block mb-1">Count (bulk only)</label>
                <input type="number" min="1" max="50" value={genCount} onChange={(e) => setGenCount(e.target.value)}
                  className="w-20 text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 block mb-1">Credits</label>
                <input type="number" min="1" max="100" value={genCredits} onChange={(e) => setGenCredits(e.target.value)}
                  className="w-20 text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div className="flex-1 min-w-[160px]">
                <label className="text-xs font-semibold text-slate-500 block mb-1">Label (optional)</label>
                <input type="text" value={genLabel} onChange={(e) => setGenLabel(e.target.value)} placeholder="e.g. Agent Cohort 1"
                  className="w-full text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <Button onClick={generateCodes} loading={generating} className="gap-1.5 shrink-0">
                <Plus size={14} /> Generate
              </Button>
              <button onClick={loadInvites} className="p-2 text-slate-400 hover:text-slate-600 transition-colors" title="Refresh">
                <RefreshCw size={14} className={invitesLoading ? "animate-spin" : ""} />
              </button>
            </div>
          </Card>

          {/* Code list */}
          <Card>
            <p className="text-sm font-bold text-brand-text mb-3">
              All Codes <span className="text-slate-400 font-normal">({invites.length})</span>
            </p>
            {invitesLoading ? (
              <div className="space-y-2">{[1,2,3].map(i => <Skeleton key={i} className="h-10" />)}</div>
            ) : invites.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-8">No codes yet — generate some above.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 border-b border-slate-100">
                      <th className="pb-2 font-semibold">Code</th>
                      <th className="pb-2 font-semibold">Label</th>
                      <th className="pb-2 font-semibold">Credits</th>
                      <th className="pb-2 font-semibold">Uses</th>
                      <th className="pb-2 font-semibold">Last Used By</th>
                      <th className="pb-2 font-semibold">Created</th>
                      <th className="pb-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {invites.map((inv) => (
                      <tr key={inv.id} className="border-b border-slate-50 hover:bg-slate-50">
                        <td className="py-2 pr-4">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-slate-800">{inv.code}</span>
                            {/* Gated on being FULL, not on used_by — which is
                                written on every redemption, so a 50-use code
                                lost its Copy button after one person used it,
                                while the row still said "1 / 50 (active)". */}
                            {!isCodeFull(inv) && (
                              <button onClick={() => copyCode(inv.code)} className="text-slate-300 hover:text-blue-500 transition-colors" title="Copy">
                                <Copy size={11} />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2 pr-4 text-slate-500">{inv.label || "—"}</td>
                        <td className="py-2 pr-4 text-slate-700 font-medium">{inv.credits}</td>
                        <td className="py-2 pr-4 text-slate-700 font-medium">
                          {(inv as unknown as { uses_count: number; max_uses: number }).uses_count ?? 0}
                          <span className="text-slate-400 font-normal"> / {(inv as unknown as { max_uses: number }).max_uses ?? 1}</span>
                          {((inv as unknown as { uses_count: number; max_uses: number }).uses_count ?? 0) >= ((inv as unknown as { max_uses: number }).max_uses ?? 1)
                            ? <span className="ml-1 text-slate-400">(full)</span>
                            : <span className="ml-1 text-emerald-600">(active)</span>}
                        </td>
                        <td className="py-2 pr-4 text-slate-500">
                          {inv.profiles ? (inv.profiles.full_name || inv.profiles.email) : "—"}
                        </td>
                        <td className="py-2 pr-4 text-slate-400">
                          {new Date(inv.created_at).toLocaleDateString()}
                        </td>
                        <td className="py-2">
                          <button onClick={() => deleteCode(inv.id, inv.code)} className="text-slate-300 hover:text-red-500 transition-colors" title="Delete">
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ── WAITLIST TAB ── */}
      {/* ── Cost per user ──
          What each account actually cost to serve, against what it pays. The
          users table answers "who is here"; this answers "who is expensive",
          which no amount of plan names and video counts could. */}
      {adminTab === "costs" && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <p className="text-sm font-semibold text-brand-text">Cost Per User</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Video costs are what each render actually billed. Images and AI writing are
                priced per use.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex rounded-lg overflow-hidden border border-slate-200 text-xs font-semibold">
                {([["month", "This month"], ["all", "All time"]] as const).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setCostScope(key)}
                    className={`px-3 py-1.5 transition-colors ${
                      costScope === key ? "bg-blue-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button onClick={() => loadCosts(costScope)} className="p-2 text-slate-400 hover:text-slate-600" title="Refresh">
                <RefreshCw size={14} className={costsLoading ? "animate-spin" : ""} />
              </button>
            </div>
          </div>

          {costsLoading && !costs ? (
            <Skeleton className="h-40 w-full" />
          ) : !costs ? null : (
            <>
              {/* The four numbers worth knowing before any row is read. */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                {([
                  ["Spent", money(costs.totals.cost), `${costs.totals.videos} video${costs.totals.videos === 1 ? "" : "s"}`],
                  ["Subscriptions", money(costs.totals.revenue), `${costs.totals.payingUsers} paying`],
                  [
                    "Left over",
                    money(costs.totals.revenue - costs.totals.cost),
                    costs.totals.revenue > 0
                      ? `${Math.round(((costs.totals.revenue - costs.totals.cost) / costs.totals.revenue) * 100)}% of takings`
                      : "no subscriptions yet",
                  ],
                  [
                    "Costing more than they pay",
                    String(costs.totals.underwater),
                    costs.totals.underwater === 0 ? "nobody, this period" : "accounts",
                  ],
                ] as const).map(([label, value, sub]) => (
                  <div key={label} className="rounded-xl border border-slate-200 px-3 py-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
                    <p className={`text-lg font-bold ${
                      label === "Left over" && costs.totals.revenue - costs.totals.cost < 0
                        ? "text-red-600"
                        : "text-brand-text"
                    }`}>{value}</p>
                    <p className="text-[11px] text-slate-400">{sub}</p>
                  </div>
                ))}
              </div>

              {/* Where the money goes. Video is the whole story and the bar says
                  so at a glance, which stops anyone optimising image costs. */}
              <div className="mb-4 rounded-xl border border-slate-200 px-3 py-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">What it went on</p>
                {costs.totals.cost > 0 ? (
                  <>
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      {([
                        ["bg-blue-500", costs.totals.videoCost],
                        ["bg-amber-500", costs.totals.imageCost],
                        ["bg-emerald-500", costs.totals.aiCost],
                      ] as const).map(([colour, value]) => (
                        <div key={colour} className={colour} style={{ width: `${(value / costs.totals.cost) * 100}%` }} />
                      ))}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      <span><span className="inline-block h-2 w-2 rounded-full bg-blue-500 mr-1" />Videos {money(costs.totals.videoCost)}</span>
                      <span><span className="inline-block h-2 w-2 rounded-full bg-amber-500 mr-1" />Images {money(costs.totals.imageCost)}</span>
                      <span><span className="inline-block h-2 w-2 rounded-full bg-emerald-500 mr-1" />AI writing {money(costs.totals.aiCost)}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-400">Nothing spent in this period.</p>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[720px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-left">
                      {["Account", "Plan", "Videos", "Images", "AI", "Cost", "Pays", "Left over"].map((h) => (
                        <th key={h} className="py-2 px-3 text-xs font-semibold text-slate-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {costs.rows.filter((r) => r.totalUsd > 0 || r.revenueUsd > 0).map((r) => (
                      <tr key={r.userId} className="border-b border-slate-100">
                        <td className="py-2 px-3">
                          <p className="font-medium text-brand-text">{r.name || r.email || "—"}</p>
                          {r.name && <p className="text-[11px] text-slate-400">{r.email}</p>}
                        </td>
                        <td className="py-2 px-3">
                          <span className="text-xs text-slate-600">
                            {r.role === "admin" ? "Admin" : r.role === "staff" ? "Staff" : tierName(r.tier)}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {r.videosPriced + r.videosEstimated}
                          {/* Says which figures are invoices and which are
                              arithmetic, because only one of those is worth
                              arguing with a supplier about. */}
                          {r.videosEstimated > 0 && (
                            <span className="text-[11px] text-slate-400" title={`${r.videosEstimated} render${r.videosEstimated === 1 ? "" : "s"} predate cost recording and are estimated from length`}>
                              {" "}({r.videosEstimated} est.)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{r.images || "—"}</td>
                        <td className="py-2 px-3 text-slate-600">{r.aiCalls || "—"}</td>
                        <td className="py-2 px-3 font-semibold text-brand-text">{money(r.totalUsd)}</td>
                        <td className="py-2 px-3 text-slate-600">{r.revenueUsd ? money(r.revenueUsd) : "—"}</td>
                        <td className={`py-2 px-3 font-semibold ${r.marginUsd < 0 ? "text-red-600" : "text-emerald-600"}`}>
                          {money(r.marginUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {costs.rows.filter((r) => r.totalUsd > 0 || r.revenueUsd > 0).length === 0 && (
                <p className="text-sm text-slate-400 py-6 text-center">
                  Nothing spent and nothing billed in this period.
                </p>
              )}

              {/* What the numbers are, said once, under them. */}
              <p className="mt-3 text-[11px] leading-[1.5] text-slate-400">
                Each finished render records what it actually cost, so{" "}
                <strong>{costs.totals.measuredVideos}</strong> of these are real invoice figures.
                Renders made before that recording shipped are marked <strong>est.</strong> —
                priced from their length where it was kept, otherwise at{" "}
                {money(costs.rates.blendedPerVideo)}, the average of the{" "}
                {costs.rates.blendedFrom} we do have invoices for. Images are 6.3c each and AI
                writing about 6c a call, both estimates and both small enough beside video that
                being wrong about them changes little. Admin accounts show no subscription income.
              </p>
            </>
          )}
        </Card>
      )}

      {adminTab === "waitlist" && (
        <Card>
          <div className="flex items-center justify-between mb-4">
            <p className="text-sm font-semibold text-brand-text">
              Beta Waitlist <span className="text-slate-400 font-normal">({waitlist.length})</span>
            </p>
            <button onClick={loadWaitlist} className="p-2 text-slate-400 hover:text-slate-600 transition-colors" title="Refresh">
              <RefreshCw size={14} className={waitlistLoading ? "animate-spin" : ""} />
            </button>
          </div>

          {capacity && (
            <div className={`flex items-center gap-3 rounded-xl border px-4 py-3 mb-4 ${capacity.open ? "bg-emerald-50 border-emerald-200" : "bg-amber-50 border-amber-200"}`}>
              <div className="flex-1">
                <p className="text-sm font-bold text-slate-800">
                  {capacity.count} of {capacity.max} beta spots used
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {capacity.open
                    ? `${capacity.remaining} free ${capacity.remaining === 1 ? "spot" : "spots"} left. New signups still get the free video.`
                    : "Beta is full — new signups see the waitlist form and a paid-plan option."}
                </p>
              </div>
              <div className="w-32 h-2 bg-white rounded-full overflow-hidden border border-slate-200 shrink-0">
                <div
                  className={capacity.open ? "h-full bg-emerald-500" : "h-full bg-amber-500"}
                  style={{ width: `${Math.min(100, (capacity.count / (capacity.max || 1)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {waitlistLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : waitlist.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">
              Nobody on the waitlist yet — it only fills up once the beta is full.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[520px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left">
                    <th className="py-2 px-3 text-xs font-semibold text-slate-500">Name</th>
                    <th className="py-2 px-3 text-xs font-semibold text-slate-500">Email</th>
                    <th className="py-2 px-3 text-xs font-semibold text-slate-500">Source</th>
                    <th className="py-2 px-3 text-xs font-semibold text-slate-500">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {waitlist.map((w) => (
                    <tr key={w.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-2 px-3 text-slate-700">{w.full_name || "—"}</td>
                      <td className="py-2 px-3">
                        <a href={`mailto:${w.email}`} className="text-primary-600 hover:underline">{w.email}</a>
                      </td>
                      <td className="py-2 px-3 text-slate-400 text-xs">{w.source || "—"}</td>
                      <td className="py-2 px-3 text-slate-400 text-xs">
                        {new Date(w.created_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* ── AFFILIATES TAB ── */}
      {adminTab === "affiliates" && (
        <Card>
          <div className="flex items-center justify-between mb-4">
            <p className="text-sm font-semibold text-brand-text">
              Affiliate Applications <span className="text-slate-400 font-normal">({affiliates.length})</span>
            </p>
            <button onClick={loadAffiliates} className="p-2 text-slate-400 hover:text-slate-600 transition-colors" title="Refresh">
              <RefreshCw size={14} className={affiliatesLoading ? "animate-spin" : ""} />
            </button>
          </div>
          {affiliatesLoading ? (
            <p className="text-sm text-slate-400 py-6 text-center">Loading…</p>
          ) : affiliates.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">No applications yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {affiliates.map((a) => (
                <div key={a.id} className="border border-slate-200 rounded-xl p-4">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-sm text-brand-text">{a.full_name}</p>
                        <Badge variant={a.status === "approved" ? "success" : a.status === "rejected" ? "default" : "warning"}>
                          {a.status}
                        </Badge>
                        {a.ref_code && (
                          <button onClick={() => copyCode(a.ref_code!)} className="inline-flex items-center gap-1 text-xs font-mono bg-slate-100 px-2 py-0.5 rounded hover:bg-slate-200 transition-colors" title="Copy ref code">
                            {a.ref_code} <Copy size={11} className="text-slate-400" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1">{a.email}</p>
                      {a.website_or_social && <p className="text-xs text-slate-400 mt-0.5">{a.website_or_social}</p>}
                      {a.promotion_plan && <p className="text-xs text-slate-500 mt-1.5 italic">&ldquo;{a.promotion_plan}&rdquo;</p>}
                      <p className="text-[11px] text-slate-400 mt-1.5">
                        {/* The dates (2026-10-16): when they applied and, once
                            decided, when they were approved or rejected. */}
                        Applied {new Date(a.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                        {a.reviewed_at && a.status !== "pending" &&
                          ` · ${a.status === "approved" ? "Approved" : "Rejected"} ${new Date(a.reviewed_at).toLocaleDateString(undefined, { dateStyle: "medium" })}`}
                        {" · "}
                        {a.commission_rate * 100}% for {a.commission_duration_months} mo
                        {a.status === "approved" && ` · Stripe: ${a.connect_onboarding_status.replace("_", " ")}`}
                      </p>
                    </div>
                    {a.status === "approved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => resendAffiliateEmail(a.id, a.email)}
                        disabled={affiliateBusy[a.id]}
                        className="gap-1 shrink-0"
                      >
                        <Mail size={13} /> Resend approval email
                      </Button>
                    )}
                    {a.status === "pending" && (
                      <div className="flex items-center gap-2 shrink-0">
                        <Button size="sm" variant="outline" onClick={() => updateAffiliate(a.id, "rejected")} disabled={affiliateBusy[a.id]} className="gap-1 border-red-200 text-red-600 hover:bg-red-50">
                          <UserX size={13} /> Reject
                        </Button>
                        <Button size="sm" onClick={() => updateAffiliate(a.id, "approved")} disabled={affiliateBusy[a.id]} className="gap-1">
                          <UserCheck size={13} /> Approve
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {adminTab === "users" && (<>
      <SparkreelsModeCard />
      <ExpHubCard />
      {/* Filters */}
      <Card className="mb-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search by email or name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div className="relative">
            <select
              value={filterTier}
              onChange={(e) => setFilterTier(e.target.value)}
              className="appearance-none pl-3 pr-8 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
            >
              <option value="all">All Plans</option>
              {TIERS.map((t) => <option key={t} value={t}>{tierName(t)}</option>)}
            </select>
            <ChevronDown size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          </div>
          {/* Every user as Outlook contacts, category "SparkReels User" (2026-10-24). */}
          <a href="/api/admin/emails?contacts=outlook"
            className="flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-600 hover:border-blue-300 whitespace-nowrap">
            Download contacts for Outlook
          </a>
        </div>
      </Card>

      {/* Users table */}
      <Card padding="none">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-14" />)}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-100">
                <tr>
                  {["User", "Plan", "Credits", "Videos", "Last active", "In app · 30 days", "Status", "Welcome email", "Follow-up", "Affiliate", "Joined", ""].map((h) => (
                    <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {filtered.map((user) => (
                  <>
                    <tr
                      key={user.id}
                      className={`hover:bg-slate-50/50 transition-colors cursor-pointer ${isSuspended(user) ? "opacity-50" : ""}`}
                      onClick={() => setExpandedId(expandedId === user.id ? null : user.id)}
                    >
                      <td className="px-4 py-3">
                        <div>
                          <p className="font-medium text-brand-text">{user.full_name || "—"}</p>
                          <p className="text-xs text-slate-400">{user.email}</p>
                          {/* Their recordings are tagged with this ID (2026-11-22). */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigator.clipboard.writeText(user.id);
                              toast.success("Copied. In Clarity: Recordings → Filters → Custom tags → account");
                            }}
                            className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-blue-500"
                            title="Copy this user's Clarity ID"
                          >
                            <Copy size={10} /> Clarity ID
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={TIER_COLORS[user.subscription_tier] ?? "default"}>
                          {tierName(user.subscription_tier)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">{user.credits_remaining}</td>
                      <td className="px-4 py-3 text-slate-600">{user.video_count ?? 0}</td>
                      {/* Time in the app (2026-10-30, the owner's ask). */}
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-slate-600" title={user.last_sign_in_at ? `Last signed in ${new Date(user.last_sign_in_at).toLocaleString()}` : "Never signed in"}>
                        {user.last_seen_at ? agoText(user.last_seen_at) : <span className="text-slate-300">—</span>}
                        {user.last_sign_in_at && <span className="block text-[11px] text-slate-400">Signed in {new Date(user.last_sign_in_at).toLocaleDateString()}</span>}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-slate-600">{minutesText(user.minutes_30d ?? 0)}</td>
                      <td className="px-4 py-3">
                        {isSuspended(user)
                          ? <Badge variant="error">Suspended</Badge>
                          : user.role === "admin"
                          ? <Badge variant="warning">Admin</Badge>
                          : user.role === "staff"
                          ? <Badge variant="info">Staff</Badge>
                          : <Badge variant="default">Active</Badge>}
                      </td>
                      {/* Welcome email and affiliate (2026-10-23, the owner's ask). */}
                      <td className="px-4 py-3 text-xs">
                        {user.welcome_email_sent_at
                          ? <span className="font-medium text-green-700">Sent {new Date(user.welcome_email_sent_at).toLocaleDateString()}</span>
                          : <span className="text-slate-300">—</span>}
                      </td>
                      {/* Free-video follow-ups sent so far (2026-10-23). */}
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        {!wantsFollowup(user)
                          ? <span className="text-slate-300">—</span>
                          : user.followup_opt_out_at
                          ? <span className="font-medium text-red-600">Opted out</span>
                          : (() => {
                              const sent = FOLLOWUPS.filter((f) => user[f.key]);
                              const auto = user.followup_auto ? <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">Auto</span> : null;
                              if (sent.length === 0) {
                                return user.followup_auto
                                  ? <span className="font-medium text-slate-500">Scheduled{auto}</span>
                                  : <span className="font-medium text-amber-600">Not sent</span>;
                              }
                              const last = sent[sent.length - 1];
                              return (
                                <span className="font-medium text-green-700">
                                  {sent.length === 3 ? "All 3 sent" : `#${sent.map((f) => f.n).join(", #")} sent`}{auto}
                                  <span className="block font-normal text-slate-400">last {shortDate(user[last.key] as string)}</span>
                                </span>
                              );
                            })()}
                      </td>
                      <td className="px-4 py-3">
                        {user.affiliate_status === "approved"
                          ? <Badge variant="success">Affiliate</Badge>
                          : user.affiliate_status === "pending"
                          ? <Badge variant="warning">Applied</Badge>
                          : user.affiliate_status === "rejected"
                          ? <Badge variant="default">Declined</Badge>
                          : <span className="text-xs text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {new Date(user.created_at).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        <ChevronRight
                          size={14}
                          className={`text-slate-300 transition-transform ${expandedId === user.id ? "rotate-90" : ""}`}
                        />
                      </td>
                    </tr>

                    {/* Expanded actions row */}
                    {expandedId === user.id && (
                      <tr key={`${user.id}-expand`} className="bg-slate-50/80">
                        <td colSpan={12} className="px-4 py-4">
                          <div className="flex flex-wrap gap-6">

                            {/* Plan */}
                            <div>
                              <p className="text-xs font-semibold text-slate-500 mb-2">Change Plan</p>
                              <div className="flex gap-1.5">
                                {TIERS.map((t) => (
                                  <button
                                    key={t}
                                    disabled={saving[user.id]}
                                    onClick={() => handleTierChange(user.id, t)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                                      user.subscription_tier === t
                                        ? "bg-primary-500 text-white border-primary-500"
                                        : "bg-white text-slate-600 border-slate-200 hover:border-primary-300"
                                    }`}
                                  >
                                    {tierName(t)}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {/* Credits */}
                            <div>
                              <p className="text-xs font-semibold text-slate-500 mb-2">Credits ({user.credits_remaining} now)</p>
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={() => handleCreditsAdjust(user.id, -5)}
                                  disabled={saving[user.id]}
                                  className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg hover:border-red-300 hover:text-red-500 transition-all"
                                >−5</button>
                                <button
                                  onClick={() => handleCreditsAdjust(user.id, 5)}
                                  disabled={saving[user.id]}
                                  className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg hover:border-green-300 hover:text-green-600 transition-all"
                                >+5</button>
                                <button
                                  onClick={() => handleCreditsAdjust(user.id, 20)}
                                  disabled={saving[user.id]}
                                  className="px-2.5 py-1.5 text-xs font-bold bg-white border border-slate-200 rounded-lg hover:border-green-300 hover:text-green-600 transition-all"
                                >+20</button>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min="0"
                                    placeholder="Set to..."
                                    value={creditInputs[user.id] ?? ""}
                                    onChange={(e) => setCreditInputs((c) => ({ ...c, [user.id]: e.target.value }))}
                                    className="w-20 text-xs px-2.5 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-primary-500"
                                  />
                                  <button
                                    onClick={() => handleCreditsSet(user.id)}
                                    disabled={saving[user.id]}
                                    className="px-2.5 py-1.5 text-xs bg-primary-500 text-white rounded-lg hover:bg-primary-600 disabled:opacity-50 transition-all"
                                  >
                                    <Coins size={11} />
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* Role */}
                            <div>
                              <p className="text-xs font-semibold text-slate-500 mb-2">Role</p>
                              <div className="flex gap-1.5">
                                {user.role === "user" && !isSuspended(user) ? (
                                  <>
                                    <button
                                      onClick={() => handleRoleChange(user.id, "admin")}
                                      disabled={saving[user.id]}
                                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-secondary-400 hover:text-secondary-600 transition-all"
                                    >
                                      <ShieldCheck size={12} /> Make Admin
                                    </button>
                                    {/* Staff: an assistant's own account, admin perks
                                        without the Admin panel, capped (2026-10-23). */}
                                    <button
                                      onClick={() => handleRoleChange(user.id, "staff")}
                                      disabled={saving[user.id]}
                                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-secondary-400 hover:text-secondary-600 transition-all"
                                    >
                                      <ShieldCheck size={12} /> Make Staff
                                    </button>
                                  </>
                                ) : user.role === "staff" ? (
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      onClick={() => handleRoleChange(user.id, "user")}
                                      disabled={saving[user.id]}
                                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-slate-400 text-slate-500 transition-all"
                                    >
                                      <UserX size={12} /> Remove Staff
                                    </button>
                                    <label className="flex items-center gap-1 text-xs text-slate-500">
                                      Videos a month
                                      <input
                                        type="number"
                                        min={0}
                                        max={500}
                                        defaultValue={user.staff_video_cap ?? 10}
                                        onBlur={(e) => {
                                          const n = Math.round(Number(e.target.value));
                                          if (Number.isFinite(n) && n !== (user.staff_video_cap ?? 10)) {
                                            patch(user.id, { staff_video_cap: n }, `Cap set to ${n} videos a month`);
                                          }
                                        }}
                                        className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                                      />
                                    </label>
                                  </span>
                                ) : user.role === "admin" ? (
                                  <button
                                    onClick={() => handleRoleChange(user.id, "user")}
                                    disabled={saving[user.id]}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-slate-400 text-slate-500 transition-all"
                                  >
                                    <UserX size={12} /> Remove Admin
                                  </button>
                                ) : null}
                              </div>
                            </div>

                            {/* Welcome email, for a paying customer who hasn't had it (2026-10-23). */}
                            {!user.welcome_email_sent_at && user.subscription_tier !== "free" && user.subscription_tier !== "beta" && (
                              <div>
                                <p className="text-xs font-semibold text-slate-500 mb-2">Welcome email</p>
                                <button
                                  onClick={() => patch(user.id, { send_welcome: true }, `Welcome email sent to ${user.email}`)}
                                  disabled={saving[user.id]}
                                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-secondary-400 hover:text-secondary-600 transition-all"
                                >
                                  Send welcome email
                                </button>
                              </div>
                            )}

                            {/* Free-video follow-ups, sent by the owner (2026-10-23). */}
                            {wantsFollowup(user) && (
                              <div>
                                <p className="text-xs font-semibold text-slate-500 mb-2">Free video follow-ups</p>
                                {user.followup_opt_out_at ? (
                                  <p className="text-xs text-red-600">Opted out {shortDate(user.followup_opt_out_at)}</p>
                                ) : (
                                  <div className="flex flex-wrap gap-1.5">
                                    {FOLLOWUPS.map((f) => {
                                      const at = user[f.key];
                                      return at ? (
                                        <span key={f.n} className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-green-700 bg-green-50 border border-green-200 rounded-lg">
                                          <CheckCircle size={12} /> #{f.n} sent {shortDate(at)}
                                        </span>
                                      ) : (
                                        <button
                                          key={f.n}
                                          onClick={() => patch(user.id, { send_followup: f.n }, `Follow-up ${f.n} sent to ${user.email}`)}
                                          disabled={saving[user.id]}
                                          className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:border-secondary-400 hover:text-secondary-600 disabled:opacity-50 transition-all"
                                        >
                                          Send #{f.n} <span className="text-slate-400">(day {f.day})</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Send welcome tour (2026-12-03, the owner's mockup): the welcome
                                video by email, once per free account, apart from the follow-ups. */}
                            {wantsFollowup(user) && !user.followup_opt_out_at && WELCOME_VIDEO && (
                              <div>
                                <p className="text-xs font-semibold text-slate-500 mb-2">Welcome tour</p>
                                {user.welcome_tour_sent_at ? (
                                  <span className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-green-700 bg-green-50 border border-green-200 rounded-lg">
                                    <CheckCircle size={12} /> Tour sent {shortDate(user.welcome_tour_sent_at)}
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => patch(user.id, { send_followup: "tour" }, `Welcome tour sent to ${user.email}`)}
                                    disabled={saving[user.id]}
                                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#BA7517] rounded-lg hover:brightness-110 disabled:opacity-50 transition-all"
                                  >
                                    Send welcome tour
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Suspend */}
                            <div>
                              <p className="text-xs font-semibold text-slate-500 mb-2">Account</p>
                              {isSuspended(user) ? (
                                <button
                                  onClick={() => handleSuspend(user.id, false)}
                                  disabled={saving[user.id]}
                                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-green-50 border border-green-200 text-green-700 rounded-lg hover:bg-green-100 transition-all"
                                >
                                  <UserCheck size={12} /> Reactivate
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleSuspend(user.id, true)}
                                  disabled={saving[user.id] || user.role === "admin"}
                                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-50 border border-red-200 text-red-600 rounded-lg hover:bg-red-100 disabled:opacity-40 transition-all"
                                >
                                  <ToggleLeft size={12} /> Suspend
                                </button>
                              )}
                            </div>

                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-4 py-12 text-center text-slate-400 text-sm">
                      No users match your search
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </>)}
    </div>
  );
}
