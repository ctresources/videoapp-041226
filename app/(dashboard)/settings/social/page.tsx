"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  CheckCircle, Link2Off, Key,
  RefreshCw, PlayCircle, Camera, Music2,
  Share2, Globe, AtSign, AlertTriangle, Loader2, MapPin,
} from "lucide-react";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { SettingsSteps } from "@/components/settings/settings-steps";
import { ReviewLinkCard } from "@/components/settings/review-link-card";
import { AutoDmCard } from "@/components/settings/auto-dm-card";
import { useAuth } from "@/providers/supabase-provider";

interface SocialAccount {
  id: string;
  platform: string;
  name: string;
  username?: string;
  /** The real UC… channel id — native YouTube only. */
  channelId?: string | null;
  avatarUrl?: string;
  /** Google ended this connection; it has to be made again before publishing. */
  needsReconnect?: boolean;
  source?: "native" | "partner";
}

/** One of the platforms beyond YouTube, as /api/social/accounts describes it. */
interface MorePlatform {
  id: string;
  label: string;
  needs: string;
  connected: boolean;
  name: string | null;
  avatarUrl: string | null;
  needsReconnect: boolean;
}

/** Where a platform's posts go, for the three that can have more than one place. */
interface Destination {
  options: { id: string; name: string }[];
  selected: string | null;
}
const DESTINATION_PLATFORMS = ["facebook", "linkedin", "google_business"];

interface MoreInfo {
  available: boolean;
  allowed: boolean;
  limit: number | null;
  platforms: MorePlatform[];
}

const PLATFORM_META: Record<string, { label: string; icon: React.ElementType; color: string; bg: string; border: string }> = {
  youtube:   { label: "YouTube",   icon: PlayCircle, color: "text-red-500",    bg: "bg-red-50",    border: "border-red-100" },
  instagram: { label: "Instagram", icon: Camera,     color: "text-pink-500",   bg: "bg-pink-50",   border: "border-pink-100" },
  tiktok:    { label: "TikTok",    icon: Music2,     color: "text-slate-700",  bg: "bg-slate-100", border: "border-slate-200" },
  linkedin:  { label: "LinkedIn",  icon: AtSign,     color: "text-spark-blue",   bg: "bg-spark-blue/10",   border: "border-spark-blue/20" },
  twitter:   { label: "Twitter/X", icon: AtSign,     color: "text-spark-blue",    bg: "bg-spark-blue/10",    border: "border-spark-blue/20" },
  facebook:  { label: "Facebook",  icon: Share2,     color: "text-spark-blue",   bg: "bg-spark-blue/10",   border: "border-spark-blue/20" },
  threads:   { label: "Threads",   icon: Share2,     color: "text-slate-700",  bg: "bg-slate-100", border: "border-slate-200" },
  bluesky:   { label: "Bluesky",   icon: Globe,      color: "text-spark-blue",    bg: "bg-spark-blue/10",    border: "border-spark-blue/20" },
  pinterest: { label: "Pinterest", icon: Globe,      color: "text-red-600",    bg: "bg-red-50",    border: "border-red-100" },
  x:         { label: "X",         icon: AtSign,     color: "text-slate-700",  bg: "bg-slate-100", border: "border-slate-200" },
  google_business: { label: "Google Business", icon: MapPin, color: "text-spark-blue", bg: "bg-spark-blue/10", border: "border-spark-blue/20" },
};

/**
 * The Facebook Pages to post to, default first (2026-12-12, mockups/
 * two-facebook-pages.html; admin accounts). Saved on every change.
 */
