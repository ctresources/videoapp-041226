import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyHubSignature } from "@/lib/exp-hub/client";
import { replyInHub } from "@/lib/exp-hub/sparklee";

export const dynamic = "force-dynamic";

/**
 * POST /api/exp-hub/webhook — the eXp Hub, when someone messages Sparklee
 * (2026-12-17). Made from Admin → eXp Hub, which stores the signing secret.
 *
 * Answered at once: the Hub marks a delivery failed after 5 seconds and turns
 * the webhook off after 10 failures in a row, so the reply goes out after.
 * Direct chats always get the reply; group chats only when Sparklee is tagged
 * (or the thread it was tagged into goes on).
 */
let cachedSecret: { value: string; at: number } | null = null;

async function secret(): Promise<string | null> {
  if (cachedSecret && Date.now() - cachedSecret.at < 5 * 60_000) return cachedSecret.value;
  const { data } = await createAdminClient().from("exp_hub_settings").select("webhook_secret").eq("id", 1).maybeSingle();
  const value = (data as { webhook_secret: string | null } | null)?.webhook_secret ?? null;
  cachedSecret = value ? { value, at: Date.now() } : null;
  return value;
}

interface Delivery {
  event?: string;
  data?: {
    message_id?: string;
    conversation_id?: string;
    sender_id?: string;
    conversation_type?: string;
    mentioned?: boolean;
    in_tagged_thread?: boolean;
  };
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const key = await secret();
  if (!key) return NextResponse.json({ error: "Not set up" }, { status: 503 });
  if (!verifyHubSignature(raw, req.headers.get("x-hub-signature"), key)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let body: Delivery;
  try { body = JSON.parse(raw) as Delivery; } catch { return NextResponse.json({ error: "Bad JSON" }, { status: 400 }); }
  const d = body.data ?? {};
  if (body.event !== "message.received" || !d.message_id || !d.conversation_id || !d.sender_id) {
    return NextResponse.json({ ok: true, ignored: true });
  }
  const group = d.conversation_type === "group";
  if (group && !d.mentioned && !d.in_tagged_thread) return NextResponse.json({ ok: true, ignored: true });

  waitUntil(
    replyInHub(createAdminClient(), {
      messageId: d.message_id,
      conversationId: d.conversation_id,
      senderId: d.sender_id,
      group,
    }).catch((err) => console.error("[exp-hub] reply failed:", err instanceof Error ? err.message : err)),
  );
  return NextResponse.json({ ok: true });
}
