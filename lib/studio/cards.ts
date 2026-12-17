/**
 * On-screen cards over an avatar video (2026-12-13, Spark Studio part 3,
 * the owner's approved mockup docs/mockups/studio-cards.html, in Grok's look).
 *
 * A video made from one of the library ideas that carries a `card`
 * (lib/studio/ideas.ts) gets it in the store step: the words are picked from
 * the script by AI (only what is said, never a new number), each card comes
 * up as its line is spoken (timed from the captions), and the cards are laid
 * over the finished picture in one FFmpeg pass. Anything that fails leaves
 * the video as it was.
 *
 * Server only.
 */
import ffmpeg from "fluent-ffmpeg";
import ffmpegPath from "@ffmpeg-installer/ffmpeg";
import { promises as fs } from "fs";
import { readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import * as opentypeNs from "opentype.js";
import sharp from "sharp";
import { openaiChatJson } from "@/lib/api/openai-chat";
import { glyphPathData } from "@/lib/utils/glyph-path-data";
import { beatsFromSrt } from "@/lib/utils/script-beats";
import { formatPhone } from "@/lib/utils/format-phone";
import { probeVideoSize } from "@/lib/utils/fit-frame";
import { STUDIO_IDEAS, type CardKind } from "@/lib/studio/ideas";
import type { createAdminClient } from "@/lib/supabase/admin";
import { driveRoute, findPlace, fitView, geocode, staticMap, toPicture, type LatLng } from "@/lib/studio/maps";
import type { CompsSet } from "@/lib/studio/comps";

ffmpeg.setFfmpegPath(ffmpegPath.path);

// Old UMD package: its functions land on the namespace or on .default.
const opentype = ((opentypeNs as unknown as { default?: typeof opentypeNs }).default ?? opentypeNs);

// ── Grok's tokens ─────────────────────────────────────────────────────────────
const DEFAULT_GOLD = "#D4A24C";
const DEFAULT_AMBER = "#BA7517";
const INK = "#151517";
const CARD = "#fffdf8";
const LINE = "#ecdcbd";
const MUTED = "#6b6254";
const FAINT = "#b9ad97";
const RED = "#D7262B";

// ── Plans ─────────────────────────────────────────────────────────────────────
interface Sentence { text: string; start: number; end: number }
type Plan =
  | { kind: "checklist"; title: string; items: { text: string; at: number }[] }
  | { kind: "countdown"; items: { n: number; text: string; at: number }[] }
  | { kind: "myths"; items: { text: string; at: number }[] }
  | { kind: "timeline"; title: string; items: { label: string; text: string; at: number }[] }
  | { kind: "compare"; left: string; right: string; rows: { label: string; left: string; right: string }[]; at: number }
  | { kind: "choice"; a: string; b: string; at: number }
  | { kind: "cta"; text: string; phone: string; at: number }
  | { kind: "name"; name: string; company: string }
  // Big words for the punch of a line (2026-12-17): "HOME PRICES / UP 85%+ / Two Raleigh ZIP codes".
  | { kind: "headline"; top: string; big: string; sub: string; at: number }
  // Charts
  | { kind: "stat"; items: { label: string; value: string; change: string; at: number }[] }
  | { kind: "gauge"; title: string; rate: number; at: number }
  | { kind: "needle"; side: "buyer" | "balanced" | "seller" | null; months: number | null; label: string; at: number }
  | { kind: "trend"; title: string; points: { label: string; value: number; text: string }[]; at: number }
  | { kind: "bars"; title: string; bars: { label: string; value: number; text: string }[]; highlight: number; at: number }
  | { kind: "stack"; title: string; parts: { label: string; value: number; text: string; at: number }[]; total: string }
  | { kind: "gap"; title: string; low: GapEnd; high: GapEnd; gap: string; at: number }
  | { kind: "sold"; title: string; items: { address: string; price: string; at: number }[] }
  // Maps (docs/mockups/studio-maps.html): real Google maps, places placed in design units.
  | { kind: "pin"; address: string; date: string; time: string; at: number; far: string; near: string; farPin: Pt }
  | { kind: "route"; map: string; home: Pt | null; stops: { name: string; minutes: number | null; at: number; pt: Pt; path: Pt[] }[] }
  | { kind: "comps"; map: string; home: Pt | null; at: number; sales: { price: string; pt: Pt }[] };
interface GapEnd { label: string; value: number; text: string }
type Pt = [number, number];
const MAP_KINDS = new Set<CardKind>(["pin", "route", "comps"]);

const SHAPES: Record<Exclude<CardKind, "name">, string> = {
  checklist: `{"title": "2 to 4 words", "items": [{"text": "a to-do, at most 5 words", "at": sentence number}]}  (2 to 6 items, the steps of the checklist as they are said)`,
  countdown: `{"items": [{"n": the number counted down, "text": "the thing, at most 5 words", "at": sentence number}]}  (2 to 7 items, counting down, e.g. 5,4,3,2,1; number them yourself if the script lists them without numbers)`,
  myths: `{"items": [{"text": "the myth as people say it, at most 7 words", "at": sentence number where the myth is first said}]}  (1 to 5 myths)`,
  timeline: `{"title": "2 to 4 words", "items": [{"label": "when, at most 3 words, e.g. Day 1, Week 2", "text": "what happens, at most 4 words", "at": sentence number}]}  (2 to 6 stops, in order)`,
  compare: `{"left": "first thing compared, at most 3 words", "right": "second thing, at most 3 words", "rows": [{"label": "what is measured, at most 3 words", "left": "short value", "right": "short value"}], "at": sentence number where the comparison starts}  (1 to 3 rows; every value must be a number or word said in the script)`,
  choice: `{"a": "first choice, at most 3 words", "b": "second choice, at most 3 words", "at": sentence number where the two choices are put}`,
  cta: `{"text": "the ask as a short question or line, at most 6 words", "at": sentence number where the agent asks viewers to get in touch}`,
  stat: `{"items": [{"label": "what the number is, at most 4 words, e.g. Median price", "value": "the number as said, short, e.g. $415,000 or 12 days or 6.2%", "change": "the change if said, at most 5 words, e.g. up 4% from last year, else empty", "at": sentence number}]}  (1 to 4 of the main numbers, in the order said)`,
  gauge: `{"title": "2 to 4 words, e.g. 30-year fixed rate", "rate": the mortgage rate as a number, e.g. 6.2, "at": sentence number where the rate is said}`,
  needle: `{"side": "buyer" or "balanced" or "seller", "months": months of inventory as a number if said, else null, "label": "the reason in at most 6 words, e.g. 2.1 months of homes", "at": sentence number where the agent says which market it is}`,
  trend: `{"title": "2 to 4 words", "points": [{"label": "when, at most 2 words, e.g. 2015", "value": number, "text": "the value as said, short, e.g. $240K"}], "at": sentence number where the trend is first described}  (2 to 6 points, oldest first)`,
  bars: `{"title": "2 to 5 words", "bars": [{"label": "at most 2 words", "value": number, "text": "the value as said, short"}], "highlight": number of the bar talked about most (1 = first), "at": sentence number}  (2 to 5 bars)`,
  stack: `{"title": "2 to 5 words", "parts": [{"label": "at most 3 words", "value": number, "text": "the amount as said, short, e.g. $4.8K", "at": sentence number where this part is named}], "total": "the total as said, short, or empty"}  (2 to 5 parts of one whole)`,
  gap: `{"title": "2 to 4 words, e.g. The appraisal gap", "low": {"label": "at most 2 words, e.g. Appraised", "value": number, "text": "as said, short, e.g. $480K"}, "high": {"label": "at most 2 words, e.g. Offer", "value": number, "text": "as said, short"}, "gap": "the difference as said, short, or empty", "at": sentence number}`,
  sold: `{"title": "2 to 4 words, e.g. Sold this week", "items": [{"address": "street address, at most 4 words", "price": "price as said, short, e.g. $389,000", "at": sentence number}]}  (1 to 6 sales)`,
  pin: `{"address": "the open house's street address as said, e.g. 24 Oak Street, else empty", "date": "the day or date as said, short, e.g. Sat, Dec 20, else empty", "time": "the hours as said, short, e.g. 1 to 4 PM, else empty", "at": sentence number where the open house is first mentioned}`,
  route: `{"home": "the listing's street address if said, else empty", "places": [{"name": "the place's own name as said, e.g. Oak Elementary, the Main Street shops, Lansdale train station", "at": sentence number where it is named}]}  (1 to 4 real places near the listing, in the order said; leave out the town itself and vague places like "great restaurants")`,
  comps: `{"at": sentence number where the agent first talks about recent sales or comparable homes, else where they explain how the price is set}`,
};

async function planCards(kind: Exclude<CardKind, "name">, sentences: Sentence[]): Promise<Record<string, unknown> | null> {
  const numbered = sentences.map((s, i) => `${i + 1}. ${s.text}`).join("\n");
  return openaiChatJson(
    `You pick the words for a short on-screen card in a real estate agent's video, from what the agent says.
Use only words, names and numbers that are in the sentences. Never add a number, price, fact or name that is not said. Keep the agent's meaning. No emojis, no quotes.
Numbers said in words go in digits (four hundred fifteen thousand dollars → $415,000; six point two percent → 6.2%).
Return ONLY JSON in this shape:
${SHAPES[kind]}
If the sentences don't have what this card needs, return {"none": true}.`,
    [{ role: "user", content: numbered.slice(0, 12_000) }],
    { maxTokens: 900, label: `studio-cards-${kind}`, timeoutMs: 30_000 },
  );
}

/**
 * Shortened at a word, not through one (2026-12-16): "1,808 square feet" at
 * 16 characters read "1,808 square fee" on the owner's video.
 */
const str = (v: unknown, max: number) => {
  if (typeof v !== "string") return "";
  const t = v.replace(/["“”]/g, "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1).lastIndexOf(" ");
  return (cut >= Math.ceil(max / 2) ? t.slice(0, cut) : t.slice(0, max)).replace(/[\s,;:–—-]+$/, "");
};
/** A number from the model: 6.2, "6.2", "$415,000" or "4%"; NaN when none. */
const num = (v: unknown) => {
  if (v === null || v === undefined || v === "") return NaN;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,%\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

/** The model's answer, made safe: sentence numbers in range and in order. */
function cleanPlan(kind: Exclude<CardKind, "name">, raw: Record<string, unknown> | null, count: number, phone: string): Plan | null {
  if (!raw || raw.none) return null;
  const at = (v: unknown) => {
    const n = Math.round(Number(v)) - 1;
    return Number.isFinite(n) && n >= 0 && n < count ? n : -1;
  };
  const list = <T extends { at: number }>(items: unknown, map: (o: Record<string, unknown>) => T | null, min: number, max: number): T[] | null => {
    if (!Array.isArray(items)) return null;
    const out = items
      .map((o) => (o && typeof o === "object" ? map(o as Record<string, unknown>) : null))
      .filter((x): x is T => !!x && x.at >= 0)
      .sort((a, b) => a.at - b.at)
      .slice(0, max);
    return out.length >= min ? out : null;
  };
  switch (kind) {
    case "checklist": {
      const items = list(raw.items, (o) => (str(o.text, 40) ? { text: str(o.text, 40), at: at(o.at) } : null), 2, 6);
      return items ? { kind, title: str(raw.title, 30) || "Checklist", items } : null;
    }
    case "countdown": {
      const items = list(raw.items, (o) => {
        const n = Math.round(Number(o.n));
        return str(o.text, 40) && Number.isFinite(n) && n >= 0 && n < 100 ? { n, text: str(o.text, 40), at: at(o.at) } : null;
      }, 2, 7);
      return items ? { kind, items } : null;
    }
    case "myths": {
      const items = list(raw.items, (o) => (str(o.text, 60) ? { text: str(o.text, 60), at: at(o.at) } : null), 1, 5);
      return items ? { kind, items } : null;
    }
    case "timeline": {
      const items = list(raw.items, (o) => (str(o.label, 16) ? { label: str(o.label, 16), text: str(o.text, 32), at: at(o.at) } : null), 2, 6);
      return items ? { kind, title: str(raw.title, 30) || "Timeline", items } : null;
    }
    case "compare": {
      const rows = Array.isArray(raw.rows)
        ? (raw.rows as Record<string, unknown>[])
            .map((r) => ({ label: str(r?.label, 24), left: str(r?.left, 12), right: str(r?.right, 12) }))
            .filter((r) => r.label && r.left && r.right)
            .slice(0, 3)
        : [];
      const a = at(raw.at);
      return str(raw.left, 20) && str(raw.right, 20) && rows.length > 0 && a >= 0
        ? { kind, left: str(raw.left, 20), right: str(raw.right, 20), rows, at: a }
        : null;
    }
    case "choice": {
      const a = at(raw.at);
      return str(raw.a, 24) && str(raw.b, 24) && a >= 0 ? { kind, a: str(raw.a, 24), b: str(raw.b, 24), at: a } : null;
    }
    case "cta": {
      const a = at(raw.at);
      return str(raw.text, 48) && a >= 0 ? { kind, text: str(raw.text, 48), phone, at: a } : null;
    }
    case "stat": {
      const items = list(raw.items, (o) => {
        // Room for "1,818 square feet"; fitSize shrinks it to the card.
        const value = str(o.value, 22);
        return /\d/.test(value) ? { label: str(o.label, 30), value, change: str(o.change, 36), at: at(o.at) } : null;
      }, 1, 4);
      return items ? { kind, items } : null;
    }
    case "gauge": {
      const rate = num(raw.rate);
      const a = at(raw.at);
      return rate > 0 && rate < 25 && a >= 0 ? { kind, title: str(raw.title, 30) || "Mortgage rate", rate, at: a } : null;
    }
    case "needle": {
      const side = raw.side === "buyer" || raw.side === "balanced" || raw.side === "seller" ? raw.side : null;
      const months = num(raw.months);
      const a = at(raw.at);
      const m = months > 0 && months < 40 ? months : null;
      return (side || m !== null) && a >= 0 ? { kind, side, months: m, label: str(raw.label, 40), at: a } : null;
    }
    case "trend": {
      const points = Array.isArray(raw.points)
        ? (raw.points as Record<string, unknown>[])
            .map((o) => ({ label: str(o?.label, 12), value: num(o?.value), text: str(o?.text, 12) }))
            .filter((o) => o.label && Number.isFinite(o.value))
            .slice(0, 6)
        : [];
      const a = at(raw.at);
      return points.length >= 2 && a >= 0 ? { kind, title: str(raw.title, 30) || "The trend", points, at: a } : null;
    }
    case "bars": {
      const bars = Array.isArray(raw.bars)
        ? (raw.bars as Record<string, unknown>[])
            .map((o) => ({ label: str(o?.label, 14), value: num(o?.value), text: str(o?.text, 10) }))
            .filter((o) => o.label && o.value >= 0)
            .slice(0, 5)
        : [];
      const a = at(raw.at);
      const hl = Math.round(num(raw.highlight)) - 1;
      return bars.length >= 2 && bars.some((b) => b.value > 0) && a >= 0
        ? { kind, title: str(raw.title, 34) || "By the numbers", bars, highlight: hl >= 0 && hl < bars.length ? hl : -1, at: a }
        : null;
    }
    case "stack": {
      const parts = list(raw.parts, (o) => {
        const value = num(o.value);
        return str(o.label, 24) && value > 0 ? { label: str(o.label, 24), value, text: str(o.text, 12), at: at(o.at) } : null;
      }, 2, 5);
      return parts ? { kind, title: str(raw.title, 34) || "Where it goes", parts, total: str(raw.total, 14) } : null;
    }
    case "gap": {
      const end = (o: unknown): GapEnd | null => {
        const r = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
        const value = num(r.value);
        return str(r.label, 14) && Number.isFinite(value) ? { label: str(r.label, 14), value, text: str(r.text, 12) } : null;
      };
      const low = end(raw.low), high = end(raw.high);
      const a = at(raw.at);
      if (!low || !high || low.value === high.value || a < 0) return null;
      const [lo, hi] = low.value < high.value ? [low, high] : [high, low];
      return { kind, title: str(raw.title, 30) || "The gap", low: lo, high: hi, gap: str(raw.gap, 14), at: a };
    }
    case "sold": {
      const items = list(raw.items, (o) => (str(o.address, 30) && /\d/.test(str(o.price, 14)) ? { address: str(o.address, 30), price: str(o.price, 14), at: at(o.at) } : null), 1, 6);
      return items ? { kind, title: str(raw.title, 30) || "Just sold", items } : null;
    }
    // Maps are planned with their places found (mapPlan).
    case "pin": case "route": case "comps":
      return null;
  }
}

// ── Maps ──────────────────────────────────────────────────────────────────────
/** The map inside the card, in design units. */
const MX = 12, MY = 48, MW = 396, MH = 248;
const pt = (p: LatLng, c: LatLng, z: number): Pt => toPicture(p, c, z, MW, MH);
/** Fewer points for a long road: every few, keeping both ends. */
function thin(points: Pt[], max = 90): Pt[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/**
 * A map card's plan: what the agent says (the address, the places, when the
 * sales come up) found on a real map. Null when the place can't be found or
 * there's no Google Maps key: the video goes without it.
 */
async function mapPlan(kind: "pin" | "route" | "comps", sentences: Sentence[], ctx: MapContext): Promise<Plan | null> {
  const count = sentences.length;
  const at = (v: unknown) => {
    const n = Math.round(Number(v)) - 1;
    return Number.isFinite(n) && n >= 0 && n < count ? n : -1;
  };
  const town = ctx.town;
  if (kind === "comps") {
    const set = ctx.comps;
    if (!set || set.sales.length === 0) return null;
    const raw = await planCards(kind, sentences);
    const a = at(raw?.at);
    const all: LatLng[] = [...set.sales, ...(set.home ? [set.home] : [])];
    const view = fitView(all, MW, MH, 40, 16);
    const map = await staticMap(view.center, view.zoom, MW, MH);
    if (!map) return null;
    return {
      kind, map, at: a >= 0 ? a : Math.min(count - 1, Math.floor(count * 0.3)),
      home: set.home ? pt(set.home, view.center, view.zoom) : null,
      sales: set.sales.map((s) => ({ price: shortPrice(s.price), pt: pt(s, view.center, view.zoom) })),
    };
  }
  const raw = await planCards(kind, sentences);
  if (!raw || raw.none) return null;
  if (kind === "pin") {
    const address = str(raw.address, 60);
    const a = at(raw.at);
    if (!address || a < 0) return null;
    const g = await geocode(town ? `${address}, ${town}` : address);
    if (!g?.exact) { console.warn(`[studio-cards] open house address not found on the map: ${address}`); return null; }
    const [far, near] = await Promise.all([staticMap(g, 13, MW, MH), staticMap(g, 16, MW, MH)]);
    if (!far || !near) return null;
    return { kind, address, date: str(raw.date, 24), time: str(raw.time, 24), at: a, far, near, farPin: [MW / 2, MH / 2] };
  }
  // route
  const homeWords = str(raw.home, 60);
  const homeFound = homeWords ? await geocode(town ? `${homeWords}, ${town}` : homeWords) : null;
  const home = homeFound?.exact ? homeFound : null;
  const center = home ?? (town ? await geocode(town) : null);
  if (!center) return null;
  const asked = Array.isArray(raw.places) ? (raw.places as Record<string, unknown>[]) : [];
  const found = (await Promise.all(asked.slice(0, 4).map(async (o) => {
    const name = str(o?.name, 40);
    const a = at(o?.at);
    if (!name || a < 0) return null;
    const p = await findPlace(town ? `${name}, ${town}` : name, center);
    if (!p) return null;
    const road = home ? await driveRoute(home, p) : null;
    return { name, a, p, road };
  }))).filter((x): x is NonNullable<typeof x> => !!x).sort((x, y) => x.a - y.a);
  if (found.length === 0) return null;
  const every: LatLng[] = [...found.map((f) => f.p), ...found.flatMap((f) => f.road?.points ?? []), ...(home ? [home] : [])];
  const view = fitView(every, MW, MH, 30, 16);
  const map = await staticMap(view.center, view.zoom, MW, MH);
  if (!map) return null;
  return {
    kind, map,
    home: home ? pt(home, view.center, view.zoom) : null,
    stops: found.map((f) => ({
      name: f.name, minutes: f.road?.minutes ?? null, at: f.a, pt: pt(f.p, view.center, view.zoom),
      path: thin((f.road?.points ?? []).map((q) => pt(q, view.center, view.zoom))),
    })),
  };
}
/** "$498,000" → "$498K"; "$1,250,000" → "$1.25M". */
function shortPrice(p: string): string {
  const n = Number(p.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return p;
  return n >= 1_000_000 ? `$${(Math.round(n / 10_000) / 100).toString()}M` : `$${Math.round(n / 1000)}K`;
}
interface MapContext { town: string; comps: CompsSet | null }

/**
 * The cards a video may get on its own, with no library idea picked
 * (2026-12-14, the owner's yes): the lines a picture can't show, which are
 * numbers, prices, places and dates. What each one needs said, for the picker.
 */
const AUTO_CARDS: Partial<Record<Exclude<CardKind, "name">, string>> = {
  stat: "one to four key market numbers said with their values (median price, days on market, homes for sale)",
  sold: "specific homes sold, each with its address and price",
  gauge: "a mortgage rate as a number",
  needle: "whether it is a buyer's, seller's or balanced market, or months of inventory",
  trend: "one number at several points in time (prices over the years)",
  bars: "two to five numbers compared side by side",
  gap: "two prices and the difference between them (appraisal and offer)",
  stack: "the parts of one total, each with an amount (closing costs)",
  timeline: "steps in order, each with when it happens (Day 1, Week 2)",
  pin: "an open house with its address, day or time",
  route: "named real places near a home (a school, a park, shops, a station)",
};

/** Which one card, if any, shows facts this script says; null for general advice. */
async function autoCardKind(sentences: Sentence[]): Promise<Exclude<CardKind, "name"> | null> {
  const kinds = Object.keys(AUTO_CARDS) as Exclude<CardKind, "name">[];
  const raw = await openaiChatJson(
    `You decide whether a real estate agent's video gets one on-screen card. A card shows facts the agent actually says: numbers, prices, places or dates.
Pick the one card below whose facts are said most clearly. Only pick one when the sentences say the specific values it needs; general advice with no such values gets none.
${kinds.map((k) => `- ${k}: ${AUTO_CARDS[k]}`).join("\n")}
Return ONLY JSON: {"kind": one of ${kinds.map((k) => `"${k}"`).join(", ")} or "none"}`,
    [{ role: "user", content: sentences.map((s, i) => `${i + 1}. ${s.text}`).join("\n").slice(0, 12_000) }],
    { maxTokens: 60, label: "studio-cards-auto", timeoutMs: 20_000 },
  ).catch(() => null);
  const k = raw?.kind as Exclude<CardKind, "name"> | undefined;
  return k && kinds.includes(k) ? k : null;
}

/**
 * More cards on one video (2026-12-17, the owner's ask, after a market reel
 * with a new card every few lines): headlines for the punch of a line, a
 * number with what it is, and the closing ask. Picked around the main card's
 * lines, never on them, and only from what is said.
 */
async function extraPlans(sentences: Sentence[], busy: Set<number>, phone: string, withAsk: boolean): Promise<Plan[]> {
  const count = sentences.length;
  if (count < 5) return [];
  const raw = await openaiChatJson(
    `You add a few short on-screen cards to a real estate agent's video, the way a sharp market-update reel does: each card pops up while its line is said.
The sentences are numbered.${busy.size ? ` Sentences ${Array.from(busy).map((i) => i + 1).join(", ")} already have a card: use none of them.` : ""}
Pick 2 to 5 moments, spread across the video, each on a different sentence and at least 2 sentences apart. Kinds:
- headline: the punch of the line in big words. {"kind": "headline", "at": sentence number, "top": "2 to 4 words", "big": "1 to 3 words: the number or the punch, e.g. UP 85%+ or $1 MILLION", "sub": "2 to 5 words that frame it, e.g. Two Raleigh ZIP codes, else empty"}
  Make the first card a headline on one of the first 3 sentences: what the video is about.
- stat: one number said with what it is. {"kind": "stat", "at": sentence number, "label": "what the number is, at most 4 words", "value": "the number as said, short", "change": "the change if said, at most 5 words, else empty"}${withAsk ? `
- cta: only on the closing ask to get in touch. {"kind": "cta", "at": sentence number, "text": "the ask as a short question, at most 6 words, e.g. What is your home worth?"}` : ""}
Use only words, names and numbers said in the sentences. Never add a number, price or fact. Numbers in digits ($1,346,959; 88%). No emojis, no quotes.
Return ONLY JSON: {"cards": [ ... ]}`,
    [{ role: "user", content: sentences.map((x, i) => `${i + 1}. ${x.text}`).join("\n").slice(0, 12_000) }],
    { maxTokens: 900, label: "studio-cards-extra", timeoutMs: 30_000 },
  ).catch(() => null);
  const list = Array.isArray(raw?.cards) ? (raw!.cards as Record<string, unknown>[]) : [];
  const out: Plan[] = [];
  for (const o of list.slice(0, 6)) {
    const at = Math.round(Number(o?.at)) - 1;
    if (!Number.isFinite(at) || at < 0 || at >= count || busy.has(at)) continue;
    if (o.kind === "headline") {
      const big = str(o.big, 18).toUpperCase();
      if (big) out.push({ kind: "headline", top: str(o.top, 30).toUpperCase(), big, sub: str(o.sub, 34), at });
    } else if (o.kind === "stat") {
      const value = str(o.value, 22);
      if (/\d/.test(value)) out.push({ kind: "stat", items: [{ label: str(o.label, 30), value, change: str(o.change, 36), at }] });
    } else if (o.kind === "cta" && withAsk) {
      const text = str(o.text, 48);
      if (text) out.push({ kind: "cta", text, phone, at });
    }
  }
  return out;
}

/** A card's words, picked from the sentences and checked (a map's, found on the map). */
export async function cardPlan(kind: Exclude<CardKind, "name">, sentences: Sentence[], phone: string, ctx: MapContext = { town: "", comps: null }): Promise<Plan | null> {
  if (kind === "pin" || kind === "route" || kind === "comps") return mapPlan(kind, sentences, ctx);
  return cleanPlan(kind, await planCards(kind, sentences), sentences.length, phone);
}

// ── Drawing ───────────────────────────────────────────────────────────────────
// Montserrat from the app's own fonts (the server has none), drawn as
// outlines so nothing depends on system fonts (see glyphPathData).
type Font = opentypeNs.Font;
let fonts: { bold: Font; semi: Font } | null = null;
function getFonts() {
  if (!fonts) {
    const load = (file: string) => {
      const buf = readFileSync(join(process.cwd(), "public", "fonts", file));
      return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    };
    fonts = { bold: load("Montserrat-ExtraBold.ttf"), semi: load("Montserrat-SemiBold.ttf") };
  }
  return fonts;
}

const esc = (n: number) => Math.round(n * 100) / 100;

function words(t: string, x: number, y: number, size: number, font: Font, fill: string, anchor: "start" | "middle" | "end" = "start"): string {
  const w = font.getAdvanceWidth(t, size);
  const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  return `<path d="${glyphPathData(font.getPath(t, x0, y, size))}" fill="${fill}"/>`;
}

/** The largest size, down to `min`, at which `t` fits `maxW`. */
function fitSize(t: string, maxW: number, size: number, font: Font, min: number): number {
  let s = size;
  while (s > min && font.getAdvanceWidth(t, s) > maxW) s -= 1;
  return s;
}

/** Up to `lines` lines, each within maxW; a word too long is shrunk by fitSize later. */
function wrap(t: string, maxW: number, size: number, font: Font, lines = 2): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && font.getAdvanceWidth(next, size) > maxW) { out.push(cur); cur = w; }
    else cur = next;
  }
  if (cur) out.push(cur);
  if (out.length <= lines) return out;
  return [...out.slice(0, lines - 1), out.slice(lines - 1).join(" ")];
}

// ── Brand colour (2026-12-13, the owner's yes) ──────────────────────────────
/**
 * The accent the cards are drawn in: the agent's first real brand colour (not
 * near-white or near-black), deepened if too pale to show on the cream card;
 * Grok's gold when they have none. The card itself stays cream with dark text.
 */
interface Theme {
  gold: string; amber: string; light: string; on: string; onInk: string;
  /** The card and the words on it (2026-12-17): cream with dark words, or near-black with white. */
  card: string; cardOpacity: number; ink: string; line: string; muted: string; faint: string;
  border: string; borderOpacity: number;
}
export type CardStyle = "dark" | "light";
/** The dark card (2026-12-17, the owner's ask, after a reel with near-black cards and gold). */
const NIGHT = "#141416";
const rgbOf = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hexOf = (c: number[]) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
const mix = (h: string, to: number, t: number) => hexOf(rgbOf(h).map((v) => v + (to - v) * t));
function lum(h: string): number {
  const [r, g, b] = rgbOf(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const LIGHT_SURFACE = { card: CARD, cardOpacity: 0.96, ink: INK, line: LINE, muted: MUTED, faint: FAINT, border: LINE, borderOpacity: 1 };
const DARK_SURFACE = { card: NIGHT, cardOpacity: 0.93, ink: "#ffffff", line: "#3a342a", muted: "#cfc4ae", faint: "#7d7364", border: DEFAULT_GOLD, borderOpacity: 0.55 };

/**
 * Dark is the default (2026-12-17): near-black cards, white words, the brand
 * colour (or gold) for what matters. Light is the cream look from before.
 */
export function cardTheme(brand: (string | null)[] | null | undefined, style: CardStyle = "dark"): Theme {
  const dark = style !== "light";
  const surface = dark ? DARK_SURFACE : LIGHT_SURFACE;
  let c = (brand ?? []).find((x) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) && lum(x) > 0.02 && lum(x) < 0.85)?.toLowerCase() ?? null;
  if (!c) {
    return {
      gold: DEFAULT_GOLD, amber: dark ? "#e2b862" : DEFAULT_AMBER, light: "#e2b862", on: INK,
      onInk: dark ? INK : DEFAULT_GOLD, ...surface,
    };
  }
  // Deepened to show on cream, or lightened to show on near-black.
  for (let i = 0; i < 6 && contrast(c, surface.card) < (dark ? 3 : 1.9); i++) c = mix(c, dark ? 255 : 0, 0.15);
  return {
    gold: c,
    amber: dark ? mix(c, 255, 0.2) : mix(c, 0, 0.22),
    light: mix(c, 255, 0.18),
    on: contrast(c, "#ffffff") > contrast(c, INK) ? "#ffffff" : INK,
    // Words on an ink-coloured pill: dark ink takes the colour, white ink takes black.
    onInk: dark ? INK : contrast(c, INK) >= 3 ? c : CARD,
    ...surface,
    border: dark ? c : LINE,
  };
}

/** A tick inside an accent circle. */
function tick(cx: number, cy: number, r: number, th: Theme): string {
  return `<circle cx="${esc(cx)}" cy="${esc(cy)}" r="${esc(r)}" fill="${th.gold}"/>` +
    `<path d="M${esc(cx - r * 0.45)} ${esc(cy + r * 0.02)} L${esc(cx - r * 0.1)} ${esc(cy + r * 0.38)} L${esc(cx + r * 0.5)} ${esc(cy - r * 0.35)}" ` +
    `fill="none" stroke="${th.on}" stroke-width="${esc(r * 0.28)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/**
 * One card as a PNG: the body drawn in design units 420 wide, scaled to
 * `width` pixels, on a cream card with Grok's line and a soft shadow.
 * `body` returns the inside and the card's height in design units.
 */
async function cardPng(width: number, body: (u: number) => { svg: string; h: number; w?: number }, dest: string, th: Theme): Promise<{ w: number; h: number }> {
  const u = width / 420;
  const { svg, h, w = 420 } = body(u);
  const m = 18; // room for the shadow
  const W = Math.round(((w + m * 2) * u) / 2) * 2;
  const H = Math.round(((h + m * 2) * u) / 2) * 2;
  const doc =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${w + m * 2} ${h + m * 2}">` +
    `<defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.28"/></filter>` +
    `<linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${th.light}"/><stop offset="0.5" stop-color="${th.gold}"/><stop offset="1" stop-color="${th.amber}"/></linearGradient></defs>` +
    `<rect x="${m}" y="${m}" width="${w}" height="${h}" rx="22" fill="${th.card}" fill-opacity="${th.cardOpacity}" stroke="${th.border}" stroke-opacity="${th.borderOpacity}" stroke-width="1.5" filter="url(#s)"/>` +
    `<g transform="translate(${m} ${m})">${svg}</g></svg>`;
  await sharp(Buffer.from(doc)).png().toFile(dest);
  return { w: W, h: H };
}

const PAD = 22;

/** Each state of the card a plan makes, with when it shows. */
interface Frame {
  /** p: how far the move-in has got, 0 to 1 (always 1 for a still card). The height must not depend on p. */
  draw: (u: number, p: number) => { svg: string; h: number; w?: number };
  from: number;
  to: number;
  fadeIn: boolean;
  /** Seconds of move-in (count up, swing, grow) before it holds still. */
  anim?: number;
}

// ── Chart helpers ─────────────────────────────────────────────────────────────
const ease = (p: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);
/** p's progress through the stretch a..b of the move-in, 0 to 1. */
const part = (p: number, a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));

/** "$415,000" partway: the same text with its number counted up from 0. */
function countUp(text: string, p: number): string {
  const m = text.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!m || p >= 1) return text;
  const raw = m[2];
  const val = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(val)) return text;
  const dec = raw.includes(".") ? raw.split(".")[1].length : 0;
  let s = (val * p).toFixed(dec);
  if (raw.includes(",")) {
    const [i, d] = s.split(".");
    s = Number(i).toLocaleString("en-US") + (d ? `.${d}` : "");
  }
  return m[1] + s + m[3];
}

