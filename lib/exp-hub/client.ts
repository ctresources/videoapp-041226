import { createHmac, timingSafeEqual } from "crypto";

/**
 * The eXp Hub's API (2026-12-17): https://hub.exprealty.com/developers/
 *
 * One key for the whole app (EXP_HUB_API_KEY, from the Hub's Apps &
 * Integrations page; shown once). Its scopes are read messages, send
 * messages, manage webhooks and read users. What the API cannot do shapes
 * everything built on it: direct message text is never readable (webhooks
 * carry "New message", not the words), and a group message is readable only
 * when it tags the bot and an eXp admin has turned reading on.
 */

const BASE = "https://oklnqysblyswhbfxurby.supabase.co/functions/v1/hub-api/api/v1";

export class HubError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

export function hubConfigured(): boolean {
  return !!process.env.EXP_HUB_API_KEY?.trim();
}

async function hub<T>(path: string, init: { method?: string; body?: unknown } = {}, retry = true): Promise<T> {
  const key = process.env.EXP_HUB_API_KEY?.trim();
  if (!key) throw new HubError("The eXp Hub key is not set (EXP_HUB_API_KEY).", 0, "NOT_CONFIGURED");
  const res = await fetch(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers: { "x-api-key": key, ...(init.body !== undefined && { "Content-Type": "application/json" }) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  // 60 requests a minute per key. One wait, if it is short, then give up.
  if (res.status === 429 && retry) {
    const wait = Number(res.headers.get("retry-after")) || 5;
    if (wait <= 20) {
      await new Promise((r) => setTimeout(r, wait * 1000));
      return hub<T>(path, init, false);
    }
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new HubError(
      typeof json?.error === "string" ? json.error : `eXp Hub answered ${res.status}`,
      res.status,
      typeof json?.code === "string" ? json.code : null,
    );
  }
  return json as T;
}

export interface HubUser {
  id: string;
  email: string | null;
  username: string | null;
  display_name: string | null;
  user_role?: string | null;
}

export function hubHealth() {
  return hub<{ status: string; authenticated: boolean; app?: { id: string; name: string } }>("/health");
}

/** The Hub account with this exact email, or null. */
export async function findHubUser(email: string): Promise<HubUser | null> {
  const r = await hub<{ data?: HubUser[] }>(`/users/search?email=${encodeURIComponent(email.trim())}`);
  return r.data?.[0] ?? null;
}

export function getHubUser(id: string) {
  return hub<HubUser>(`/users/${encodeURIComponent(id)}`);
}

/** Plain text. To a person (a direct chat, made if new) or into a chat. */
export function sendHubMessage(
  to: { recipientId: string } | { conversationId: string; replyToId?: string },
  content: string,
) {
  const body = "recipientId" in to
    ? { recipient_id: to.recipientId, content }
    : { conversation_id: to.conversationId, content, ...(to.replyToId && { reply_to_id: to.replyToId }) };
  return hub<{ id: string; conversation_id: string }>("/messages", { method: "POST", body });
}

export interface HubWebhook { id: string; url: string; events: string[]; is_active?: boolean; failure_count?: number }

export async function listHubWebhooks(): Promise<HubWebhook[]> {
  return (await hub<{ data?: HubWebhook[] }>("/webhooks?limit=100")).data ?? [];
}

export function createHubWebhook(url: string, events: string[]) {
  return hub<HubWebhook & { secret: string }>("/webhooks", { method: "POST", body: { url, events } });
}

export function deleteHubWebhook(id: string) {
  return hub<{ ok: boolean }>(`/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** x-hub-signature: HMAC-SHA256 hex of the raw body, with the webhook's secret. */
export function verifyHubSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signature.trim().toLowerCase());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** "Jane" from "Jane Doe"; null when there is nothing to go on. */
export function firstName(name: string | null | undefined): string | null {
  const f = (name ?? "").trim().split(/\s+/)[0];
  return f ? f.slice(0, 40) : null;
}
