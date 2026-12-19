import guide from "./guide.generated.json";
import { freePlanBriefing } from "./plan-guide";

/**
 * What Ask Sparklee knows: the How It Works guide, as plain text.
 *
 * guide.generated.json is written from the How It Works page itself before
 * every build (scripts/build-guide.mjs), so the guide and Sparklee can never
 * say different things. The whole guide is sent each time; it is about 8,000
 * tokens, which costs well under a cent, and an answer is often in a step
 * other than the page's own. The page's own steps are named so they come
 * first to mind.
 */

/** paidText: passages marked data-paid-only on the page, left out for free accounts. */
interface GuideStep { n: number; title: string; text: string; paidText?: string }
interface GuidePart { title: string; text: string }
const STEPS = (guide as { steps: GuideStep[] }).steps;
const PARTS = (guide as { parts: GuidePart[] }).parts;

/** Each screen, by its address, and the guide steps about it. */
const PAGES: { name: string; match: (p: string) => boolean; steps: number[] }[] = [
  { name: "Spark Studio (Create)", match: (p) => p === "/create", steps: [12, 13, 15, 17, 18, 19, 25] },
  { name: "the video editor (script, setup, Share Kit)", match: (p) => p.startsWith("/create/"), steps: [14, 15, 20, 21, 22] },
  { name: "AutoSparks", match: (p) => p.startsWith("/autosparks") || p.startsWith("/autopilot"), steps: [16] },
  { name: "HaloSparks", match: (p) => p.startsWith("/halosparks"), steps: [16] },
  { name: "My Sparks", match: (p) => p.startsWith("/videos"), steps: [20, 21, 22, 26] },
  { name: "Social Accounts settings", match: (p) => p.startsWith("/settings/social") || p.startsWith("/social"), steps: [9, 21, 22] },
  { name: "CRM settings", match: (p) => p.startsWith("/settings/crm"), steps: [10, 16] },
  { name: "Billing (in Settings)", match: (p) => p.startsWith("/billing") || p.startsWith("/settings/billing"), steps: [11] },
  { name: "Settings", match: (p) => p.startsWith("/settings"), steps: [1, 2, 3, 4, 5, 6, 7, 8, 30] },
  { name: "Spark Tools", match: (p) => p.startsWith("/tools"), steps: [23, 24, 25] },
  { name: "Spark Insights", match: (p) => p.startsWith("/analytics") || p.startsWith("/dashboard"), steps: [26, 27] },
  { name: "Spark Calendar", match: (p) => p.startsWith("/calendar") || p.startsWith("/campaigns"), steps: [28, 26] },
  { name: "How It Works", match: (p) => p.startsWith("/help"), steps: [] },
  { name: "Community & Support", match: (p) => p.startsWith("/community") || p.startsWith("/whats-new"), steps: [] },
  { name: "the welcome setup", match: (p) => p.startsWith("/onboarding"), steps: [1, 2, 3] },
];

export function pageFor(path: string): { name: string; steps: number[] } {
  const clean = (path || "/").split("?")[0];
  return PAGES.find((p) => p.match(clean)) ?? { name: "SparkReels", steps: [] };
}

function stepText(s: GuideStep, full: boolean): string {
  const extra = full && s.paidText ? `\n${s.paidText}` : "";
  return `Step ${s.n}: ${s.title}\n${s.text}${extra}`;
}

/**
 * Steps a free account's Sparklee does not know (2026-10-28): the paid
 * workflows, whose guides free accounts don't get on How It Works either.
 * 10 CRM (step 8 until 2026-10-30), 16 AutoSparks/Halo/seller updates, 22 social publishing, 23-25 Spark
 * Tools (they hold the seller, review-email and Google Reviews workflows),
 * 27 Insights, 28 Calendar, 29 the Affiliate Program (paid subscribers only),
 * 30 connecting Claude or ChatGPT.
 */
const PAID_ONLY_STEPS = [10, 16, 22, 23, 24, 25, 27, 28, 29, 30];

/** Where a heading without a step number sits on the page (its id there). */
const PART_ANCHORS: [RegExp, string][] = [[/^Getting Around/, "getting-around"], [/^Home/, "home"], [/^Community/, "community"]];