function FacebookPagesPicker({ onSaved }: { onSaved: () => void }) {
  const [options, setOptions] = useState<{ id: string; name: string }[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/social/facebook-pages")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { setOptions(d?.options ?? []); setChosen(d?.chosen ?? []); })
      .catch(() => setOptions([]));
  }, []);

  async function save(next: string[]) {
    if (!next.length) { toast.error("Keep at least one Page ticked."); return; }
    const before = chosen;
    setChosen(next);
    setSaving(true);
    try {
      const res = await fetch("/api/social/facebook-pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pages: next }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "That couldn't be saved.");
      toast.success("Saved.");
      onSaved();
    } catch (err) {
      setChosen(before);
      toast.error(err instanceof Error ? err.message : "That couldn't be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!options || options.length < 2) return null;
  return (
    <div className="mt-2 space-y-1.5">
      <p className="text-xs text-slate-500">Pages to post to</p>
      {options.map((o) => {
        const on = chosen.includes(o.id);
        const isDefault = chosen[0] === o.id;
        return (
          <div key={o.id} className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5 ${on ? "border-slate-200" : "border-slate-100 opacity-60"}`}>
            <input type="checkbox" checked={on} disabled={saving}
              onChange={() => void save(on ? chosen.filter((c) => c !== o.id) : [...chosen, o.id])}
              className="h-4 w-4 accent-amber-600" />
            <span className="flex-1 min-w-0 truncate text-sm text-brand-text">{o.name}</span>
            {on && chosen.length > 1 && (isDefault
              ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Default</span>
              : <button type="button" disabled={saving} onClick={() => void save([o.id, ...chosen.filter((c) => c !== o.id)])}
                  className="text-xs text-slate-500 hover:text-brand-text">Make default</button>)}
          </div>
        );
      })}
    </div>
  );
}

function SocialSettingsContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const [youtubeConnected, setYoutubeConnected] = useState(false);
  const [youtubeChannel, setYoutubeChannel] = useState<SocialAccount | null>(null);
  /** Other YouTube channels beside the default (2026-12-12, admin accounts). */
  const [extraChannels, setExtraChannels] = useState<SocialAccount[]>([]);
  const [canAddChannel, setCanAddChannel] = useState(false);
  const [channelBusy, setChannelBusy] = useState<string | null>(null);
  /** Tick more than one Facebook Page (2026-12-12, admin accounts). */
  const [canPickFbPages, setCanPickFbPages] = useState(false);
  const [loading, setLoading] = useState(true);
  const [disconnectingYT, setDisconnectingYT] = useState(false);
  /** Phone-verified, by YouTube's account. undefined: not asked yet. null: not known. */
  const [ytVerified, setYtVerified] = useState<boolean | null | undefined>(undefined);
  const [more, setMore] = useState<MoreInfo | null>(null);
  /** The platform whose approval screen is being opened. */
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [disconnectingAll, setDisconnectingAll] = useState(false);
  const [destinations, setDestinations] = useState<Record<string, Destination>>({});
  const [savingDestination, setSavingDestination] = useState<string | null>(null);

  useEffect(() => {
    // Show toast based on OAuth redirect result
    const ytParam = searchParams.get("youtube");
    const ytError = searchParams.get("youtube_error");
    if (ytParam === "connected") toast.success("YouTube channel connected!");
    if (ytError) toast.error(`YouTube error: ${ytError}`);
    // Back from the connect page. The list below is read fresh, so it already
    // shows whatever was just connected or removed.
    if (searchParams.get("accounts") === "updated") toast.success("Your accounts are up to date.");
    // Back from one platform's approval screen. Said once: the address is
    // put back so a refresh does not say it again.
    const status = searchParams.get("connect_status");
    if (status) {
      const id = (searchParams.get("platform") || "").replace(/-/g, "_");
      const label = PLATFORM_META[id]?.label || "That account";
      if (status === "success") toast.success(`${label} connected.`);
      else if (status === "cancelled") toast(`${label} wasn't connected.`);
      else if (searchParams.get("error_code") === "INVALID_STATE") toast.error("That took too long. Press Connect again.");
      else toast.error(`${label} couldn't be connected. Try again.`);
      window.history.replaceState(null, "", window.location.pathname);
    }
    loadAccounts();
  }, []); // eslint-disable-line

  async function loadAccounts() {
    setLoading(true);
    const res = await fetch("/api/social/accounts");
    if (res.ok) {
      const { accounts: data, youtubeConnected: ytConnected, more: moreInfo, canAddYoutubeChannel, canPickFacebookPages } = await res.json();
      setCanPickFbPages(!!canPickFacebookPages);
      const all: SocialAccount[] = data || [];
      setMore(moreInfo ?? null);
      setYoutubeConnected(!!ytConnected);
      setYoutubeChannel(all.find((a) => a.id === "native_youtube") ?? null);
      setExtraChannels(all.filter((a) => a.id.startsWith("native_youtube:")));
      setCanAddChannel(!!canAddYoutubeChannel);
      // A connection that has to be made again cannot be asked.
      const yt = all.find((a) => a.id === "native_youtube");
      if (yt && !yt.needsReconnect) {
        fetch("/api/social/youtube/verified")
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => setYtVerified(typeof d?.verified === "boolean" ? d.verified : null))
          .catch(() => setYtVerified(null));
      } else {
        setYtVerified(null);
      }
      // After the list, not with it: the page is usable without this, and it
      // is asked only for platforms that are actually connected.
      const ask = ((moreInfo?.platforms ?? []) as MorePlatform[])
        .filter((p) => p.connected && !p.needsReconnect && DESTINATION_PLATFORMS.includes(p.id))
        .map((p) => p.id);
      if (ask.length > 0) {
        fetch(`/api/social/destinations?platforms=${ask.join(",")}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { if (d?.destinations) setDestinations(d.destinations); })
          .catch(() => { /* the pickers simply do not appear */ });
      } else {
        setDestinations({});
      }
    }
    setLoading(false);
  }

  /**
   * Chooses where one platform's posts go. Kept with the account, and used for
   * every post from then on. An empty id clears it, which on LinkedIn means
   * the personal profile.
   */
  async function handleDestination(platform: string, id: string) {
    const before = destinations[platform];
    setSavingDestination(platform);
    setDestinations((prev) => ({ ...prev, [platform]: { ...prev[platform], selected: id || null } }));
    try {
      const res = await fetch("/api/social/destinations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform, id: id || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That couldn't be saved.");
      if (data.destination) setDestinations((prev) => ({ ...prev, [platform]: data.destination }));
      toast.success("Saved.");
    } catch (err) {
      setDestinations((prev) => ({ ...prev, [platform]: before }));
      toast.error(err instanceof Error ? err.message : "That couldn't be saved.");
    } finally {
      setSavingDestination(null);
    }
  }

  async function handleDisconnectYouTube() {
    setDisconnectingYT(true);
    try {
      const res = await fetch("/api/auth/youtube", { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to disconnect");
      toast.success("YouTube disconnected");
      // Another channel, if any, is the default now.
      await loadAccounts();
    } catch {
      toast.error("Failed to disconnect YouTube");
    } finally {
      setDisconnectingYT(false);
    }
  }

  /** Another channel: make it the default, or disconnect it (2026-12-12). */
  async function handleChannel(channelId: string, action: "default" | "disconnect") {
    setChannelBusy(channelId);
    try {
      const res = action === "default"
        ? await fetch("/api/social/youtube/channels", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ channelId }),
          })
        : await fetch(`/api/auth/youtube?channel=${encodeURIComponent(channelId)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast.success(action === "default" ? "Default channel changed." : "Channel disconnected.");
      await loadAccounts();
    } catch {
      toast.error("That didn't work. Try again.");
    } finally {
      setChannelBusy(null);
    }
  }

  // Opens that platform's own approval screen. A full navigation, not a
  // pop-up, which blockers eat; the platform sends the agent back here.
  async function handleConnect(platform: string) {
    setConnecting(platform);
    try {
      const res = await fetch("/api/social/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error || "Couldn't open that platform.");
      window.location.href = data.url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't open that platform.");
      setConnecting(null);
    }
  }

  async function handleDisconnect(platform: string, label: string) {
    if (!window.confirm(`Disconnect ${label}? You can connect it again any time.`)) return;
    setDisconnecting(platform);
    try {
      const res = await fetch("/api/social/connect", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't disconnect.");
      toast.success(`${label} disconnected.`);
      await loadAccounts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't disconnect.");
    } finally {
      setDisconnecting(null);
    }
  }

  async function handleDisconnectAll() {
    if (!window.confirm("Disconnect every platform below? YouTube stays connected. You can connect them again any time.")) return;
    setDisconnectingAll(true);
    try {
      const res = await fetch("/api/social/connect", { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't disconnect.");
      toast.success("Disconnected.");
      await loadAccounts();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't disconnect.");
    } finally {
      setDisconnectingAll(false);
    }
  }

  const connectedCount = more?.platforms.filter((p) => p.connected).length ?? 0;

  return (
    <div className="max-w-2xl mx-auto">
      {/* Header */}
      {/* No back arrow: Profile is the tab beside this one. */}
      <div className="flex items-center gap-3 mb-6">
        <div>
          <h2 className="text-xl font-bold text-brand-text">9 · Social Accounts</h2>
          <p className="text-sm text-slate-500 mt-0.5">Connect your accounts once and publish to them straight from SparkReels</p>
        </div>
      </div>

      {/* Steps (2026-10-17). "Other Platforms" (coming soon, free plan) and
          "More platforms" (paid) are the same place, one or the other, so one step. */}
      <SettingsSteps
        steps={[
          { id: "youtube", n: "9.1", label: "YouTube", done: !!youtubeConnected && !youtubeChannel?.needsReconnect },
          { id: "other-platforms", n: "9.2", label: "Other platforms", done: connectedCount > 0 },
          ...(more?.available ? [{ id: "auto-dm", n: "9.3", label: "Instagram auto DMs", done: false }] : []),
        ]}
      />

      {/* ── Native YouTube ───────────────────────────────────────────────────── */}
      <Card id="youtube" className="mb-5 scroll-mt-28">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 bg-red-50 rounded-xl flex items-center justify-center shrink-0">
            <PlayCircle size={22} className="text-red-500" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h3 className="font-semibold text-brand-text">YouTube</h3>
              {youtubeConnected && !youtubeChannel?.needsReconnect && (
                <Badge variant="success" className="text-xs gap-1">
                  <CheckCircle size={11} /> Connected
                </Badge>
              )}
              {youtubeConnected && youtubeChannel?.needsReconnect && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                  <AlertTriangle size={11} /> Needs reconnecting
                </span>
              )}
            </div>

            {youtubeConnected && youtubeChannel ? (
              <div className="flex items-center gap-3">
                {youtubeChannel.avatarUrl && (
                  <img
                    src={youtubeChannel.avatarUrl}
                    alt="channel"
                    className="w-8 h-8 rounded-full border border-slate-200"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-brand-text truncate">
                    {youtubeChannel.name}
                    {extraChannels.length > 0 && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Default</span>
                    )}
                  </p>
                  {youtubeChannel.channelId && (
                    <p className="text-xs text-slate-400 truncate font-mono">{youtubeChannel.channelId}</p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDisconnectYouTube}
                  disabled={disconnectingYT}
                  className="text-red-500 hover:bg-red-50 gap-1.5 shrink-0"
                >
                  {disconnectingYT ? <Loader2 size={13} className="animate-spin" /> : <Link2Off size={13} />}
                  Disconnect
                </Button>
              </div>
            ) : null}

            {/* Other channels (2026-12-12, mockups/two-youtube-channels.html). */}
            {youtubeConnected && extraChannels.map((c) => (
              <div key={c.id} className="mt-3 flex items-center gap-3 border-t border-slate-100 pt-3">
                {c.avatarUrl && <img src={c.avatarUrl} alt="channel" className="w-8 h-8 rounded-full border border-slate-200" />}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-brand-text truncate">{c.name}</p>
                  {c.needsReconnect && <p className="text-xs text-amber-700">Needs reconnecting</p>}
                </div>
                {c.needsReconnect ? (
                  <a href="/api/auth/youtube?add=1" className="text-xs font-semibold text-primary-500 hover:underline shrink-0">Reconnect</a>
                ) : (
                  <Button variant="ghost" size="sm" disabled={channelBusy === c.channelId}
                    onClick={() => c.channelId && void handleChannel(c.channelId, "default")} className="shrink-0">
                    Make default
                  </Button>
                )}
                <Button variant="ghost" size="sm" disabled={channelBusy === c.channelId}
                  onClick={() => c.channelId && void handleChannel(c.channelId, "disconnect")}
                  className="text-red-500 hover:bg-red-50 gap-1.5 shrink-0">
                  {channelBusy === c.channelId ? <Loader2 size={13} className="animate-spin" /> : <Link2Off size={13} />}
                  Disconnect
                </Button>
              </div>
            ))}

            {youtubeConnected && canAddChannel && !youtubeChannel?.needsReconnect && (
              <a href="/api/auth/youtube?add=1"
                className="mt-3 block rounded-xl border-2 border-dashed border-slate-200 py-2.5 text-center text-sm font-semibold text-slate-500 hover:border-amber-300 hover:text-amber-700">
                ＋ Add another channel
              </a>
            )}

            {/* The channel is still on record but Google has ended the
                connection. Said here, where it used to say "Connected" until
                a publish failed. */}
            {youtubeConnected && youtubeChannel?.needsReconnect && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-sm leading-[1.45] text-amber-900">
                  This connection has expired, so videos can&apos;t be published to this channel until
                  you connect it again. Videos you have already published are not affected.
                </p>
                <a href="/api/auth/youtube" className="mt-2 inline-block">
                  <Button className="gap-2">
                    <PlayCircle size={15} /> Reconnect YouTube
                  </Button>
                </a>
              </div>
            )}

            {/* Surfaced at connect time, not after the first publish comes back
                without a thumbnail. YouTube only accepts custom thumbnails on
                phone-verified channels, it is per channel, and only the channel's
                owner can do it — so the app can never do this for them. Shown to
                everyone YouTube does not report as verified: it is asked
                (/api/social/youtube/verified), and the note waits for the
                answer so it does not flash up and vanish on a verified
                channel. */}
            {youtubeConnected && youtubeChannel && ytVerified !== undefined && ytVerified !== true && (
              <div className="mt-3 pt-3 border-t border-slate-100 flex items-start gap-2">
                <AlertTriangle size={13} className="text-amber-500 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-500">
                  For thumbnails to be added to your videos automatically, YouTube needs this channel
                  phone-verified.{" "}
                  <a
                    href="https://www.youtube.com/verify"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary-500 hover:underline font-medium"
                  >
                    Verify your channel
                  </a>{" "}
                  — make sure you&apos;re switched to this channel first. Without it your videos still
                  publish; you just set the thumbnail yourself.
                </p>
              </div>
            )}

            {!youtubeConnected && (
              <>
                <p className="text-sm text-slate-500 mb-1.5">
                  Connect your YouTube channel to publish videos directly — no third-party tools required.
                </p>
                {/* Said before connecting too (2026-10-16): the note below the
                    connected channel came too late for a beta tester whose
                    first upload went out without its thumbnail. */}
                <p className="text-sm text-slate-500 mb-4">
                  Also verify your channel by phone at{" "}
                  <a
                    href="https://www.youtube.com/verify"
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary-500 hover:underline font-medium"
                  >
                    youtube.com/verify
                  </a>
                  , so your thumbnails go up with your videos.
                </p>
                <a href="/api/auth/youtube">
                  <Button className="gap-2">
                    <PlayCircle size={15} /> Connect YouTube Channel
                  </Button>
                </a>
              </>
            )}
          </div>
        </div>

        {!youtubeConnected && (
          <div className="mt-4 pt-4 border-t border-slate-100">
            <div className="flex items-start gap-2 text-xs text-slate-400">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-400" />
              <span>
                {/* Was the Google Cloud Console setup instructions — developer
                    text shown to every customer, naming environment variables
                    no agent can reach. */}
                Connecting opens Google so you can choose which channel to publish to. We never see
                your Google password, and you can disconnect at any time.
              </span>
            </div>
          </div>
        )}
      </Card>

      {/* ── Other platforms ─────────────────────────────────────────────────────
          "Coming soon" until the publishing service is switched on for this
          deployment; the connect section after that. */}
      {!more?.available ? (
        <Card id="other-platforms" className="mb-5 scroll-mt-28">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 bg-secondary-50 rounded-xl flex items-center justify-center shrink-0">
              <Key size={20} className="text-secondary-500" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <h3 className="font-semibold text-brand-text">Other Platforms</h3>
                <Badge variant="default" className="text-xs">Coming soon</Badge>
              </div>
              <p className="text-sm text-slate-500">
                Your free video publishes to YouTube, and YouTube publishes from here today.
                Instagram, Facebook, LinkedIn, TikTok and more are coming to paid plans.
              </p>
            </div>
          </div>
        </Card>
      ) : (
        <Card id="other-platforms" className="mb-5 scroll-mt-28">
          <div className="flex items-start justify-between gap-3 mb-1">
            <h3 className="font-semibold text-brand-text">More platforms</h3>
            {connectedCount > 0 && (
              <Badge variant="success" className="text-xs gap-1">
                <CheckCircle size={11} /> {connectedCount} connected
              </Badge>
            )}
          </div>
          <p className="text-sm text-slate-500 mb-4">
            {!more.allowed
              ? "Your free video publishes to YouTube. Posting to these comes with a paid plan."
              : more.limit
                ? `Connect as many as you like. Your plan posts each video to YouTube plus ${more.limit} of these.`
                : "Connect as many as you like. Your plan posts each video to all of them."}
            {" "}You approve every post before it goes out.
          </p>

          <div className="space-y-2 mb-4">
            {more.platforms.map((pl) => {
              const meta = PLATFORM_META[pl.id] || PLATFORM_META.youtube;
              const Icon = meta.icon;
              return (
                <div key={pl.id} className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 ${pl.connected ? "border-slate-200 bg-white" : "border-slate-100 bg-slate-50"}`}>
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${meta.bg}`}>
                    <Icon size={16} className={meta.color} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-brand-text">{pl.label}</p>
                      {pl.connected && !pl.needsReconnect && (
                        <span className="text-xs text-green-700 truncate">{pl.name || "Connected"}</span>
                      )}
                      {pl.needsReconnect && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                          <AlertTriangle size={11} /> Needs reconnecting
                        </span>
                      )}
                    </div>
                    {/* What the account has to be, said before connecting.
                        Most agents' Instagram and Facebook are personal
                        accounts, and neither can be posted to. */}
                    {(!pl.connected || pl.needsReconnect) && (
                      <p className="text-xs text-slate-500 mt-0.5">
                        {pl.needsReconnect ? "Its sign-in expired. Connect it again to keep posting there." : pl.needs}
                      </p>
                    )}
                    {/* Only where there is a real choice. One Page or one
                        location is used automatically, so nothing is asked.
                        LinkedIn always has the personal profile, so a single
                        company page is already a choice of two. */}
                    {pl.id === "facebook" && canPickFbPages && pl.connected && !pl.needsReconnect && (
                      <FacebookPagesPicker onSaved={() => void loadAccounts()} />
                    )}
                    {(() => {
                      const dest = destinations[pl.id];
                      if (!pl.connected || pl.needsReconnect || !dest) return null;
                      if (pl.id === "facebook" && canPickFbPages) return null;
                      const personal = pl.id === "linkedin";
                      if (dest.options.length < (personal ? 1 : 2)) return null;
                      const unchosen = !personal && !dest.selected;
                      return (
                        <div className="mt-1.5">
                          <label className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            Posts to
                            <select
                              value={dest.selected ?? ""}
                              disabled={savingDestination === pl.id}
                              onChange={(e) => handleDestination(pl.id, e.target.value)}
                              className={`max-w-full rounded-lg border bg-white px-2 py-1.5 text-sm text-brand-text focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                                unchosen ? "border-amber-400" : "border-slate-200"
                              }`}
                            >
                              {personal
                                ? <option value="">My profile</option>
                                : unchosen && <option value="">Choose one…</option>}
                              {dest.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                            </select>
                          </label>
                          {unchosen && (
                            <p className="mt-1 text-xs font-medium text-amber-700">
                              Choose one, or posts here won&apos;t go out.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  {/* Each platform connects from its own button, straight to
                      its approval screen. */}
                  {more.allowed && (!pl.connected || pl.needsReconnect) && (
                    <Button
                      size="sm"
                      onClick={() => handleConnect(pl.id)}
                      disabled={connecting !== null}
                      className="shrink-0 gap-1.5"
                    >
                      {connecting === pl.id && <Loader2 size={13} className="animate-spin" />}
                      {pl.needsReconnect ? "Reconnect" : "Connect"}
                    </Button>
                  )}
                  {pl.connected && !pl.needsReconnect && (
                    <div className="flex shrink-0 items-center gap-2 mt-0.5">
                      <CheckCircle size={15} className="text-green-600" />
                      <button
                        type="button"
                        onClick={() => handleDisconnect(pl.id, pl.label)}
                        disabled={disconnecting !== null}
                        className="text-xs text-slate-400 hover:text-red-500 disabled:opacity-50"
                      >
                        {disconnecting === pl.id ? "Disconnecting…" : "Disconnect"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {more.allowed ? (
            connectedCount > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {(
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDisconnectAll}
                  disabled={disconnectingAll}
                  className="text-red-500 hover:bg-red-50 gap-1.5"
                >
                  {disconnectingAll ? <Loader2 size={13} className="animate-spin" /> : <Link2Off size={13} />}
                  Disconnect all
                </Button>
              )}
            </div>
            )
          ) : (
            <Link href="/billing">
              <Button className="gap-2">See plans</Button>
            </Link>
          )}

          {more.allowed && (
            <div className="mt-4 pt-4 border-t border-slate-100 flex items-start gap-2 text-xs text-slate-400">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-400" />
              {/* Said up front: each platform's approval screen names the
                  service that delivers the posts, not SparkReels, and an
                  unfamiliar name on a permission screen is where people stop.
                  Named here, the one place in the app it is: the partner
                  confirmed (2026-10-14) the approval screens will always show
                  it, and a name people were told about is one they approve. */}
              <span>
                Each platform will ask you to approve Upload-Post, the service that delivers your posts.
                That&apos;s expected. We never see your passwords, and you can disconnect at any time.
              </span>
            </div>
          )}
        </Card>
      )}

      {/* Instagram auto DMs (comment-to-DM), 2026-12-03. */}
      {more?.available && (() => {
        const ig = more.platforms.find((p) => p.id === "instagram");
        return (
          <AutoDmCard
            allowed={more.allowed}
            connected={!!ig?.connected}
            needsReconnect={!!ig?.needsReconnect}
          />
        );
      })()}

      {/* The Google review link, moved here from Profile (2026-10-30, the owner's ask). */}
      {user && <div className="mt-6"><ReviewLinkCard userId={user.id} /></div>}
    </div>
  );
}

export default function SocialSettingsPage() {
  return (
    <Suspense>
      <SocialSettingsContent />
    </Suspense>
  );
}
