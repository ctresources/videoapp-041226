import {
  decryptToken,
  encryptToken,
  encryptionEnabled,
  isEncrypted,
} from "@/lib/crypto/tokens";

const GOOGLE_OAUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3";

// Only the two scopes Google verified on 2026-08-17. youtube.force-ssl (added
// 2026-10-25 for reading captions, never used) was removed 2026-11-09: it was
// never verified, so every connect showed "Google hasn't verified this app".
// Add a scope back only after Google has approved it in the Cloud Console.
const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
].join(" ");

export function getRedirectUri(): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return `${appUrl}/api/auth/youtube/callback`;
}

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    // select_account forces the Google account picker (and YouTube brand-channel picker)
    // consent forces the consent screen so we always get a refresh_token
    prompt: "select_account consent",
    include_granted_scopes: "false",
    state,
  });
  return `${GOOGLE_OAUTH_URL}?${params}`;
}

export async function exchangeCode(code: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
}> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: getRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Token exchange failed: ${await res.text()}`);
  return res.json();
}

/** What the agent is told when Google has ended their YouTube connection. */
export const YOUTUBE_RECONNECT_MESSAGE =
  "Your YouTube connection has expired. Reconnect YouTube in Settings, then publish again.";

/**
 * Google will not renew this connection, and never will again.
 *
 * `invalid_grant` on a refresh is final: the connection was revoked, or it
 * was one of the temporary ones issued while the app was still in testing,
 * which Google stops honouring. Retrying cannot help; only connecting again
 * can. Its own error so every caller can say that, where they used to print
 * Google's JSON at someone trying to publish a video.
 */
export class YouTubeReconnectError extends Error {
  constructor() {
    super(YOUTUBE_RECONNECT_MESSAGE);
    this.name = "YouTubeReconnectError";
  }
}

export async function refreshAccessToken(refreshToken: string): Promise<{
  access_token: string;
  expires_in: number;
}> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (/"invalid_grant"/.test(body)) {
      console.warn("[youtube] refresh refused as invalid_grant: the connection has to be made again");
      throw new YouTubeReconnectError();
    }
    throw new Error(`Token refresh failed: ${body}`);
  }
  return res.json();
}

/**
 * The channel belonging to the token's identity.
 *
 * `mine=true` returns exactly ONE channel — the one owned by whichever
 * identity the token was issued for — so there is nothing here to choose
 * between. Measured, not assumed: a diagnostic on this call recorded a
 * single-element response on a Google account that owns four channels.
 *
 * Which channel that is comes down to what the user picks in Google's own
 * OAuth chooser, and nothing here can influence it. Worth knowing because the
 * chooser lists BRAND ACCOUNT names, which are frequently not the channel's
 * YouTube display name — a user hunting for their channel by its real name can
 * pick an entry called something else entirely and land on the wrong channel,
 * with the app none the wiser. If a user reports being connected to the wrong
 * channel, that mismatch is the first thing to check; the fix is on Google's
 * screens, not in this file.
 */
export async function getChannelInfo(accessToken: string): Promise<{
  id: string;
  name: string;
  thumbnail: string | null;
}> {
  const res = await fetch(`${YOUTUBE_API}/channels?part=snippet&mine=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Channel info failed: ${await res.text()}`);
  const data = await res.json();
  const channel = data.items?.[0];
  if (!channel) throw new Error("No YouTube channel found for this Google account");
  return {
    id: channel.id as string,
    name: channel.snippet.title as string,
    thumbnail: (channel.snippet.thumbnails?.default?.url as string) ?? null,
  };
}

/**
 * Whether the channel has been phone-verified, as far as YouTube will say.
 *
 * There is no field for it by name. What there is, for the channel's own
 * owner, is whether it may upload videos over 15 minutes, and that is
 * unlocked by the same phone verification as custom thumbnails. "allowed"
 * is verified; "eligible" and "disallowed" are not. Anything else, or no
 * answer, is null: not known, and callers go on warning as before.
 *
 * `raw` is what YouTube said, for the log.
 */
export async function channelPhoneVerified(accessToken: string): Promise<{ verified: boolean | null; raw: string | null }> {
  const res = await fetch(`${YOUTUBE_API}/channels?part=status&mine=true`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return { verified: null, raw: `http ${res.status}` };
  const data = await res.json().catch(() => null);
  const raw = data?.items?.[0]?.status?.longUploadsStatus;
  if (typeof raw !== "string") return { verified: null, raw: null };
  if (raw === "allowed") return { verified: true, raw };
  if (raw === "eligible" || raw === "disallowed") return { verified: false, raw };
  return { verified: null, raw };
}

// Returns a valid (possibly refreshed) access token, saving new token to DB if needed.
//
// Tokens are stored encrypted when TOKEN_ENCRYPTION_KEY is configured. Reads go
// through decryptToken(), which passes plaintext straight back, so rows written
// before the key existed keep working and are migrated in place the first time
// they are touched.
export async function getValidAccessToken(
  userId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  /**
   * A particular channel (2026-12-12, a second channel on one account).
   * Unset, or the default channel's own id: the default, as always.
   */
  channelId?: string | null,
): Promise<string> {
  const { data: profile } = await admin
    .from("profiles")
    .select("youtube_access_token, youtube_refresh_token, youtube_token_expires_at, youtube_channel_id")
    .eq("id", userId)
    .single();

  if (channelId && channelId !== profile?.youtube_channel_id) {
    return extraChannelAccessToken(userId, admin, channelId);
  }

  if (!profile?.youtube_refresh_token) {
    // A channel on record with no token is one whose connection Google ended
    // (see below), which is a different thing to say than "never connected".
    if (profile?.youtube_channel_id) throw new YouTubeReconnectError();
    throw new Error("YouTube not connected. Go to Settings → Social Accounts to connect.");
  }

  const refreshToken = decryptToken(profile.youtube_refresh_token)!;

  const expiresAt = profile.youtube_token_expires_at
    ? new Date(profile.youtube_token_expires_at)
    : null;
  const needsRefresh = !expiresAt || expiresAt <= new Date(Date.now() + 60_000);

  if (!needsRefresh && profile.youtube_access_token) {
    const accessToken = decryptToken(profile.youtube_access_token)!;

    // A still-valid token means no refresh round-trip, which would otherwise be
    // the only thing that ever rewrites these columns. Migrate here too, or a
    // row whose token stays fresh would sit in plaintext indefinitely.
    if (encryptionEnabled() && !isEncrypted(profile.youtube_refresh_token)) {
      await admin
        .from("profiles")
        .update({
          youtube_access_token: encryptToken(accessToken),
          youtube_refresh_token: encryptToken(refreshToken),
        })
        .eq("id", userId);
    }

    return accessToken;
  }

  let tokens: Awaited<ReturnType<typeof refreshAccessToken>>;
  try {
    tokens = await refreshAccessToken(refreshToken);
  } catch (err) {
    if (err instanceof YouTubeReconnectError) {
      /**
       * Forget the dead token, keep the channel.
       *
       * Settings read "Connected" off the channel's name, so a connection
       * Google had ended months ago went on looking fine until a publish
       * failed. With the token gone and the channel kept, the app can say
       * which channel needs connecting again. Only if the row still holds
       * this token: one connected a moment ago must not be wiped.
       */
      await admin
        .from("profiles")
        .update({ youtube_access_token: null, youtube_refresh_token: null, youtube_token_expires_at: null })
        .eq("id", userId)
        .eq("youtube_refresh_token", profile.youtube_refresh_token);
    }
    throw err;
  }
  const newExpiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

  // ?? falls back to the raw value when no key is configured, preserving the
  // original plaintext behaviour exactly.
  await admin
    .from("profiles")
    .update({
      youtube_access_token: encryptToken(tokens.access_token) ?? tokens.access_token,
      youtube_refresh_token: encryptToken(refreshToken) ?? refreshToken,
      youtube_token_expires_at: newExpiresAt,
    })
    .eq("id", userId);

  return tokens.access_token;
}

/**
 * The same, for a channel kept in youtube_channels rather than on the
 * profile (2026-12-12). Same refresh, same encryption, same handling of a
 * connection Google has ended.
 */
async function extraChannelAccessToken(
  userId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  channelId: string,
): Promise<string> {
  const { data: row } = await admin
    .from("youtube_channels")
    .select("id, access_token, refresh_token, token_expires_at")
    .eq("user_id", userId)
    .eq("channel_id", channelId)
    .maybeSingle();
  if (!row) throw new Error("That YouTube channel isn't connected. Go to Settings → Social Accounts to connect it.");
  if (!row.refresh_token) throw new YouTubeReconnectError();

  const refreshToken = decryptToken(row.refresh_token)!;
  const expiresAt = row.token_expires_at ? new Date(row.token_expires_at) : null;
  if (expiresAt && expiresAt > new Date(Date.now() + 60_000) && row.access_token) {
    return decryptToken(row.access_token)!;
  }

  let tokens: Awaited<ReturnType<typeof refreshAccessToken>>;
  try {
    tokens = await refreshAccessToken(refreshToken);
  } catch (err) {
    if (err instanceof YouTubeReconnectError) {
      await admin.from("youtube_channels")
        .update({ access_token: null, refresh_token: null, token_expires_at: null })
        .eq("id", row.id).eq("refresh_token", row.refresh_token);
    }
    throw err;
  }
  await admin.from("youtube_channels").update({
    access_token: encryptToken(tokens.access_token) ?? tokens.access_token,
    refresh_token: encryptToken(refreshToken) ?? refreshToken,
    token_expires_at: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
  }).eq("id", row.id);
  return tokens.access_token;
}

export interface VideoStats {
  videoId: string;
  views: number;
  likes: number;
  comments: number;
}

/**
 * Views, likes and comments for up to 50 videos in one request.
 *
 * Fifty is YouTube's own ceiling on the id parameter, and the whole call costs
 * a single unit of quota whether it carries one id or fifty — so the batch is
 * what makes a daily refresh essentially free.
 *
 * A video that has been deleted, or made private, simply does not come back in
 * items. Callers keep whatever they already had for it rather than writing a
 * zero, which would read as "nobody watched it" instead of "we could not ask".
 *
 * likeCount and commentCount are absent when the owner has hidden them, and
 * every figure arrives as a string. Both are handled here so no caller has to.
 */
export async function fetchVideoStats(
  accessToken: string,
  videoIds: string[],
): Promise<VideoStats[]> {
  const ids = videoIds.filter(Boolean).slice(0, 50);
  if (ids.length === 0) return [];

  const res = await fetch(
    `${YOUTUBE_API}/videos?part=statistics&id=${encodeURIComponent(ids.join(","))}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) throw new Error(`YouTube stats failed (${res.status}): ${await res.text()}`);

  const data = await res.json();
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  return ((data.items ?? []) as { id: string; statistics?: Record<string, string> }[]).map((item) => ({
    videoId: item.id,
    views: num(item.statistics?.viewCount),
    likes: num(item.statistics?.likeCount),
    comments: num(item.statistics?.commentCount),
  }));
}

