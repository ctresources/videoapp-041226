/**
 * POST /api/social/youtube/channels — { channelId } makes that channel the
 * default (2026-12-12, two YouTube channels on one account). The default is
 * what YouTube means everywhere a channel isn't picked.
 */
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { makeDefaultChannel } from "@/lib/social/youtube-channels";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { channelId } = (await req.json().catch(() => ({}))) as { channelId?: unknown };
  if (typeof channelId !== "string" || !channelId) return NextResponse.json({ error: "channelId required" }, { status: 400 });

  const ok = await makeDefaultChannel(createAdminClient(), user.id, channelId);
  if (!ok) return NextResponse.json({ error: "That channel isn't connected." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