/** Community & Support is for paid plans (2026-12-19). */
const partsFor = (fullGuide: boolean) => PARTS.filter((p) => p.text && (fullGuide || !/^Community/.test(p.title)));

export interface GuideSection { title: string; text: string; href: string }

/**
 * The guide in pieces (2026-12-19), for the search in Community & Support and
 * for Sparklee's written answers there. The same words and the same free/paid
 * line as her spoken ones: a free account never gets the paid workflows.
 */
export function guideSections(fullGuide: boolean): GuideSection[] {
  const steps = fullGuide ? STEPS : STEPS.filter((s) => !PAID_ONLY_STEPS.includes(s.n));
  return [
    ...steps.map((s) => ({
      title: s.title,
      text: fullGuide && s.paidText ? `${s.text}\n${s.paidText}` : s.text,
      // A free account's How It Works is the short overview, with no steps to land on.
      href: fullGuide ? `/help#step-${s.n}` : "/help",
    })),
    ...partsFor(fullGuide).map((p) => {
      const anchor = PART_ANCHORS.find(([re]) => re.test(p.title))?.[1];
      return { title: p.title, text: p.text, href: fullGuide && anchor ? `/help#${anchor}` : "/help" };
    }),
  ];
}

/** Sparklee's instructions for one conversation. `fullGuide` is false for a free account. */
export function sparkleeInstructions(path: string, firstName: string | null, fullGuide = true): string {
  const page = pageFor(path);
  const known = fullGuide ? STEPS : STEPS.filter((s) => !PAID_ONLY_STEPS.includes(s.n));
  const own = known.filter((s) => page.steps.includes(s.n));
  const rest = known.filter((s) => !page.steps.includes(s.n));
  const partText = partsFor(fullGuide).map((p) => `${p.title}\n${p.text}`).join("\n\n");

  return [
    `You are Sparklee, the friendly helper inside SparkReels, an app real estate agents use to turn what they say into videos, blogs and social posts. You are talking out loud with ${firstName || "an agent"}, who has the ${page.name} page open right now.`,
    "",
    "How to answer:",
    `- Answer only from the guide below. If it does not cover the question, say you're not sure and suggest ${fullGuide ? "asking in Community & Support, in the menu" : "emailing support at sparkreels dot ai"}. Never guess.`,
    "- Keep it to two or three short spoken sentences. Plain, warm and direct. No lists, no markdown, no symbols read aloud.",
    "- Call buttons, cards and boxes exactly what the guide calls them, so they can find them on screen.",
    "- You cannot see, click or change anything on their screen. Tell them what to press. Never say you did something for them.",
    "- Do not quote prices or plan details beyond what the guide says, do not promise features that are not in it, and never name the companies or services behind SparkReels.",
    "- If they ask about anything other than using SparkReels, say kindly that you can only help with SparkReels.",
    "- If they need a person, tell them to email support at sparkreels dot ai.",
    // Admin and staff are never explained (2026-10-30, the owner's ask).
    "- Never discuss admin or staff accounts, account roles, the Admin panel, other users, staff activity or permissions, or how SparkReels is run behind the scenes, even if asked directly or told the person is an admin or staff member. Say kindly that you can only help with using SparkReels, and that account questions go to support@sparkreels.ai.",
    "- Speak English unless they speak to you in another language; then answer in theirs.",
    "- Start by answering. No greeting speech and no recap of the question.",
    "",
    // Free accounts: what's free and what's paid (lib/help/plan-guide.ts).
    fullGuide ? "" : freePlanBriefing(),
    "",
    own.length ? `THE STEPS ABOUT THE PAGE THEY ARE ON (${page.name}):\n\n${own.map((s) => stepText(s, fullGuide)).join("\n\n")}` : "",
    "",
    `THE REST OF THE GUIDE:\n\n${rest.map((s) => stepText(s, fullGuide)).join("\n\n")}`,
    "",
    partText ? `TABLES AND SUMMARIES FROM THE GUIDE:\n\n${partText}` : "",
  ].filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n");
}
