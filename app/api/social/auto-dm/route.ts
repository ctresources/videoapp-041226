import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  AUTO_DM_TRIGGERS, SocialPublishError, changeAutoDmRule, createAutoDmRule, listAutoDmRules,
  profileUsername, uploadPostConfigured, type AutoDmRule, type AutoDmTrigger,
} from "@/lib/api/upload-post";
import { partnerPlatformLimit } from "@/lib/utils/social-platforms";

export const dynamic = "force-dynamic";

/**
 * Comment-to-DM (2026-12-03, the owner's "just do it"): Instagram rules that
 * DM anyone who comments a keyword on any post, replies to a story, mentions
 * the agent in a story, or DMs a keyword. Paid plans, Instagram connected.
 *
 * The profile addressed is always derived from the signed-in user. Every
 * customer's rules sit under our one partner key, so before a rule is paused,
 * resumed or deleted it is looked up in this profile's own list first.
 */

async function signedIn() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("profiles")
    .select("subscription_tier, role, social_profile_created_at")
    .eq("id", user.id)
    .maybeSingle();
  const p = data as { subscription_tier: string | null; role: string | null; social_profile_created_at: string | null } | null;
  return {
    username: profileUsername(user.id),
    paid: partnerPlatformLimit(p?.subscription_tier, p?.role) > 0,
    created: !!p?.social_profile_created_at,
  };
}

/** What the page shows for one rule. Only this profile's rules ever get here. */
function shape(r: AutoDmRule) {
  const button = r.buttons?.find((b) => b.url) ?? null;
  return {
    id: r.rule_id,
    triggers: r.triggers ?? ["comment"],
    keywords: r.trigger_keywords ?? [],
    message: r.reply_message,
    button: button ? { title: button.title ?? "", url: button.url ?? "" } : null,
    status: r.is_paused ? "paused" : r.status,
    sent: r.stats?.successful_replies ?? 0,
    lastSentAt: r.last_sent_at ?? null,
  };
}

/** A partner refusal as a sentence, with no vendor named. */
function plain(err: unknown): { error: string; status: number } {
  if (!(err instanceof SocialPublishError)) return { error: "That didn't work. Try again in a moment.", status: 500 };
  const raw = `${err.code ?? ""} ${err.raw ?? ""}`;
  if (/duplicate_rule/i.test(raw)) return { error: "You already have a rule just like this one.", status: 409 };
  if (/rule_limit_reached/i.test(raw)) return { error: "That's the most rules Instagram allows (10). Delete one first.", status: 409 };
  if (/in_progress/i.test(raw)) return { error: "Still saving the last one. Try again in a few seconds.", status: 409 };
  if (/reconnect_required|reconnect/i.test(raw)) return { error: "Instagram needs to be reconnected. Reconnect it above, then try again.", status: 400 };
  if (/instagram/i.test(raw) && /connect/i.test(raw)) return { error: "Connect Instagram above first.", status: 400 };
  if (/PROFILE_BLOCKED|account_rules_disabled/i.test(raw)) return { error: "Instagram auto DMs aren't available right now. We've been told.", status: 503 };
  if (/rule_stopped/i.test(raw)) return { error: "This rule was stopped because Instagram was disconnected. Delete it and add it again.", status: 409 };
  return { error: err.message, status: err.status >= 400 && err.status < 600 ? err.status : 502 };
}

// GET — this account's rules.
export async function GET() {
  const me = await signedIn();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!uploadPostConfigured() || !me.created) return NextResponse.json({ rules: [], allowed: me.paid });
  try {
    const rules = await listAutoDmRules(me.username);
    return NextResponse.json({ rules: rules.map(shape), allowed: me.paid });
  } catch (err) {
    console.error("[social/auto-dm] list:", err instanceof SocialPublishError ? err.raw ?? err.message : err);
    const p = plain(err);
    return NextResponse.json({ error: p.error }, { status: p.status });
  }
}

// POST { triggers, keywords, message, buttonTitle?, buttonUrl? } — add a rule.
export async function POST(req: NextRequest) {
  const me = await signedIn();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!uploadPostConfigured()) return NextResponse.json({ error: "This isn't available yet." }, { status: 503 });
  if (!me.paid) return NextResponse.json({ error: "Instagram auto DMs come with a paid plan." }, { status: 403 });
  if (!me.created) return NextResponse.json({ error: "Connect Instagram above first." }, { status: 400 });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const triggers = (Array.isArray(body.triggers) ? body.triggers : [])
    .filter((t): t is AutoDmTrigger => AUTO_DM_TRIGGERS.includes(t as AutoDmTrigger));
  const keywords = (Array.isArray(body.keywords) ? body.keywords : [])
    .map((k) => String(k).trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 20);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const title = typeof body.buttonTitle === "string" ? body.buttonTitle.trim() : "";
  const url = typeof body.buttonUrl === "string" ? body.buttonUrl.trim() : "";

  if (triggers.length === 0) return NextResponse.json({ error: "Choose when to send it." }, { status: 400 });
  if (triggers.includes("dm_keyword") && keywords.length === 0) {
    return NextResponse.json({ error: "Add a keyword for DMs." }, { status: 400 });
  }
  if (!message) return NextResponse.json({ error: "Write the message to send." }, { status: 400 });

  let button: { title: string; url: string } | null = null;
  if (url || title) {
    if (!/^https?:\/\/\S+$/i.test(url)) return NextResponse.json({ error: "The button link must start with https://" }, { status: 400 });
    if (!title) return NextResponse.json({ error: "Add the button's text." }, { status: 400 });
    if (title.length > 20) return NextResponse.json({ error: "Button text can be up to 20 characters." }, { status: 400 });
    button = { title, url };
  }
  const max = button ? 640 : 1000;
  if (message.length > max) return NextResponse.json({ error: `The message can be up to ${max} characters.` }, { status: 400 });

  try {
    const rule = await createAutoDmRule({ username: me.username, triggers, keywords, message, button });
    return NextResponse.json({ rule: shape(rule) });
  } catch (err) {
    console.error("[social/auto-dm] create:", err instanceof SocialPublishError ? err.raw ?? err.message : err);
    const p = plain(err);
    return NextResponse.json({ error: p.error }, { status: p.status });
  }
}

// PATCH { id, action: "pause" | "resume" } and DELETE { id }.
async function change(req: NextRequest, fixed?: "delete") {
  const me = await signedIn();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!uploadPostConfigured() || !me.created) return NextResponse.json({ error: "Rule not found." }, { status: 404 });

  const body = await req.json().catch(() => ({})) as { id?: unknown; action?: unknown };
  const id = typeof body.id === "string" ? body.id : "";
  const action = fixed ?? (body.action === "pause" || body.action === "resume" ? body.action : null);
  if (!id || !action) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  try {
    const mine = await listAutoDmRules(me.username);
    if (!mine.some((r) => r.rule_id === id)) return NextResponse.json({ error: "Rule not found." }, { status: 404 });
    await changeAutoDmRule(id, action);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(`[social/auto-dm] ${action}:`, err instanceof SocialPublishError ? err.raw ?? err.message : err);
    const p = plain(err);
    return NextResponse.json({ error: p.error }, { status: p.status });
  }
}

export async function PATCH(req: NextRequest) { return change(req); }
export async function DELETE(req: NextRequest) { return change(req, "delete"); }
