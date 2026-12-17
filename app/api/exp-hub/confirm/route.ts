import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendHubMessage } from "@/lib/exp-hub/client";

export const dynamic = "force-dynamic";

/**
 * POST /api/exp-hub/confirm { token } — the link Sparklee sent to the Hub
 * inbox, opened while signed in to SparkReels (2026-12-17). Settings reads
 * ?hub=<token> and sends it here. Good for 24 hours, once.
 */
const GOOD_FOR_MS = 24 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { token } = (await req.json().catch(() => ({}))) as { token?: string };
  if (!token || !/^[a-f0-9]{48}$/.test(token)) return NextResponse.json({ error: "That link isn't complete." }, { status: 400 });

  const admin = createAdminClient();
  const { data } = await admin
    .from("exp_hub_links")
    .select("hub_user_id, token_hash, sent_at, linked_at")
    .eq("user_id", user.id)
    .maybeSingle();
  const row = data as { hub_user_id: string; token_hash: string | null; sent_at: string | null; linked_at: string | null } | null;
  if (row?.linked_at) return NextResponse.json({ ok: true, already: true });
  const hash = createHash("sha256").update(token).digest("hex");
  if (!row || row.token_hash !== hash) {
    return NextResponse.json({
      error: "That link is for a different SparkReels account. Sign in to the account you asked from, then tap it again.",
    }, { status: 403 });
  }
  if (!row.sent_at || Date.now() - Date.parse(row.sent_at) > GOOD_FOR_MS) {
    return NextResponse.json({ error: "That link has run out. Ask for a new one below." }, { status: 410 });
  }

  await admin.from("exp_hub_links").update({ linked_at: new Date().toISOString(), token_hash: null }).eq("user_id", user.id);
  await sendHubMessage(
    { recipientId: row.hub_user_id },
    "You're connected ✅ I'll message you here when your videos are ready and when your week's ideas are drafted.",
  ).catch(() => {});
  return NextResponse.json({ ok: true });
}