/** A point on a half-circle dial: f 0 = left end, 1 = right end, over the top. */
function dialPt(cx: number, cy: number, r: number, f: number): [number, number] {
  return [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)];
}
function arc(cx: number, cy: number, r: number, a: number, b: number, color: string, width: number, cap: "round" | "butt" = "round"): string {
  const [x0, y0] = dialPt(cx, cy, r, a);
  const [x1, y1] = dialPt(cx, cy, r, b);
  return `<path d="M${esc(x0)} ${esc(y0)} A${r} ${r} 0 0 1 ${esc(x1)} ${esc(y1)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="${cap}"/>`;
}
function dialNeedle(cx: number, cy: number, len: number, f: number, color = INK): string {
  const [x, y] = dialPt(cx, cy, len, f);
  return `<line x1="${cx}" y1="${cy}" x2="${esc(x)}" y2="${esc(y)}" stroke="${color}" stroke-width="6" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="9" fill="${color}"/>`;
}
/** Text centred on x but kept inside the card. */
function wordsIn(t: string, x: number, y: number, size: number, font: Font, fill: string): string {
  const w = font.getAdvanceWidth(t, size);
  const cx = Math.min(420 - PAD / 2 - w / 2, Math.max(PAD / 2 + w / 2, x));
  return words(t, cx, y, size, font, fill, "middle");
}
const fade = (o: number, inner: string) => (o >= 1 ? inner : o <= 0 ? "" : `<g opacity="${esc(o)}">${inner}</g>`);

