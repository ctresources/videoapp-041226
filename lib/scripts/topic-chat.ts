import { cleanComps } from "@/lib/studio/comps";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { openaiChatJson } from "@/lib/api/openai-chat";
import { chatJson } from "@/lib/api/perplexity-chat";
import { learnMyVoice } from "@/lib/api/my-voice";
import { writerRulesFor } from "@/lib/api/writer-rules";
import { PLAIN_COPY_RULES, plainCopy } from "@/lib/utils/copy-style";
import { FAIR_HOUSING_SHORT } from "@/lib/utils/fair-housing";
import { scriptWithoutRepeats } from "@/lib/utils/script-assembly";
import { clampScript } from "@/lib/utils/video-length";
import type { ServiceResult } from "@/lib/content/service-result";
import { cleanPostPlatforms, STUDIO_IDEAS } from "@/lib/studio/ideas";

/**
 * The topic box as a chat (2026-11-18, the owner's approved mockup). The
 * first draft is written by generate-location-script, which saves the
 * project; this works on that project:
 *   second  - a second version from the same facts, in the agent's voice
 *   pick    - the version they chose becomes the project's script
 *   refine  - "make it shorter", "add my Ambler story": rewritten, facts kept
 *   again   - two fresh versions from the same facts
 * Picks and change requests teach My voice. Nothing here costs a video.
 *
 * The shared service behind POST /api/ai/topic-chat and the agent layer's
 * revise_script (2026-11-22). Moved out of the route unchanged.
 */

export interface Version { title: string; hook: string; script: string }
export type TopicChatAction = "second" | "pick" | "refine" | "again" | "edit";

/**
 * Spark Studio's Review step (2026-12-12): what the agent typed into the
 * script and the post. Their own words, so no rewriting; only the title/hook
 * repeat rule. The caption and hashtags go where Publish reads them
 * (seo_data first), as the project page's own save does.
 */
export interface ReviewEdit {
  title?: string; hook?: string; script?: string; caption?: string; hashtags?: string[];
  /** The Where step's platforms, which Publish pre-ticks. */
  platforms?: string[];
  /** The library idea it came from (lib/studio/ideas.ts), for its on-screen cards. Null: none. */
  idea?: string | null;
  /** The recent sales the agent left ticked, for the map (lib/studio/comps.ts). Null: none. */
  comps?: unknown;
  /** The You step's photo or twin (2026-12-13): the video page starts on it. */
  look?: string;
}

const WRITER = (voice: string, words: number) => `You write short spoken video scripts for a real estate agent, in first person, to camera.
${voice}
Keep every fact, number and place from the material you are given. Never invent a statistic, price, client or promise. If you are asked to add a story, use only what the agent tells you about it.
About ${words} words of script (never more than ${Math.round(words * 1.15)}). The script does not repeat the hook, and has no call to action at the end: that is added separately. No stage directions, labels, headings or markdown. Plain spoken words, in the same language as the material.
${FAIR_HOUSING_SHORT}
${PLAIN_COPY_RULES}`;

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

function asVersion(o: unknown, fallback: Version, cap: number): Version | null {
  const r = (o ?? {}) as Record<string, unknown>;
  const script = typeof r.script === "string" ? r.script : "";
  if (words(script) < 20) return null;
  const hook = plainCopy(typeof r.hook === "string" && r.hook.trim() ? r.hook.trim() : fallback.hook);
  return {
    title: plainCopy(typeof r.title === "string" && r.title.trim() ? r.title.trim().slice(0, 100) : fallback.title),
    hook,
    script: clampScript(scriptWithoutRepeats(plainCopy(script), hook), cap),
  };
}

/** OpenAI first; Perplexity's chat model if it is down, so the chat never dead-ends. */
async function write(system: string, prompt: string, label: string): Promise<Record<string, unknown> | null> {
  return (await openaiChatJson(system, [{ role: "user", content: prompt }], { maxTokens: 3000, label, timeoutMs: 45_000 }))
    ?? (await chatJson(system, [{ role: "user", content: prompt }], { maxTokens: 3000, label }).catch(() => null));
}

