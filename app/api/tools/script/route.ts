import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { writerRulesFor } from "@/lib/api/writer-rules";
import { perplexityChat } from "@/lib/api/perplexity";
import { FAIR_HOUSING_GUARDRAIL } from "@/lib/utils/fair-housing";
import { scriptWithoutRepeats } from "@/lib/utils/script-assembly";
import { freeTrialGateResponse } from "@/lib/utils/free-trial";
import { NextRequest, NextResponse } from "next/server";
import { briefBlock } from "@/lib/api/brief-context";
import { logActivity } from "@/lib/staff/staff";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Spark Tools use, for Admin → Staff activity (2026-10-30).
  await logActivity(user.id, "tool:script");

  const gate = await freeTrialGateResponse(user.id);
  if (gate) return gate;

  const { topic, city, state, videoType = "blog_video", audience, tone, purpose } = await req.json() as {
    topic: string;
    city?: string;
    state?: string;
    videoType?: string;
    audience?: string;
    tone?: string;
    purpose?: string;
  };
  if (!topic?.trim()) return NextResponse.json({ error: "topic required" }, { status: 400 });
  // My voice, Video Language and Community (2026-12-04).
  const rules = await writerRulesFor(createAdminClient(), user.id);

  const location = [city, state].filter(Boolean).join(", ");
  // These have to match the caps the renderer enforces (video-length.ts:
  // 400 words standard, 1,160 long, both hard-clamped). Asking for 1,800
  // words produced a script a third of which was silently trimmed the moment
  // it was pasted into Create.
  const lengthGuide = videoType === "short_form"
    ? "60-90 seconds (about 150-200 words). Never exceed 200 words."
    : videoType === "youtube_16x9"
    ? "about 8 minutes (1,000-1,150 words). Never exceed 1,150 words."
    // 2 minutes since 2026-10-24 (the owner's call); room left for the closing line.
    : "about 2 minutes (220-250 words). Never exceed 250 words.";

  const raw = await perplexityChat([
    {
      role: "system",
      content: `You are an expert real estate video scriptwriter. Write scripts that are conversational, data-driven, and authoritative. Search for current market data when location is provided. Return only valid JSON.${rules ? `\n\n${rules}` : ""}\n\n${FAIR_HOUSING_GUARDRAIL}`,
    },
    {
      role: "user",
      content: `Write a complete real estate video script.

Topic: "${topic}"${location ? `\nLocation: ${location}` : ""}${briefBlock({ audience, tone, purpose })}
Video length: ${lengthGuide}

${location ? `Search for current real estate data for ${location} (median price, days on market, inventory, trends) and weave it into the script.` : ""}

Return ONLY this JSON:
{
  "hook": "powerful opening line (1-2 sentences) — stat or bold insight",
  "hooks": ["hook option 1 — data-driven", "hook option 2 — question", "hook option 3 — bold statement"],
  "script": "complete script in natural spoken language. Structure: hook → market context → key insights → what this means for viewers → CTA. No stage directions.",
  "cta": "specific call-to-action (subscribe, comment, contact — one clear action)",
  "title": "suggested video title under 70 chars"
}`,
    },
  ], "sonar-pro");

  let text = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end !== -1) text = text.slice(start, end + 1);
  const result = JSON.parse(text);
  // Nothing said twice, the hook included (2026-11-18).
  if (typeof result?.script === "string") result.script = scriptWithoutRepeats(result.script, typeof result.hook === "string" ? result.hook : null);

  return NextResponse.json(result);
}