/**
 * Delete a video from the connected channel.
 *
 * Used to cancel a scheduled post: a scheduled upload is already on YouTube
 * as a private video holding a publishAt, so forgetting our own row would
 * leave it to go public on time with nothing in the app aware of it.
 *
 * A 404 counts as success — the video is already gone, which is the outcome
 * the caller wanted.
 */
export async function deleteYouTubeVideo(accessToken: string, youtubeVideoId: string): Promise<void> {
  const res = await fetch(`${YOUTUBE_API}/videos?id=${encodeURIComponent(youtubeVideoId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.ok || res.status === 404) return;
  throw new Error(`YouTube delete failed (${res.status}): ${await res.text()}`);
}

/**
 * Set a custom thumbnail on an uploaded YouTube video. Requires the channel
 * to be phone-verified for custom thumbnails — callers should treat failures
 * as non-fatal and fall back to manual upload in YouTube Studio.
 */
export async function setVideoThumbnail(
  accessToken: string,
  youtubeVideoId: string,
  thumbnailUrl: string,
): Promise<void> {
  const imgRes = await fetch(thumbnailUrl);
  if (!imgRes.ok) throw new Error(`Failed to fetch thumbnail image (${imgRes.status})`);
  const buf = await imgRes.arrayBuffer();
  const contentType = imgRes.headers.get("content-type") || "image/png";
  await setVideoThumbnailBytes(accessToken, youtubeVideoId, buf, contentType);
}

/**
 * The same upload, for an image we already hold rather than one to go and get.
 *
 * The generated thumbnail card is rendered in process now: fetching it over
 * HTTP would mean a server-to-server request to our own signed-in-only route,
 * which has no cookies to present and would come back 401.
 */
export async function setVideoThumbnailBytes(
  accessToken: string,
  youtubeVideoId: string,
  bytes: ArrayBuffer,
  contentType = "image/png",
): Promise<void> {
  const res = await fetch(
    `${YOUTUBE_UPLOAD_API}/thumbnails/set?videoId=${encodeURIComponent(youtubeVideoId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": contentType,
        "Content-Length": String(bytes.byteLength),
      },
      body: bytes,
    },
  );
  if (!res.ok) throw new Error(`Thumbnail set failed (${res.status}): ${await res.text()}`);
}

