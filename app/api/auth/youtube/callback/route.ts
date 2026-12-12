import { createAdminClient } from "@/lib/supabase/admin";
import { exchangeCode, getChannelInfo } from "@/lib/api/youtube";
import { encryptToken } from "@/lib/crypto/tokens";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const settingsUrl = `${appUrl}/social`;

  if (error) {
    return NextResponse.redirect(`${settingsUrl}?youtube_error=${encodeURIComponent(error)}`);
  }

  if (!code || !state) {
    return NextResponse.redirect(`${settingsUrl}?youtube_error=missing_params`);
  }

  // Validate state + extract userId from cookie
  const cookieStore = await cookies();
  const cookieVal = cookieStore.get("yt_oauth_state")?.value;
  if (!cookieVal) {
    return NextResponse.redirect(`${settingsUrl}?youtube_error=session_expired`);
  }

  const [cookieState, userId, mode] = cookieVal.split(":");
  if (cookieState !== state || !userId) {
    return NextResponse.redirect(`${settingsUrl}?youtube_error=invalid_state`);
  }

  // Clear cookie
  cookieStore.delete("yt_oauth_state");

  try {
    const tokens = await exchangeCode(code);
    const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();
    const channel = await getChannelInfo(tokens.access_token);

    // Which channel a token maps to is decided entirely on Google's chooser,
    // and its Brand Account names often differ from the channel's YouTube
    // display name — so "connected to the wrong channel" is a real and
    // confusing outcome. Logging the id makes it answerable without a database
    // trip. See getChannelInfo's doc comment.
    console.log(`[youtube-callback] connected ${channel.id} (${channel.name})`);

    const admin = createAdminClient();
    const tokenCols = {
      access_token: encryptToken(tokens.access_token) ?? tokens.access_token,
      refresh_token: encryptToken(tokens.refresh_token) ?? tokens.refresh_token,
      token_expires_at: expiresAt,
    };

    /**
     * Another channel beside the default (2026-12-12, "Add another channel",
     * admin only; the GET checked). Picking the default again just renews it.
     */
    if (mode === "add") {
      const { data: p } = await admin.from("profiles").select("youtube_channel_id").eq("id", userId).single();
      const current = (p as { youtube_channel_id: string | null } | null)?.youtube_channel_id;
      if (current && current !== channel.id) {
        const { error: addErr } = await admin.from("youtube_channels").upsert({
          user_id: userId, channel_id: channel.id, channel_name: channel.name, channel_thumbnail: channel.thumbnail, ...tokenCols,
        }, { onConflict: "user_id,channel_id" });
        if (addErr) throw new Error(addErr.message);
        return NextResponse.redirect(`${settingsUrl}?youtube=connected`);
      }
    }
    // The default now: never kept twice.
    await admin.from("youtube_channels").delete().eq("user_id", userId).eq("channel_id", channel.id);

    await admin
      .from("profiles")
      .update({
        // ?? falls back to plaintext when TOKEN_ENCRYPTION_KEY is unset, so
        // connecting works identically with or without encryption configured.
        youtube_access_token: encryptToken(tokens.access_token) ?? tokens.access_token,
        youtube_refresh_token: encryptToken(tokens.refresh_token) ?? tokens.refresh_token,
        youtube_token_expires_at: expiresAt,
        youtube_channel_id: channel.id,
        youtube_channel_name: channel.name,
        youtube_channel_thumbnail: channel.thumbnail,
      })
      .eq("id", userId);

    return NextResponse.redirect(`${settingsUrl}?youtube=connected`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Connection failed";
    console.error("[youtube-callback] error:", msg);
    return NextResponse.redirect(`${settingsUrl}?youtube_error=${encodeURIComponent(msg)}`);
  }
}
