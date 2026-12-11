/**
 * POST /api/video/scene-footage   { script, shape: "vertical" | "horizontal" }
 *
 * Something to play behind you while you record, made from your script.
 *
 * The camera recorder can play your photos behind you, or a clip of your own.
 * Someone with neither had a plain take. This makes the clip: six short
 * scenes planned from the script, joined into one silent file, which the
 * recorder then treats exactly as it treats a clip you chose yourself. It
 * loops under a longer take.
 *
 * The scenes are the Scenes reel's (scene-clips.ts), under the same limits:
 * generic, American, unpeopled, no lettering, never a real place or property.
 * A take recorded over them is marked AI-made when it is saved.
 *
 * Free on paid plans since 2026-12-07 (the owner's call), up to
 * SCENES_PER_DAY sets a day in the agent's own time zone; not offered on the
 * free plan. Each set costs us about $1.20 to $1.45 to make.
 */
import { hasAdminPerks, staffCapMessage } from "@/lib/utils/roles";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cameraGateResponse } from "@/lib/utils/free-trial";
import { makeSceneClips, planScenes, planScenesForBeats, SCENES_MIN, type SceneLook } from "@/lib/api/scene-clips";
import { beatsFromWords } from "@/lib/utils/script-beats";
import { joinSceneClips } from "@/lib/api/scene-footage";
import { makeCinematicClips } from "@/lib/api/cinematic-clips";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { hasPerk } from "@/lib/utils/plan-features";
import { DEFAULT_TIME_ZONE, dayKey, isValidTimeZone, zonedToUtc } from "@/lib/utils/time-zone";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;

const SCENES = 6;
const SECONDS_EACH = 8;
/** Sets of AI scenes a paid account may make a day (2026-12-07). */
const SCENES_PER_DAY = 5;
/** Photos brought to life in one set (2026-12-10). */
const PHOTOS_MAX = 6;
/** Scenes in one set, all made at once (2026-12-11). */
const SCENES_MAX = 8;
/** When clip-making stops, leaving time to join and save inside maxDuration. */
const CLIPS_BUDGET_MS = 250_000;

