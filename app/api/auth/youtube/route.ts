import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildAuthUrl } from "@/lib/api/youtube";
import { disconnectChannel } from "@/lib/social/youtube-channels";
import { hasAdminPerks } from "@/lib/utils/roles";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "crypto";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

// GET — initiate Google OAuth for YouTube. ?add=1 connects another channel
// beside the default one (2026-12-12; admin accounts only).
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.redirect(`${appUrl}/login`);
  }

  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return NextResponse.redirect(
      `${appUrl}/social?youtube_error=${encodeURIComponent("YouTube integration not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.")}`
    );
  }

  let add = req.nextUrl.searchParams.get("add") === "1";
  if (add) {
    const { data: p } = await createAdminClient().from("profiles").select("role").eq("id", user.id).single();
    add = hasAdminPerks((p as { role: string | null } | null)?.role);
  }

  const state = crypto.randomBytes(16).toString("hex");
  const cookieStore = await cookies();
  cookieStore.set("yt_oauth_state", `${state}:${user.id}${add ? ":add" : ""}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  });

  return NextResponse.redirect(buildAuthUrl(state));
}

// DELETE — disconnect YouTube. With ?channel=<id>, that channel only; the
// default's place goes to the next channel when there is one (2026-12-12).
export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await disconnectChannel(createAdminClient(), user.id, req.nextUrl.searchParams.get("channel"));
  return NextResponse.json({ success: true });
}