export async function topicChat(
  userId: string,
  b: { action?: string; projectId?: string; which?: number; message?: string; edit?: ReviewEdit },
): Promise<ServiceResult> {
  const admin = createAdminClient();

  const { data: row } = await admin.from("projects").select("id, title, ai_script, seo_data").eq("id", b.projectId ?? "").eq("user_id", userId).maybeSingle();
  const project = row as { id: string; title: string | null; ai_script: Record<string, unknown> | null; seo_data: Record<string, unknown> | null } | null;
  if (!project?.ai_script) return { status: 404, body: { error: "That draft isn't there any more. Start again." } };
  const ai = project.ai_script;

  if (b.action === "edit") {
    const e = b.edit ?? {};
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
    const title = text(e.title, 150);
    const hook = text(e.hook, 400);
    const rawScript = text(e.script, 20_000);
    const caption = text(e.caption, 5_000);
    const tags = Array.isArray(e.hashtags)
      ? e.hashtags.filter((t): t is string => typeof t === "string").map((t) => t.replace(/^#/, "").trim()).filter(Boolean).slice(0, 30)
      : undefined;
    const platforms = cleanPostPlatforms(e.platforms);
    const idea = e.idea === null ? null : STUDIO_IDEAS.some((i) => i.id === e.idea) ? (e.idea as string) : undefined;
    const comps = cleanComps(e.comps);
    const look = typeof e.look === "string" && /^[\w-]{4,80}$/.test(e.look) ? e.look : undefined;
    const hookNow = hook ?? String(ai.hook ?? "");
    const script = rawScript ? scriptWithoutRepeats(rawScript, hookNow) : undefined;
    if (script !== undefined && words(script) < 5) return { status: 400, body: { error: "The script needs a few sentences." } };
    const original: Version = (ai.chat_original as Version | undefined) ?? {
      title: String(ai.title ?? project.title ?? ""), hook: String(ai.hook ?? ""), script: String(ai.script ?? ""),
    };
    const nextAi = {
      ...ai,
      chat_original: original,
      ...(title && { title }),
      ...(hook !== undefined && { hook }),
      ...(script && { script, chat_changed: script !== original.script }),
      ...(caption !== undefined && { description: caption }),
      ...(tags && { hashtags: tags }),
      ...(platforms && { post_platforms: platforms }),
      ...(idea !== undefined && { studio_idea: idea }),
      ...(comps !== undefined && { studio_comps: comps }),
      ...(look && { draft_look_id: look }),
    };
    const seo = project.seo_data ?? {};
    const nextSeo = {
      ...seo,
      ...(caption !== undefined && { youtube_description: caption }),
      ...(tags && { hashtags: tags }),
    };
    const { error } = await admin.from("projects").update({ ai_script: nextAi, seo_data: nextSeo }).eq("id", project.id);
    if (error) return { status: 500, body: { error: "Couldn't save your changes. Try again." } };
    return { status: 200, body: { ok: true } };
  }

  // The research draft, kept as the facts every later version is written from.
  const original: Version = (ai.chat_original as Version | undefined) ?? {
    title: String(ai.title ?? project.title ?? ""), hook: String(ai.hook ?? ""), script: String(ai.script ?? ""),
  };
  const current: Version = { title: String(ai.title ?? ""), hook: String(ai.hook ?? ""), script: String(ai.script ?? "") };
  const target = Math.max(60, words(original.script));
  const cap = Math.round(target * 1.15);
  // My voice, Video Language and the draft's community (2026-12-04).
  const voice = await writerRulesFor(admin, userId, { community: typeof ai.community === "string" ? ai.community : undefined });
  const facts = `Title: ${original.title}\nHook: ${original.hook}\nScript:\n${original.script}`;

  const save = async (patch: Record<string, unknown>) => {
    await admin.from("projects").update({ ai_script: { ...ai, chat_original: original, ...patch } }).eq("id", project.id);
  };

  if (b.action === "second") {
    const out = await write(
      WRITER(voice, target),
      `Here is a first draft with the facts researched:\n${facts}\n\nWrite a second, clearly different version: a different opening and angle, the same facts. Return ONLY JSON {"title": "...", "hook": "one opening line", "script": "..."}`,
      "topic-chat-second",
    );
    const v2 = asVersion(out, original, cap);
    if (!v2) return { status: 502, body: { error: "Couldn't write a second version. You can still use this one." } };
    await save({ chat_versions: [original, v2] });
    return { status: 200, body: { versions: [original, v2] } };
  }

  if (b.action === "again") {
    const out = await write(
      WRITER(voice, target),
      `Here is a researched draft:\n${facts}\n\nWrite two new versions, clearly different from it and from each other, with the same facts. Return ONLY JSON {"versions": [{"title": "...", "hook": "...", "script": "..."}, {"title": "...", "hook": "...", "script": "..."}]}`,
      "topic-chat-again",
    );
    const list = Array.isArray(out?.versions) ? (out!.versions as unknown[]) : [];
    const vs = list.map((v) => asVersion(v, original, cap)).filter((v): v is Version => !!v).slice(0, 2);
    if (vs.length < 2) return { status: 502, body: { error: "Couldn't write two new versions. Try again." } };
    await save({ chat_versions: vs });
    return { status: 200, body: { versions: vs } };
  }

  if (b.action === "pick") {
    const versions = (ai.chat_versions as Version[] | undefined) ?? [];
    const which = b.which === 1 ? 1 : 0;
    const chosen = versions[which];
    if (!chosen) return { status: 400, body: { error: "Pick one of the two versions." } };
    await save({ title: chosen.title, hook: chosen.hook, script: chosen.script, chat_changed: chosen.script !== original.script });
    const other = versions[which === 1 ? 0 : 1];
    waitUntil(learnMyVoice(admin, userId, "picks", { text: chosen.script, rejected: other?.script }));
    return { status: 200, body: { version: chosen } };
  }

  if (b.action === "refine") {
    const message = (b.message ?? "").trim().slice(0, 800);
    if (!message) return { status: 400, body: { error: "Say what to change." } };
    const out = await write(
      WRITER(voice, target),
      `The facts, as researched:\n${facts}\n\nThe current version:\nTitle: ${current.title}\nHook: ${current.hook}\nScript:\n${current.script}\n\nThe agent asks: "${message}"\nRewrite the current version to do that. Return ONLY JSON {"title": "...", "hook": "...", "script": "..."}`,
      "topic-chat-refine",
    );
    const v = asVersion(out, current, cap);
    if (!v) return { status: 502, body: { error: "Couldn't make that change. Try saying it another way." } };
    await save({ title: v.title, hook: v.hook, script: v.script, chat_changed: true });
    waitUntil(learnMyVoice(admin, userId, "edits", { instruction: message }));
    return { status: 200, body: { version: v } };
  }

  return { status: 400, body: { error: "Unknown action" } };
}
