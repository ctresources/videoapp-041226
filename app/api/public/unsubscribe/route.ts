import { createAdminClient } from "@/lib/supabase/admin";
import { NextRequest, NextResponse } from "next/server";

/**
 * "Stop these reminders" in the free-account follow-up emails (2026-10-23).
 * GET (the link in the email) only shows a button: mail scanners such as
 * Outlook's open every link, so a GET that unsubscribed would sign people
 * out of emails they never refused. POST does it: that button, and the
 * one-click unsubscribe mail apps send from the List-Unsubscribe header.
 */
const TOKEN = /^[0-9a-f-]{36}$/i;

/** The emails this link is about: the free-video reminders, replies in the Community, or the Community invitation (2026-12-19). Reminders and invitations share one opt-out. */
const LISTS = {
  reminders: { ask: "Stop getting reminder emails about your free video?", button: "Stop reminders", done: "You're unsubscribed. You won't get any more reminder emails from SparkReels." },
  invites: { ask: "Stop getting invitation emails from SparkReels?", button: "Stop these emails", done: "You're unsubscribed. You won't get any more invitation emails from SparkReels." },
  community: { ask: "Stop getting emails when someone replies to you in the Community?", button: "Stop these emails", done: "Done. You won't get any more emails about Community replies." },
} as const;
type List = keyof typeof LISTS;
const listOf = (req: NextRequest): List => {
  const list = req.nextUrl.searchParams.get("list");
  return list === "community" || list === "invites" ? list : "reminders";
};

async function optOut(token: string, list: List): Promise<boolean> {
  const admin = createAdminClient();
  if (list === "community") {
    const { data } = await admin.from("community_members").update({ reply_emails: false }).eq("email_token", token).select("user_id");
    return !!data?.length;
  }
  await admin
    .from("profiles")
    .update({ followup_opt_out_at: new Date().toISOString() })
    .eq("followup_token", token)
    .is("followup_opt_out_at", null);
  const { data } = await admin.from("profiles").select("id").eq("followup_token", token).maybeSingle();
  return !!data;
}

function page(inner: string, status = 200) {
  return new NextResponse(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>SparkReels</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:48px 16px">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px">
<p style="margin:0 0 16px;font-size:18px;font-weight:bold">SparkReels</p>
${inner}
</div></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

const BAD_LINK = `<p style="margin:0 0 20px;line-height:1.6">That link didn't work. Reply to any SparkReels email and we'll take you off the list.</p>`;

export async function GET(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  if (!TOKEN.test(t)) return page(BAD_LINK, 400);
  const list = listOf(req);
  return page(`
<p style="margin:0 0 20px;line-height:1.6">${LISTS[list].ask}</p>
<form method="post" action="/api/public/unsubscribe?t=${t}&amp;list=${list}">
<button type="submit" style="background:#1e3a8a;color:#fff;border:0;border-radius:8px;padding:12px 20px;font-weight:bold;font-size:15px;cursor:pointer">${LISTS[list].button}</button>
</form>`);
}

export async function POST(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("t") ?? "";
  const list = listOf(req);
  const ok = TOKEN.test(t) && (await optOut(t, list));
  if (!ok) return page(BAD_LINK, 400);
  return page(`
<p style="margin:0 0 20px;line-height:1.6">${LISTS[list].done}</p>
<a href="https://www.sparkreels.ai" style="color:#1e3a8a;font-weight:bold">Go to SparkReels</a>`);
}
