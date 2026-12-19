import type { SupabaseClient } from "@supabase/supabase-js";
import { isPaidLevel, getAccessLevel } from "@/lib/access";
import { sendCommunityInviteEmail } from "@/lib/email";
import { dayKey } from "@/lib/utils/time-zone";

/**
 * Inviting paid customers to ask to join the Community (2026-12-19, the
 * owner's ask): one email, once, the day after their paid plan starts, and a
 * card on Home until they ask or close it.
 *
 * OFF until the owner has seen the email and says to send it. While off, the
 * daily job sends only the owner's own copy, once.
 */
export const INVITES_ON = false;

const APP = "https://www.sparkreels.ai";
const TZ = "America/New_York";
/** The owner's main account. */
const OWNER_ID = "0eeae470-2851-4578-95d1-7b0be1c3e0f6";

interface Person {
  id: string; email: string | null; full_name: string | null; role: string | null; subscription_tier: string | null;
  suspended: boolean | null; welcome_email_sent_at: string | null; followup_opt_out_at: string | null; followup_token: string;
}
const COLS = "id, email, full_name, role, subscription_tier, suspended, welcome_email_sent_at, followup_opt_out_at, followup_token";

/** Where someone stands with the Community, for deciding whether to invite them. */
export interface InviteRow {
  requested_at: string | null; approved_at: string | null; declined_at: string | null; left_at: string | null;
  blocked_at: string | null; invited_at: string | null; card_closed_at: string | null;
}
export const INVITE_COLS = "requested_at, approved_at, declined_at, left_at, blocked_at, invited_at, card_closed_at";

/** Never asked, left, or been turned away. */
const untouched = (m: InviteRow | null | undefined) => !m || !(m.requested_at || m.approved_at || m.declined_at || m.left_at || m.blocked_at);

/** The card on Home: a paid account that hasn't asked, and hasn't closed it. The owner approves, so never asks. */
export const showInviteCard = (p: { paid: boolean; role: string | null }, m: InviteRow | null | undefined) =>
  p.paid && p.role !== "admin" && untouched(m) && !m?.card_closed_at;

/** A paying customer, not the team, from the day after their plan started. */
export function mayInvite(p: Person, m: InviteRow | null | undefined, now = new Date()): boolean {
  return p.role === "user" && isPaidLevel(getAccessLevel(p)) && !p.suspended && !p.followup_opt_out_at
    && untouched(m) && !m?.invited_at
    // The welcome email goes out when the first paid plan starts.
    && (!p.welcome_email_sent_at || dayKey(new Date(p.welcome_email_sent_at), TZ) < dayKey(now, TZ));
}

/** Who the next run would email. Changes nothing. */
export async function dueForInvite(admin: SupabaseClient, now = new Date()): Promise<Person[]> {
  const { data, error } = await admin.from("profiles").select(COLS).eq("role", "user").neq("subscription_tier", "free").limit(5000);
  if (error) throw new Error(error.message);
  const { data: rows, error: e } = await admin.from("community_members").select(`user_id, ${INVITE_COLS}`).limit(5000);
  // Without this list someone could be emailed twice, so nobody is.
  if (e) throw new Error(e.message);
  const by = new Map(((rows ?? []) as unknown as (InviteRow & { user_id: string })[]).map((m) => [m.user_id, m]));
  return ((data ?? []) as unknown as Person[]).filter((p) => mayInvite(p, by.get(p.id), now));
}

/** Sends one invitation. The stamp is claimed first, so it goes once; a failed send gives it back. */
export async function invite(admin: SupabaseClient, p: Pick<Person, "id" | "email" | "full_name" | "followup_token">): Promise<"sent" | "already" | "failed"> {
  if (!p.email) return "failed";
  await admin.from("community_members").upsert({ user_id: p.id }, { onConflict: "user_id", ignoreDuplicates: true });
  const { data: claimed } = await admin.from("community_members").update({ invited_at: new Date().toISOString() })
    .eq("user_id", p.id).is("invited_at", null).select("user_id").maybeSingle();
  if (!claimed) return "already";
  const sent = await sendCommunityInviteEmail({
    email: p.email, name: p.full_name, url: `${APP}/community`,
    unsubscribeUrl: `${APP}/api/public/unsubscribe?t=${p.followup_token}&list=invites`,
  });
  if (!sent) await admin.from("community_members").update({ invited_at: null }).eq("user_id", p.id);
  return sent ? "sent" : "failed";
}

/** One day's run. */
export async function runInvites(admin: SupabaseClient, on = INVITES_ON): Promise<{ on: boolean; due: number; sent: number; failed: number }> {
  const due = await dueForInvite(admin);
  let people: Person[] = due;
  if (!on) {
    // To support@, where every Community alert goes. Their account only keeps the "sent once" stamp.
    const { data } = await admin.from("profiles").select(COLS).eq("id", OWNER_ID);
    people = ((data ?? []) as unknown as Person[]).map((p) => ({ ...p, email: "support@sparkreels.ai" }));
  }
  const out = { on, due: due.length, sent: 0, failed: 0 };
  for (const p of people) {
    const r = await invite(admin, p);
    if (r === "sent") out.sent++;
    else if (r === "failed") out.failed++;
  }
  return out;
}