export async function uploadVideoToYouTube(
  accessToken: string,
  params: {
    videoUrl: string;
    title: string;
    description: string;
    privacy: "public" | "unlisted" | "private";
    tags?: string[];
    /**
     * ISO timestamp to hold the video until. YouTube requires the video be
     * uploaded private for this to mean anything — a scheduled public upload
     * is just a public upload — so the privacy above is overridden when this
     * is set, and YouTube flips it public itself at the appointed time.
     */
    publishAt?: string | null;
    /**
     * YouTube's "altered content" setting. True for a video with an AI avatar
     * or AI-generated camera movement, which a viewer could take for real
     * footage and which YouTube asks to be told about at upload. It was never
     * sent, so every avatar video went up undeclared.
     */
    aiMade?: boolean;
  },
): Promise<{ videoId: string; youtubeUrl: string }> {
  const scheduled = !!params.publishAt;
  // Step 1 — initiate resumable upload session
  const initRes = await fetch(
    `${YOUTUBE_UPLOAD_API}/videos?uploadType=resumable&part=snippet,status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Upload-Content-Type": "video/mp4",
      },
      body: JSON.stringify({
        snippet: {
          title: params.title.slice(0, 100),
          // YouTube rejects the whole upload over 5,000 characters. The
          // callers already trim to 4,900, but the Publish window appends a
          // hashtag line afterwards and its textarea has no limit, so the
          // last word on the length belongs here, next to the API that
          // enforces it.
          description: params.description.slice(0, 5000),
          tags: params.tags || [],
          categoryId: "22", // People & Blogs
        },
        status: {
          privacyStatus: scheduled ? "private" : params.privacy,
          ...(scheduled && { publishAt: params.publishAt }),
          selfDeclaredMadeForKids: false,
          ...(params.aiMade && { containsSyntheticMedia: true }),
        },
      }),
    },
  );

  if (!initRes.ok) {
    throw new Error(`YouTube upload session failed: ${await initRes.text()}`);
  }

  const uploadUrl = initRes.headers.get("Location");
  if (!uploadUrl) throw new Error("No upload URL returned from YouTube");

  // Step 2 — fetch video content from storage URL
  const videoRes = await fetch(params.videoUrl);
  if (!videoRes.ok) throw new Error("Failed to fetch video from storage");
  const videoBuffer = await videoRes.arrayBuffer();
  const contentType = videoRes.headers.get("content-type") || "video/mp4";

  // Step 3 — upload to YouTube
  const uploadRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(videoBuffer.byteLength),
    },
    body: videoBuffer,
  });

  if (!uploadRes.ok && uploadRes.status !== 200 && uploadRes.status !== 201) {
    throw new Error(`YouTube upload failed (${uploadRes.status}): ${await uploadRes.text()}`);
  }

  const result = await uploadRes.json();
  return {
    videoId: result.id as string,
    youtubeUrl: `https://www.youtube.com/watch?v=${result.id}`,
  };
}
