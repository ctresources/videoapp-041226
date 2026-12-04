import { NextRequest, NextResponse } from "next/server";
import { templateSession } from "@/lib/templates/session";
import { scriptWithoutRepeats } from "@/lib/utils/script-assembly";
import { DESIGNS, defaultFields, designById, type DesignId, type Shape } from "@/lib/templates/designs";
import { lookUpMarketNumbers } from "@/lib/templates/numbers";
import { accentOf, facesOf, hasNumbers, makeTemplateVideo, previewImage, rewordTemplateVideo, templateProfile, writeTemplateScript } from "@/lib/templates/make";
import { ALLOWANCE_SELECT, availableFor } from "@/lib/utils/video-allowance";
import { hasAdminPerks } from "@/lib/utils/roles";
import { getAccessLevel, isPaidLevel } from "@/lib/access";
import { waitUntil } from "@vercel/functions";
import { cameraGateResponse } from "@/lib/utils/free-trial";
import { finishTemplateVideo } from "@/lib/templates/make";
import { openaiChatJson } from "@/lib/api/openai-chat";
import { FAIR_HOUSING_GUARDRAIL } from "@/lib/utils/fair-housing";
import { writerRulesFor } from "@/lib/api/writer-rules";

export const dynamic = "force-dynamic";
// Changing the words re-makes the video's picture (about a minute).
export const maxDuration = 600;

/**
 * Video templates (2026-11-02, the owner's approved mockup), behind the
 * "video_templates" switch.
 * GET  — the designs, starting words for each, saved listings, videos left.
 * POST { action: "preview" | "script" | "numbers" | "make" | "reword", … }
 */
const shapeOf = (s: unknown): Shape => (s === "horizontal" ? "horizontal" : "vertical");
const cleanFields = (f: unknown) => Object.fromEntries(Object.entries((f && typeof f === "object" ? f : {}) as Record<string, unknown>)
  .map(([k, v]) => [k.slice(0, 20), String(v ?? "").slice(0, 160)]));

