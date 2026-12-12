import { createAdminClient } from "@/lib/supabase/admin";
import { getProfile, profileUsername, uploadPostConfigured } from "@/lib/api/upload-post";
import { partnerAccountId, type PartnerPlatform } from "@/lib/utils/social-platforms";
import type { HaloSetup } from "@/lib/halo";
import { withSourceLinkDescription } from "@/lib/utils/source-link";
import { EXTRA_CHANNEL_PREFIX, extraChannels } from "@/lib/social/youtube-channels";
import type { PostRequestTarget } from "@/lib/social/publish";
import { FACEBOOK_ACCOUNT_ID, facebookPageAccountId, savedFacebookPages } from "@/lib/social/facebook-pages";

/**
 * Posting approved Halo videos (2026-10-24).
 *
 * Approve starts the render. The video is only finished once the webhook has
 * stored it with its captions, music and b-roll (render_status "completed");
 * until then there is nothing to post. The halo-post job looks every few
 * minutes, and hands each finished one to the agent's chosen accounts through
 * the same post route the Publish window uses, scheduled for its day. Every
 * caption links back to the Halo post; a promo video's carries #ad.
 */

type Admin = ReturnType<typeof createAdminClient>;

interface DraftRow {
  id: string;
  user_id: string;
  project_id: string | null;
  slot_at: string;
  source: string;
  source_url: string | null;
  setup: HaloSetup;
  approved_at: string;
  /** Set when Approve used a video already made from the draft. */
  video_id: string | null;
}

function baseUrl(): string {
  return (process.env.AUTOPILOT_BASE_URL || "https://www.sparkreels.ai").replace(/\/$/, "");
}

/** The accounts this agent actually has connected, of the ones asked for. */
async function connectedOf(admin: Admin, userId: string, wanted: string[]): Promise<string[]> {
  const out: string[] = [];
  const { data } = await admin
    .from("profiles")
    .select("youtube_channel_id, youtube_refresh_token, social_profile_created_at")
    .eq("id", userId)
    .single();
  const p = data as { youtube_channel_id: string | null; youtube_refresh_token: string | null; social_profile_created_at: string | null } | null;
  if (wanted.includes("youtube") && p?.youtube_channel_id && p.youtube_refresh_token) out.push("youtube");
  const others = wanted.filter((w) => w !== "youtube");
  if (others.length && uploadPostConfigured() && p?.social_profile_created_at) {
    try {
      const accounts = (await getProfile(profileUsername(userId)))?.social_accounts ?? {};
      for (const w of others) if (accounts[w] && typeof accounts[w] === "object") out.push(w);
    } catch (err) {
      console.error("[halo-post] reading connected accounts:", err instanceof Error ? err.message : err);
    }
  }
  return out;
}

/** The words that go with the video, everywhere. The agent's edits win. */
function wordsFor(d: DraftRow, ai: Record<string, unknown>, seo: Record<string, unknown>, title: string) {
  const auto = autoWords(d, ai, seo, title);
  const w = d.setup.words ?? {};
  return {
    caption: w.caption || auto.caption,
    description: w.description || auto.description,
    title: (w.title || auto.title).slice(0, 100),
  };
}

function autoWords(d: DraftRow, ai: Record<string, unknown>, seo: Record<string, unknown>, title: string) {
  const link = d.source_url ?? "";
  const hook = String(ai.hook || ai.title || title);
  // Holiday reels (2026-12-02): the greeting itself, as Celebrations writes it
  // (lib/templates/celebrations.ts celebrationPost). Never a sales post.
  if (d.source === "holiday") {
    const caption = String(seo.instagram_caption || seo.facebook_post || hook);
    return { caption, description: String(seo.youtube_description || caption), title: String(seo.youtube_title || title) };
  }
  if (d.source === "halo_promo") {
    const code = d.setup.promo?.code;
    const phone = d.setup.promo?.phone;
    const how = code
      ? `Start free: text ${code}${d.setup.promo?.angle === "pro" ? " PRO" : ""} to ${phone ?? "Halo"}.`
      : "";
    const disclosure = "#ad · I earn a referral fee if you join with my code.";
    const caption = [hook, how, link, disclosure].filter(Boolean).join("\n\n");
    return { caption, description: caption, title };
  }
  const caption = [hook, link && `Full post: ${link}`].filter(Boolean).join("\n\n");
  // The link first, "Read the full article: ..." (2026-12-07), once: new drafts
  // already start with it, older ones get it here.
  const description = withSourceLinkDescription(
    String(seo.youtube_description || ai.description || hook),
    link ? { url: link, own: true } : null,
  );
  return { caption, description, title: String(seo.youtube_title || ai.title || title).slice(0, 100) };
}

