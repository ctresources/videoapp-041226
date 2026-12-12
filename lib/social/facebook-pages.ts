import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * More than one Facebook Page on an account (2026-12-12, the owner's approved
 * mockup mockups/two-facebook-pages.html; admin accounts only).
 *
 * The Pages ticked in Settings sit on profiles.facebook_pages, default first.
 * With two or more, the posting service's saved Page is cleared (it would
 * override any Page a post names) and every Facebook post names its Page.
 * In the Publish window each Page is its own account, `social_facebook:<id>`.
 */

export const FACEBOOK_ACCOUNT_ID = "social_facebook";
const PAGE_PREFIX = `${FACEBOOK_ACCOUNT_ID}:`;

export interface FacebookPage { id: string; name: string }

export const facebookPageAccountId = (pageId: string) => `${PAGE_PREFIX}${pageId}`;

/** The Page a Publish account id names, or null for "Facebook" itself. */
export function pageFromAccountId(accountId: string | undefined | null): string | null {
  return accountId?.startsWith(PAGE_PREFIX) ? accountId.slice(PAGE_PREFIX.length) || null : null;
}

/** The ticked Pages, default first, when there are two or more; else none. */
export async function savedFacebookPages(admin: SupabaseClient, userId: string): Promise<FacebookPage[]> {
  const { data } = await admin.from("profiles").select("facebook_pages").eq("id", userId).maybeSingle();
  const raw = (data as { facebook_pages: unknown } | null)?.facebook_pages;
  const pages = (Array.isArray(raw) ? raw : [])
    .filter((p): p is FacebookPage => !!p && typeof p === "object" && typeof (p as FacebookPage).id === "string")
    .map((p) => ({ id: p.id, name: typeof p.name === "string" ? p.name : p.id }));
  return pages.length >= 2 ? pages : [];
}

/**
 * The Pages a post goes to, from the Facebook account ids picked: each named
 * Page, plain Facebook meaning the default. Never the same Page twice. Empty
 * when nothing needs naming (one Page, kept by the posting service).
 */
export function pagesFor(saved: FacebookPage[], facebookAccountIds: string[]): string[] {
  if (!saved.length) return [];
  const ids = facebookAccountIds.map((a) => pageFromAccountId(a) ?? saved[0].id);
  return Array.from(new Set(ids));
}
