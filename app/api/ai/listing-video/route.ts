import { hasAdminPerks } from "@/lib/utils/roles";
import { guardMessages } from "@/lib/api/ai-guard";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureSparkFor } from "@/lib/utils/ensure-spark";
import { NextRequest, NextResponse } from "next/server";
import { FAIR_HOUSING_GUARDRAIL } from "@/lib/utils/fair-housing";
import { generateYoutubeMetadata } from "@/lib/api/perplexity";
import type { ListingData } from "../scrape-listing/route";
import {
  targetWords, maxWords, minutesFor, clampScript, type VideoLength,
} from "@/lib/utils/video-length";
import { ALLOWANCE_SELECT } from "@/lib/utils/video-allowance";
import { parseCityState } from "@/lib/utils/parse-address";
import { freeTrialLocked } from "@/lib/utils/free-trial";
import { PLAIN_COPY_RULES, plainCopy, plainCopyAll } from "@/lib/utils/copy-style";
import { dropDuplicateCta, scriptWithoutRepeats } from "@/lib/utils/script-assembly";
import { expandShortArticle } from "@/lib/api/blog-length";
import { writerContextFor, writerRules } from "@/lib/api/writer-rules";
import { describeListingPhotos } from "@/lib/utils/photo-sort";
import type { PhotoPlanStep } from "@/lib/utils/photo-plan";

// The script, the YouTube metadata and the article are three Perplexity calls
// already, and a short article gets a fourth. The platform default is not
// something to rely on for that.
export const maxDuration = 300;

/**
 * The SEO/AEO/GEO blog article that goes with a listing video.
 *
 * A separate call rather than more fields on the script's JSON, deliberately:
 * that response already has to hold a 1,160-word script plus a title, hook,
 * CTA, description, ten hashtags and six keywords, and a JSON object cut off
 * mid-string reads as a total failure. A blog on the end of it would push a
 * long listing past its token budget and lose the script as well.
 *
 * Same plain-text shape the market videos use — headings marked "H2: ",
 * paragraphs separated by blank lines — because the editor's "Copy as HTML"
 * parses exactly that (see blogAsHtml in the create page). Anything else
 * arrives as one undifferentiated paragraph.
 *
 * Returns nulls on any failure. The blog is a bonus attached to a video that
 * has already been written; it is never worth failing the request over.
 */