/**
 * Looks at every approved Halo video not yet handed off: posts the finished
 * ones, notes the failed ones. A few per run; each post can take a minute.
 */
export async function postReadyHaloVideos(admin: Admin, opts: { limit?: number } = {}) {
  const { data } = await admin
    .from("autopilot_drafts")
    .select("id, user_id, project_id, slot_at, source, source_url, setup, approved_at, video_id")
    .in("source", ["halo", "halo_promo", "email", "sparklee", "holiday"])
    .eq("status", "approved")
    .is("posted_at", null)
    .not("approved_at", "is", null)
    .order("approved_at")
    .limit(opts.limit ?? 5);
  const drafts = (data ?? []) as DraftRow[];
  const results: { id: string; outcome: string }[] = [];

  for (const d of drafts) {
    if (!d.project_id) continue;
    // The video Approve chose when one was already made; otherwise the one
    // Approve started.
    const sel = "id, render_status, video_url, created_at, projects(title, ai_script, seo_data)";
    const { data: vids } = d.video_id
      ? await admin.from("generated_videos").select(sel).eq("id", d.video_id).eq("user_id", d.user_id).limit(1)
      : await admin
        .from("generated_videos")
        .select(sel)
        .eq("project_id", d.project_id)
        .eq("user_id", d.user_id)
        .gte("created_at", new Date(Date.parse(d.approved_at) - 5 * 60_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(1);
    const v = (vids ?? [])[0] as unknown as {
      id: string; render_status: string | null; video_url: string | null;
      projects: { title: string | null; ai_script: Record<string, unknown> | null; seo_data: Record<string, unknown> | null } | null;
    } | undefined;

    if (!v) {
      // Waiting in line, or never started. After a day, say so.
      if (Date.now() - Date.parse(d.approved_at) > 24 * 3600_000) {
        await admin.from("autopilot_drafts").update({
          status: "draft", approved_at: null,
          post_error: "The video didn't start. Nothing was charged. Approve to try again.",
        }).eq("id", d.id);
        results.push({ id: d.id, outcome: "never started" });
      }
      continue;
    }
    if (v.render_status === "failed") {
      await admin.from("autopilot_drafts").update({
        status: "draft", approved_at: null, video_id: v.id,
        post_error: "The video couldn't be made. Nothing was charged. Approve to try again.",
      }).eq("id", d.id);
      results.push({ id: d.id, outcome: "render failed" });
      continue;
    }
    if (v.render_status !== "completed" || !v.video_url) continue;

    // Never the same video twice to one account: skip any it's already on or
    // headed for (the agent may have published it themselves first).
    const { data: already } = await admin
      .from("social_posts")
      .select("platform")
      .eq("video_id", v.id)
      .in("post_status", ["posted", "scheduled", "posting"]);
    const onAlready = new Set(((already ?? []) as { platform: string }[]).map((r) => r.platform));
    const wanted = d.setup.platforms ?? [];
    if (wanted.length && wanted.every((p) => onAlready.has(p))) {
      await admin.from("autopilot_drafts").update({
        status: "posted", video_id: v.id, posted_at: new Date().toISOString(), post_error: null,
      }).eq("id", d.id);
      results.push({ id: d.id, outcome: "already posted" });
      continue;
    }
    const platforms = (await connectedOf(admin, d.user_id, wanted)).filter((p) => !onAlready.has(p));
    if (!platforms.length) {
      await admin.from("autopilot_drafts").update({
        status: "scheduled", video_id: v.id, posted_at: new Date().toISOString(),
        post_error: "Your video is ready, but none of its accounts are connected. Post it from My Sparks.",
      }).eq("id", d.id);
      results.push({ id: d.id, outcome: "no accounts" });
      continue;
    }

    const ai = v.projects?.ai_script ?? {};
    const seo = v.projects?.seo_data ?? {};
    const words = wordsFor(d, ai, seo, v.projects?.title ?? "");
    // Its day, or now if that has passed while it was being made.
    const future = Date.parse(d.slot_at) > Date.now() + 10 * 60_000;
    // The card's YouTube channel (2026-12-12): unset is the default, "both"
    // is the default and every other one, else that channel.
    const yt = (accountId: string) => ({ accountId, platform: "youtube", title: words.title, description: words.description, privacy: "public" as const, source: "native" as const });
    const ytChoice = d.setup.youtubeChannel;
    const ytTargets = !ytChoice
      ? [yt("native_youtube")]
      : ytChoice === "both"
        ? [yt("native_youtube"), ...(await extraChannels(admin, d.user_id)).map((c) => yt(`${EXTRA_CHANNEL_PREFIX}${c.channelId}`))]
        : [yt(`${EXTRA_CHANNEL_PREFIX}${ytChoice}`)];
    // The card's Facebook Page, the same way (2026-12-12). Plain Facebook is
    // the default Page; publish names it.
    const partner = (accountId: string, p: string): PostRequestTarget => ({ accountId, platform: p, caption: words.caption, title: words.title, source: "partner" });
    const fbChoice = d.setup.facebookPage;
    const fbTargets = !fbChoice
      ? [partner(FACEBOOK_ACCOUNT_ID, "facebook")]
      : fbChoice === "both"
        ? (await savedFacebookPages(admin, d.user_id)).map((pg) => partner(facebookPageAccountId(pg.id), "facebook"))
        : [partner(facebookPageAccountId(fbChoice), "facebook")];
    const targets = platforms.flatMap((p): PostRequestTarget[] => p === "youtube"
      ? ytTargets
      : p === "facebook"
        ? (fbTargets.length ? fbTargets : [partner(FACEBOOK_ACCOUNT_ID, "facebook")])
        : [partner(partnerAccountId(p as PartnerPlatform), p)]);

    let posted: { platform: string; status: string; error?: string }[] = [];
    let failure: string | null = null;
    try {
      const res = await fetch(`${baseUrl()}/api/social/post`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: `Bearer ${process.env.CRON_SECRET ?? ""}`,
          "x-autopilot-user": d.user_id,
        },
        body: JSON.stringify({ videoId: v.id, targets, ...(future && { scheduledAt: d.slot_at }) }),
      });
      const out = await res.json().catch(() => ({})) as { results?: typeof posted; error?: string };
      posted = out.results ?? [];
      if (!res.ok && !posted.length) failure = out.error || `Posting failed (${res.status}).`;
    } catch (err) {
      failure = err instanceof Error ? err.message : "Posting failed.";
    }

    const ok = posted.filter((r) => r.status !== "failed");
    const bad = posted.filter((r) => r.status === "failed");
    if (!ok.length) {
      // Kept as approved with the reason, so the card can say what happened;
      // the next run does not retry it (posted_at is set).
      await admin.from("autopilot_drafts").update({
        video_id: v.id, posted_at: new Date().toISOString(), status: "scheduled",
        post_error: failure || bad.map((b) => `${b.platform}: ${b.error ?? "failed"}`).join(" · ") || "Posting failed.",
      }).eq("id", d.id);
      results.push({ id: d.id, outcome: "post failed" });
      continue;
    }
    await admin.from("autopilot_drafts").update({
      video_id: v.id,
      posted_at: new Date().toISOString(),
      status: future ? "scheduled" : "posted",
      post_error: bad.length ? bad.map((b) => `${b.platform}: ${b.error ?? "failed"}`).join(" · ") : null,
    }).eq("id", d.id);
    results.push({ id: d.id, outcome: future ? "scheduled" : "posted" });
  }
  return results;
}
