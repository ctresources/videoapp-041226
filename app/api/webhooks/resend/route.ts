import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/resend — delivery reports for the emails SparkReels sends
 * to people for an agent (2026-11-28, the owner's approved mockup
 * docs/mockups/email-delivery-status.html). Moves an email_deliveries row on
 * from "sent"; the Email it list shows the result after each name.
 *
 * Signed the Svix way: HMAC-SHA256 of "<id>.<timestamp>.<body>" with the
 * secret after "whsec_", base64. Refused unless RESEND_DELIVERY_WEBHOOK_SECRET
 * is set and one signature matches, and the timestamp is within five minutes.
 * Its own name: RESEND_WEBHOOK_SECRET belongs to forward-to-import's webhook
 * (/api/email/inbound), and each webhook has its own secret.
 */

const STATUS: Record<string, "delivered" | "bounced" | "complained" | "delayed"> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  "email.failed": "bounced",
  "email.complained": "complained",
  "email.delivery_delayed": "delayed",
};

function verified(body: string, id: string | null, ts: string | null, sigHeader: string | null): boolean {
  const secret = process.env.RESEND_DELIVERY_WEBHOOK_SECRET;
  if (!secret || !id || !ts || !sigHeader) return false;
  const seconds = Number(ts);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  return sigHeader.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

export async function POST(req: NextRequest) {
  const body = await req.text();
  if (!verified(body, req.headers.get("svix-id"), req.headers.get("svix-timestamp"), req.headers.get("svix-signature"))) {
    return NextResponse.json({ error: "Bad signature" }, { status: 401 });
  }

  let event: { type?: string; data?: { email_id?: string; bounce?: { message?: string }; failed?: { reason?: string } } };
  try { event = JSON.parse(body); } catch { return NextResponse.json({ error: "Bad body" }, { status: 400 }); }

  const status = STATUS[event.type ?? ""];
  const emailId = event.data?.email_id;
  // Other events (sent, opened, clicked) and emails we don't track: nothing to do.
  if (!status || typeof emailId !== "string") return NextResponse.json({ ok: true });

  // Kept for us, never shown as is: the list shows plain words by status.
  const reason = (event.data?.bounce?.message || event.data?.failed?.reason || "").slice(0, 300) || null;
  let q = createAdminClient().from("email_deliveries")
    .update({ status, ...(reason ? { reason } : {}), updated_at: new Date().toISOString() })
    .eq("email_id", emailId);
  // Reports can arrive out of order: a delay never overwrites an answer, and
  // delivered never overwrites a bounce or a spam report.
  if (status === "delayed") q = q.eq("status", "sent");
  if (status === "delivered") q = q.in("status", ["sent", "delayed"]);
  const { error } = await q;
  if (error) {
    console.error("[resend-webhook] update failed", error.message);
    return NextResponse.json({ error: "Not saved" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