export async function GET() {
  const s = await templateSession();
  if (!s.ok) return s.response;
  const p = await templateProfile(s.admin, s.user.id);
  const { data: projects } = await s.admin.from("projects").select("id, listing_data, created_at")
    .eq("user_id", s.user.id).not("listing_data", "is", null).order("created_at", { ascending: false }).limit(20);
  type L = { address?: string; price?: string | number; beds?: string | number; baths?: string | number; sqft?: string | number; photoUrls?: string[] };
  const listings = ((projects ?? []) as { id: string; listing_data: L | null }[])
    .filter((x) => x.listing_data?.address)
    .map((x) => ({ id: x.id, address: x.listing_data!.address!, price: x.listing_data!.price ?? "", beds: x.listing_data!.beds ?? "", baths: x.listing_data!.baths ?? "", sqft: x.listing_data!.sqft ?? "", photos: (x.listing_data!.photoUrls ?? []).filter((u) => /^https:\/\//.test(u)).slice(0, 12) }));
  // Both phones (2026-11-03): mobile, and the office line.
  const prof = { name: p?.full_name, mobile: p?.mobile_phone || p?.phone, office: p?.company_phone, company: p?.company_name, website: p?.website, city: p?.location_city, state: p?.location_state };
  const { data: allow } = await s.admin.from("profiles").select(ALLOWANCE_SELECT).eq("id", s.user.id).single();
  return NextResponse.json({
    designs: DESIGNS.filter((d) => !d.hidden).map((d) => ({ ...d, defaults: defaultFields(d.id, prof) })),
    profile: prof, accent: accentOf(p), listings, faces: facesOf(p),
    // Moving photos are paid plans only (2026-11-16).
    paid: isPaidLevel(getAccessLevel(p)),
    videosLeft: hasAdminPerks(p?.role) ? null : availableFor(allow as never, "short"),
  });
}

export async function POST(req: NextRequest) {
  const s = await templateSession();
  if (!s.ok) return s.response;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const design = String(b.design ?? "") as DesignId;
  const shape = shapeOf(b.shape);
  const fields = cleanFields(b.fields);

  if (b.action === "reword") {
    const r = await rewordTemplateVideo(s.admin, s.user.id, String(b.videoId ?? ""), fields);
    if ("error" in r) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json(r);
  }
  if (!designById(design)) return NextResponse.json({ error: "Pick a design." }, { status: 400 });
  // A hidden design (Luxury Listing) only for videos already made with it.
  if (designById(design)!.hidden && b.action !== "preview") return NextResponse.json({ error: "Pick a design." }, { status: 400 });
  const p = await templateProfile(s.admin, s.user.id);

  /**
   * Ask Sparklee (Your Own, 2026-11-30, the owner's approved mockup): a short
   * chat for ideas. Each idea comes back as the words on screen, so Use this
   * fills them in.
   */
  if (b.action === "ideas") {
    const turns = (Array.isArray(b.messages) ? b.messages : []).slice(-10)
      .map((m) => ({ role: (m as { role?: string })?.role === "assistant" ? "assistant" as const : "user" as const, content: String((m as { content?: unknown })?.content ?? "").slice(0, 1500) }))
      .filter((m) => m.content.trim());
    if (!turns.length || turns[turns.length - 1].role !== "user") return NextResponse.json({ error: "Ask for ideas first." }, { status: 400 });
    const month = new Date().toLocaleString("en-US", { month: "long", year: "numeric" });
    const where = [p?.location_city, p?.location_state].filter(Boolean).join(", ");
    const system = `You are Sparklee, the friendly helper inside SparkReels. You give a real estate agent${where ? ` in ${where}` : ""} ideas for a short social video with words on screen. It is ${month}. Reply with exactly 3 ideas unless asked for something else, each different. Keep words short: label up to 3 words in capitals, headline up to 6 words, line2 up to 8 words, up to 3 points of 1 to 4 words each. Fill when and where only for an event the agent described; never invent dates, places, prices or numbers. ${FAIR_HOUSING_GUARDRAIL}
Return ONLY JSON: {"reply":"one short friendly sentence","ideas":[{"label":"...","headline":"...","line2":"...","points":["..."],"when":"","where":""}]}`;
    const out = await openaiChatJson(system, turns, { label: "your-own-ideas", maxTokens: 900, timeoutMs: 40_000 }).catch(() => null);
    const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
    const ideas = (Array.isArray(out?.ideas) ? (out!.ideas as Record<string, unknown>[]) : []).slice(0, 5).map((i) => ({
      label: str(i.label, 30), headline: str(i.headline, 80), line2: str(i.line2, 100),
      points: (Array.isArray(i.points) ? i.points : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 4),
      when: str(i.when, 60), where: str(i.where, 60),
    })).filter((i) => i.headline);
    if (!ideas.length && !str(out?.reply, 300)) return NextResponse.json({ error: "Sparklee couldn't answer just now. Try again." }, { status: 502 });
    return NextResponse.json({ reply: str(out?.reply, 300), ideas });
  }

  if (b.action === "preview") {
    const photo = typeof b.photo === "string" && /^https:\/\//.test(b.photo) ? b.photo : null;
    const head = typeof b.head === "string" && /^https:\/\//.test(b.head) ? b.head : null;
    const img = await previewImage({ design, shape, fields, photo, p, head });
    return new NextResponse(new Uint8Array(img), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } });
  }
  if (b.action === "script") {
    try {
      // Video Language and Community (2026-12-04); a greeting gets the language only.
      const rules = await writerRulesFor(s.admin, s.user.id, { voice: false, community: design === "celebration" ? "" : undefined });
      const script = await writeTemplateScript({ design, shape, fields, name: p?.full_name ?? null, city: p?.location_city ?? null, rules });
      return NextResponse.json({ script: scriptWithoutRepeats(script) });
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't write the script." }, { status: 502 });
    }
  }
  if (b.action === "numbers") {
    const area = [fields.title?.replace(/\s*housing market\s*$/i, ""), p?.location_state].filter(Boolean).join(", ");
    try {
      const n = await lookUpMarketNumbers(area || [p?.location_city, p?.location_state].filter(Boolean).join(", "));
      if (!n || !hasNumbers(n as unknown as Record<string, string>)) return NextResponse.json({ error: "Couldn't find numbers for that area. Type them in instead." }, { status: 404 });
      return NextResponse.json({ numbers: n });
    } catch (err) {
      console.error("[templates] numbers:", err instanceof Error ? err.message : err);
      return NextResponse.json({ error: "Couldn't look up the numbers. Try again or type them in." }, { status: 502 });
    }
  }
  if (b.action === "make") {
    const photos = Array.isArray(b.photos) ? b.photos.filter((u): u is string => typeof u === "string") : [];
    const d = designById(design)!;
    // Named by its headline ("Price Improvement: 24 Shagbark Ct"), in title case.
    const head = (fields.headline || d.name).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const title = String(b.title ?? "").trim().slice(0, 100) || (design === "celebration" ? (fields.title ?? "").trim().slice(0, 100) : "") || [head, fields.address || fields.name || fields.title].filter(Boolean).join(": ");
    const face = b.face === "avatar" ? "avatar" : b.face === "twin" ? "twin" : undefined;
    // Me on camera (Your Own, 2026-11-30): a take already uploaded to this account's camera folder.
    let cameraUrl: string | undefined;
    if (b.cameraPath !== undefined) {
      const cp = String(b.cameraPath);
      if (!new RegExp(`^camera-recordings/${s.user.id}/[A-Za-z0-9-]+\\.(webm|mp4|mov)$`).test(cp)) return NextResponse.json({ error: "That clip can't be used. Record or upload it again." }, { status: 400 });
      const gate = await cameraGateResponse(s.user.id);
      if (gate) return gate;
      cameraUrl = s.admin.storage.from("assets").getPublicUrl(cp).data.publicUrl;
    }
    const r = await makeTemplateVideo(s.admin, s.user, { design, shape, fields, photos, script: String(b.script ?? ""), title, face, music: b.music !== false, openWithMe: b.openWithMe === true, moving: b.moving === true,
      lookId: typeof b.lookId === "string" ? b.lookId.slice(0, 80) : undefined, cameraUrl });
    if ("error" in r) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status });
    // No render to wait for: put it together now, after the reply.
    if (cameraUrl) waitUntil(finishTemplateVideo(s.admin, r.videoId, cameraUrl));
    return NextResponse.json(r);
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
