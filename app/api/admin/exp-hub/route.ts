import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createHubWebhook,
  deleteHubWebhook,
  hubConfigured,
  hubHealth,
  listHubWebhooks,
} from "@/lib/exp-hub/client";

export const dynamic = "force-dynamic";

/**
 * Admin → eXp Hub (2026-12-17).
 *
 * GET   is the key working, is the webhook there, how many agents linked
 * POST  (re)make the webhook the Hub sends messages to, and keep its secret.
 *       The Hub shows a webhook's secret once, so an old one of ours is
 *       deleted and a new one made rather than reused.
 */
const HOOK_URL = "https://www.sparkreels.ai/api/exp-hub/webhook";

async function isAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return false;
  const { data } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  return (data as { role: string } | null)?.role === "admin";
}

export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const admin = createAdminClient();
  const [{ data: settings }, { count: linked }] = await Promise.all([
    admin.from("exp_hub_settings").select("webhook_id, webhook_secret, updated_at").eq("id", 1).maybeSingle(),
    admin.from("exp_hub_links").select("user_id", { count: "exact", head: true }).not("linked_at", "is", null),
  ]);
  const s = settings as { webhook_id: string | null; webhook_secret: string | null; updated_at: string } | null;
  if (!hubConfigured()) {
    return NextResponse.json({ configured: false, linked: linked ?? 0 });
  }
  try {
    const [health, hooks] = await Promise.all([hubHealth(), listHubWebhooks()]);
    const ours = hooks.find((h) => h.url === HOOK_URL) ?? null;
    return NextResponse.json({
      configured: true,
      app: health.app?.name ?? null,
      authenticated: health.authenticated,
      webhook: ours && { active: ours.is_active !== false, failures: ours.failure_count ?? 0, events: ours.events },
      secretStored: !!s?.webhook_secret && s?.webhook_id === ours?.id,
      linked: linked ?? 0,
    });
  } catch (err) {
    return NextResponse.json({ configured: true, error: err instanceof Error ? err.message : String(err), linked: linked ?? 0 });
  }
}

export async function POST() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!hubConfigured()) return NextResponse.json({ error: "Add EXP_HUB_API_KEY in Vercel first." }, { status: 400 });
  try {
    for (const h of await listHubWebhooks()) {
      if (h.url === HOOK_URL) await deleteHubWebhook(h.id);
    }
    const made = await createHubWebhook(HOOK_URL, ["message.received"]);
    const { error } = await createAdminClient().from("exp_hub_settings").upsert({
      id: 1,
      webhook_id: made.id,
      webhook_secret: made.secret,
      updated_at: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
