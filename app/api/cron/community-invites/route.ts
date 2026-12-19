import { NextRequest, NextResponse } from "next/server";
import { runInvites } from "@/lib/community/invite";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
export const dynamic = "force-dynamic";
// Without this the job replays saved replies: see cron/ai-visibility (2026-12-01).
export const fetchCache = "force-no-store";

/** GET /api/cron/community-invites — daily: the Community invitation, once per paying customer (lib/community/invite.ts). */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const out = await runInvites(createAdminClient());
    console.log(`[cron/community-invites] ${out.on ? "on" : "off, owner's copy only"}: due ${out.due}, sent ${out.sent}, failed ${out.failed}`);
    return NextResponse.json(out);
  } catch (e) {
    console.error("[cron/community-invites] nothing sent:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Nothing sent" }, { status: 500 });
  }
}
