import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findHubUser, firstName, hubConfigured, HubError, sendHubMessage } from "@/lib/exp-hub/client";
import { linkText } from "@/lib/exp-hub/sparklee";

export const dynamic = "force-dynamic";

/**
 * Settings → eXp Hub (2026-12-17): connect the agent's Hub account so
 * Sparklee can message them there.
 *
 * GET    what is linked, or waiting on the link
 * POST   { email }: find that Hub account and send it a link to tap
 * DELETE disconnect
 *
 * The link goes to the Hub inbox and is finished in SparkReels while signed
 * in (POST /api/exp-hub/confirm), so only someone holding both accounts can
 * connect them: typing someone else's email sends them a link they ignore.
 */

const RESEND_AFTER_MS = 60_000;
const APP = "https://www.sparkreels.ai";

async function signedIn() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

export async function GET() {
  const user = await signedIn();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data } = await createAdminClient()
    .from("exp_hub_links")
    .select("hub_email, hub_name, sent_at, linked_at")
    .eq("user_id", user.id)
    .maybeSingle();
  const row = data as { hub_email: string; hub_name: string | null; sent_at: string | null; linked_at: string | null } | null;
  return NextResponse.json({
    available: hubConfigured(),
    email: row?.hub_email ?? null,
    name: row?.hub_name ?? null,
    linked: !!row?.linked_at,
    linkedAt: row?.linked_at ?? null,
    waiting: !!row && !row.linked_at && !!row.sent_at,
  });
}

export async function POST(req: NextRequest) {
  const user = await signedIn();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hubConfigured()) return NextResponse.json({ error: "The eXp Hub connection isn't switched on yet." }, { status: 503 });

  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  const clean = (email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 200) {
    return NextResponse.json({ error: "Enter the email you sign in to the eXp Hub with." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: prior } = await admin.from("exp_hub_links").select("sent_at").eq("user_id", user.id).maybeSingle();
  const sentAt = (prior as { sent_at: string | null } | null)?.sent_at;
  if (sentAt && Date.now() - Date.parse(sentAt) < RESEND_AFTER_MS) {
    return NextResponse.json({ error: "A link just went out. Give it a minute before asking for another." }, { status: 429 });
  }

  try {
    const person = await findHubUser(clean);
    if (!person) {
      return NextResponse.json({ error: "No eXp Hub account uses that email. Use the one you sign in to the Hub with." }, { status: 404 });
    }
    const token = randomBytes(24).toString("hex");
    const { error } = await admin.from("exp_hub_links").upsert({
      user_id: user.id,
      hub_user_id: person.id,
      hub_email: clean,
      hub_name: person.display_name,
      token_hash: createHash("sha256").update(token).digest("hex"),
      sent_at: new Date().toISOString(),
      linked_at: null,
    }, { onConflict: "user_id" });
    if (error) throw new Error(error.message);
    await sendHubMessage({ recipientId: person.id }, linkText(firstName(person.display_name), `${APP}/settings?hub=${token}#exp-hub`));
    return NextResponse.json({ ok: true, name: person.display_name });
  } catch (err) {
    console.error("[exp-hub] link failed:", err instanceof Error ? err.message : err);
    const msg = err instanceof HubError && err.status === 429
      ? "The eXp Hub is busy. Try again in a minute."
      : "Couldn't reach the eXp Hub. Try again in a minute.";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

export async function DELETE() {
  const user = await signedIn();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  await createAdminClient().from("exp_hub_links").delete().eq("user_id", user.id);
  return NextResponse.json({ ok: true });
}