/** Where the market needle points: from months of homes if said, else the side the agent named. */
function needleAt(plan: { side: "buyer" | "balanced" | "seller" | null; months: number | null }): number {
  const zone = (f: number) => (f < 1 / 3 ? "buyer" : f > 2 / 3 ? "seller" : "balanced");
  const m = plan.months;
  let f: number | null = null;
  if (m !== null) {
    f = m <= 4 ? 1 - (m / 4) / 3 : m <= 6 ? 2 / 3 - ((m - 4) / 2) / 3 : 1 / 3 - (Math.min(m - 6, 6) / 6) / 3;
  }
  // The agent's own call wins where it and the months disagree (markets draw the lines differently).
  if (f === null || (plan.side && zone(f) !== plan.side)) f = plan.side === "buyer" ? 1 / 6 : plan.side === "seller" ? 5 / 6 : 0.5;
  return Math.min(0.95, Math.max(0.05, f));
}
function framesFor(plan: Plan, s: Sentence[], end: number, th: Theme): Frame[] {
  const { bold, semi } = getFonts();
  const GOLD = th.gold, AMBER = th.amber;
  // The card's own colours, light or dark (2026-12-17). Boxes drawn on a map
  // stay dark whatever the card: the map under them is always light.
  const INK = th.ink, CARD = th.card, LINE = th.line, MUTED = th.muted, FAINT = th.faint;
  const ON_MAP = "#151517";
  const STACK = [th.gold, th.amber, INK, mix(th.gold, 255, 0.45), "#c9b48d"];
  // A map card: its title, then the map, cut to a rounded frame.
  const mapImage = (url: string, transform = "") =>
    `<image xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${url}" href="${url}" x="${MX}" y="${MY}" width="${MW}" height="${MH}" preserveAspectRatio="none"${transform ? ` transform="${transform}"` : ""}/>`;
  const mapCard = (title: string, inner: string) =>
    words(title, PAD, PAD + 18, fitSize(title, 376, 21, bold, 13), bold, INK) +
    `<clipPath id="mapclip"><rect x="${MX}" y="${MY}" width="${MW}" height="${MH}" rx="14"/></clipPath>` +
    `<g clip-path="url(#mapclip)"><rect x="${MX}" y="${MY}" width="${MW}" height="${MH}" fill="#f3ead8"/>${inner}</g>` +
    `<rect x="${MX}" y="${MY}" width="${MW}" height="${MH}" rx="14" fill="none" stroke="${LINE}" stroke-width="1.5"/>`;
  const pinMark = (x: number, y: number, s: number) =>
    `<path d="M${esc(x)} ${esc(y)} C${esc(x - 11 * s)} ${esc(y - 14 * s)} ${esc(x - 11 * s)} ${esc(y - 30 * s)} ${esc(x)} ${esc(y - 30 * s)} C${esc(x + 11 * s)} ${esc(y - 30 * s)} ${esc(x + 11 * s)} ${esc(y - 14 * s)} ${esc(x)} ${esc(y)}Z" fill="${th.amber}" stroke="#fff" stroke-width="2"/>` +
    `<circle cx="${esc(x)}" cy="${esc(y - 20 * s)}" r="${esc(4.5 * s)}" fill="#fff"/>`;
  const startOf = (i: number) => s[i]?.start ?? 0;
  const endOf = (i: number) => s[i]?.end ?? end;
  const frames: Frame[] = [];

  switch (plan.kind) {
    case "checklist": {
      const n = plan.items.length;
      const until = Math.min(end, endOf(plan.items[n - 1].at) + 2.5);
      plan.items.forEach((_, k) => {
        // Four rows at most on screen: the newest, and the three before it.
        const shown = plan.items.slice(Math.max(0, k - 3), k + 1);
        frames.push({
          from: startOf(plan.items[k].at),
          to: k < n - 1 ? startOf(plan.items[k + 1].at) : until,
          fadeIn: k === 0,
          draw: () => {
            let svg = words(plan.title, PAD, PAD + 26, fitSize(plan.title, 420 - PAD * 2, 28, bold, 18), bold, INK);
            shown.forEach((it, r) => {
              const cy = PAD + 58 + r * 42;
              svg += tick(PAD + 14, cy, 14, th);
              svg += words(it.text, PAD + 40, cy + 8, fitSize(it.text, 420 - PAD * 2 - 40, 22, semi, 15), semi, INK);
            });
            return { svg, h: PAD + 44 + shown.length * 42 + PAD - 6 };
          },
        });
      });
      break;
    }
    case "countdown": {
      plan.items.forEach((it, k) => {
        const from = startOf(it.at);
        const next = k < plan.items.length - 1 ? startOf(plan.items[k + 1].at) : end;
        frames.push({
          from, to: Math.min(next, from + 9, end), fadeIn: true,
          draw: () => {
            const num = String(it.n);
            const nw = bold.getAdvanceWidth(num, 84);
            const lines = wrap(it.text, 420 - PAD * 2 - nw - 18, 25, bold, 2);
            let svg = words(num, PAD, 104, 84, bold, AMBER);
            const top = 68 - (lines.length - 1) * 16;
            lines.forEach((l, i) => {
              svg += words(l, PAD + nw + 18, top + i * 32, fitSize(l, 420 - PAD * 2 - nw - 18, 25, bold, 16), bold, INK);
            });
            return { svg, h: 128 };
          },
        });
      });
      break;
    }
    case "myths": {
      plan.items.forEach((it, k) => {
        const from = startOf(it.at);
        const next = k < plan.items.length - 1 ? startOf(plan.items[k + 1].at) : end;
        const to = Math.min(next, Math.max(endOf(it.at) + 2, from + 4), from + 9, end);
        const body = (crossed: boolean) => () => {
          const lines = wrap(it.text, 420 - PAD * 2, 25, bold, 2);
          let svg = words("MYTH", 210, PAD + 18, 18, bold, RED, "middle");
          lines.forEach((l, i) => {
            svg += words(l, 210, PAD + 58 + i * 32, fitSize(l, 420 - PAD * 2, 25, bold, 16), bold, INK, "middle");
          });
          const h = PAD + 44 + lines.length * 32 + PAD;
          if (crossed) {
            // Wide enough to strike the whole line, from corner to corner.
            const cx = 210, cy = h / 2 + 4, rx = 150, ry = h / 2 - 12;
            svg += `<path d="M${cx - rx} ${esc(cy - ry)} L${cx + rx} ${esc(cy + ry)} M${cx + rx} ${esc(cy - ry)} L${cx - rx} ${esc(cy + ry)}" stroke="${RED}" stroke-width="12" stroke-linecap="round" opacity="0.85"/>`;
          }
          return { svg, h };
        };
        const crossAt = Math.min(to - 0.5, from + 1.2);
        frames.push({ from, to: crossAt, fadeIn: true, draw: body(false) });
        frames.push({ from: crossAt, to, fadeIn: false, draw: body(true) });
      });
      break;
    }
    case "timeline": {
      const n = plan.items.length;
      const until = Math.min(end, endOf(plan.items[n - 1].at) + 2.5);
      plan.items.forEach((it, k) => {
        frames.push({
          from: startOf(it.at),
          to: k < n - 1 ? startOf(plan.items[k + 1].at) : until,
          fadeIn: k === 0,
          draw: () => {
            let svg = words(plan.title, PAD, PAD + 26, fitSize(plan.title, 420 - PAD * 2, 28, bold, 18), bold, INK);
            const y = PAD + 66;
            const x0 = PAD + 20, x1 = 420 - PAD - 20;
            const xs = plan.items.map((_, i) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1)));
            svg += `<rect x="${x0}" y="${y - 2}" width="${x1 - x0}" height="4" rx="2" fill="${LINE}"/>`;
            svg += `<rect x="${x0}" y="${y - 2}" width="${esc(xs[k] - x0)}" height="4" rx="2" fill="${GOLD}"/>`;
            plan.items.forEach((p, i) => {
              const done = i <= k;
              svg += `<circle cx="${esc(xs[i])}" cy="${y}" r="10" fill="${done ? GOLD : LINE}" stroke="${CARD}" stroke-width="3"/>`;
              const slot = (x1 - x0) / Math.max(1, n - 1) + 8;
              svg += words(p.label, xs[i], y + 34, fitSize(p.label, Math.min(110, slot), 14, bold, 9), bold, done ? INK : FAINT, "middle");
            });
            if (it.text) svg += words(it.text, 210, y + 72, fitSize(it.text, 420 - PAD * 2, 22, bold, 14), bold, INK, "middle");
            return { svg, h: y + (it.text ? 86 : 50) };
          },
        });
      });
      break;
    }
    case "compare": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 3), from + 12), fadeIn: true,
        draw: () => {
          const cx = [PAD + (420 - PAD * 2) / 4, 420 - PAD - (420 - PAD * 2) / 4];
          const colW = (420 - PAD * 2) / 2 - 12;
          let svg = "";
          [plan.left, plan.right].forEach((name, i) => {
            svg += words(name, cx[i], PAD + 22, fitSize(name, colW, 20, bold, 12), bold, INK, "middle");
            svg += `<rect x="${esc(cx[i] - colW / 2)}" y="${PAD + 32}" width="${esc(colW)}" height="3" rx="1.5" fill="${GOLD}"/>`;
          });
          plan.rows.forEach((r, j) => {
            const y = PAD + 76 + j * 64;
            [r.left, r.right].forEach((v, i) => {
              svg += words(v, cx[i], y, fitSize(v, colW, 32, bold, 16), bold, INK, "middle");
              svg += words(r.label, cx[i], y + 20, fitSize(r.label, colW, 13, semi, 9), semi, MUTED, "middle");
            });
          });
          return { svg, h: PAD + 60 + plan.rows.length * 64 + PAD - 8 };
        },
      });
      break;
    }
    case "choice": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 2), from + 12), fadeIn: true,
        draw: () => {
          let size = 21;
          const orW = 40;
          const pill = (t: string, sz: number) => bold.getAdvanceWidth(t, sz) + 40;
          while (size > 13 && pill(plan.a, size) + pill(plan.b, size) + orW > 420 - PAD * 2) size -= 1;
          const wa = pill(plan.a, size), wb = pill(plan.b, size);
          const x = (420 - (wa + wb + orW)) / 2;
          const y = PAD, ph = 54;
          let svg = `<rect x="${esc(x)}" y="${y}" width="${esc(wa)}" height="${ph}" rx="27" fill="${GOLD}"/>`;
          svg += words(plan.a, x + wa / 2, y + 34, size, bold, th.on, "middle");
          svg += words("or", x + wa + orW / 2, y + 33, 18, semi, MUTED, "middle");
          svg += `<rect x="${esc(x + wa + orW)}" y="${y}" width="${esc(wb)}" height="${ph}" rx="27" fill="${INK}"/>`;
          svg += words(plan.b, x + wa + orW + wb / 2, y + 34, size, bold, th.onInk, "middle");
          return { svg, h: ph + PAD * 2 };
        },
      });
      break;
    }
    case "cta": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 2.5)), fadeIn: true,
        draw: () => {
          const lines = wrap(plan.text, 420 - PAD * 2, 26, bold, 2);
          let svg = "";
          lines.forEach((l, i) => {
            svg += words(l, 210, PAD + 28 + i * 34, fitSize(l, 420 - PAD * 2, 26, bold, 16), bold, INK, "middle");
          });
          const btn = plan.phone ? `Call or text · ${plan.phone}` : "Send me a message";
          const bs = fitSize(btn, 420 - PAD * 2 - 44, 20, bold, 12);
          const bw = bold.getAdvanceWidth(btn, bs) + 44;
          const by = PAD + 16 + lines.length * 34;
          svg += `<rect x="${esc(210 - bw / 2)}" y="${by}" width="${esc(bw)}" height="48" rx="24" fill="url(#g)"/>`;
          svg += words(btn, 210, by + 31, bs, bold, th.on, "middle");
          return { svg, h: by + 48 + PAD };
        },
      });
      break;
    }
    // ── Charts ──
    case "stat": {
      plan.items.forEach((it, k) => {
        const from = startOf(it.at);
        const next = k < plan.items.length - 1 ? startOf(plan.items[k + 1].at) : end;
        frames.push({
          from, to: Math.min(next, Math.max(from + 5, endOf(it.at) + 2.5), from + 10, end), fadeIn: true, anim: 0.9,
          draw: (_u, p) => {
            let svg = it.label ? words(it.label, 210, PAD + 20, fitSize(it.label, 376, 20, bold, 13), bold, MUTED, "middle") : "";
            const top = it.label ? PAD + 28 : PAD;
            svg += words(countUp(it.value, ease(p)), 210, top + 64, fitSize(it.value, 376, 66, bold, 28), bold, INK, "middle");
            if (it.change) svg += words(it.change, 210, top + 98, fitSize(it.change, 376, 19, bold, 12), bold, AMBER, "middle");
            return { svg, h: top + (it.change ? 114 : 86) };
          },
        });
      });
      break;
    }
    case "gauge": {
      const from = startOf(plan.at);
      const lo = plan.rate >= 3 && plan.rate <= 9 ? 3 : Math.max(0, Math.floor(plan.rate - 3));
      const hi = lo + 6;
      const f = Math.min(1, Math.max(0, (plan.rate - lo) / (hi - lo)));
      const dec = String(plan.rate).includes(".") ? Math.min(2, String(plan.rate).split(".")[1].length) : 0;
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 3), from + 12), fadeIn: true, anim: 1.2,
        draw: (_u, p) => {
          const e = ease(p);
          const cx = 210, r = 100, cy = PAD + 40 + r;
          let svg = words(plan.title, 210, PAD + 20, fitSize(plan.title, 376, 21, bold, 13), bold, INK, "middle");
          svg += arc(cx, cy, r, 0, 1, LINE, 18);
          if (e * f > 0.004) svg += arc(cx, cy, r, 0, e * f, GOLD, 18);
          svg += dialNeedle(cx, cy, r - 24, e * f, INK);
          svg += words(`${lo}%`, cx - r, cy + 26, 14, semi, MUTED, "middle") + words(`${hi}%`, cx + r, cy + 26, 14, semi, MUTED, "middle");
          svg += words(`${(lo + (plan.rate - lo) * e).toFixed(dec)}%`, cx, cy + 50, 34, bold, INK, "middle");
          return { svg, h: cy + 62 };
        },
      });
      break;
    }
    case "needle": {
      const from = startOf(plan.at);
      const f = needleAt(plan);
      const side = f < 1 / 3 ? 0 : f > 2 / 3 ? 2 : 1;
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 3), from + 12), fadeIn: true, anim: 1.3,
        draw: (_u, p) => {
          const e = ease(p);
          const cx = 210, r = 100, cy = PAD + 62 + r;
          let svg = words("Buyer's or seller's market?", 210, PAD + 20, fitSize("Buyer's or seller's market?", 376, 20, bold, 13), bold, INK, "middle");
          svg += arc(cx, cy, r, 0, 1 / 3, MUTED, 18, "butt") + arc(cx, cy, r, 1 / 3, 2 / 3, LINE, 18, "butt") + arc(cx, cy, r, 2 / 3, 1, GOLD, 18, "butt");
          svg += dialNeedle(cx, cy, r - 24, 0.5 + (f - 0.5) * e, INK);
          const lab = (i: number) => (e > 0.9 && i === side ? INK : MUTED);
          svg += words("Balanced", cx, cy - r - 16, 13, bold, lab(1), "middle");
          svg += words("Buyer's", cx - r - 9, cy + 26, 13, bold, lab(0), "middle") + words("Seller's", cx + r + 9, cy + 26, 13, bold, lab(2), "middle");
          if (plan.label) svg += fade(part(p, 0.7, 1), words(plan.label, cx, cy + 54, fitSize(plan.label, 376, 18, bold, 12), bold, INK, "middle"));
          return { svg, h: cy + (plan.label ? 68 : 40) };
        },
      });
      break;
    }
    case "trend": {
      const from = startOf(plan.at);
      const pts = plan.points;
      frames.push({
        from, to: Math.min(end, Math.max(from + 7, endOf(plan.at) + 3), from + 12), fadeIn: true, anim: 1.5,
        draw: (_u, p) => {
          const e = ease(p);
          const x0 = PAD + 26, x1 = 420 - PAD - 26, yTop = PAD + 66, yBot = PAD + 150;
          const vs = pts.map((q) => q.value);
          const min = Math.min(...vs), max = Math.max(...vs);
          const xs = pts.map((_, i) => x0 + ((x1 - x0) * i) / (pts.length - 1));
          const ys = vs.map((v) => (max === min ? (yTop + yBot) / 2 : yBot - ((v - min) / (max - min)) * (yBot - yTop)));
          let svg = words(plan.title, PAD, PAD + 22, fitSize(plan.title, 376, 21, bold, 13), bold, INK);
          svg += `<line x1="${PAD}" y1="${yBot + 12}" x2="${420 - PAD}" y2="${yBot + 12}" stroke="${LINE}" stroke-width="2"/>`;
          // The line so far: whole segments, then part of the next.
          const t = e * (pts.length - 1);
          const seg = Math.min(pts.length - 2, Math.floor(t));
          const line = xs.slice(0, seg + 1).map((x, i) => `${esc(x)},${esc(ys[i])}`);
          const fr = t - seg;
          line.push(`${esc(xs[seg] + (xs[seg + 1] - xs[seg]) * fr)},${esc(ys[seg] + (ys[seg + 1] - ys[seg]) * fr)}`);
          svg += `<polyline points="${line.join(" ")}" fill="none" stroke="${GOLD}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
          svg += `<circle cx="${esc(xs[0])}" cy="${esc(ys[0])}" r="5" fill="${GOLD}"/>`;
          const L = pts.length - 1;
          svg += fade(part(p, 0.85, 1), `<circle cx="${esc(xs[L])}" cy="${esc(ys[L])}" r="7" fill="${AMBER}"/>`);
          if (pts[0].text) svg += wordsIn(pts[0].text, xs[0], ys[0] - 13, 14, bold, INK);
          if (pts[L].text) svg += fade(part(p, 0.8, 1), wordsIn(pts[L].text, xs[L], ys[L] - 14, 16, bold, INK));
          const labelled = pts.length <= 5 ? pts.map((_, i) => i) : [0, L];
          for (const i of labelled) svg += wordsIn(pts[i].label, xs[i], yBot + 32, fitSize(pts[i].label, (x1 - x0) / pts.length + 10, 13, semi, 9), semi, MUTED);
          return { svg, h: yBot + 44 };
        },
      });
      break;
    }
    case "bars": {
      const from = startOf(plan.at);
      const n = plan.bars.length;
      frames.push({
        from, to: Math.min(end, Math.max(from + 7, endOf(plan.at) + 3), from + 12), fadeIn: true, anim: 1.2,
        draw: (_u, p) => {
          const yBot = PAD + 176, maxH = 112;
          const slot = (420 - PAD * 2) / n;
          const bw = Math.min(64, slot * 0.62);
          const max = Math.max(...plan.bars.map((b) => b.value));
          const step = 0.1, dur = 1 - (n - 1) * step;
          let svg = words(plan.title, PAD, PAD + 22, fitSize(plan.title, 376, 21, bold, 13), bold, INK);
          svg += `<line x1="${PAD}" y1="${yBot}" x2="${420 - PAD}" y2="${yBot}" stroke="${LINE}" stroke-width="2"/>`;
          plan.bars.forEach((b, i) => {
            const e = ease(part(p, i * step, i * step + dur));
            const cx = PAD + slot * (i + 0.5);
            const hgt = max > 0 ? (b.value / max) * maxH * e : 0;
            if (hgt > 0.5) {
              svg += `<rect x="${esc(cx - bw / 2)}" y="${esc(yBot - hgt)}" width="${esc(bw)}" height="${esc(hgt)}" rx="${esc(Math.min(8, hgt / 2))}" fill="${i === plan.highlight || plan.highlight < 0 ? GOLD : LINE}"/>`;
            }
            const tx = b.text || String(b.value);
            svg += fade(e, words(tx, cx, yBot - hgt - 9, fitSize(tx, slot - 4, 16, bold, 10), bold, INK, "middle"));
            svg += words(b.label, cx, yBot + 20, fitSize(b.label, slot - 4, 13, semi, 9), semi, MUTED, "middle");
          });
          return { svg, h: yBot + 32 };
        },
      });
      break;
    }
    case "stack": {
      const ps = plan.parts;
      const sum = ps.reduce((a, q) => a + q.value, 0);
      const until = Math.min(end, endOf(ps[ps.length - 1].at) + 3);
      ps.forEach((it, k) => {
        frames.push({
          from: startOf(it.at),
          to: k < ps.length - 1 ? startOf(ps[k + 1].at) : Math.max(until, startOf(it.at) + 4),
          fadeIn: k === 0, anim: 0.6,
          draw: (_u, p) => {
            const e = ease(p);
            const bx = PAD, bwid = 420 - PAD * 2, by = PAD + 40, bh = 34;
            let svg = words(plan.title, PAD, PAD + 22, fitSize(plan.title, 376, 21, bold, 13), bold, INK);
            svg += `<clipPath id="bar"><rect x="${bx}" y="${by}" width="${bwid}" height="${bh}" rx="10"/></clipPath>`;
            svg += `<rect x="${bx}" y="${by}" width="${bwid}" height="${bh}" rx="10" fill="${LINE}"/>`;
            let x = bx;
            let segs = "";
            ps.slice(0, k + 1).forEach((q, i) => {
              const w = (q.value / sum) * bwid * (i === k ? e : 1);
              segs += `<rect x="${esc(x)}" y="${by}" width="${esc(w + (i < k ? 0.5 : 0))}" height="${bh}" fill="${STACK[i % STACK.length]}"/>`;
              x += w;
            });
            svg += `<g clip-path="url(#bar)">${segs}</g>`;
            ps.slice(0, k + 1).forEach((q, i) => {
              const y = by + bh + 32 + i * 30;
              const row =
                `<circle cx="${PAD + 7}" cy="${y - 5}" r="7" fill="${STACK[i % STACK.length]}"/>` +
                words(q.label, PAD + 22, y, fitSize(q.label, 230, 16, semi, 11), semi, INK) +
                (q.text ? words(q.text, 420 - PAD, y, fitSize(q.text, 120, 16, bold, 11), bold, INK, "end") : "");
              svg += i === k ? fade(e, row) : row;
            });
            let h = by + bh + 32 + k * 30 + 14;
            if (k === ps.length - 1 && plan.total) {
              const y = h + 24;
              svg += `<line x1="${PAD}" y1="${h}" x2="${420 - PAD}" y2="${h}" stroke="${LINE}" stroke-width="1.5"/>`;
              svg += fade(part(p, 0.6, 1), words("Total", PAD, y, 17, bold, INK) + words(plan.total, 420 - PAD, y, fitSize(plan.total, 160, 18, bold, 12), bold, AMBER, "end"));
              h = y + 14;
            }
            return { svg, h: h + PAD - 12 };
          },
        });
      });
      break;
    }
    case "gap": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.min(end, Math.max(from + 6, endOf(plan.at) + 3), from + 12), fadeIn: true, anim: 1.4,
        draw: (_u, p) => {
          const y = PAD + 82, xl = 120, xh = 300;
          let svg = words(plan.title, PAD, PAD + 22, fitSize(plan.title, 376, 21, bold, 13), bold, INK);
          svg += `<rect x="${PAD}" y="${y - 3}" width="${420 - PAD * 2}" height="6" rx="3" fill="${LINE}"/>`;
          const g = ease(part(p, 0.55, 1));
          if (g > 0) svg += `<rect x="${xl}" y="${y - 9}" width="${esc((xh - xl) * g)}" height="18" fill="${RED}" opacity="0.28"/>`;
          const marker = (x: number, end: GapEnd, color: string, a: number, b: number) => {
            const e = ease(part(p, a, b));
            const dy = (1 - e) * -22;
            return fade(e,
              `<circle cx="${x}" cy="${esc(y + dy)}" r="10" fill="${color}"/>` +
              words(end.label, x, y - 24, fitSize(end.label, 150, 14, bold, 10), bold, MUTED, "middle") +
              words(end.text || String(end.value), x, y + 36, fitSize(end.text || String(end.value), 160, 19, bold, 12), bold, INK, "middle"));
          };
          svg += marker(xl, plan.low, INK, 0, 0.35) + marker(xh, plan.high, GOLD, 0.2, 0.55);
          if (plan.gap) svg += fade(part(p, 0.8, 1), words(`Gap: ${plan.gap}`, 210, y + 70, 18, bold, RED, "middle"));
          return { svg, h: y + (plan.gap ? 84 : 52) };
        },
      });
      break;
    }
    case "sold": {
      const n = plan.items.length;
      const until = Math.min(end, endOf(plan.items[n - 1].at) + 2.5);
      plan.items.forEach((it, k) => {
        const shown = plan.items.slice(Math.max(0, k - 3), k + 1);
        frames.push({
          from: startOf(it.at),
          to: k < n - 1 ? startOf(plan.items[k + 1].at) : Math.max(until, startOf(it.at) + 4),
          fadeIn: k === 0, anim: 0.45,
          draw: (_u, p) => {
            const e = ease(p);
            let svg = words(plan.title, PAD, PAD + 22, fitSize(plan.title, 376, 21, bold, 13), bold, INK);
            shown.forEach((s, r) => {
              const y = PAD + 62 + r * 38;
              const row =
                words(s.address, PAD, y, fitSize(s.address, 230, 17, semi, 11), semi, INK) +
                words(s.price, 420 - PAD, y, fitSize(s.price, 130, 18, bold, 12), bold, INK, "end") +
                (r < shown.length - 1 ? `<line x1="${PAD}" y1="${y + 14}" x2="${420 - PAD}" y2="${y + 14}" stroke="${LINE}"/>` : "");
              svg += r === shown.length - 1 && e < 1 ? `<g transform="translate(${esc((1 - e) * 40)} 0)" opacity="${esc(e)}">${row}</g>` : row;
            });
            return { svg, h: PAD + 62 + (shown.length - 1) * 38 + PAD };
          },
        });
      });
      break;
    }
    case "pin": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.max(endOf(plan.at) + 3, from + 7.5), fadeIn: true, anim: 2.4,
        draw: (_u, p) => {
          const cx = MX + MW / 2, cy = MY + MH / 2;
          // Zoom from the town to the street: the town picture grows round the
          // house while the street picture fades in over it.
          const z = ease(part(p, 0, 0.55));
          const k = 1 + z * 3;
          const nearO = part(p, 0.3, 0.55);
          const nk = 0.6 + 0.4 * ease(part(p, 0.3, 0.6));
          let inner = mapImage(plan.far, `translate(${cx} ${cy}) scale(${esc(k)}) translate(${-cx} ${-cy})`);
          if (nearO > 0) inner += fade(nearO, mapImage(plan.near, `translate(${cx} ${cy}) scale(${esc(nk)}) translate(${-cx} ${-cy})`));
          // The pin drops on the house with a little bounce.
          const d = part(p, 0.55, 0.8);
          if (d > 0) {
            const fall = d < 0.7 ? (1 - d / 0.7) * -70 : Math.sin(((d - 0.7) / 0.3) * Math.PI) * -8;
            inner += `<ellipse cx="${cx}" cy="${cy + 2}" rx="${esc(10 + 8 * d)}" ry="${esc(3 + 2 * d)}" fill="${th.amber}" opacity="0.28"/>`;
            inner += pinMark(cx, cy + fall, 1.25);
          }
          // The date, the time and the address slide in.
          const s = ease(part(p, 0.75, 1));
          if (s > 0) {
            const lines = [plan.date.toUpperCase(), plan.time, plan.address].filter(Boolean);
            const bw = 190, bh = 18 + lines.length * 24;
            const bx = MX + MW - bw - 12 + (1 - s) * 60, by = MY + MH - bh - 12;
            let box = `<rect x="${esc(bx)}" y="${by}" width="${bw}" height="${bh}" rx="12" fill="${ON_MAP}"/>`;
            let y = by + 28;
            if (plan.date) { box += words(plan.date.toUpperCase(), bx + 14, y, fitSize(plan.date.toUpperCase(), bw - 28, 15, bold, 10), bold, GOLD); y += 26; }
            if (plan.time) { box += words(plan.time, bx + 14, y, fitSize(plan.time, bw - 28, 21, bold, 12), bold, "#ffffff"); y += 24; }
            box += words(plan.address, bx + 14, y, fitSize(plan.address, bw - 28, 14, semi, 9), semi, "#f3e6cf");
            inner += fade(s, box);
          }
          return { svg: mapCard("Open house", inner), h: MY + MH + 12 };
        },
      });
      break;
    }
    case "route": {
      const n = plan.stops.length;
      plan.stops.forEach((st, k) => {
        const from = Math.max(startOf(st.at), k > 0 ? startOf(plan.stops[k - 1].at) + 2 : 0);
        const next = k < n - 1 ? Math.max(startOf(plan.stops[k + 1].at), from + 2) : Math.max(endOf(st.at) + 3, from + 5);
        frames.push({
          from, to: next, fadeIn: k === 0, anim: 1.6,
          draw: (_u, p) => {
            let inner = mapImage(plan.map);
            // The roads already shown, quieter.
            plan.stops.slice(0, k).forEach((o) => {
              if (o.path.length > 1) inner += `<polyline points="${o.path.map(([x, y]) => `${esc(MX + x)},${esc(MY + y)}`).join(" ")}" fill="none" stroke="${mix(GOLD, 255, 0.45)}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
              inner += `<circle cx="${esc(MX + o.pt[0])}" cy="${esc(MY + o.pt[1])}" r="6" fill="#9a8f7c" stroke="#fff" stroke-width="2"/>`;
            });
            // This one's road draws from the house to the place.
            const e = ease(part(p, 0, 0.7));
            if (st.path.length > 1) {
              const len = st.path.reduce((t, q, i) => (i ? t + Math.hypot(q[0] - st.path[i - 1][0], q[1] - st.path[i - 1][1]) : 0), 0);
              inner += `<polyline points="${st.path.map(([x, y]) => `${esc(MX + x)},${esc(MY + y)}`).join(" ")}" fill="none" stroke="${GOLD}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${esc(len)} ${esc(len + 10)}" stroke-dashoffset="${esc(len * (1 - e))}"/>`;
            }
            if (plan.home) inner += pinMark(MX + plan.home[0], MY + plan.home[1], 1);
            const pop = plan.home ? part(p, 0.6, 0.8) : part(p, 0, 0.3);
            if (pop > 0) inner += `<g transform="translate(${esc(MX + st.pt[0])} ${esc(MY + st.pt[1])}) scale(${esc(ease(pop))})"><circle r="10" fill="${ON_MAP}" stroke="${GOLD}" stroke-width="3"/><circle r="3.5" fill="${GOLD}"/></g>`;
            // Its name and the drive, at the foot of the map.
            const l = part(p, 0.65, 1);
            if (l > 0) {
              const label = st.minutes ? `${st.name} · ${st.minutes} min` : st.name;
              const size = fitSize(label, MW - 40, 17, bold, 11);
              const w = bold.getAdvanceWidth(label, size) + 28;
              inner += fade(l, `<rect x="${MX + 10}" y="${MY + MH - 46}" width="${esc(w)}" height="36" rx="10" fill="${ON_MAP}"/>` + words(label, MX + 24, MY + MH - 22, size, bold, "#ffffff"));
            }
            return { svg: mapCard("What's nearby", inner), h: MY + MH + 12 };
          },
        });
      });
      break;
    }
    case "comps": {
      const from = startOf(plan.at);
      const n = plan.sales.length;
      const anim = Math.min(5, 0.8 * n + 1.4);
      // Price tags kept from sitting on top of each other.
      const tags: Pt[] = [];
      plan.sales.forEach((sl) => {
        let [x, y] = [Math.min(MW - 40, Math.max(40, sl.pt[0])), Math.min(MH - 18, Math.max(18, sl.pt[1]))];
        for (let tries = 0; tries < 6 && tags.some(([tx, ty]) => Math.abs(tx - x) < 76 && Math.abs(ty - y) < 30); tries++) y = y + 30 > MH - 18 ? y - 60 : y + 30;
        tags.push([x, y]);
      });
      frames.push({
        from, to: from + anim + 6, fadeIn: true, anim,
        draw: (_u, p) => {
          let inner = mapImage(plan.map);
          const step = 0.8 / Math.max(1, n);
          const end = plan.home ? part(p, 0.85, 1) : 0;
          if (plan.home) inner += `<circle cx="${esc(MX + plan.home[0])}" cy="${esc(MY + plan.home[1])}" r="11" fill="${ON_MAP}" stroke="${GOLD}" stroke-width="3"/>`;
          plan.sales.forEach((sl, i) => {
            const e = ease(part(p, i * step, i * step + step * 0.9));
            if (e <= 0) return;
            const [x, y] = tags[i];
            const tw = bold.getAdvanceWidth(sl.price, 15) + 22;
            const fill = end > 0 ? mix(th.amber, 255, 0.55 * end) : th.amber;
            inner += `<g transform="translate(${esc(MX + x)} ${esc(MY + y)}) scale(${esc(e)})">` +
              `<circle cx="${esc(MX + sl.pt[0] - (MX + x))}" cy="${esc(MY + sl.pt[1] - (MY + y))}" r="4" fill="${ON_MAP}"/>` +
              `<rect x="${esc(-tw / 2)}" y="-13" width="${esc(tw)}" height="26" rx="13" fill="${fill}" stroke="#fff" stroke-width="1.5"/>` +
              words(sl.price, 0, 6, 15, bold, "#ffffff", "middle") + `</g>`;
          });
          if (end > 0 && plan.home) {
            const label = "Your home";
            const hw = bold.getAdvanceWidth(label, 17) + 30;
            const hx = Math.min(MW - hw / 2 - 6, Math.max(hw / 2 + 6, plan.home[0])), hy = Math.max(24, plan.home[1] - 26);
            inner += fade(ease(end), `<rect x="${esc(MX + hx - hw / 2)}" y="${esc(MY + hy - 17)}" width="${esc(hw)}" height="34" rx="17" fill="${ON_MAP}" stroke="${GOLD}" stroke-width="2"/>` + words(label, MX + hx, MY + hy + 6, 17, bold, GOLD, "middle"));
          }
          return { svg: mapCard("Recent sales nearby", inner), h: MY + MH + 12 };
        },
      });
      break;
    }
    case "headline": {
      const from = startOf(plan.at);
      frames.push({
        from, to: Math.min(end, Math.max(endOf(plan.at) + 1, from + 3.5), from + 6), fadeIn: true,
        draw: () => {
          let y = PAD;
          let svg = "";
          if (plan.top) {
            const size = fitSize(plan.top, 420 - PAD * 2, 30, bold, 16);
            svg += words(plan.top, PAD, y + size * 0.86, size, bold, INK);
            y += size * 1.12;
          }
          const bs = fitSize(plan.big, 420 - PAD * 2, 54, bold, 22);
          svg += words(plan.big, PAD, y + bs * 0.86, bs, bold, GOLD);
          y += bs * 1.08;
          if (plan.sub) {
            const ss = fitSize(plan.sub.toUpperCase(), 420 - PAD * 2 - 28, 15, bold, 10);
            const sw = bold.getAdvanceWidth(plan.sub.toUpperCase(), ss) + 28;
            y += 6;
            svg += `<rect x="${PAD}" y="${esc(y)}" width="${esc(sw)}" height="${esc(ss + 16)}" rx="${esc((ss + 16) / 2)}" fill="${INK}"/>`;
            svg += words(plan.sub.toUpperCase(), PAD + 14, y + 8 + ss * 0.82, ss, bold, th.onInk);
            y += ss + 16;
          }
          return { svg, h: y + PAD };
        },
      });
      break;
    }
    case "name": {
      frames.push({
        from: Math.min(0.6, end / 4), to: Math.min(end, 5.5), fadeIn: true,
        draw: () => {
          const line = `Hi, I'm ${plan.name}`;
          const ns = fitSize(line, 420 - PAD * 2 - 20, 26, bold, 16);
          const tw = Math.max(bold.getAdvanceWidth(line, ns), plan.company ? semi.getAdvanceWidth(plan.company, 15) : 0);
          const w = Math.min(420, Math.max(220, tw + PAD * 2 + 20));
          const h = plan.company ? 84 : 64;
          let svg = `<rect x="${PAD}" y="16" width="6" height="${h - 32}" rx="3" fill="${GOLD}"/>`;
          svg += words(line, PAD + 20, plan.company ? 44 : 42, ns, bold, INK);
          if (plan.company) svg += words(plan.company, PAD + 20, 66, fitSize(plan.company, w - PAD * 2 - 20, 15, semi, 10), semi, MUTED);
          return { svg, h, w };
        },
      });
      break;
    }
  }
  return frames
    .map((f) => ({ ...f, from: Math.max(0, f.from), to: Math.min(end, f.to) }))
    .filter((f) => f.to - f.from >= 0.6);
}