export async function POST(req: NextRequest) {
  const started = Date.now();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as { script?: string; shape?: string; photoUrls?: unknown };
  const script = (body.script ?? "").trim();
  /**
   * The agent's own photos, optional (2026-12-10, the owner's mockup
   * docs/mockups/ai-scenes-photos-mockup.html): each is brought to life and
   * shown on a sentence of its own; AI makes the rest. Only this account's
   * uploads, and at most PHOTOS_MAX, to stay inside the clip budget.
   */
  const photoUrls = (Array.isArray(body.photoUrls) ? body.photoUrls : [])
    .filter((u): u is string => typeof u === "string" && u.startsWith("https://") && u.includes(`/${user.id}/`))
    .slice(0, PHOTOS_MAX);
  if (script.split(/\s+/).filter(Boolean).length < 20) {
    return NextResponse.json({ error: "Write or spark your script first. The scenes are made from it." }, { status: 400 });
  }
  const vertical = body.shape !== "horizontal";

  // The camera's own gate: this is part of recording yourself.
  const gate = await cameraGateResponse(user.id);
  if (gate) return gate;

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("role, subscription_tier, time_zone, plan_perks")
    .eq("id", user.id)
    .single();
  const p = (profile ?? {}) as { role?: string | null; subscription_tier?: string | null; time_zone?: string | null; plan_perks?: string[] | null };
  const isAdmin = hasAdminPerks(p.role);
  // The 'scenes_unlimited' perk (2026-12-10): no daily cap.
  const noDailyCap = isAdmin || hasPerk(p.plan_perks, "scenes_unlimited");
  // Staff accounts have a monthly cap (2026-10-23).
  const capMsg = await staffCapMessage(admin, user.id, p.role);
  if (capMsg) return NextResponse.json({ error: capMsg, code: "staff_cap" }, { status: 402 });
  // Paid plans only (2026-12-07).
  if (!isAdmin && !isPaidLevel(getAccessLevel(p))) {
    return NextResponse.json(
      { code: "paid_only", error: "AI scenes are on the paid plans. See plans in Billing." },
      { status: 403 },
    );
  }
  // Free, but SCENES_PER_DAY a day, counted in the agent's own day.
  if (!noDailyCap) {
    const tz = isValidTimeZone(p.time_zone) ? p.time_zone : DEFAULT_TIME_ZONE;
    const dayStart = zonedToUtc(dayKey(new Date(), tz), "00:00", tz);
    const { count } = await admin
      .from("api_usage_log")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("endpoint", "scene-footage")
      .gte("created_at", dayStart.toISOString());
    if ((count ?? 0) >= SCENES_PER_DAY) {
      return NextResponse.json(
        {
          code: "scenes_daily_limit",
          error: `You've made ${SCENES_PER_DAY} sets of AI scenes today. Make more tomorrow, or use your photos or your own footage.`,
        },
        { status: 429 },
      );
    }
  }

  try {
    /**
     * A scene for each part of the script, in the order it will be read.
     *
     * Nothing has been said yet, so there are no real timings to cut to. The
     * words are timed at teleprompter pace instead, which is near enough to
     * put the scenes in the script's order and give each about the share of
     * time its sentences take. Read at that pace, the picture follows the
     * words; read slower or faster, it runs a little ahead or behind.
     *
     * The same rules as the Scenes Reel: what the sentence is about, with
     * people only from behind or at a distance. If the plan cannot be made,
     * the six plain scenes this used before.
     */
    const spoken = script.slice(0, 6000).split(/\s+/).filter(Boolean);
    const timed = spoken.map((word, i) => ({ word, start: i / 2.4, end: (i + 1) / 2.4 }));
    // At most SCENES_MAX (2026-12-11): a long script was cut into 23 scenes,
    // which never finished in time. Past that, each scene takes a few sentences.
    let beats = beatsFromWords(timed, 4, 12, 10);
    if (beats.length > SCENES_MAX) beats = beatsFromWords(timed, 4, SCENES_MAX);
    const matched = beats.length >= SCENES_MIN ? await planScenesForBeats(beats.map((b) => b.text), { userId: user.id }) : [];
    const follows = matched.length === beats.length && matched.length >= SCENES_MIN;
    // Ninety-six seconds of scene at most, shared out; it loops under a longer take.
    const share = Math.max(5, Math.floor(96 / Math.max(1, beats.length)));
    const plan = follows ? matched : await planScenes(script.slice(0, 2000), SCENES);
    const lengths: number | number[] = follows ? beats.map((b) => Math.min(share, Math.ceil(b.end - b.start))) : SECONDS_EACH;
    const look: SceneLook = follows ? "distant-people" : "no-people";

    /**
     * Which places in the order are the agent's photos (2026-12-10): spread
     * evenly, the first on the opening line, as store-video places photos
     * among an avatar video's scenes. AI makes only the places left over.
     */
    const lengthAt = (i: number) => (Array.isArray(lengths) ? lengths[i] : lengths);
    const photoAt = new Map<number, number>();
    photoUrls.forEach((_, j) => photoAt.set(Math.floor((j * plan.length) / photoUrls.length), j));
    const aiAt = plan.map((_, i) => i).filter((i) => !photoAt.has(i));
    const photoSeconds = photoUrls.length
      ? Math.round(Array.from(photoAt.keys()).reduce((sum, i) => sum + lengthAt(i), 0) / photoAt.size)
      : 0;
    const [aiMade, photoMade] = await Promise.all([
      aiAt.length
        ? makeSceneClips(aiAt.map((i) => plan[i]), aiAt.map(lengthAt), vertical ? "9:16" : "16:9", started + CLIPS_BUDGET_MS, look, SCENES_MAX)
        : Promise.resolve([]),
      photoUrls.length ? makeCinematicClips(photoUrls, photoSeconds).catch(() => []) : Promise.resolve([]),
    ]);
    const aiFor = new Map(aiAt.map((i, k) => [i, aiMade[k]] as const));
    // In script order; a place whose clip could not be made is left out.
    const made = plan
      .map((_, i) => (photoAt.has(i) ? photoMade[photoAt.get(i)!] : aiFor.get(i)) ?? null)
      .filter((c): c is NonNullable<typeof c> => !!c);
    const fromPhotos = photoMade.filter(Boolean).length;
    if (made.length < SCENES_MIN) {
      return NextResponse.json(
        { error: "Not enough scenes could be made this time. Try again in a minute." },
        { status: 502 },
      );
    }

    const file = await joinSceneClips(made.map((c) => c.url), vertical ? 720 : 1280, vertical ? 1280 : 720);
    const path = `camera-recordings/${user.id}/scene-footage-${Date.now()}.mp4`;
    const { error: upErr } = await admin.storage.from("assets").upload(path, file, { contentType: "video/mp4", upsert: false });
    if (upErr) throw new Error(`Could not save the scenes: ${upErr.message}`);
    const { data: { publicUrl } } = admin.storage.from("assets").getPublicUrl(path);

    // Free: nothing taken from the plan. This row is what the daily limit counts.
    await admin.from("api_usage_log").insert({
      user_id: user.id,
      api_provider: "heygen",
      endpoint: "scene-footage",
      credits_used: 0,
      response_status: 200,
    });

    return NextResponse.json({
      url: publicUrl,
      scenes: made.length,
      fromPhotos,
      seconds: Math.round(made.reduce((sum, c) => sum + c.seconds, 0)),
      charged: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not make the scenes";
    console.error("[scene-footage]", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
