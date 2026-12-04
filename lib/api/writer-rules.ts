import type { createAdminClient } from "@/lib/supabase/admin";
import { myVoiceRule } from "@/lib/api/my-voice";
import { getLanguage, sttLanguage, type Language } from "@/lib/utils/languages";

/**
 * Everything a writer is told about this agent beyond the brief (2026-12-04):
 * My voice, the Video Language and the Community they serve. One read of the
 * profile, one block of rules, so every script, blog, caption and title is
 * written the same way.
 *
 * Video Language was saved in Settings but read by nothing until now: every
 * script came out in English. Community you serve is new: an agent marketing
 * to, say, the Kenyan community here gets scripts that speak to that
 * community's questions and customs, inside fair housing rules.
 */

type Admin = ReturnType<typeof createAdminClient>;

export interface WriterContext {
  voiceNote: string | null;
  language: Language;
  /** Saved in Settings, first one is the default for a video. */
  communities: string[];
}

export async function writerContextFor(admin: Admin, userId: string): Promise<WriterContext> {
  const { data } = await admin.from("profiles")
    .select("my_voice, preferred_language, communities").eq("id", userId).maybeSingle();
  const p = data as { my_voice: string | null; preferred_language: string | null; communities: string[] | null } | null;
  return {
    voiceNote: p?.my_voice?.trim() || null,
    language: getLanguage(p?.preferred_language || "en"),
    communities: cleanCommunities(p?.communities),
  };
}

/** The speech-to-text language for this agent's captions ("en" on any failure). */
export async function captionLanguageFor(admin: Admin, userId: string | null | undefined): Promise<string> {
  if (!userId) return "en";
  try {
    const { data } = await admin.from("profiles").select("preferred_language").eq("id", userId).maybeSingle();
    return sttLanguage((data as { preferred_language: string | null } | null)?.preferred_language);
  } catch {
    return "en";
  }
}

/** Trimmed, de-duplicated, at most five, each at most 40 characters. */
export function cleanCommunities(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of v) {
    if (typeof raw !== "string") continue;
    const c = raw.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
    if (out.length === 5) break;
  }
  return out;
}

/** "" for English; otherwise the rule that has every viewer-facing word written in the language. */
export function languageRule(lang: Language): string {
  if (lang.code === "en") return "";
  return `LANGUAGE: write every word the viewer hears or reads (title, hook, narration, call to action, description, captions, blog) in ${lang.scriptLocale}, natural and conversational the way a native speaker talks. Blog headings and FAQ questions are written in it too. Only the format markers stay exactly as specified, in English, so the answer can be read back: section labels such as "TITLE:", line prefixes such as "H2: " and "H3: ", and JSON keys. Names of people, places, streets and programs stay as they are.`;
}

/**
 * "" when no community. Outreach is allowed under fair housing (speaking a
 * community's language, its customs, its common questions); describing an
 * area by who lives there, or steering, is not.
 */
export function communityRule(community: string | null | undefined): string {
  const c = (community ?? "").trim();
  if (!c) return "";
  return `COMMUNITY: this agent serves the ${c} community here, and this video is made for them. A ${c} viewer should feel within the first few lines that it was made for them. Speak to them directly early on (for example "Many of you in our ${c} community have asked me…"), and in at least two places tie the facts to their own experience: how buying, selling or renting here differs from back home, building credit, family pooling money or helping from abroad, paperwork, or other questions people from this community commonly ask. Where it fits naturally, mention culture through food, celebrations, music or customs. Keep every fact from the topic; the community changes how it is told, not what is true. Never stereotype, and never invent a cultural detail you are unsure of.
COMMUNITY AND FAIR HOUSING: outreach to a community is allowed; steering is not. Never describe any neighborhood, building or area by who lives there or its ethnic makeup, never suggest where members of this community should or should not live, and never imply the agent serves only this community or that anyone else is unwelcome.`;
}

/** The community a video is written for: the one chosen on Create, else the first saved. "" or "none" = none. */
export function pickCommunity(ctx: WriterContext, chosen?: string | null): string {
  if (typeof chosen === "string") {
    const c = chosen.trim();
    return c && c.toLowerCase() !== "none" ? c.slice(0, 40) : "";
  }
  return ctx.communities[0] ?? "";
}

/** The rules block from a context already read. */
export function writerRules(ctx: WriterContext, opts: { community?: string | null; voice?: boolean } = {}): string {
  return [
    opts.voice === false ? "" : myVoiceRule(ctx.voiceNote),
    languageRule(ctx.language),
    communityRule(pickCommunity(ctx, opts.community)),
  ].filter(Boolean).join("\n\n");
}

/** My voice + language + community for a user, as one block ("" when none apply). */
export async function writerRulesFor(
  admin: Admin,
  userId: string,
  opts: { community?: string | null; voice?: boolean } = {},
): Promise<string> {
  return writerRules(await writerContextFor(admin, userId), opts);
}

/** Language and community only: for copy that isn't in the agent's spoken voice (titles, captions, blog). */
export async function audienceRulesFor(admin: Admin, userId: string, community?: string | null): Promise<string> {
  return writerRulesFor(admin, userId, { community, voice: false });
}
