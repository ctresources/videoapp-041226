/**
 * GET /api/social/accounts — the social accounts this user has connected.
 *
 * Two sources. YouTube is connected natively through our own OAuth and read
 * off the profile. Everything else is connected through the publishing
 * partner (Upload-Post) and read from the user's profile there, but only for
 * a user who has actually connected something: asking for everyone would cost
 * a call per page load for accounts that have nothing to show.
 *
 * The response keeps the shape the Publish window and the settings page have
 * always read (`accounts`, `connected`, `youtubeConnected`) and adds `more`,
 * which describes the other platforms: whether they are switched on, how many
 * this plan may post to, and what each one needs.
 */
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { EXTRA_CHANNEL_PREFIX, extraChannels } from "@/lib/social/youtube-channels";
import { hasAdminPerks } from "@/lib/utils/roles";
import { facebookPageAccountId, savedFacebookPages } from "@/lib/social/facebook-pages";
import { NextResponse } from "next/server";
import { canPublishTo, staffLimits } from "@/lib/staff/staff";
import { getProfile, profileUsername, uploadPostConfigured, type ConnectedAccount } from "@/lib/api/upload-post";
import { PARTNER_PLATFORMS, partnerAccountId, partnerPlatformLimit } from "@/lib/utils/social-platforms";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    console.log("[social/accounts] no user — returning 401");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Read through the user's own session rather than the admin client, which
  // avoids the RLS surprises the admin path used to produce here.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("youtube_channel_id, youtube_channel_name, youtube_channel_thumbnail, youtube_refresh_token, subscription_tier, role, plan_perks, social_profile_created_at")
    .eq("id", user.id)
    .single();

  if (profileError) console.log("[social/accounts] profile query error:", profileError.message);

  const p = profile as {
    youtube_channel_id: string | null;
    youtube_channel_name: string | null;
    youtube_channel_thumbnail: string | null;
    /** Read only to see whether there is one. Never sent on. */
    youtube_refresh_token: string | null;
    subscription_tier: string | null;
    role: string | null;
    social_profile_created_at: string | null;
  } | null;

  const youtube = p?.youtube_channel_id
    ? [{
        id: "native_youtube",
        platform: "youtube",
        name: p.youtube_channel_name || "YouTube Channel",
        username: p.youtube_channel_name || "YouTube Channel",
        // The real UC… id, shown in the UI. A Google account can own several
        // channels with near-identical names, so the name alone cannot confirm
        // which one is connected — the id is the only unambiguous answer.
        channelId: p.youtube_channel_id,
        avatarUrl: p.youtube_channel_thumbnail || undefined,
        // The channel is known but its connection is gone: Google ended it,
        // and the token was cleared when that was found out (youtube.ts).
        needsReconnect: !p.youtube_refresh_token,
        source: "native" as const,
        isDefault: true,
      }]
    : [];
  // Any other channels (2026-12-12, admin accounts): each its own account.
  const extra = youtube.length
    ? (await extraChannels(createAdminClient(), user.id)).map((c) => ({
        id: `${EXTRA_CHANNEL_PREFIX}${c.channelId}`,
        platform: "youtube",
        name: c.name || "YouTube Channel",
        username: c.name || "YouTube Channel",
        channelId: c.channelId,
        avatarUrl: c.thumbnail || undefined,
        needsReconnect: c.needsReconnect,
        source: "native" as const,
        isDefault: false,
      }))
    : [];

  const limit = partnerPlatformLimit(p?.subscription_tier, p?.role, (p as { plan_perks?: string[] | null } | null)?.plan_perks);
  const available = uploadPostConfigured();
  let connectedMap: Record<string, ConnectedAccount | string | null> = {};
  if (available && limit > 0 && p?.social_profile_created_at) {
    try {
      connectedMap = (await getProfile(profileUsername(user.id)))?.social_accounts ?? {};
    } catch {
      // The list still returns: YouTube is ours, and a partner outage must not
      // take the Publish window down with it.
    }
  }

  const platforms = PARTNER_PLATFORMS.map((spec) => {
    const acct = connectedMap[spec.id];
    const connected = !!acct && typeof acct === "object";
    const a = connected ? (acct as ConnectedAccount) : null;
    return {
      id: spec.id,
      label: spec.label,
      needs: spec.needs,
      connected,
      name: a?.display_name || a?.handle || null,
      avatarUrl: a?.social_images || null,
      needsReconnect: a?.reauth_required === true,
    };
  });

  // Two or more Facebook Pages ticked (2026-12-12, admin accounts): each Page
  // is its own account, default first.
  const fbConnected = platforms.some((pl) => pl.id === "facebook" && pl.connected);
  const fbPages = fbConnected && hasAdminPerks(p?.role) ? await savedFacebookPages(createAdminClient(), user.id) : [];

  const others = platforms
    .filter((pl) => pl.connected)
    .flatMap((pl) => {
      const base = {
        id: partnerAccountId(pl.id),
        platform: pl.id,
        name: pl.name || pl.label,
        username: pl.name || pl.label,
        avatarUrl: pl.avatarUrl || undefined,
        needsReconnect: pl.needsReconnect,
        source: "partner" as const,
      };
      if (pl.id !== "facebook" || !fbPages.length) return [base];
      return fbPages.map((pg, i) => ({ ...base, id: facebookPageAccountId(pg.id), name: pg.name, username: pg.name, isDefault: i === 0 }));
    });

  // Staff see only the accounts they may post to (2026-10-30).
  const staff = await staffLimits(user.id);
  const mayPost = (a: { platform: string }) => canPublishTo(staff, a.platform);
  return NextResponse.json({
    accounts: [...youtube, ...extra, ...others].filter(mayPost),
    connected: youtube.length + others.length > 0,
    youtubeConnected: youtube.length > 0,
    /** "Add another channel" is shown (2026-12-12): admin accounts only. */
    canAddYoutubeChannel: hasAdminPerks(p?.role) && youtube.length > 0,
    /** Tick more than one Facebook Page (2026-12-12): admin accounts only. */
    canPickFacebookPages: hasAdminPerks(p?.role) && fbConnected,
    more: {
      /** The publishing partner is switched on for this deployment. */
      available,
      /** This plan may connect and post to other platforms at all. */
      allowed: limit > 0,
      /** How many of them one video may go to; null means all. */
      limit: Number.isFinite(limit) ? limit : null,
      platforms,
    },
  });
}