async function generateListingBlog(
  listing: ListingData,
  city: string | undefined,
  state: string | undefined,
  agentName: string | undefined,
  unbranded: boolean,
  /** Video Language (lib/api/writer-rules.ts). */
  rules = "",
): Promise<{ intro: string; body: string; conclusion: string } | null> {
  const where = [city, state].filter(Boolean).join(", ") || "the local area";
  const details = [
    listing.beds ? `${listing.beds} bed` : "",
    listing.baths ? `${listing.baths} bath` : "",
    listing.sqft ? `${listing.sqft.toLocaleString()} sqft` : "",
    listing.yearBuilt ? `built ${listing.yearBuilt}` : "",
  ].filter(Boolean).join(" · ");

  // Named so the expand pass is held to exactly the facts the first draft was.
  const listingFacts = `Address: ${listing.address}
Location: ${where}
Price: ${listing.price}
Details: ${details}
Property Type: ${listing.propertyType}
Neighborhood: ${listing.neighborhood || "N/A"}
Description: ${listing.description}
Key Features: ${listing.features.slice(0, 8).join(", ")}`;

  const closingRule = unbranded
    ? "- UNBRANDED: do not name an agent, brokerage, team, phone number, email or website anywhere, and do not invite the reader to make contact. Close on the property."
    : `- Close with an invitation to arrange a showing${agentName ? `, naming ${agentName}` : ""}.`;

  const prompt = `${FAIR_HOUSING_GUARDRAIL}
${rules ? `\n${rules}\n` : ""}
---

Write a property blog post for this listing, between 800 and 1,200 words total, for the agent's own website. An article under 800 words is unfinished. It accompanies a video tour, so it must stand on its own rather than describe the video.

LISTING:
${listingFacts}

LENGTH comes from depth, never padding: for each feature the listing names, say what it means day to day; walk through the layout in a sensible order; connect the location details given to the home itself. Never repeat a point.

SEO, GEO AND AEO (this is the point of the article — it is written for three surfaces at once):
- SEO (Google and Bing): name ${where} naturally through the article, along with the neighbourhood and any nearby landmarks. This is a local search page and the place name is what it ranks on.
- GEO (generative engines — ChatGPT, Perplexity, Gemini): lead the intro with the property's specifics — city, price, beds, baths, square footage — in the first two sentences, in plain declarative language an AI assistant can quote back as an answer. Explicit named entities throughout, so a sentence can be lifted and cited.
- AEO (answer engines, voice search, featured snippets): give the body 4–6 sections, each headed with a line beginning exactly "H2: ". Write each heading as the question a buyer would actually type or ask aloud (e.g. "H2: What does the kitchen offer?", "H2: How much is ${listing.price} getting you here?"). Answer each heading in its first sentence, then support it. Never open a section with a rhetorical question or a scene-setter — an answer engine reads the first sentence.
- Use real numbers from the listing wherever one exists. Round nothing, invent nothing, and never state a fact the listing above does not contain.
- GENERICITY CHECK, before you finish: reread the article and ask whether it could describe a different property by changing only the address. If it could, it is too generic — go back and use the specifics this listing actually gives you. Do not invent detail to pass this check.

FAIR HOUSING (overrides everything else here):
- Never mention churches, demographics, neighborhood composition, safety, or who the home would "suit".
- Schools: only a school district or school rating the listing itself gives, with any rating credited to GreatSchools or Niche. Never describe a school by who attends it, and never use schools to say who the home is for.
- Describe the property and its features. Never describe the people who might live there.
${closingRule}

FORMAT, plain text, no markdown, no asterisks, no numbered lists:
- Headings are their own line, starting with "H2: ".
- Paragraphs are separated by a blank line.

${PLAIN_COPY_RULES}

Return ONLY a JSON object:
{
  "intro": "opening, at least 120 words, no heading",
  "body": "4 to 6 H2 sections, each at least 110 words, 600 to 900 words in all",
  "conclusion": "closing, at least 100 words, no heading"
}`;

  try {
    // One retry on 429, honouring Retry-After. Even run sequentially, this is
    // the third Perplexity call in one request and the account's limit is
    // shared with whatever else is generating at the time.
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      res = await fetch("https://api.perplexity.ai/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "sonar",
          messages: guardMessages([{ role: "user", content: prompt }]),
          temperature: 0.7,
          // Up to 1,200 words of prose across three JSON strings, with the
          // escaped newlines between paragraphs counting too.
          max_tokens: 3200,
        }),
      });
      if (res.status !== 429 || attempt === 1) break;
      const retryAfter = Number(res.headers.get("retry-after")) || 3;
      console.warn(`[listing-video] Blog rate-limited, retrying in ${retryAfter}s`);
      await new Promise((r) => setTimeout(r, Math.min(retryAfter, 8) * 1000));
    }
    if (!res || !res.ok) throw new Error(`status ${res?.status ?? "no response"}`);
    const data = await res.json();
    const text: string = data.choices?.[0]?.message?.content ?? "";
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("no JSON in response");
    const parsed = JSON.parse(jsonMatch[0]) as { intro?: string; body?: string; conclusion?: string };
    const draft = {
      intro: parsed.intro ?? "",
      body: parsed.body ?? "",
      conclusion: parsed.conclusion ?? "",
    };
    return await expandShortArticle(draft, { source: listingFacts, closingRule, label: "listing" });
  } catch (err) {
    console.error("[listing-video] Blog generation failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

async function generateListingScript(
  listing: ListingData,
  agentName?: string,
  /**
   * The same two lengths every other script in the app is written to, rather
   * than a "60–90 second, under 200 words" rule of its own. 200 words is
   * about 1:20 — barely half of the shortest video the app renders, so a
   * listing tour arrived far shorter than the format it was going into.
   */
  length: VideoLength = "standard",
  tier?: string | null,
  /**
   * Unbranded cut — no agent identification anywhere in the spoken script, as
   * most MLS boards require of listing media. The property itself is not the
   * problem: the address, price and features are exactly what the board wants
   * described. Only the agent has to disappear, which here means the closing
   * ask and the name that was stapled to it.
   */
  unbranded = false,
  /** My voice and Video Language (lib/api/writer-rules.ts). */
  rules = "",
  /**
   * What each photo shows, in the agent's order (describeListingPhotos). With
   * these the tour is written photo by photo, in that order, and comes back
   * as segments (2026-12-16, the owner's idea: write the script to match the
   * photos rather than match the photos to the script).
   */
  photoLines: string[] | null = null,
): Promise<{
  title: string;
  script: string;
  hook: string;
  cta: string;
  description: string;
  hashtags: string[];
  keywords: string[];
  segments?: { photos?: number[]; text?: string }[];
}> {
  const featureList = listing.features.slice(0, 6).join(", ");
  const details = [
    listing.beds ? `${listing.beds} bed` : "",
    listing.baths ? `${listing.baths} bath` : "",
    listing.sqft ? `${listing.sqft.toLocaleString()} sqft` : "",
    listing.yearBuilt ? `built ${listing.yearBuilt}` : "",
    listing.garage || "",
    listing.lotSize || "",
  ].filter(Boolean).join(" · ");

  // Both from video-length.ts, so a listing script is measured by the same
  // ruler as every other script and by the clamp that trims it at render.
  const target = targetWords(length, tier);
  const cap = maxWords(length, tier);
  // About one segment per 16 spoken words (about 6 seconds): short enough that
  // the photos change with the words, long enough to see them. More photos
  // than that share segments.
  const segmentsAbout = Math.max(3, Math.round(target / 16));
  const byPhoto = photoLines && photoLines.filter(Boolean).length >= 2;

  const prompt = `${FAIR_HOUSING_GUARDRAIL}
${rules ? `\n${rules}\n` : ""}
---

You are a real estate video script writer. Write an engaging property tour script for this listing, about ${target} words — roughly ${minutesFor(target)} minutes spoken aloud. Never exceed ${cap} words.

LISTING:
Address: ${listing.address}
Price: ${listing.price}
Details: ${details}
Property Type: ${listing.propertyType}
Neighborhood: ${listing.neighborhood || "N/A"}
Description: ${listing.description}
Key Features: ${featureList}

INSTRUCTIONS:
- Open with a compelling hook about the property (NOT "Welcome to...")
- Highlight the top 3–4 features conversationally
- Mention the price and key specs naturally
${unbranded
  ? `- UNBRANDED VIDEO — this is a compliance requirement, not a style preference, and it outranks every other instruction here about how to close. Do not name the agent, a brokerage, a team, a licence number, a phone number, an email address or a website, and do not invite the viewer to make contact or to schedule a showing. Close on the property itself.`
  : `- Do NOT write a closing call to action inside "script". It goes in the separate "cta" field below and is appended to the end of the narration at render time. A script that closes with its own ask makes the avatar say the whole thing twice, which is what used to happen.
- End "script" on the property itself — the last thing it describes, not an invitation.`}
- Aim for ${target} words and never pass ${cap} — this is a voiceover script, not text. Do not pad or repeat to reach the length; if the listing genuinely has less to say, say less.
${length === "long" ? "- This is a long tour: walk the property room by room, and give each space a specific detail from the listing rather than an adjective.\n" : ""}${byPhoto ? `
PHOTOS (the agent's own order; the video shows them in exactly this order while the script is spoken):
${photoLines!.map((l, i) => `Photo ${i + 1}: ${l || "(not described)"}`).join("\n")}

WRITE THE TOUR TO FOLLOW THE PHOTOS:
- The hook is spoken over photo 1. Then walk through the photos in order, talking about what each one shows, using the listing's facts for that space.
- Return the body as "segments": each segment is ONE sentence about what its photos show, and the photo numbers shown while it is spoken. About ${segmentsAbout} segments. Mention things in the same order as the photos inside a segment.
- Photo numbers only go forward: each segment's photos come after the previous segment's. Never go back to an earlier photo.
- Put two or three consecutive photos in one segment when they show the same space, or when there are more photos than segments. Every segment shows at least one photo.
- Leave out a photo only if it is a floor plan, a duplicate angle, or shows nothing worth a sentence.
- Price, beds, baths and square feet go in a segment over an exterior or main room photo.
- Only describe what the listing facts say or the photo line shows. Do not invent features.
` : ""}
- Do NOT mention schools, churches, demographics, neighborhood composition, or anything that could violate Fair Housing laws
- Do not say "Equal Housing Opportunity" or any other Fair Housing statement in the script, the hook or the CTA (the owner's call, 2026-12-16)

PRONUNCIATION RULES (CRITICAL — this is a voiceover, every word will be SPOKEN):
- ALWAYS spell out street-suffix abbreviations as full words: "Ln" → "Lane", "St" → "Street", "Rd" → "Road", "Ave" → "Avenue", "Blvd" → "Boulevard", "Dr" → "Drive", "Ct" → "Court", "Cir" → "Circle", "Pl" → "Place", "Pkwy" → "Parkway", "Hwy" → "Highway", "Ter" → "Terrace", "Trl" → "Trail", "Pt" → "Point", "Sq" → "Square"
- ALWAYS spell out directional abbreviations: "N" → "North", "S" → "South", "E" → "East", "W" → "West", "NE" → "Northeast", "NW" → "Northwest", "SE" → "Southeast", "SW" → "Southwest"
- ALWAYS spell out unit abbreviations: "Apt" → "Apartment", "Ste" → "Suite", "Bldg" → "Building"
- Do NOT include any phone numbers in the script. Do NOT prepend "1" to any number. Phone numbers appear on-screen via overlays — never spoken in the narration.
- If you mention an address, write it the way a human would say it out loud (e.g. "123 Oak Lane" not "123 Oak Ln")
- Name the CITY only — never follow it with the state. Say "in Willow Grove", not "in Willow Grove, Pennsylvania" or "in Willow Grove, PA". Nobody says the state aloud about a home in their own area, and it makes the narration sound like an address label being read out. The state belongs in the title and the hook, not in the body of the script.

${PLAIN_COPY_RULES}

Return ONLY a JSON object:
{
  "title": "short listing video title (max 60 chars)",
  "hook": "the opening sentence/hook only",
${byPhoto
  ? `  "segments": [{"photos": [1], "text": "one or two sentences spoken over these photos"}],`
  : `  "script": "the full voiceover script",`}
  "cta": ${unbranded ? `""` : `"the closing call to action sentence"`},
  "description": "2-sentence social media description",
  "hashtags": ["hashtag1", "hashtag2", ...] (10 tags, no # symbol),
  "keywords": ["keyword1", ...] (6 SEO keywords)
}`;

  const res = await fetch("https://api.perplexity.ai/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "sonar",
      messages: guardMessages([{ role: "user", content: prompt }]),
      temperature: 0.7,
      // Has to hold the script itself plus title, hook, CTA, description,
      // 10 hashtags and 6 keywords. 1000 was sized for a 200-word script; a
      // 1,160-word one needs roughly 1,600 tokens before the rest of the
      // object, and a JSON response cut off mid-string reads as a failure.
      max_tokens: (length === "long" ? 2600 : 1400) + (byPhoto ? 300 : 0),
    }),
  });

  if (!res.ok) throw new Error(`Script generation error: ${res.status}`);
  const data = await res.json();
  const text: string = data.choices?.[0]?.message?.content ?? "";

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("No JSON in script response");
  const parsed = JSON.parse(jsonMatch[0]);
  // The body comes back as segments; the script is them in order. A reply
  // that forgot them and wrote a plain script is still a script.
  if (byPhoto && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
    const texts = (parsed.segments as { text?: unknown }[])
      .map((g) => (typeof g?.text === "string" ? g.text.trim() : ""))
      .filter(Boolean);
    if (texts.length) parsed.script = texts.join(" ");
  }
  if (typeof parsed.script !== "string" || !parsed.script.trim()) throw new Error("No script in response");
  return parsed;
}

