import { hasAdminPerks } from "@/lib/utils/roles";
import { hasPerk } from "@/lib/utils/plan-features";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { FREE_IMAGES_BEFORE_VIDEO, freeTrialGateResponse } from "@/lib/utils/free-trial";
import { NextRequest, NextResponse } from "next/server";
import {
  IMAGE_SHAPES, IMAGE_TEMPLATES, makeBackground, renderImage,
  type ImageShape, type ImageTemplate, type ImageText,
} from "@/lib/utils/image-render";
import { IMAGE_MONTHLY_LIMIT, aiImagesUsedThisMonth } from "@/lib/utils/image-allowance";
import { photoBriefFor } from "@/lib/api/photo-brief";
import { articleHeadline } from "@/lib/utils/article-headline";
import { marketStatsFrom } from "@/lib/api/market-stats";
import { logActivity } from "@/lib/staff/staff";

// Two AI backgrounds in parallel, each up to a minute, then two renders.
export const maxDuration = 180;

interface Body {
  action?: "generate" | "rerender" | "attach" | "stats";
  template?: string;
  shape?: string;
  scene?: string;
  city?: string;
  state?: string;
  kicker?: string;
  headline?: string;
  subline?: string;
  accent?: string;
  /** The headline's font, size multiplier and colour (2026-10-25). */
  font?: string;
  textSize?: number;
  textColor?: string;
  showLogo?: boolean;
  showHeadshot?: boolean;
  projectId?: string;
  /** The agent's own photo as the background. Free, and never counted. */
  photoUrl?: string;
  /** "whole" pads the photo instead of cropping it — see makeBackground. */
  fit?: "fill" | "whole";
  /** rerender: the background to draw over again. */
  backgroundUrl?: string;
  /** rerender: make a fresh AI background instead (counted). */
  newBackground?: boolean;
  /** attach */
  imageUrl?: string;
  target?: "blog_header" | "share_kit";
  /** market_report: the four figures, as they appear in the boxes on screen. */
  stats?: { label?: string; value?: string }[];
  /** market_report: optional attribution under the figures. */
  source?: string;
}

interface ProjectRow {
  id: string;
  user_id: string;
  ai_script: Record<string, unknown> | null;
  seo_data: Record<string, unknown> | null;
  title: string | null;
}

const isHttp = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//.test(u);

/**
 * GET /api/tools/image?before=<iso>
 *
 * My images (2026-11-30, the owner's approved mockup): this account's images,
 * newest first, twelve at a time. `before` is the oldest one already shown.
 */
const PAGE = 12;
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const before = req.nextUrl.searchParams.get("before");
  let q = createAdminClient()
    .from("generated_images")
    .select("id, image_url, background_url, ai_background, created_at")
    .eq("user_id", user.id)
    .is("hidden_at", null)
    .order("created_at", { ascending: false })
    .limit(PAGE + 1);
  if (before && !Number.isNaN(Date.parse(before))) q = q.lt("created_at", before);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: "Couldn't load your images." }, { status: 500 });

  const rows = (data ?? []) as { id: string; image_url: string; background_url: string | null; ai_background: boolean | null; created_at: string }[];
  return NextResponse.json({
    images: rows.slice(0, PAGE).map((r) => ({
      id: r.id, url: r.image_url, backgroundUrl: r.background_url ?? "", ai: !!r.ai_background, createdAt: r.created_at,
    })),
    more: rows.length > PAGE,
  });
}

/**
 * DELETE /api/tools/image  { id }
 *
 * My images → Delete: hides it from the list (migration 122). The row stays,
 * so it still counts against the AI image allowance, and the file stays, so an
 * article header or a post that uses it keeps working.
 */