// ── Laying them over the video ───────────────────────────────────────────────

/**
 * Where a card sits: the top left, on every shape (2026-12-17, the owner's
 * ask). It was under the face on a tall full-avatar video and top right on a
 * wide one. Small enough to stay clear of the agent's head (2026-12-17):
 * about half the width on a tall video (it was 80%), under a third on a wide
 * one. The whole card scales with its width, text included: 0.46 and 0.26
 * read too small on a phone, so it went up a step and a little higher.
 */
function placement(W: number, H: number, _backdrop: boolean): { cardW: number; x: (w: number) => number; y: number } {
  if (H > W) {
    return { cardW: Math.round(W * 0.53), x: () => Math.round(W * 0.03), y: Math.round(H * 0.045) };
  }
  return { cardW: Math.round(W * 0.3), x: () => Math.round(W * 0.025), y: Math.round(H * 0.04) };
}

async function overlay(video: Buffer, frames: Frame[], W: number, H: number, backdrop: boolean, th: Theme, aac = false): Promise<Buffer> {
  const dir = join(tmpdir(), `cards-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const inPath = join(dir, aac ? "in.media" : "in.mp4");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(inPath, video);
    const place = placement(W, H, backdrop);
    // A moving card is two layers: its move-in as numbered frames, then its
    // last frame held still for the rest of its time.
    const drawn: { path: string; x: number; y: number; f: Frame; seq?: boolean }[] = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const path = join(dir, `card-${i}.png`);
      const size = await cardPng(place.cardW, (u) => f.draw(u, 1), path, th);
      const n = f.anim ? Math.min(Math.round(f.anim * 30), Math.floor((f.to - f.from) * 30) - 6) : 0;
      if (n >= 4) {
        await Promise.all(Array.from({ length: n }, (_, k) =>
          cardPng(place.cardW, (u) => f.draw(u, k / n), join(dir, `card-${i}-${String(k).padStart(3, "0")}.png`), th)));
        const still = f.from + n / 30;
        drawn.push({ path: join(dir, `card-${i}-%03d.png`), x: place.x(size.w), y: place.y, f: { ...f, to: still }, seq: true });
        drawn.push({ path, x: place.x(size.w), y: place.y, f: { ...f, from: still, fadeIn: false } });
      } else {
        drawn.push({ path, x: place.x(size.w), y: place.y, f });
      }
    }
    const graph: string[] = [];
    let last = "0:v";
    drawn.forEach((d, i) => {
      const from = d.f.from.toFixed(3);
      const out = i === drawn.length - 1 ? "outv" : `v${i}`;
      graph.push(
        `[${i + 1}:v]format=yuva420p${d.f.fadeIn ? ",fade=t=in:st=0:d=0.25:alpha=1" : ""},setpts=PTS-STARTPTS+${from}/TB[c${i}]`,
        `[${last}][c${i}]overlay=x=${d.x}:y=${d.y}:eof_action=pass:enable='between(t\\,${from}\\,${d.f.to.toFixed(3)})'[${out}]`,
      );
      last = out;
    });
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg().input(inPath);
      drawn.forEach((d) => {
        if (d.seq) cmd.input(d.path).inputOptions(["-framerate", "30", "-start_number", "0"]);
        else cmd.input(d.path).inputOptions(["-loop", "1", "-framerate", "30", "-t", (d.f.to - d.f.from + 0.5).toFixed(3)]);
      });
      cmd
        .complexFilter(graph)
        .outputOptions([
          "-map", "[outv]", "-map", "0:a?",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-threads", "0",
          // A camera take can be a browser WebM, whose sound MP4 won't hold as is.
          ...(aac ? ["-c:a", "aac", "-b:a", "160k"] : ["-c:a", "copy"]),
          "-movflags", "+faststart",
        ])
        .on("end", () => resolve())
        .on("error", (err, _o, stderr) => reject(new Error(`${err.message} ${String(stderr ?? "").slice(-400)}`)))
        .save(outPath);
    });
    return await fs.readFile(outPath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The store step's call: the video with its idea's cards on it, or null when
 * it has none (no idea, no card, no captions to time them by, or a failure).
 */
export async function addStudioCards(
  admin: ReturnType<typeof createAdminClient>,
  videoId: string,
  video: Buffer,
  srt: string | null,
  dim: { width: number; height: number },
  backdrop: boolean,
  /** A camera take: its sound is made AAC (it may be a WebM). */
  camera = false,
): Promise<{ buf: Buffer; kind: CardKind; cards: number } | null> {
  const startedAt = Date.now();
  try {
    const { data: v } = await admin.from("generated_videos").select("project_id, user_id, metadata").eq("id", videoId).maybeSingle();
    const row = v as { project_id: string | null; user_id: string; metadata: Record<string, unknown> | null } | null;
    if (!row) return null;
    // A camera take carries its idea on the video; a made video on its draft.
    let ideaId = typeof row.metadata?.studio_idea === "string" ? row.metadata.studio_idea : null;
    const { data: proj } = row.project_id
      ? await admin.from("projects").select("ai_script, location_city, location_state").eq("id", row.project_id).maybeSingle()
      : { data: null };
    const project = proj as { ai_script: Record<string, unknown> | null; location_city: string | null; location_state: string | null } | null;
    if (!ideaId) ideaId = (project?.ai_script?.studio_idea ?? null) as string | null;
    let kind = cardOfIdea(ideaId);
    if (!srt) {
      if (kind) console.warn(`[studio-cards] ${videoId}: no captions to time the ${kind} card by; left off`);
      return null;
    }
    const sentences = beatsFromSrt(srt, 0, 500);
    if (sentences.length === 0) return null;
    if (!kind) {
      kind = await autoCardKind(sentences);
      if (!kind) return null;
      console.log(`[studio-cards] ${videoId}: no idea picked; the script suits a ${kind} card`);
    }
    const end = sentences[sentences.length - 1].end + 0.5;

    const { data: prof } = await admin.from("profiles").select("full_name, company_name, phone, company_phone, brand_colors, card_style, location_city, location_state").eq("id", row.user_id).maybeSingle();
    const pr = (prof ?? {}) as { full_name?: string | null; company_name?: string | null; phone?: string | null; company_phone?: string | null; brand_colors?: string[] | null; card_style?: string | null; location_city?: string | null; location_state?: string | null };
    // Where the maps look: the draft's town, else the agent's own.
    const city = (project?.location_city || pr.location_city || "").trim();
    const state = (project?.location_state || pr.location_state || "").trim();
    const ctx: MapContext = {
      town: [city, state].filter(Boolean).join(", "),
      comps: (project?.ai_script?.studio_comps ?? null) as CompsSet | null,
    };

    let plan: Plan | null;
    if (kind === "name") {
      const name = (pr.full_name ?? "").trim();
      plan = name ? { kind, name: name.slice(0, 40), company: (pr.company_name ?? "").trim().slice(0, 50) } : null;
    } else {
      plan = await cardPlan(kind, sentences, formatPhone(pr.phone || pr.company_phone), ctx);
    }
    if (!plan) {
      console.warn(`[studio-cards] ${videoId}: nothing for a ${kind} card in this script; left off`);
      return null;
    }
    const th = cardTheme(pr.brand_colors, pr.card_style === "light" ? "light" : "dark");
    const frames = framesFor(plan, sentences, end, th);
    if (frames.length === 0) return null;
    // More cards around the main one (2026-12-17). Not on a camera take: the
    // agent's own recording keeps to its one card. The closing ask only where
    // no contact card will be drawn over the end.
    let extras = 0;
    if (!camera) {
      const busy = new Set<number>();
      sentences.forEach((x, i) => {
        if (frames.some((f) => x.start < f.to + 0.5 && x.end > f.from - 0.5)) busy.add(i);
      });
      const more = await extraPlans(sentences, busy, formatPhone(pr.phone || pr.company_phone), !row.metadata?.contact_card).catch(() => []);
      for (const m of more) {
        for (const f of framesFor(m, sentences, end, th)) {
          if (frames.some((g) => f.from < g.to + 0.8 && f.to > g.from - 0.8)) continue;
          frames.push(f);
          extras++;
        }
      }
      frames.sort((a, b) => a.from - b.from);
    }
    // Placed on the picture as it really is (2026-12-14): a wide video with
    // b-roll comes out of compositing at 1280x720 while its record says
    // 1920x1080, which put the card off the right edge.
    const real = await videoSize(video).catch(() => null);
    const [w, h] = real?.width && real?.height ? [real.width, real.height] : [dim.width, dim.height];
    const buf = await overlay(video, frames, w, h, backdrop, th, camera);
    console.log(`[studio-cards] ${videoId}: ${kind}${extras ? ` + ${extras} more` : ""}, ${frames.length} card state(s), ${th.card === NIGHT ? "dark" : "light"}, in ${Math.round((Date.now() - startedAt) / 1000)}s`);
    return { buf, kind, cards: frames.length };
  } catch (err) {
    console.error(`[studio-cards] ${videoId}: cards skipped:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** For a local test: the frames a plan makes, drawn and laid over a video. */
/** For a local test: a map card's plan from words, with its places found. */
export async function testMapPlan(kind: "pin" | "route" | "comps", srt: string, town: string, comps: CompsSet | null = null): Promise<Record<string, unknown> | null> {
  return (await mapPlan(kind, beatsFromSrt(srt, 0, 500), { town, comps })) as Record<string, unknown> | null;
}

export async function testCards(video: Buffer, plan: Record<string, unknown>, srt: string, dim: { width: number; height: number }, backdrop: boolean, brand: string[] = [], aac = false, style: CardStyle = "dark", extra: Record<string, unknown>[] = []): Promise<Buffer> {
  const sentences = beatsFromSrt(srt, 0, 500);
  const end = sentences[sentences.length - 1].end + 0.5;
  const th = cardTheme(brand, style);
  const frames = [plan, ...extra].flatMap((p) => framesFor(p as unknown as Plan, sentences, end, th)).sort((a, b) => a.from - b.from);
  return overlay(video, frames, dim.width, dim.height, backdrop, th, aac);
}

/** For a local test: the extra cards the planner picks for a script. */
export async function testExtraPlans(srt: string, busy: number[] = [], withAsk = true): Promise<Record<string, unknown>[]> {
  return (await extraPlans(beatsFromSrt(srt, 0, 500), new Set(busy), "(215) 555-0100", withAsk)) as unknown as Record<string, unknown>[];
}

/** A video's picture size and length, from its bytes. */
export async function videoSize(video: Buffer): Promise<{ width: number; height: number; seconds: number }> {
  const dir = join(tmpdir(), `size-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const p = join(dir, "v");
    await fs.writeFile(p, video);
    return await probeVideoSize(p);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** The card a library idea carries, if any. */
export function cardOfIdea(ideaId: string | null | undefined): CardKind | null {
  return STUDIO_IDEAS.find((i) => i.id === ideaId)?.card ?? null;
}
