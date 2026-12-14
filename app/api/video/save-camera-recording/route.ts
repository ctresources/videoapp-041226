import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureSparkFor } from "@/lib/utils/ensure-spark";
import { cameraGateResponse, noteRecordingSaved } from "@/lib/utils/free-trial";
import { generateSeoData } from "@/lib/api/perplexity";
import { openaiChatJson } from "@/lib/api/openai-chat";

/**
 * A take's title is the first line of what was read (CameraRecorder), so a
 * spoken intro like "Hi, I wanted to give you a quick explanation of…" became
 * the title and the thumbnail's big words. True when the title is that kind
 * of stand-in rather than one the agent chose (2026-10-30, the owner's ask).
 */
function isStandInTitle(title: string, spoken: string): boolean {
  const t = title.trim().toLowerCase().replace(/\s+/g, " ");
  if (!t || t === "camera recording" || / recording$/.test(t)) return true;
  const s = spoken.trim().toLowerCase().replace(/\s+/g, " ");
  return s.length > 0 && s.startsWith(t.slice(0, Math.min(30, t.length)));
}

/** 3–5 punchy words for the thumbnail, from the title and what was said. */
async function thumbnailHook(title: string, spoken: string): Promise<string> {
  const out = await openaiChatJson(
    "Write the big words for a YouTube thumbnail for a real estate agent's video: 3 to 5 words, plain English, title case, no emojis, no quotes, no punctuation except ? or !. Return only JSON: {\"hook\":\"...\"}",
    [{ role: "user", content: `Title: ${title}\n\nWhat was said: ${spoken.slice(0, 1500)}` }],
    { label: "camera-hook", maxTokens: 200, timeoutMs: 10_000 },
  ).catch(() => null);
  const h = typeof out?.hook === "string" ? out.hook.replace(/["“”]/g, "").trim() : "";
  if (h && h.split(/\s+/).length <= 7) return h.slice(0, 60);
  return title.split(/\s+/).slice(0, 5).join(" ");
}
import { ensureFaststart, needsFaststart } from "@/lib/utils/faststart";
import { SCENES_DISCLOSURE } from "@/lib/utils/ai-made";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { geminiKey } from "@/lib/api/gemini";
import { makeTakeTips } from "@/lib/video/take-tips";
import { resolveSourceLink } from "@/lib/api/source-link";
import { withSourceLinkDescription } from "@/lib/utils/source-link";
import { cardOfIdea } from "@/lib/studio/cards";
import { addCameraCards } from "@/lib/studio/camera-cards";

// 300 since take tips (2026-11-15): they run after the reply, inside this budget.
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Free-tier camera recording is one free take before the first generated
  // video, then a 30-day trial from that video, not forever — paid plans are
  // unaffected. Checked here, not just in the UI, since this is the actual
  // point a recording gets persisted. The check itself runs below, once the
  // recovery id is known, so a retry of a take that is already saved is let
  // through to be told so.

  const admin = createAdminClient();

  // Two entry modes:
  //  - JSON { storagePath }: the browser already uploaded the file directly to
  //    Supabase Storage via a signed URL (required for long recordings — the
  //    serverless request-body limit is far below a multi-minute video).
  //  - multipart form-data with the file inline: legacy fallback for small clips.
  let storagePath: string;
  let projectId: string | null;
  let videoType: string;
  let title: string;
  let spokenScript: string;
  let hook: string;
  /** A screen recording, marked on the video for Admin → Staff activity (2026-10-30). */
  let isScreen = false;
  let city: string;
  let state: string;
  let cta: string;
  /**
   * The recording's recovery id, stable across retries of the same take.
   *
   * A recording is now kept on the device until this route confirms it is
   * saved, so a failed upload is offered again — and without this, the second
   * attempt made a second video, a second project and a second file.
   */
  let idempotencyKey: string | null;
  let uploadedInline = false;
  /** Audience, tone and purpose from the Create page; empty on the legacy inline path. */
  let brief = { audience: "", tone: "", purpose: "" };
  /** Recorded over scenes made with AI: marked for publishing, and said in the description. */
  let aiScenes = false;
  let cameraPhotos: string[] = [];
  /** The link the script was written from (2026-12-07), as sent; checked below. */
  let sourceUrl = "";
  /** The library idea it was recorded for, when that idea has cards or a chart (2026-12-13). */
  let studioIdea: string | null = null;

  const contentType = req.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    const body = (await req.json()) as {
      storagePath?: string;
      projectId?: string;
      videoType?: string;
      title?: string;
      script?: string;
      hook?: string;
      city?: string;
      state?: string;
      cta?: string;
      idempotencyKey?: string;
      aiScenes?: boolean;
      screen?: boolean;
      photos?: string[];
      audience?: string;
      tone?: string;
      purpose?: string;
      sourceUrl?: string;
      idea?: string;
    };
    sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl : "";
    studioIdea = typeof body.idea === "string" && cardOfIdea(body.idea) ? body.idea : null;
    brief = {
      audience: body.audience?.trim().slice(0, 120) || "",
      tone: body.tone?.trim().slice(0, 40) || "",
      purpose: body.purpose?.trim().slice(0, 40) || "",
    };

    if (!body.storagePath) {
      return NextResponse.json({ error: "storagePath required" }, { status: 400 });
    }
    // Only allow paths inside the caller's own camera-recordings folder
    if (!body.storagePath.startsWith(`camera-recordings/${user.id}/`)) {
      return NextResponse.json({ error: "Invalid storage path" }, { status: 403 });
    }

    storagePath = body.storagePath;
    projectId = body.projectId || null;
    videoType = body.videoType || "reel_9x16";
    title = (body.title || "Camera Recording").slice(0, 120);
    spokenScript = (body.script || "").trim();
    hook = (body.hook || "").trim().slice(0, 400);
    city = (body.city || "").trim().slice(0, 100);
    state = (body.state || "").trim().slice(0, 50);
    cta = (body.cta || "").trim().slice(0, 2000);
    idempotencyKey = (body.idempotencyKey || "").trim().slice(0, 64) || null;
    aiScenes = body.aiScenes === true;
    // The photos attached to the take (2026-10-21), so Record again in My
    // Sparks can bring them back. Web addresses only, at most 20.
    cameraPhotos = Array.isArray(body.photos)
      ? body.photos.filter((u): u is string => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 20)
      : [];

    const gate = await cameraGateResponse(user.id, idempotencyKey);
    if (gate) return gate;

    // Record My Screen is for paid plans (2026-10-28, the owner's call).
    isScreen = body.screen === true;
    if (body.screen === true) {
      const { data: prof } = await admin.from("profiles").select("subscription_tier, role").eq("id", user.id).single();
      if (!isPaidLevel(getAccessLevel(prof as never))) {
        return NextResponse.json(
          { error: "Record My Screen comes with a SparkReels plan. See plans in Settings → Billing.", code: "paid_plan_required" },
          { status: 403 },
        );
      }
    }
  } else {
    // Before the file is read and stored. This path has no recovery id.
    const gate = await cameraGateResponse(user.id);
    if (gate) return gate;

    const formData = await req.formData();
    const file = formData.get("video") as File | null;
    projectId = formData.get("projectId") as string | null;
    videoType = (formData.get("videoType") as string) || "reel_9x16";
    title = ((formData.get("title") as string) || "Camera Recording").slice(0, 120);
    spokenScript = ((formData.get("script") as string) || "").trim();
    // The legacy inline path is only used by small fallback uploads, which have
    // no form to collect any of this.
    hook = "";
    city = "";
    state = "";
    cta = "";
    // The legacy inline path predates device recovery and has no id to send.
    idempotencyKey = null;

    if (!file) return NextResponse.json({ error: "No video file provided" }, { status: 400 });

    const ext = file.type.includes("mp4") ? "mp4" : "webm";
    storagePath = `camera-recordings/${user.id}/${Date.now()}.${ext}`;

    const { error: uploadError } = await admin.storage
      .from("assets")
      .upload(storagePath, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      return NextResponse.json({ error: uploadError.message }, { status: 500 });
    }
    uploadedInline = true;
  }

  /**
   * A repeat of a save that already worked returns the first result.
   *
   * Checked before any project is created, so a retry cannot leave a stub
   * project behind either. Scoped to this user: a recovery id is generated on
   * someone's device and is not a secret, so it is only ever matched against
   * that person's own rows.
   */
  if (idempotencyKey) {
    const { data: already } = await admin
      .from("generated_videos")
      .select("id, project_id")
      .eq("user_id", user.id)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (already) {
      const row = already as { id: string; project_id: string };
      return NextResponse.json({
        video: { id: row.id },
        videoId: row.id,
        projectId: row.project_id,
        title,
        deduped: true,
      });
    }
  }

  // Resolve project — use the existing script project if supplied, else create a stub
  let resolvedProjectId: string;

  if (projectId) {
    const { data: existing, error } = await admin
      .from("projects")
      .select("id")
      .eq("id", projectId)
      .eq("user_id", user.id)
      .single();

    if (error || !existing) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    resolvedProjectId = existing.id as string;
  } else {
    const { data: newProject, error: projectErr } = await admin
      .from("projects")
      // The market belongs on the project, not just in the copy: it is what
      // the editor and Publish read back, and for an uploaded clip it is
      // often a listing's town rather than the agent's own.
      .insert({
        user_id: user.id, title, project_type: "location_script", status: "ready",
        ...(city && { location_city: city }),
        ...(state && { location_state: state }),
      })
      .select("id")
      .single();

    if (projectErr || !newProject) {
      return NextResponse.json({ error: projectErr?.message || "Failed to create project" }, { status: 500 });
    }
    resolvedProjectId = (newProject as { id: string }).id;
  }

  /**
   * After the branch, not inside it, so both paths are covered.
   *
   * A recording saved against an existing project needs its Spark just as much
   * as a new stub does — and on that path the call also repairs post links for
   * a project that was filed before its posts were.
   */
  await ensureSparkFor(admin, user.id, resolvedProjectId);

  const { data: { publicUrl } } = admin.storage.from("assets").getPublicUrl(storagePath);

  // Save as a completed video — no HeyGen or ElevenLabs involved
  const { data: videoRow, error: videoErr } = await admin
    .from("generated_videos")
    .insert({
      project_id: resolvedProjectId,
      user_id: user.id,
      video_url: publicUrl,
      video_type: videoType,
      render_provider: "camera",
      render_status: "completed",
      // "scenes" is what isAiMadeVideo reads to set the platform disclosures.
      metadata: {
        source: isScreen ? "screen" : "teleprompter",
        ...(aiScenes && { motion: "scenes" }),
        ...(cameraPhotos.length > 0 && { camera_photos: cameraPhotos }),
        ...(studioIdea && !isScreen && { studio_idea: studioIdea }),
      },
      idempotency_key: idempotencyKey,
    })
    .select("id")
    .single();

  if (videoErr || !videoRow) {
    // Two attempts for the same recording raced each other — a retry fired
    // while the first was still in flight. The unique index is what caught it;
    // the winner's row is the answer both attempts should get.
    if (idempotencyKey && (videoErr as { code?: string } | null)?.code === "23505") {
      const { data: winner } = await admin
        .from("generated_videos")
        .select("id, project_id")
        .eq("user_id", user.id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (winner) {
        const row = winner as { id: string; project_id: string };
        return NextResponse.json({
          video: { id: row.id },
          videoId: row.id,
          projectId: row.project_id,
          title,
          deduped: true,
        });
      }
    }
    if (uploadedInline) {
      await admin.storage.from("assets").remove([storagePath]);
    }
    return NextResponse.json({ error: videoErr?.message || "Failed to save video" }, { status: 500 });
  }

  // A new recording exists. If it was the one free take, it is used now: here
  // and not at the gate, so a save that fails does not cost the free one.
  await noteRecordingSaved(user.id);

  await admin
    .from("projects")
    .update({ status: "ready" })
    .eq("id", resolvedProjectId);

  // Make sure the recording will start on an iPhone.
  //
  // Recordings never pass through this server — the browser uploads them
  // straight to storage, since a 15-minute take dwarfs the serverless body
  // limit. So the only way to know how the file is laid out is to read its
  // head back, which is why this is a range request rather than a download.
  //
  // A browser recording MP4 writes a fragmented one, and those carry their
  // index at the front already, so this should find nothing to do. It exists
  // so that stays a checked fact rather than an assumption: if some browser
  // ever writes a plain MP4 with the index at the end, iPhones would quietly
  // stop playing camera videos again and nothing would say why.
  const videoId = (videoRow as { id: string }).id;
  if (storagePath.endsWith(".mp4")) {
    try {
      const head = await fetch(publicUrl, { headers: { Range: "bytes=0-262143" } });
      const needsFix = head.ok && needsFaststart(Buffer.from(await head.arrayBuffer()));
      if (needsFix) {
        const full = await fetch(publicUrl);
        const buf = Buffer.from(await full.arrayBuffer());
        // Remuxing means holding the whole file in memory and writing it twice.
        // A long take is hundreds of megabytes and would blow the time and
        // memory budget, so an oversized one is reported rather than attempted
        // — a loud log beats a request that dies halfway through a rewrite.
        if (buf.length > 80 * 1024 * 1024) {
          console.error(
            `[save-camera-recording] ${videoId}: MP4 index is at the end and the file is ` +
            `${Math.round(buf.length / 1024 / 1024)} MB — too large to remux here. It will not ` +
            `play on iOS. The recorder should be producing fragmented MP4; find out why it isn't.`,
          );
        } else {
          const fixed = await ensureFaststart(buf, videoId);
          if (fixed !== buf) {
            await admin.storage
              .from("assets")
              .upload(storagePath, fixed, { contentType: "video/mp4", upsert: true });
            // Same path, so a copy already in a cache would otherwise win.
            await admin
              .from("generated_videos")
              .update({ video_url: `${publicUrl}?v=${Date.now()}` })
              .eq("id", videoId);
          }
        }
      }
    } catch (err) {
      // The recording is saved and listed by this point. A layout it might not
      // have needed fixing is not worth failing the save over.
      console.error("[save-camera-recording] faststart check failed (non-fatal):", err);
    }
  }

  // Titles, descriptions and hashtags for a camera video.
  //
  // Every other way of making a video writes these when the script is written.
  // Camera recordings never had a script-writing step, so they arrived in My
  // Videos with nothing to post them with. Generated from what was actually
  // read on camera.
  //
  // Non-fatal and deliberately last: the recording is already saved and
  // playable by this point, so a slow or failed SEO call must not lose it.
  // Skipped when the project already has SEO — the teleprompter path comes
  // from a scripted project that wrote its own, and regenerating would
  // overwrite wording the user may have edited.
  const canSummarise = spokenScript.length > 40;
  let thumbHook = "";
  if (canSummarise || hook || cta || aiScenes) {
    try {
      const { data: existing } = await admin
        .from("projects")
        .select("seo_data, ai_script")
        .eq("id", resolvedProjectId)
        .single();

      const already = (existing as { seo_data: unknown } | null)?.seo_data;
      if (!already) {
        // Only worth an AI call when there are spoken words to summarise. An
        // uploaded clip has none — its words are still locked inside its audio
        // — so its post copy is built from what the form collected instead of
        // it arriving in My Content with nothing to publish it with.
        //
        // Bounded: the recording is already saved and playable, so this must
        // never be what makes the request time out. Losing the metadata is
        // recoverable; reporting a failed save for a video that exists is not.
        const seo = canSummarise
          ? await Promise.race([
              generateSeoData(title, spokenScript, []),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 25_000)),
            ])
          : null;

        // The sign-off is appended rather than handed to the model. It is the
        // agent's own wording, and a summariser would paraphrase it.
        // A real title and thumbnail words, not the first sentence spoken
        // (2026-10-30, the owner's ask).
        if (seo?.youtube_title && isStandInTitle(title, spokenScript)) {
          title = seo.youtube_title.slice(0, 120);
          await admin.from("projects").update({ title }).eq("id", resolvedProjectId);
          if (!hook) thumbHook = await thumbnailHook(title, spokenScript);
        }

        const body = seo?.youtube_description || hook || spokenScript;
        const description = [body, cta, aiScenes ? SCENES_DISCLOSURE : ""].filter(Boolean).join("\n\n").slice(0, 4900);

        await admin
          .from("projects")
          .update({
            seo_data: {
              ...(seo ?? {}),
              ...(description && { youtube_description: description }),
            } as unknown as Record<string, unknown>,
            // Keeps the script with the project so the editor and Publish
            // window have something to show for a camera video.
            ai_script: thumbHook
              ? { ...(((existing as { ai_script: Record<string, unknown> | null } | null)?.ai_script) ?? { script: spokenScript, hook, cta, keywords: [] }), title, thumbnail_hook: thumbHook }
              : (existing as { ai_script: unknown } | null)?.ai_script
                ?? { title, script: spokenScript, hook, cta, keywords: [] },
          })
          .eq("id", resolvedProjectId);
      }
    } catch (err) {
      console.error("[save-camera-recording] metadata write failed (non-fatal):", err);
    }
  }

  // The brief this take was made under, for the blog, the Spark Tools and the
  // post copy to write to. Fills only what the project does not already say:
  // a recording made from inside a project keeps that project's brief.
  if (brief.audience || brief.tone || brief.purpose) {
    try {
      const { data: row } = await admin
        .from("projects")
        .select("ai_script")
        .eq("id", resolvedProjectId)
        .single();
      const ai = ((row as { ai_script: Record<string, unknown> | null } | null)?.ai_script ?? null);
      const patch: Record<string, string> = {};
      for (const k of ["audience", "tone", "purpose"] as const) {
        if (brief[k] && !ai?.[k]) patch[k] = brief[k];
      }
      if (Object.keys(patch).length) {
        await admin
          .from("projects")
          .update({ ai_script: { ...(ai ?? { title, script: spokenScript, hook, cta, keywords: [] }), ...patch } })
          .eq("id", resolvedProjectId);
      }
    } catch (err) {
      console.error("[save-camera-recording] brief write failed (non-fatal):", err);
    }
  }

  // Written from a link (2026-12-07): the link at the top of the description,
  // and kept on the script so Publish and My Sparks put it there too.
  const link = spokenScript ? await resolveSourceLink(admin, user.id, sourceUrl) : null;
  if (link) {
    try {
      const { data: row } = await admin
        .from("projects")
        .select("ai_script, seo_data")
        .eq("id", resolvedProjectId)
        .single();
      const r = row as { ai_script: Record<string, unknown> | null; seo_data: Record<string, unknown> | null } | null;
      const ai = r?.ai_script ?? { title, script: spokenScript, hook, cta, keywords: [] };
      const seo = r?.seo_data ?? {};
      const desc = typeof seo.youtube_description === "string" ? seo.youtube_description : "";
      await admin
        .from("projects")
        .update({
          ai_script: { ...ai, source_url: link.url, source_own: link.own },
          seo_data: { ...seo, youtube_description: withSourceLinkDescription(desc, link) },
        })
        .eq("id", resolvedProjectId);
    } catch (err) {
      console.error("[save-camera-recording] link write failed (non-fatal):", err);
    }
  }

  // The idea's cards or chart (2026-12-13), after the reply: transcribed for
  // the timing, laid over the take, and the video pointed at the new file.
  // Every take since 2026-12-14 (the owner's call): with no idea, a card is
  // added only when the take says the numbers, prices, places or dates for one.
  if (!isScreen) {
    waitUntil(addCameraCards(admin, videoId, publicUrl, storagePath, aiScenes || cameraPhotos.length > 0));
  }

  // Take tips (2026-11-15): Gemini watches the take after the reply has gone.
  // Not for screen recordings.
  if (!isScreen && geminiKey()) {
    waitUntil(makeTakeTips(videoId, publicUrl, spokenScript).catch(() => undefined));
  }

  // projectId goes back too, so the recorder can offer the Share Kit. Without
  // it the camera route finished with no way to reach its own titles,
  // description, hashtags or blog article — all of which exist by this point.
  return NextResponse.json({
    video: { id: (videoRow as { id: string }).id },
    videoId: (videoRow as { id: string }).id,
    projectId: resolvedProjectId,
    title,
  });
}
