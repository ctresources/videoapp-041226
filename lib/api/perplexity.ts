import { FAIR_HOUSING_GUARDRAIL } from "@/lib/utils/fair-housing";
import { guardMessages } from "@/lib/api/ai-guard";
import { geminiFromMessages } from "@/lib/api/gemini";
import { windowFromPerplexity, withFreshSearch, withToday } from "@/lib/api/freshness";

const PERPLEXITY_API = "https://api.perplexity.ai";

/**
 * Robustly extract and parse the first JSON object from a Perplexity response.
 * Handles markdown fences, preamble text, and trailing commentary.
 */
function parseJson<T>(raw: string, context: string): T {
  // 1. Strip markdown code fences
  let text = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();

  // 2. Find the first { and last } — extract just the JSON object
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    text = text.slice(start, end + 1);
  }

  try {
    return JSON.parse(text) as T;
  } catch (e) {
    const preview = text.slice(0, 120).replace(/\n/g, " ");
    throw new Error(`${context}: could not parse AI response as JSON. Preview: "${preview}"`);
  }
}

interface ScriptOutput {
  title: string;
  hook: string;
  hooks: string[];
  script: string;
  cta: string;
  description: string;
  hashtags: string[];
  keywords: string[];
  blog_intro: string;
  blog_body: string;
  blog_conclusion: string;
}

interface SeoOutput {
  title: string;
  meta_description: string;
  slug: string;
  keywords: string[];
  hashtags: string[];
  youtube_title: string;
  youtube_description: string;
  instagram_caption: string;
  linkedin_post: string;
  facebook_post?: string;
  email_blurb: string;
}

/**
 * Perplexity, with Gemini as the stand-in when it fails (2026-11-15, the
 * owner's approved plan): a Perplexity outage no longer stops a script.
 * Search stays on for the research model (sonar-pro), within the free cap.
 */
export async function perplexityChat(messages: { role: string; content: string }[], model = "sonar-pro",
  /** More request options, e.g. search_domain_filter to search only some sites. */
  extra?: Record<string, unknown>,
  /** Longer waits for the script writer, whose reply carries the blog too. */
  waits: { timeoutMs?: number; backupTimeoutMs?: number } = {}) {
  try {
    return await perplexityChatOnly(messages, model, extra, waits.timeoutMs);
  } catch (err) {
    const backup = await geminiFromMessages(guardMessages(messages), {
      search: model === "sonar-pro" && extra?.disable_search !== true,
      // The same date window Perplexity was given (lib/api/freshness.ts).
      window: windowFromPerplexity(withFreshSearch(extra)),
      label: "perplexity-backup",
      timeoutMs: waits.backupTimeoutMs,
    }).catch(() => null);
    if (backup) {
      console.warn(`[perplexity] failed, Gemini answered instead: ${err instanceof Error ? err.message.slice(0, 120) : err}`);
      return backup;
    }
    throw err;
  }
}