/**
 * The spoken "Equal Housing Opportunity." line taken out (2026-12-16, the
 * owner's ask: "remove the equal housing line at the end"). The prompt says
 * not to write it; this is for the times it is written anyway.
 */
function withoutEqualHousing(text: string): string {
  return (text ?? "")
    .replace(/(^|[.!?]\s+)[^.!?]*\bequal (housing )?opportunit(y|ies)\b[^.!?]*[.!?]?/gi, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * The segments as a plan the render can follow: the photos' URLs in order and
 * the words they go under. Null when the reply broke the rules (a photo out of
 * range, or going backwards), and the render matches photos the old way.
 */
function photoPlanFrom(
  segments: { photos?: number[]; text?: string }[] | undefined,
  photoUrls: string[],
): PhotoPlanStep[] | null {
  if (!Array.isArray(segments) || segments.length < 2) return null;
  const plan: PhotoPlanStep[] = [];
  let last = 0;
  for (const g of segments) {
    const text = typeof g?.text === "string" ? withoutEqualHousing(plainCopy(g.text.trim())) : "";
    const nums = (Array.isArray(g?.photos) ? g.photos : []).map(Number).filter((n) => Number.isInteger(n));
    if (!text || nums.length === 0) return null;
    for (const n of nums) {
      if (n < 1 || n > photoUrls.length || n < last) return null;
      last = n;
    }
    plan.push({ urls: Array.from(new Set(nums.map((n) => photoUrls[n - 1]))), text });
  }
  return plan;
}

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { listing, videoLength, renderMode, scriptOnly, unbranded } = await req.json() as {
    listing: ListingData;
    videoLength?: VideoLength;
    renderMode?: "voice_only" | "avatar_voice";
    /**
     * Write the script with no agent identification and no closing ask, for
     * the unbranded cut most MLS boards require of listing media.
     */
    unbranded?: boolean;
    /**
     * Write the script and stop — no project row, no SEO pass.
     *
     * For "read it myself on camera", where the teleprompter needs the words
     * and nothing else. Creating a draft project for a video that is about to
     * be recorded rather than rendered would leave an orphan in My Content that
     * nobody asked for. Mirrors regenerateOnly in generate-location-script.
     */
    scriptOnly?: boolean;
  };
  if (!listing?.address) {
    return NextResponse.json({ error: "Listing data is required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select(`full_name, company_name, phone, company_phone, website, location_city, location_state, subscription_tier, role, first_video_generated_at, ${ALLOWANCE_SELECT}`)
    .eq("id", user.id)
    .single();

  if (!profile) {
    return NextResponse.json({ error: "Profile not found." }, { status: 400 });
  }

  // A long script is open to everyone since long AI videos were retired
  // (2026-11-13): it is read on camera, which spends nothing. An avatar
  // render of it is trimmed to the standard length.
  const isUnbranded = unbranded === true;
  const isAdmin = hasAdminPerks((profile as { role?: string | null }).role);
  const length: VideoLength = videoLength === "long" ? "long" : "standard";
  const tier = (profile as { subscription_tier?: string | null }).subscription_tier ?? null;

  // My voice and Video Language (2026-12-04). No community on a listing: a
  // tour describes one property, and that is where steering would creep in.
  const writer = await writerContextFor(admin, user.id);
  const listingRules = writerRules(writer, { community: "" });
  const listingCopyRules = writerRules(writer, { community: "", voice: false });

  // What each photo shows, in the agent's order, so the tour is written to
  // follow them (2026-12-16). Capped: a slow look never costs the script.
  const listingPhotos = (Array.isArray(listing.photoUrls) ? listing.photoUrls : []).filter((u) => typeof u === "string").slice(0, 20);
  const photoLines = listingPhotos.length >= 2
    ? await Promise.race([
        describeListingPhotos(listingPhotos).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), 40_000)),
      ])
    : null;

  // Generate script
  let scriptData: Awaited<ReturnType<typeof generateListingScript>>;
  try {
    const agentName = (profile as { full_name?: string | null }).full_name || undefined;
    scriptData = await generateListingScript(listing, agentName, length, tier, isUnbranded, listingRules, photoLines);
  } catch (err) {
    console.error("Listing script error:", err);
    return NextResponse.json({ error: "Failed to generate script. Please try again." }, { status: 500 });
  }

  // The prompt states the cap, but a model overshooting it is not
  // hypothetical — the same clamp runs after every other script in the app for
  // that reason. Doing it here means the word count the editor shows is the
  // word count that gets spoken, rather than one the render silently trims.
  // Emptied here rather than trusted to the prompt: the CTA is joined onto the
  // spoken script downstream, so a model that writes one anyway would put an
  // invitation to call the agent into the very video that may not carry one.
  const ctaClamped = isUnbranded ? "" : clampScript(scriptData.cta ?? "", 200);
  const ctaWords = ctaClamped.trim().split(/\s+/).filter(Boolean).length;
  scriptData.cta = ctaClamped;
  scriptData.script = clampScript(
    // The script's own closing ask removed when it repeats the CTA. The prompt
    // now tells it not to write one, but a model told not to do a thing does it
    // anyway often enough that the render would still stutter.
    // And nothing said twice, the hook included (2026-11-18).
    dropDuplicateCta(ctaClamped, scriptWithoutRepeats(scriptData.script ?? "", scriptData.hook)),
    Math.max(50, maxWords(length, tier) - ctaWords),
  );

  // House style, enforced on the way out rather than only asked for in the
  // prompt. Emoji and dashes come back about one time in five however plainly
  // the instruction is written, and the one in five is the one that ships.
  scriptData.title = plainCopy(scriptData.title ?? "");
  scriptData.hook = plainCopy(scriptData.hook ?? "");
  scriptData.script = withoutEqualHousing(plainCopy(scriptData.script));
  scriptData.cta = withoutEqualHousing(plainCopy(scriptData.cta));
  scriptData.hook = withoutEqualHousing(scriptData.hook);
  scriptData.description = plainCopy(scriptData.description ?? "");
  scriptData.hashtags = plainCopyAll(scriptData.hashtags);

  // Which photos go under which words, for the render (store-video).
  const photoPlan = photoLines ? photoPlanFrom(scriptData.segments, listingPhotos) : null;
  console.log(`[listing-video] photos ${listingPhotos.length}, described ${photoLines ? "yes" : "no"}, plan ${photoPlan ? `${photoPlan.length} segment(s)` : "none"}`);

  const aiScript = {
    title: scriptData.title,
    hook: scriptData.hook,
    hooks: [scriptData.hook],
    script: scriptData.script,
    cta: scriptData.cta,
    description: scriptData.description,
    hashtags: scriptData.hashtags,
    keywords: scriptData.keywords,
    blog_intro: "",
    blog_body: "",
    blog_conclusion: "",
    video_type: "listing_video",
    location: listing.address,
    // Without these the editor opened every listing on the default format.
    // A long script landing on Shorts is clamped straight back to the short
    // cap — the render quietly undoing the length that was just asked for.
    video_length: length,
    video_platform: length === "long" ? "youtube" : "reel",
    // Read back by the editor, which otherwise opens on its avatar default —
    // so a tour asked for as voice-only arrived with a face on screen anyway.
    render_mode: renderMode === "voice_only" ? "voice_only" : "avatar_voice",
    ...(photoPlan && { photo_plan: photoPlan }),
  };

  // Everything below this point exists to make a renderable project. A camera
  // recording needs none of it — the teleprompter wants the words, and the
  // recorder writes its own video row when the take is saved.
  if (scriptOnly) {
    return NextResponse.json({
      aiScript,
      script: [scriptData.hook, scriptData.script, scriptData.cta]
        .map((s) => (s ?? "").trim())
        .filter(Boolean)
        .join("\n\n"),
    });
  }

  // Generate SEO/GEO/AEO-optimized YouTube metadata — non-blocking
  const prof = profile as {
    full_name?: string | null;
    company_name?: string | null;
    phone?: string | null;
    company_phone?: string | null;
    website?: string | null;
    location_city?: string | null;
    location_state?: string | null;
  };
  // The property's own city, not the agent's market. Profile is a last resort
  // for addresses with no parseable city — it is where the agent works, which
  // for any listing outside their home town is simply the wrong place.
  const parsedLocation = parseCityState(listing.address);
  const listingCity = parsedLocation.city || prof.location_city || undefined;
  const listingState = parsedLocation.state || prof.location_state || undefined;
  // Sequential, not Promise.all.
  //
  // Running the two together is what killed the blog on its first day live:
  // both hit Perplexity in the same instant and the second came back 429. The
  // runtime log said exactly that, "[listing-video] Blog generation failed:
  // status 429", on the render that arrived with no blog card.
  //
  // Neither can reject, so a failure of one never costs the other or the
  // script: the metadata call catches, and the blog returns null.
  const ytMeta = await generateYoutubeMetadata({
    title: scriptData.title,
    script: scriptData.script,
    city: listingCity,
    state: listingState,
    agentName: prof.full_name || undefined,
    brokerage: prof.company_name || undefined,
    keywords: scriptData.keywords,
    website: prof.website || undefined,
    phone: prof.phone || prof.company_phone || undefined,
    rules: listingCopyRules,
  }).catch((err) => {
    console.error("[listing-video] YouTube metadata failed:", err);
    return null;
  });

  /**
   * The article, unless the free window has closed.
   *
   * Skipped rather than refused, and skipped before the call rather than
   * after — this is a separate Perplexity request, so a locked account should
   * not pay for prose nobody is going to be given. The listing video itself
   * carries on exactly as before.
   */
  const blogAllowed = isAdmin || !freeTrialLocked(
    (profile as { first_video_generated_at?: string | null }).first_video_generated_at,
    tier,
  );
  const blog = blogAllowed
    ? await generateListingBlog(
        listing, listingCity, listingState, prof.full_name || undefined, isUnbranded, listingCopyRules,
      )
    : null;

  // See generate-script: the thumbnail URL is derived from the project id at
  // read time now, not frozen into seo_data with the hook in its query string.
  // Attached after the fact because aiScript is built before this point — the
  // scriptOnly path returns from up there and wants no blog at all.
  if (blog) {
    aiScript.blog_intro = plainCopy(blog.intro);
    aiScript.blog_body = plainCopy(blog.body);
    aiScript.blog_conclusion = plainCopy(blog.conclusion);
  }

  const seoData = {
    meta_title: scriptData.title,
    meta_description: scriptData.description,
    keywords: scriptData.keywords,
    // Same pass over the SEO copy — this is the description with the pin and
    // waving-hand emoji in it, which is what the reader actually sees.
    hashtags: plainCopyAll(ytMeta?.hashtags?.length ? ytMeta.hashtags : scriptData.hashtags),
    youtube_title: plainCopy(ytMeta?.youtube_title || scriptData.title),
    youtube_description: plainCopy(ytMeta?.youtube_description || scriptData.description),
  };

  // Create project
  const { data: project, error: projectError } = await admin
    .from("projects")
    .insert({
      user_id: user.id,
      title: scriptData.title,
      project_type: "listing_video",
      status: "draft",
      ai_script: aiScript,
      seo_data: seoData,
      listing_data: listing,
      // Same parse as the metadata above, so the project row and the video's
      // title can never disagree about where the property is.
      location_city: parsedLocation.city ?? "",
      location_state: parsedLocation.state ?? "",
    })
    .select()
    .single();

  if (projectError) {
    console.error("Project insert error:", projectError);
    return NextResponse.json({ error: "Failed to save project" }, { status: 500 });
  }

  await ensureSparkFor(admin, user.id, (project as { id: string }).id);

  await admin.from("api_usage_log").insert({
    user_id: user.id,
    api_provider: "perplexity",
    endpoint: "listing-video",
    credits_used: 0,
    response_status: 200,
  });

  return NextResponse.json({ project });
}