export async function DELETE(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Which image?" }, { status: 400 });
  const { error } = await createAdminClient()
    .from("generated_images")
    .update({ hidden_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return NextResponse.json({ error: "Couldn't delete it. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

/**
 * POST /api/tools/image
 *
 * generate: one image, over an AI background or the agent's own photo.
 * rerender: the same background with the current text, or one new background.
 * attach:   save an image as a project's blog header or into its Share Kit.
 */
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Spark Tools use, for Admin → Staff activity (2026-10-30).
  await logActivity(user.id, "tool:image");

  const gate = await freeTrialGateResponse(user.id, { preVideo: "allow" });
  if (gate) return gate;

  const body = (await req.json()) as Body;
  const admin = createAdminClient();

  const { data: profileRow } = await admin
    .from("profiles")
    .select("role, subscription_tier, first_video_generated_at, plan_perks")
    .eq("id", user.id)
    .single();
  const profile = profileRow as { role?: string; subscription_tier?: string | null; first_video_generated_at?: string | null; plan_perks?: string[] | null } | null;
  // A paid plan has the monthly hundred whatever the free-video mark says
  // (2026-11-06): the mark is only set on free accounts, so Daniel Okiro,
  // paid with three videos, was held to the two before a free video.
  const paid = !!profile?.subscription_tier && profile.subscription_tier !== "free";
  // Admins, and the 'images_unlimited' perk (2026-12-10), have no monthly cap.
  const unlimited = hasAdminPerks(profile?.role) || hasPerk(profile?.plan_perks, "images_unlimited");
  /**
   * Two before the free video, a hundred after it.
   *
   * The gate above lets an account this new through — this is the ceiling it
   * is let through to. Counted the same way as the monthly hundred, from rows
   * in generated_images, so there is one definition of "an AI image used".
   */
  const imageLimit = profile?.first_video_generated_at || paid
    ? IMAGE_MONTHLY_LIMIT
    : FREE_IMAGES_BEFORE_VIDEO;

  let project: ProjectRow | null = null;
  if (body.projectId) {
    const { data } = await admin
      .from("projects")
      .select("id, user_id, ai_script, seo_data, title")
      .eq("id", body.projectId)
      .single();
    project = data as ProjectRow | null;
    if (!project || project.user_id !== user.id) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
  }

  // ── attach ────────────────────────────────────────────────────────────────
  if (body.action === "attach") {
    if (!project) return NextResponse.json({ error: "Pick a project first." }, { status: 400 });
    // Only images this account made. The URL ends up inside HTML the agent
    // pastes into their own site, so it must not be anything a request can name.
    if (!isHttp(body.imageUrl) || !body.imageUrl.includes(`/assets/images/${user.id}/img_`)) {
      return NextResponse.json({ error: "That image can't be saved here." }, { status: 400 });
    }
    if (body.target === "blog_header") {
      await admin
        .from("projects")
        .update({ ai_script: { ...(project.ai_script || {}), blog_header_url: body.imageUrl } })
        .eq("id", project.id)
        .eq("user_id", user.id);
    } else {
      const existing = Array.isArray(project.seo_data?.share_images)
        ? (project.seo_data!.share_images as unknown[]).filter((u): u is string => typeof u === "string")
        : [];
      const share_images = [body.imageUrl, ...existing.filter((u) => u !== body.imageUrl)].slice(0, 12);
      await admin
        .from("projects")
        .update({ seo_data: { ...(project.seo_data || {}), share_images } })
        .eq("id", project.id)
        .eq("user_id", user.id);
    }
    await admin
      .from("generated_images")
      .update({ project_id: project.id })
      .eq("user_id", user.id)
      .eq("image_url", body.imageUrl);
    return NextResponse.json({ ok: true });
  }

  // ── stats ─────────────────────────────────────────────────────────────────
  //
  // Reads the project's article and hands back the figures it states, for the
  // boxes on screen. Deliberately its own action rather than part of generate:
  // they are offered for checking BEFORE an image exists, and nothing is drawn
  // from them until the agent presses the button.
  if (body.action === "stats") {
    if (!project) return NextResponse.json({ error: "Pick a project first." }, { status: 400 });
    const ai = (project.ai_script ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const result = await marketStatsFrom({
      headline: str(ai.blog_headline) || str(ai.title) || "",
      body: [str(ai.blog_intro), str(ai.blog_body), str(ai.blog_conclusion), str(ai.script)]
        .filter(Boolean)
        .join(" "),
      city: body.city,
      state: body.state,
    });
    return NextResponse.json(result);
  }

  // ── generate / rerender ───────────────────────────────────────────────────
  const template: ImageTemplate = (IMAGE_TEMPLATES as readonly string[]).includes(body.template ?? "")
    ? (body.template as ImageTemplate)
    : "blank";
  const shape: ImageShape = body.shape && body.shape in IMAGE_SHAPES ? (body.shape as ImageShape) : "post_4x5";
  const text: ImageText = {
    kicker: (body.kicker || "").slice(0, 30),
    headline: (body.headline || "").slice(0, 120),
    subline: (body.subline || "").slice(0, 160),
    accent: body.accent,
    font: body.font === "anton" || body.font === "montserrat" ? body.font : "archivo",
    textSize: typeof body.textSize === "number" && Number.isFinite(body.textSize)
      ? Math.min(1.3, Math.max(0.7, body.textSize))
      : 1,
    textColor: body.textColor,
    showLogo: body.showLogo !== false,
    showHeadshot: !!body.showHeadshot,
    // Whatever is in the boxes, trimmed to what a card can hold. Nothing here
    // is filled in on the server: a figure nobody typed is a figure nobody
    // checked, and these go out as market claims.
    stats: (body.stats ?? [])
      .map((s) => ({ label: String(s?.label ?? "").slice(0, 28).trim(), value: String(s?.value ?? "").slice(0, 14).trim() }))
      .filter((s) => s.label && s.value)
      .slice(0, 4),
    source: (body.source || "").slice(0, 80).trim(),
  };
  /**
   * What the picture is of.
   *
   * Typed always wins. When nothing is typed and this is an article header,
   * the article decides: the generator only ever knew the template, so every
   * blog header came out a house whatever the piece was about. The brief is a
   * text call, not an image one — it costs a fraction of a cent and is skipped
   * for every other template.
   */
  let scene = (body.scene || "").slice(0, 300);
  let suggestedScene: string | null = null;
  if (!scene.trim() && template === "blog_header" && project) {
    const ai = (project.ai_script ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    // An article saved without a headline still has words (2026-11-06, the
    // owner's articles): its titles, else its first sentence.
    const titled = articleHeadline(ai as { blog_headline?: string; title?: string }, project.seo_data as { youtube_title?: string; meta_title?: string } | null, project.title);
    const firstLine = [str(ai.blog_intro), str(ai.blog_body)].join(" ").replace(/^H[23]:\s*/gm, "").replace(/\s+/g, " ").trim()
      .split(/(?<=[.?!])\s/)[0]?.slice(0, 160) ?? "";
    const headline = str(ai.blog_headline) || str(ai.title) || (body.headline || "")
      || (titled !== "Untitled post" ? titled : "") || firstLine;
    const brief = headline
      ? await photoBriefFor({
          headline,
          body: [str(ai.blog_intro), str(ai.blog_body)].filter(Boolean).join(" "),
          city: body.city,
          state: body.state,
        })
      : null;
    // The headline itself beats the template's fallback even when the brief
    // fails: it is at least what the article is about.
    suggestedScene = brief || headline || null;
    if (suggestedScene) scene = suggestedScene.slice(0, 300);
  }
  const common = {
    userId: user.id, template, shape, scene, city: body.city, state: body.state,
    // Only ever consulted for a photo the agent supplied. An AI background is
    // generated at the frame's own shape, so there is nothing to pad.
    fit: body.fit === "whole" ? ("whole" as const) : ("fill" as const),
  };

  async function limitResponse(needed: number) {
    if (unlimited) return null;
    const used = await aiImagesUsedThisMonth(admin, user!.id);
    if (used + needed > imageLimit) {
      const beforeVideo = imageLimit === FREE_IMAGES_BEFORE_VIDEO;
      return NextResponse.json(
        {
          // Two different facts, and the second is not a smaller version of
          // the first: one is "come back on the 1st", the other is "the thing
          // that lifts this is free and takes a minute".
          error: beforeVideo
            ? `You've used your ${FREE_IMAGES_BEFORE_VIDEO} free AI images. Make your free video — it costs nothing and unlocks ${IMAGE_MONTHLY_LIMIT} a month for 30 days.`
            : `You've used ${used} of your ${IMAGE_MONTHLY_LIMIT} AI images this month. They reset on the 1st. Images over your own photos are still free.`,
          used,
          limit: imageLimit,
        },
        { status: 402 },
      );
    }
    return null;
  }

  async function record(url: string, bg: { url: string; ai: boolean }) {
    const { data } = await admin
      .from("generated_images")
      .insert({
        user_id: user!.id,
        project_id: project?.id ?? null,
        template,
        shape,
        image_url: url,
        background_url: bg.url,
        ai_background: bg.ai,
      })
      .select("id")
      .single();
    return { id: (data as { id: string } | null)?.id ?? url, url, backgroundUrl: bg.url };
  }

  const usedNow = async () => (unlimited ? null : await aiImagesUsedThisMonth(admin, user.id));

  try {
    if (body.action === "rerender") {
      let bg: { url: string; ai: boolean };
      if (body.newBackground) {
        const refused = await limitResponse(1);
        if (refused) return refused;
        bg = await makeBackground({ ...common, variant: 1 + Math.floor(Math.random() * 3) });
      } else {
        if (!isHttp(body.backgroundUrl)) {
          return NextResponse.json({ error: "Make the image first, then edit its text." }, { status: 400 });
        }
        // An existing background: redrawing text over it costs nothing.
        bg = { url: body.backgroundUrl, ai: false };
      }
      const url = await renderImage({ userId: user.id, shape, backgroundUrl: bg.url, text });
      const image = await record(url, bg);
      return NextResponse.json({ image, used: await usedNow(), limit: imageLimit, aiBackground: bg.ai });
    }

    const photoUrl = isHttp(body.photoUrl) ? body.photoUrl : undefined;
    if (!photoUrl && !scene.trim() && !text.headline && !text.kicker && !text.subline) {
      return NextResponse.json({ error: "Describe the image or type a headline first." }, { status: 400 });
    }

    /**
     * One image, not two.
     *
     * Two takes to choose between sounds generous and is not: each one is a
     * separate AI image, so every press cost two of the monthly hundred and
     * twice the money — including the half of them nobody looked at twice.
     * New background makes another for the price of one, which is the same
     * choice paid for only when it is wanted.
     */
    const variants = [0];
    if (!photoUrl) {
      const refused = await limitResponse(variants.length);
      if (refused) return refused;
    }

    const backgrounds = await Promise.all(
      variants.map((variant) => makeBackground({ ...common, variant, photoUrl })),
    );
    const images = await Promise.all(
      backgrounds.map(async (bg) => record(await renderImage({ userId: user.id, shape, backgroundUrl: bg.url, text }), bg)),
    );

    return NextResponse.json({
      images,
      used: await usedNow(),
      limit: imageLimit,
      aiBackground: backgrounds.some((b) => b.ai),
      // Handed back so the Describe box can show what was asked for. A brief
      // the agent cannot see is one they cannot correct, and the next press of
      // New background would quietly ask for something else.
      scene: suggestedScene,
    });
  } catch (err) {
    console.error("[tools/image] failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "The image could not be made. Try again." },
      { status: 500 },
    );
  }
}