async function perplexityChatOnly(messages: { role: string; content: string }[], model: string,
  extra?: Record<string, unknown>,
  timeoutMs = 50000) { // 50s — leaves buffer before Vercel's 60s limit
  if (!process.env.PERPLEXITY_API_KEY) {
    throw new Error("PERPLEXITY_API_KEY is not set. Add it to .env.local and restart the server.");
  }

  /**
   * "Too many requests" is waited out and tried again, up to 3 tries
   * (2026-11-12). AutoSparks sent a week's topics and drafts for several
   * accounts at once, Perplexity refused most of them, and agents got no
   * drafts at all.
   */
  let res: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    res = await fetch(`${PERPLEXITY_API}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        // Searching calls get today's date and, unless they chose their own
        // window, only the past month of pages (lib/api/freshness.ts).
        messages: extra?.disable_search === true ? guardMessages(messages) : withToday(guardMessages(messages)),
        temperature: 0.7,
        max_tokens: 4000,
        ...withFreshSearch(extra),
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));
    if (res.status !== 429 || attempt === 2) break;
    const after = Number(res.headers.get("retry-after"));
    const waitMs = Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 20000) : attempt === 0 ? 4000 : 12000;
    console.warn(`Perplexity 429, trying again in ${Math.round(waitMs / 1000)}s`);
    await res.text().catch(() => "");
    await new Promise((r) => setTimeout(r, waitMs));
  }
  if (!res) throw new Error("Perplexity request was not sent");

  if (!res.ok) {
    const errText = await res.text().catch(() => "unknown");
    console.error(`Perplexity API error ${res.status}:`, errText);
    throw new Error(`Perplexity ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error("Perplexity returned empty content");
  return content as string;
}

/**
 * The script's shape, minus the hook.
 *
 * "hook" used to be the first item here, while `hook` was also a field of its
 * own that gets spoken immediately before the script. Both were delivered, so
 * the video opened by saying the same sentence twice — and the hook picker in
 * the editor made it worse, since choosing a different option changed the
 * first line and left the old one still sitting at the top of the body.
 */
const STRUCTURE_AFTER_HOOK =
  "market overview with data → what it means for buyers/sellers → agent insight";

const NO_HOOK_RULE =
  "Do NOT begin with a hook or an attention-grabbing opener: the \"hook\" field is " +
  "spoken immediately before this text, so an opening line here is the video saying " +
  "the same sentence twice. Start on the substance.";

export async function generateVideoScript(
  transcript: string,
  agentName: string,
  projectType: "blog_video" | "short_form" | "carousel",
  /**
   * Narration words to aim for. Omitted keeps the original ~3 minute script.
   * A long video needs ~1,100 words — without this the AI always wrote ~350 and
   * a "long" video came out a couple of minutes.
   */
  targetWords?: number,
  /**
   * Unbranded cut — the video carries no agent identification, as most MLS
   * boards require of listing media.
   *
   * Only the SPOKEN fields are affected: the script loses its closing ask and
   * the `cta` comes back empty, because both are read aloud. The blog copy,
   * description and hashtags are still written branded — they are published
   * to the agent's own channels, not filed with a board, and stripping the
   * agent out of their own blog post would be a different (wrong) feature.
   */
  unbranded = false,
  /** My voice, Video Language and Community (lib/api/writer-rules.ts). */
  rules = "",
): Promise<ScriptOutput> {
  // The closing beat of the script, and the single place the agent's name is
  // invited into the narration. Everything else about the script is unchanged
  // between the two cuts.
  const voice = unbranded ? "the agent's voice, without ever naming them" : `${agentName}'s voice`;
  const closing = unbranded
    ? "close on what the data means for the viewer — no call to action, no names, no contact details"
    : "CTA";
  const scriptSpec = targetWords && targetWords > 0
    ? `complete ${Math.round(targetWords * 0.92)}-${Math.round(targetWords * 1.08)} word video script (about ${Math.round((targetWords / 145) * 10) / 10} minutes spoken) in ${voice}. ${
        targetWords >= 900
          ? "This is a LONG-FORM video — cover 6-9 distinct points, each developed with its own data, example, or short story, moving between them with natural spoken transitions. Do not pad or repeat to reach the length."
          : "Include specific market stats you found (prices, DOM, inventory)."
      } Structure: ${STRUCTURE_AFTER_HOOK} → ${closing}. Write as natural spoken words. ${NO_HOOK_RULE}`
    : `complete 2 minute video script (about 250 spoken words, never more) in ${voice}. Include specific market stats you found (prices, DOM, inventory). Structure: ${STRUCTURE_AFTER_HOOK} → ${closing}. Write as natural spoken words. ${NO_HOOK_RULE}`;
  const systemPrompt = `You are an expert real estate video content strategist AND a real-time market data researcher. You create compelling, data-driven video scripts for real estate agents.

YOUR PROCESS:
1. Read the agent's transcript to understand the topic, location, and key points
2. Use your web search to find CURRENT, REAL market data for that specific location (median prices, days on market, inventory, recent trends — from Zillow, Redfin, Realtor.com, MLS aggregates, etc.)
3. Weave that real data into the script to make it authoritative and credible
4. Always write in the agent's authentic voice — conversational, trustworthy, not salesy

ABSOLUTE RULES:
- ALWAYS return complete, publish-ready JSON — never refuse, never say you need more data
- If you cannot find specific stats, use the best available recent data and note it as approximate
- Never fabricate numbers — use real searched data or write around stats naturally
- Return ONLY valid JSON, no markdown fences, no explanations outside the JSON
${unbranded ? `
UNBRANDED VIDEO — COMPLIANCE RULE, NOT A STYLE PREFERENCE:
- The "hook" and "script" fields are spoken aloud in a video that must carry no agent identification. They must not contain the agent's name, a brokerage, a team, a licence number, a phone number, an email address or a website, and must not invite the viewer to make contact in any way.
- Return "cta" as an empty string. Do not close the script with an ask of any kind.
- This outranks any other instruction about how to close the script.
- The blog fields and description are published to the agent's own channels and stay written as normal.
` : ""}${rules ? `\n${rules}\n` : ""}
${FAIR_HOUSING_GUARDRAIL}`;

  const userPrompt = `Real estate agent "${agentName}" recorded this voice note:

TRANSCRIPT:
"${transcript}"

Project type: ${projectType}

STEP 1: Search for current real estate market data for the specific city/area mentioned in this transcript (median sale price, days on market, inventory levels, year-over-year trends, recent sold prices). Use Zillow, Redfin, Realtor.com, or any current MLS data source.

STEP 2: Generate the complete content package below, incorporating the real data you found. Return ONLY this JSON object:

{
  "title": "compelling title under 60 chars that includes the location and a specific data point if available",
  "hook": "powerful 1-2 sentence hook that opens with a surprising stat or bold insight from the market data",
  "hooks": ["hook option 1 — data-driven", "hook option 2 — question format", "hook option 3 — bold statement"],
  "script": "${scriptSpec}",
  "cta": ${unbranded
    ? `""`
    : `"call-to-action that uses '${agentName}' by name — specific and action-oriented"`},
  "description": "YouTube description 150-200 words including the real market stats and keywords",
  "hashtags": ["hashtag1", "hashtag2", "hashtag3", "hashtag4", "hashtag5", "hashtag6", "hashtag7", "hashtag8", "hashtag9", "hashtag10"],
  "keywords": ["keyword1", "keyword2", "keyword3", "keyword4", "keyword5"],
  "blog_intro": "engaging blog intro ~100 words that leads with a key market stat",
  "blog_body": "blog body 300-400 words with data points, analysis, and insights from your search",
  "blog_conclusion": "strong closing ~80 words with a clear CTA mentioning ${agentName}"
}`;

  const raw = await perplexityChat([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ]);

  return parseJson<ScriptOutput>(raw, "generateVideoScript");
}

export interface YoutubeMetadata {
  youtube_title: string;
  youtube_description: string;
  hashtags: string[];
}

/**
 * Generate SEO/GEO/AEO-optimized YouTube title + description for a real estate video.
 *
 *   - SEO (Search Engine Optimization): keyword-rich front-loaded copy, structured
 *     content, geographic and topical signals for Google/YouTube search.
 *   - GEO (Generative Engine Optimization): clear factual statements with explicit
 *     entities (city, state, agent, brokerage, year) that LLM-powered search engines
 *     like ChatGPT, Perplexity, and Gemini can quote verbatim.
 *   - AEO (Answer Engine Optimization): FAQ-style direct-answer sections and
 *     conversational phrasing that voice assistants and featured snippets surface.
 */
export async function generateYoutubeMetadata(params: {
  title: string;
  script: string;
  city?: string;
  state?: string;
  agentName?: string;
  brokerage?: string;
  keywords?: string[];
  website?: string;
  phone?: string;
  /** SparkReels mode (2026-11-01): a video promoting SparkReels to agents. */
  promo?: boolean;
  /** Video Language and Community (lib/api/writer-rules.ts audienceRulesFor). */
  rules?: string;
}): Promise<YoutubeMetadata> {
  if (params.promo) return promoYoutubeMetadata(params);
  const location = [params.city, params.state].filter(Boolean).join(", ");
  const contactLine = [
    params.agentName,
    params.brokerage,
    params.phone,
    params.website,
  ].filter(Boolean).join(" · ");

  const systemPrompt = `You are an SEO/GEO/AEO expert specializing in real estate YouTube optimization. You write YouTube titles and descriptions that win across three search surfaces:

1. SEO — Traditional YouTube + Google search. Keyword-rich, front-loaded, includes the city and state in the first 70 characters.
2. GEO — Generative engines (ChatGPT, Perplexity, Gemini). Uses explicit named entities (city, state, year, agent name, brokerage) and clear factual sentences the AI can quote.
3. AEO — Answer engines (voice search, featured snippets). Includes a short FAQ block of 3-4 direct-answer questions phrased the way people speak them out loud.

Always respond with valid JSON only.
${params.rules ? `\n${params.rules}\n` : ""}
${FAIR_HOUSING_GUARDRAIL}`;

  const userPrompt = `Generate an SEO/GEO/AEO-optimized YouTube title and description for this real estate video.

Title: "${params.title}"
${location ? `Market: ${location}` : ""}
${params.agentName ? `Agent: ${params.agentName}` : ""}
${params.brokerage ? `Brokerage: ${params.brokerage}` : ""}
${params.keywords?.length ? `Keywords: ${params.keywords.join(", ")}` : ""}
Script: """${params.script.slice(0, 1500)}"""

DESCRIPTION STRUCTURE (in this order, plain text — no markdown):

Paragraph 1 (first 150 chars matter most — visible in search snippets):
A keyword-rich hook that includes ${location || "the location"} and the primary topic. Front-load the most-searched phrase.

Paragraph 2 (3-4 sentences):
Expand on the topic with specific, factual, citation-friendly sentences. Use named entities (city, state, year, neighborhood) so LLM search engines can quote you. Include 1-2 real numbers or data points if the script mentions them.

IN THIS VIDEO:
- Bullet list of 4-6 key topics covered (each starts with a verb, includes a keyword)

FREQUENTLY ASKED QUESTIONS:
Q: <Common spoken question about the topic in ${location || "the area"}>
A: <Direct 1-2 sentence answer, factual, includes a keyword>
(Repeat for 3-4 Q&A pairs, which is what powers voice search and featured snippets)

SERVING:
${location || "the local market"} and surrounding areas

CONNECT WITH ME:
${contactLine || "(agent contact details)"}

TAGS:
Inline the 5-8 most relevant hashtags here (mix broad + local).

Subscribe for weekly ${location || "local"} real estate market updates.

Return ONLY valid JSON:
{
  "youtube_title": "Under 70 chars. Includes ${location || "the city"} and primary keyword. Front-loaded for click-through.",
  "youtube_description": "Full description following the structure above, around 250-400 words. Use real newlines (\\n) between sections.",
  "hashtags": ["#hashtag1", "#hashtag2", "#hashtag3", "#hashtag4", "#hashtag5", "#hashtag6"]
}`;

  // sonar (non-pro) is 3-5× faster — no web search needed for SEO copy
  const raw = await perplexityChat([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ], "sonar");

  return parseJson<YoutubeMetadata>(raw, "generateYoutubeMetadata");
}

/** YouTube copy for a SparkReels mode video: for agents, about SparkReels, no town. */
async function promoYoutubeMetadata(params: { title: string; script: string; agentName?: string }): Promise<YoutubeMetadata> {
  const systemPrompt = `You write YouTube titles and descriptions for SparkReels.ai, an AI video and content studio for real estate agents. The viewers are real estate agents looking for easier ways to market themselves with video, blogs and AI. Optimise for YouTube and Google search, for AI assistants that quote clear factual sentences, and for spoken questions. Never invent features, prices, results or statistics: use only what the script says. Do not name AI or video vendors. Always respond with valid JSON only.`;
  const userPrompt = `Generate a YouTube title and description for this SparkReels video.

Title: "${params.title}"
Script: """${params.script.slice(0, 1500)}"""

DESCRIPTION STRUCTURE (plain text, no markdown):
Paragraph 1 (first 150 characters matter most): what the video shows a real estate agent, front-loading the phrase an agent would search for (for example "AI video for real estate agents").
Paragraph 2 (3-4 sentences): what the feature does and why it matters to an agent's marketing, using only the script's facts.
IN THIS VIDEO:
- 4-6 bullets, each starting with a verb
FREQUENTLY ASKED QUESTIONS:
Q/A pairs (3-4) phrased the way an agent would ask them out loud, each answered in 1-2 sentences from the script.
TRY IT FREE:
Start free at https://www.sparkreels.ai, no credit card needed.
${params.agentName ? `Made by ${params.agentName}, founder of SparkReels.ai.` : ""}
Subscribe for weekly tips on AI video and marketing for real estate agents.

Return ONLY valid JSON:
{
  "youtube_title": "Under 70 characters, for agents, the main search phrase first",
  "youtube_description": "The description above, 200-350 words, with real newlines (\\n) between sections",
  "hashtags": ["#SparkReels", "#RealEstateMarketing", "#AIVideo", "#RealtorTips", "#RealEstateAgent", "#VideoMarketing"]
}`;
  const raw = await perplexityChat([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ], "sonar");
  return parseJson<YoutubeMetadata>(raw, "promoYoutubeMetadata");
}

export async function generateSeoData(
  title: string,
  script: string,
  keywords: string[],
  /** Video Language and Community (lib/api/writer-rules.ts audienceRulesFor). */
  rules = "",
): Promise<SeoOutput> {
  const systemPrompt = `You are an SEO expert specializing in real estate content. Generate optimized metadata for video and blog content. Always respond with valid JSON only.
${rules ? `\n${rules}\n` : ""}
${FAIR_HOUSING_GUARDRAIL}`;

  const userPrompt = `Generate SEO metadata for this real estate video content.

Title: "${title}"
Keywords: ${keywords.join(", ")}
Spoken words (the whole video, as said): "${script.slice(0, 6000)}"

Return ONLY valid JSON:
{
  "title": "SEO-optimized page title (50-60 chars)",
  "meta_description": "compelling meta description (150-160 chars, includes primary keyword)",
  "slug": "url-friendly-slug",
  "keywords": ["primary keyword", "secondary keyword", "long tail keyword 1", "long tail keyword 2", "long tail keyword 3"],
  "hashtags": ["#hashtag1", "#hashtag2", "#hashtag3", "#hashtag4", "#hashtag5"],
  "youtube_title": "YouTube video title (under 70 chars, includes keyword)",
  "youtube_description": "Full YouTube description (300-400 words, keywords in first 125 chars, includes timestamps placeholder, links placeholder)",
  "instagram_caption": "Instagram caption (150-200 chars, punchy, ends with emoji, includes 3-5 hashtags inline)",
  "linkedin_post": "LinkedIn post (150-200 words, professional tone, the video's main insight in the first two lines, one concrete detail from the spoken words, ends with a question to drive comments, no hashtag spam)",
  "facebook_post": "Facebook post (80-120 words, warm and conversational, opens with the point of the video, invites a comment, ends with one link placeholder, no hashtag spam)",
  "email_blurb": "Email newsletter blurb (60-80 words, conversational tone, one clear CTA, no clickbait subject lines)"
}`;

  // sonar (non-pro) is 3-5× faster — no web search needed for SEO metadata
  const raw = await perplexityChat([
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ], "sonar");

  return parseJson<SeoOutput>(raw, "generateSeoData");
}
