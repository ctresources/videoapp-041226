import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureSparkFor } from "@/lib/utils/ensure-spark";
import { freeTrialGateResponse } from "@/lib/utils/free-trial";
import { topTerms } from "@/lib/utils/script-keywords";
import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { learnMyVoice } from "@/lib/api/my-voice";
import { withoutCameraNotes } from "@/lib/utils/camera-notes";
import { splitLeadingHeadings, titleFromHeading } from "@/lib/utils/script-assembly";
import { resolveSourceLink } from "@/lib/api/source-link";
import { withSourceLinkDescription } from "@/lib/utils/source-link";
import { cleanPostPlatforms } from "@/lib/studio/ideas";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // A step toward a video, so it never spends the free tries (free-trial.ts).
  const gate = await freeTrialGateResponse(user.id, { preVideo: "toward-video" });
  if (gate) return gate;

  const body = await req.json() as {
    title?: string;
    script: string;
    hook?: string;
    city?: string;
    state?: string;
    length?: string;
    audience?: string;
    tone?: string;
    purpose?: string;
    /** Their own words, not a script AI wrote for them: My voice learns from it. */
    ownWords?: boolean;
    /** The link the script came from (2026-12-07): goes at the top of the description. */
    sourceUrl?: string;
    /** Spark Studio's Where step (2026-12-12): what Publish pre-ticks. */
    postPlatforms?: string[];
    /**
     * Make one like this (2026-11-16): the settings read from the video the
     * agent loves, so setup opens on them. Each can still be changed there.
     */
    like?: {
      platform?: string;
      onScreen?: string;
      music?: string;
      captions?: boolean;
    };
  };

  // Camera notes ("**[Open: smile, look at camera]**") off first (2026-11-28):
  // they became the opening line, the YouTube title and the card's text.
  // Heading lines off the top (2026-12-11): a document's "Holiday Lights in
  // Montgomery County" / "VIDEO SCRIPT | ABBY VELLUCCI" were spoken as the
  // opening line. The first heading becomes the title instead.
  const { headings, body: spokenText } = splitLeadingHeadings(withoutCameraNotes(body.script ?? ""));
  const script = spokenText;
  const headingTitle = headings.map(titleFromHeading).find(Boolean) ?? "";
  if (body.hook) body.hook = withoutCameraNotes(body.hook);
  if (body.title) body.title = withoutCameraNotes(body.title);
  const { city = "", state = "" } = body;
  const like = body.like && typeof body.like === "object" ? body.like : null;
  const likeFields = like ? {
    ...(like.platform === "reel" || like.platform === "youtube" ? { video_platform: like.platform } : {}),
    ...(like.onScreen === "voice" ? { render_mode: "voice_only" }
      : like.onScreen === "full" || like.onScreen === "circle" ? { render_mode: "avatar_voice", avatar_style: like.onScreen }
        : {}),
    ...(typeof like.music === "string" && /^[a-z]{2,20}$/.test(like.music) ? { draft_music_id: like.music } : {}),
    ...(typeof like.captions === "boolean" ? { draft_captions: like.captions } : {}),
    from_like_video: true,
  } : {};

  // Untitled projects are named for their market, not "My Script". The old
  // fallback put the same string on every untitled video, so a library of them
  // was unscannable — and it leaked into the Publish window as the video's
  // name. Each part is stripped of stray punctuation first: a city typed as
  // "Blue Bell," previously produced "Blue Bell,, PA".
  const cleanPart = (s: string) => s.trim().replace(/[,\s]+$/, "");
  const market = [cleanPart(city), cleanPart(state)].filter(Boolean).join(", ");
  // The opening line, when there's no title (2026-10-24): the title box came
  // off the screen, which already promised the opening line becomes the title.
  if (!script?.trim()) {
    return NextResponse.json({ error: "script is required" }, { status: 400 });
  }

  // Use provided hook, or fall back to first sentence of script. Of its first
  // line only (2026-12-11): a line with no full stop ran on into the next.
  const firstLine = script.trim().split(/\n/)[0].trim();
  const firstSentence = firstLine.split(/(?<=[.!?])\s+/)[0] || script.trim().slice(0, 120);
  const hookText = body.hook?.trim() || firstSentence;

  // A heading pasted with the script is the title (2026-12-11). With no
  // opening line typed, the script's first sentence names it, as the paste
  // screen promises; "Untitled Video" was showing in the lists instead.
  const title = body.title?.trim() || headingTitle || hookText.slice(0, 120) || market || "Untitled Video";

  const admin = createAdminClient();
  // Spoken as written, so the script is left alone; only the description gets the link.
  const link = await resolveSourceLink(admin, user.id, body.sourceUrl);

  /**
   * What this script is about, for the b-roll to follow.
   *
   * Stock footage is searched on the market plus these, and the render prompt
   * lists them as its emphasis. A pasted script used to save an empty array,
   * so both fell back to the town alone: every pasted video got the same few
   * generic neighbourhood clips on a loop, however specific the script was.
   *
   * Counted rather than modelled. This runs on every paste and the answer only
   * has to be good enough to search stock footage with, which does not justify
   * a model call or the wait that comes with it.
   */
  const keywords = topTerms(script);

  const postPlatforms = cleanPostPlatforms(body.postPlatforms);
  const aiScript = {
    ...(postPlatforms?.length && { post_platforms: postPlatforms }),
    title,
    hook: hookText,
    hooks: [hookText],
    script: script.trim(),
    cta: "",
    description: "",
    hashtags: [],
    keywords,
    blog_intro: "",
    blog_body: "",
    blog_conclusion: "",
    video_type: "custom",
    location: city && state ? `${city}, ${state}` : "",
    custom_topic: title,
    /**
     * The length picked on the paste screen.
     *
     * The editor presets its format from exactly this key, and nothing was
     * writing it — so every pasted script arrived on the setup step as a
     * standard video regardless of how long it was. An 8-minute script then
     * sat on a 400-word format, to be trimmed at render with the choice the
     * user had already made nowhere in sight.
     */
    video_length: body.length === "rendered_long" ? "long" : "standard",
    /**
     * This script is spoken as written, and the project has to remember that.
     *
     * The renderer chose its engine from `engine: "direct"`, which the editor
     * read out of the URL — so it survived exactly one visit. Save a draft,
     * reopen it from Drafts or My Content (neither links with a query), and
     * the same script rendered on the summarising agent instead: a
     * 2,900-character story came back as an eight-second teaser, with
     * nothing on screen saying the promise had been dropped.
     */
    verbatim: true,
    // The brief from the paste screen. The script is spoken as written either
    // way; these are for what is written ABOUT it afterwards: the blog, the
    // titles and descriptions, the Spark Tools. Same keys and the same nulls
    // as generate-location-script, so every reader finds them in one place.
    audience: body.audience?.trim() || null,
    tone: body.tone?.trim() || null,
    purpose: body.purpose?.trim() || null,
    ...likeFields,
    ...(link && { source_url: link.url, source_own: link.own }),
  };

  const { data: project, error: projectError } = await admin
    .from("projects")
    .insert({
      user_id: user.id,
      title,
      project_type: "location_script",
      status: "draft",
      location_city: city || null,
      location_state: state || null,
      ai_script: aiScript,
      seo_data: {
        meta_title: title,
        meta_description: firstSentence,
        youtube_title: title,
        youtube_description: withSourceLinkDescription(firstSentence, link),
        instagram_caption: "",
        hashtags: [],
        keywords,
        thumbnail_url: "",
        slug: title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60),
      },
    })
    .select()
    .single();

  if (projectError) {
    console.error("paste-script project insert error:", projectError);
    return NextResponse.json({ error: "Failed to save project" }, { status: 500 });
  }

  await ensureSparkFor(admin, user.id, (project as { id: string }).id);

  // My voice (2026-11-18): a script they wrote or brought in themselves is
  // the clearest sample of how they talk. After the reply has gone.
  if (body.ownWords === true) waitUntil(learnMyVoice(admin, user.id, "pasted", { text: script }));

  return NextResponse.json({ project });
}
