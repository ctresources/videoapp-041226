import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { writerRulesFor } from "@/lib/api/writer-rules";
import { freeTrialGateResponse } from "@/lib/utils/free-trial";
import { chatText } from "@/lib/api/perplexity-chat";
import {
  clampScript,
  targetWords,
  maxWords,
  minutesFor,
  type VideoLength,
} from "@/lib/utils/video-length";
import { PLAIN_COPY_RULES, plainCopy } from "@/lib/utils/copy-style";
import { scriptWithoutRepeats } from "@/lib/utils/script-assembly";
import { FAIR_HOUSING_GUARDRAIL } from "@/lib/utils/fair-housing";
import { resolveSourceLink } from "@/lib/api/source-link";
import { SOURCE_LINE_WORDS, withSourceLine } from "@/lib/utils/source-link";
import { NextRequest, NextResponse } from "next/server";

// Summarising a long blog post is one model call over a large input.
export const maxDuration = 60;

/** Past this the input is a document, not a blog post. */
const MAX_INPUT_CHARS = 20000;

/**
 * POST /api/ai/script-from-text
 *
 * Turns source material — a blog post, an article, notes — into a spoken
 * script of a chosen length.
 *
 * The opposite of the paste tab's usual promise. There, what you type is what
 * the avatar says. Here you hand over something too long to speak and get back
 * something that can be, which you read and edit before anything renders.
 *
 * Deliberately NOT generateVideoScript, which is the market-update writer: its
 * prompt sends the model to search for current prices, days on market and
 * inventory and weave them into the script. That is right when the input is a
 * spoken topic and wrong here — you would approve a script carrying statistics
 * that were never in your blog post, attributed to you. This one summarises
 * what it is given and adds nothing.
 *
 * Body: { text: string, length?: "rendered_short" | "rendered_long" }
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // A step toward a video, so it never spends the free tries (free-trial.ts).
  const gate = await freeTrialGateResponse(user.id, { preVideo: "toward-video" });
  if (gate) return gate;

  const body = (await req.json()) as { text?: string; length?: string; budget?: number; community?: string; sourceUrl?: string };
  const source = (body.text ?? "").trim();
  const rules = await writerRulesFor(createAdminClient(), user.id, {
    community: typeof body.community === "string" ? body.community : undefined,
  });
  // Read from a link (2026-12-07): the script ends saying where the full article is.
  const link = await resolveSourceLink(createAdminClient(), user.id, body.sourceUrl);

  if (source.length < 200) {
    return NextResponse.json(
      { error: "That's too short to summarise. Paste the blog post, or write the script yourself." },
      { status: 400 },
    );
  }
  if (source.length > MAX_INPUT_CHARS) {
    // Said rather than silently truncated: a summary of the first half of a
    // post, presented as a summary of the post, is the kind of wrong that is
    // only discovered after the video has been made.
    return NextResponse.json(
      {
        error:
          `That's ${source.length.toLocaleString()} characters — longer than this can summarise in one go ` +
          `(${MAX_INPUT_CHARS.toLocaleString()} max). Trim it, or split it into two videos.`,
      },
      { status: 413 },
    );
  }

  const length: VideoLength = body.length === "rendered_long" ? "long" : "standard";
  const hardCap = maxWords(length, null);
  /**
   * What is left for the script once the closing ask is counted.
   *
   * The caller knows the user's own CTA and how long it is; this route does
   * not. Summarising to the cap and letting the CTA be appended afterwards
   * produced a script that was over the limit the moment it arrived — the
   * too-long warning firing on words this route had just written.
   */
  const cap = Math.min(
    hardCap,
    Math.max(50, Number.isFinite(body.budget) ? Number(body.budget) : hardCap),
  );
  // Aim under the cap by the same margin the generation prompts use, so the
  // overshoot a model makes anyway lands inside the budget rather than past it.
  const target = Math.min(targetWords(length, null), Math.round(cap * 0.9));

  const system = [
    FAIR_HOUSING_GUARDRAIL,
    "",
    "You turn a piece of writing into a script to be spoken aloud in a video.",
    `Aim for about ${target} words — roughly ${minutesFor(target)} minutes spoken. Never exceed ${cap} words.`,
    "Use only what is in the text you are given. Do not research, do not add",
    "statistics, prices, dates or facts that are not already there, and do not",
    "invent examples. If the text does not say it, it does not go in the script.",
    "Keep the author's argument and the order they made it in. Keep their",
    "opinions as theirs.",
    /**
     * Always first person, because the avatar IS the author.
     *
     * This used to say "write in the first person if the source does", which
     * is faithful and wrong: an agent's own blog is normally written ABOUT
     * them in the third person, so a post saying "Carmella has spent 22 years"
     * produced a video of Carmella describing herself from the outside.
     *
     * The boundary matters more than the rule. Everyone who is not the author
     * stays exactly as written — a quoted client, a named colleague, a lender
     * — or the summary flattens other people's words into the speaker's mouth.
     */
    "This script is spoken aloud by the person who wrote the source, so it is",
    "always in the first person. Where the source refers to its own author by",
    "name or in the third person, rewrite that as I, me or my: \"Carmella has",
    "spent 22 years\" becomes \"I've spent 22 years\". Anyone else named in the",
    "source stays in the third person exactly as written, and a quote from",
    "another person stays theirs — never move someone else's words into the",
    "speaker's voice.",
    /**
     * Which rule wins when the source itself is non-compliant.
     *
     * The guardrail's correction rule says to silently rewrite offending
     * source text; the instruction above says to use only what is given and
     * change nothing. Left unstated, those contradict each other on exactly
     * the input where being wrong is most expensive.
     */
    "Where those two rules disagree — the fair housing rules above, and using",
    "only what the source says — fair housing wins. If the source contains",
    "language that would breach it, rewrite that part to comply or leave it",
    "out. Never carry it through, and never refuse: return a compliant script.",
    "Write for the ear, not the page: short sentences, plain words, no headings,",
    "no bullet points, no lists, nothing that only works when read.",
    /**
     * Structured for answer engines, spoken rather than marked up.
     *
     * A video's transcript and captions are what YouTube indexes and what
     * answer engines quote, so the structure that helps is real — but it has
     * to be carried by the words. A literal "H2:" or "FAQ:" would be read out
     * by the avatar, which is the bug blogPlainText exists to strip elsewhere.
     *
     * So: ask the question out loud, then answer it in the first sentence.
     * That is the same shape a featured snippet wants and the same shape a
     * person listening wants, which is why it is worth doing in narration and
     * not only in the article.
     */
    "Structure it the way a viewer asks and gets answered. Move through the",
    "material as a series of spoken questions, each followed immediately by its",
    "answer in the first sentence — the direct answer first, the detail after.",
    "Near the end, include two short question-and-answer beats covering the",
    "things someone would still want to know.",
    "Speak the questions as a person would say them out loud. Never say a label",
    "like heading, H2, H3, FAQ, question or answer — those are page furniture",
    "and the avatar would read them aloud.",
    "Name the place, the market and the specifics in the answers rather than",
    "saying this area or the region, so the words stand on their own when they",
    "are quoted somewhere else without the video around them.",
    "Do not open with a greeting or a hook, and do not close with a call to",
    "action or contact details — both are added separately.",
    /**
     * Open on the subject, not on the speaker.
     *
     * A blog post usually introduces its author before it gets to the point,
     * so a faithful summary inherits that and the video opens with the agent
     * describing their own credentials. In a script that is the worst possible
     * first line: the viewer has not been given a reason to care yet, and the
     * hook and the contact card already carry who this is.
     */
    "Do not open by introducing yourself or stating your experience, and do",
    "not open with your own name. Start on the subject the source is about.",
    "Anything about who you are belongs later, and only if the source makes a",
    "point of it.",
    /**
     * A headline comes back with the script, on its own first line.
     *
     * Asked for as a question because that is the form an answer engine
     * matches and a viewer searches with, and the paste screen's own title
     * field is otherwise left for the user to invent from scratch.
     *
     * A prefixed first line rather than JSON: chatText returns prose, and
     * switching this call to chatJson to carry one extra string would put the
     * whole script behind a parse that can fail.
     */
    "Begin your reply with one line reading TITLE: followed by a headline for",
    "this video, written as the question a viewer would type or say out loud,",
    "naming the place, under 70 characters. Then a blank line. Then the script.",
    "Return the script itself as plain prose and nothing else: no preamble, no",
    "notes about what you left out, no markdown.",
    PLAIN_COPY_RULES,
    // My voice, Video Language and Community (2026-12-04).
    rules ? `\n\n${rules}` : "",
  ].join(" ");

  const raw = await chatText(
    system,
    [{ role: "user", content: source }],
    { maxTokens: 2200, temperature: 0.3, label: "script-from-text" },
  );

  if (!raw?.trim()) {
    return NextResponse.json(
      { error: "Couldn't turn that into a script just now. Your text is unchanged — try again in a moment." },
      { status: 502 },
    );
  }

  /**
   * The cap enforced, not merely asked for.
   *
   * Past it the render-time clamp cuts the script anyway, and then what was
   * read and approved is not what gets spoken — which would make the approval
   * step decorative.
   */
  /**
   * Take the headline off the front before anything else touches the text.
   *
   * The model is asked for "TITLE: ..." on its own first line. That line is
   * for the title field, not for the avatar — left in, it would be spoken
   * aloud, which is the same failure as an H2 marker reaching narration.
   *
   * Tolerant of the model not complying: no TITLE line means no headline and
   * the whole reply is the script, which is exactly how this behaved before.
   */
  const replied = raw.trim();
  const titleMatch = replied.match(/^\s*TITLE:\s*(.+?)\s*(?:\n|$)/i);
  const headline = titleMatch ? plainCopy(titleMatch[1].trim()).slice(0, 120) : "";
  // Not `body` — that name is the parsed request body at the top of this route.
  const spoken = titleMatch ? replied.slice(titleMatch[0].length).trim() : replied;

  // Nothing said twice (2026-11-18), before it is counted.
  // The closing line is added at render, so the link line simply ends it; room is kept for it.
  const script = withSourceLine(
    clampScript(scriptWithoutRepeats(plainCopy(spoken)), Math.max(50, cap - (link ? SOURCE_LINE_WORDS : 0))),
    link,
  );
  const words = script.split(/\s+/).length;

  return NextResponse.json({
    script,
    // Empty when the model gave none, so the caller can leave a title the user
    // already typed alone rather than clearing it.
    title: headline,
    words,
    minutes: minutesFor(words),
  });
}
