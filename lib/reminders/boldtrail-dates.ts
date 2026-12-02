import type { SupabaseClient } from "@supabase/supabase-js";
import { boldTrailGet, boldTrailRows } from "@/lib/api/boldtrail";
import { cleanDate } from "@/lib/reminders/settings";

/**
 * Reads birthdays and closing dates from the agent's BoldTrail (2026-12-02)
 * into client_reminder_contacts.
 *
 * Birthdays (and a spouse's) are on each contact: GET /v2/public/contacts for
 * Client, Closed and Sphere, and where the list row doesn't carry them, the
 * contact itself (GET /v2/public/contact/{id}), a batch at a time and
 * refreshed every 60 days. Closing dates are only on BoldTrail transactions
 * (GET /v2/public/transactions, joined to contacts by client_id or through
 * /transaction/contacts), so they're there only for agents whose closings
 * reach BoldTrail. Anything BoldTrail won't give is simply left empty; dates
 * typed in on AutoSparks are kept apart and never overwritten.
 */

const STATUSES = [1, 2, 3];
const PAGE = 500;
/** Contacts read one by one per run, for birthdays the list didn't carry. */
const DETAILS_PER_RUN = 120;
const REFRESH_DAYS = 60;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const nameOf = (r: Record<string, unknown>) =>
  (str(r.name) || [str(r.first_name ?? r.firstname), str(r.last_name ?? r.lastname)].filter(Boolean).join(" ")).trim();
const has = (r: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(r, k);

async function pages(token: string, path: string, max: number): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let p = 1; p <= max; p++) {
    const r = await boldTrailGet(token, `${path}${path.includes("?") ? "&" : "?"}limit=${PAGE}&page=${p}`).catch(() => null);
    if (!r?.ok) break;
    const rows = boldTrailRows(r.json);
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** contact id → its latest closing date that has passed. */
async function closingDates(token: string, today: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const keep = (id: unknown, date: unknown) => {
    const c = str(id), d = cleanDate(date);
    if (!c || !d || d > today) return;
    if (!out.has(c) || out.get(c)! < d) out.set(c, d);
  };
  const txns = await pages(token, "/transactions", 4);
  if (!txns.length) return out;
  const byTxn = new Map<string, unknown>();
  for (const t of txns) {
    const date = t.closing_date ?? t.close_date ?? t.closed_date;
    byTxn.set(str(t.id), date);
    keep(t.client_id ?? t.contact_id, date);
  }
  for (const link of await pages(token, "/transaction/contacts", 4)) {
    keep(link.contact_id, byTxn.get(str(link.transaction_id)));
  }
  return out;
}

/** One contact's own record, for its birthdays. */
async function contactDetail(token: string, id: string): Promise<Record<string, unknown> | null> {
  const r = await boldTrailGet(token, `/contact/${encodeURIComponent(id)}`).catch(() => null);
  if (!r?.ok || !r.json) return null;
  const j = r.json as { data?: unknown };
  const d = Array.isArray(j.data) ? j.data[0] : j.data ?? j;
  return d && typeof d === "object" ? (d as Record<string, unknown>) : null;
}

export async function syncReminderContacts(admin: SupabaseClient, userId: string, token: string, today: string): Promise<{ contacts: number; details: number }> {
  const list = await pages(token, `/contacts?${STATUSES.map((s) => `filter[status][]=${s}`).join("&")}`, 8);
  const rows = list.filter((r) => STATUSES.includes(Number(r.status)));
  if (!rows.length) return { contacts: 0, details: 0 };
  const closings = await closingDates(token, today).catch(() => new Map<string, string>());

  const { data: cached } = await admin.from("client_reminder_contacts").select("contact_id, checked_at").eq("user_id", userId);
  const checked = new Map(((cached ?? []) as { contact_id: string; checked_at: string | null }[]).map((c) => [c.contact_id, c.checked_at]));
  const stale = Date.now() - REFRESH_DAYS * 86_400_000;
  const now = new Date().toISOString();

  const upserts: Record<string, unknown>[] = [];
  const needDetail: string[] = [];
  for (const r of rows) {
    const id = str(r.id);
    if (!id) continue;
    const base: Record<string, unknown> = {
      user_id: userId, contact_id: id, name: nameOf(r) || null, email: str(r.email) || null, status: Number(r.status), seen_at: now,
      ...(closings.has(id) && { closing_date: closings.get(id) }),
    };
    if (has(r, "birthday")) {
      // The list carries the birthdays: no need to open the contact.
      Object.assign(base, {
        birthday: cleanDate(r.birthday), spouse_birthday: cleanDate(r.spouse_birthday),
        spouse_name: str(r.spouse_first_name) || null, checked_at: now,
      });
    } else {
      const at = checked.get(id);
      if (!at || Date.parse(at) < stale) needDetail.push(id);
    }
    upserts.push(base);
  }
  for (let i = 0; i < upserts.length; i += 500) {
    const { error } = await admin.from("client_reminder_contacts").upsert(upserts.slice(i, i + 500), { onConflict: "user_id,contact_id" });
    if (error) console.error("[reminders] saving contacts:", error.message);
  }

  let details = 0;
  const todo = needDetail.slice(0, DETAILS_PER_RUN);
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async (id) => {
      const d = await contactDetail(token, id);
      if (!d) return;
      details++;
      await admin.from("client_reminder_contacts").update({
        birthday: cleanDate(d.birthday), spouse_birthday: cleanDate(d.spouse_birthday),
        spouse_name: str(d.spouse_first_name) || null, checked_at: new Date().toISOString(),
      }).eq("user_id", userId).eq("contact_id", id);
    }));
  }
  return { contacts: upserts.length, details };
}
