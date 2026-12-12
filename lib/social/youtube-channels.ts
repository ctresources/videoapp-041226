import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * More than one YouTube channel on an account (2026-12-12, the owner's
 * approved mockup mockups/two-youtube-channels.html; admin accounts only).
 *
 * The default channel stays on profiles.youtube_*, so every path that posts
 * to "YouTube" is unchanged. Other channels sit in youtube_channels. In the
 * Publish window each is its own account, `native_youtube:<channel id>`.
 */

export const EXTRA_CHANNEL_PREFIX = "native_youtube:";

/** The channel a Publish account id names, or null for the default. */
export function channelFromAccountId(accountId: string | undefined | null): string | null {
  return accountId?.startsWith(EXTRA_CHANNEL_PREFIX) ? accountId.slice(EXTRA_CHANNEL_PREFIX.length) || null : null;
}

export interface ExtraChannel {
  channelId: string;
  name: string | null;
  thumbnail: string | null;
  needsReconnect: boolean;
}

export async function extraChannels(admin: SupabaseClient, userId: string): Promise<ExtraChannel[]> {
  const { data } = await admin
    .from("youtube_channels")
    .select("channel_id, channel_name, channel_thumbnail, refresh_token")
    .eq("user_id", userId)
    .order("created_at");
  return ((data ?? []) as { channel_id: string; channel_name: string | null; channel_thumbnail: string | null; refresh_token: string | null }[])
    .map((r) => ({ channelId: r.channel_id, name: r.channel_name, thumbnail: r.channel_thumbnail, needsReconnect: !r.refresh_token }));
}

const PROFILE_COLS = "youtube_channel_id, youtube_channel_name, youtube_channel_thumbnail, youtube_access_token, youtube_refresh_token, youtube_token_expires_at";
type ProfileYt = {
  youtube_channel_id: string | null; youtube_channel_name: string | null; youtube_channel_thumbnail: string | null;
  youtube_access_token: string | null; youtube_refresh_token: string | null; youtube_token_expires_at: string | null;
};
type ExtraRow = {
  id: string; channel_id: string; channel_name: string | null; channel_thumbnail: string | null;
  access_token: string | null; refresh_token: string | null; token_expires_at: string | null;
};

const asProfile = (r: ExtraRow) => ({
  youtube_channel_id: r.channel_id, youtube_channel_name: r.channel_name, youtube_channel_thumbnail: r.channel_thumbnail,
  youtube_access_token: r.access_token, youtube_refresh_token: r.refresh_token, youtube_token_expires_at: r.token_expires_at,
});

/**
 * Make another channel the default: it moves onto the profile, and the old
 * default takes its place in youtube_channels. Tokens move as they are
 * (encrypted stays encrypted).
 */
export async function makeDefaultChannel(admin: SupabaseClient, userId: string, channelId: string): Promise<boolean> {
  const [{ data: p }, { data: x }] = await Promise.all([
    admin.from("profiles").select(PROFILE_COLS).eq("id", userId).single(),
    admin.from("youtube_channels").select("*").eq("user_id", userId).eq("channel_id", channelId).maybeSingle(),
  ]);
  const prof = p as ProfileYt | null;
  const row = x as ExtraRow | null;
  if (!row || !prof) return false;
  await admin.from("profiles").update(asProfile(row)).eq("id", userId);
  if (prof.youtube_channel_id) {
    await admin.from("youtube_channels").update({
      channel_id: prof.youtube_channel_id, channel_name: prof.youtube_channel_name, channel_thumbnail: prof.youtube_channel_thumbnail,
      access_token: prof.youtube_access_token, refresh_token: prof.youtube_refresh_token, token_expires_at: prof.youtube_token_expires_at,
    }).eq("id", row.id);
  } else {
    await admin.from("youtube_channels").delete().eq("id", row.id);
  }
  return true;
}

/**
 * Disconnect a channel. Another channel's row simply goes. The default:
 * the next channel, if there is one, becomes the default; otherwise the
 * profile is cleared as before.
 */
export async function disconnectChannel(admin: SupabaseClient, userId: string, channelId: string | null): Promise<void> {
  const { data: p } = await admin.from("profiles").select("youtube_channel_id").eq("id", userId).single();
  const isDefault = !channelId || channelId === (p as { youtube_channel_id: string | null } | null)?.youtube_channel_id;
  if (!isDefault) {
    await admin.from("youtube_channels").delete().eq("user_id", userId).eq("channel_id", channelId);
    return;
  }
  const { data: next } = await admin.from("youtube_channels").select("*").eq("user_id", userId).order("created_at").limit(1).maybeSingle();
  if (next) {
    await admin.from("profiles").update(asProfile(next as ExtraRow)).eq("id", userId);
    await admin.from("youtube_channels").delete().eq("id", (next as ExtraRow).id);
    return;
  }
  await admin.from("profiles").update({
    youtube_access_token: null, youtube_refresh_token: null, youtube_token_expires_at: null,
    youtube_channel_id: null, youtube_channel_name: null, youtube_channel_thumbnail: null,
  }).eq("id", userId);
}
