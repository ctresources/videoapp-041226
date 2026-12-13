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
import { STUDIO_IDEAS, type CardKind } from "@/lib/studio/ideas";
import type { createAdminClient } from "@/lib/supabase/admin";

ffmpeg.setFfmpegPath(ffmpegPath.path);

// Old UMD package: its functions land on the namespace or on .default.
const opentype = ((opentypeNs as unknown as { default?: typeof opentypeNs }).default ?? opentypeNs);

// ── Grok's tokens ─────────────────────────────────────────────────────────────
const GOLD = "#D4A24C";
const AMBER = "#BA7517";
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
  | { kind: "name"; name: string; company: string };

const SHAPES: Record<Exclude<CardKind, "name">, string> = {
  checklist: `{"title": "2 to 4 words", "items": [{"text": "a to-do, at most 5 words", "at": sentence number}]}  (2 to 6 items, the steps of the checklist as they are said)`,
  countdown: `{"items": [{"n": the number counted down, "text": "the thing, at most 5 words", "at": sentence number}]}  (2 to 7 items, counting down, e.g. 5,4,3,2,1; number them yourself if the script lists them without numbers)`,
  myths: `{"items": [{"text": "the myth as people say it, at most 7 words", "at": sentence number where the myth is first said}]}  (1 to 5 myths)`,
  timeline: `{"title": "2 to 4 words", "items": [{"label": "when, at most 3 words, e.g. Day 1, Week 2", "text": "what happens, at most 4 words", "at": sentence number}]}  (2 to 6 stops, in order)`,
  compare: `{"left": "first thing compared, at most 3 words", "right": "second thing, at most 3 words", "rows": [{"label": "what is measured, at most 3 words", "left": "short value", "right": "short value"}], "at": sentence number where the comparison starts}  (1 to 3 rows; every value must be a number or word said in the script)`,
  choice: `{"a": "first choice, at most 3 words", "b": "second choice, at most 3 words", "at": sentence number where the two choices are put}`,
  cta: `{"text": "the ask as a short question or line, at most 6 words", "at": sentence number where the agent asks viewers to get in touch}`,
};

async function planCards(kind: Exclude<CardKind, "name">, sentences: Sentence[]): Promise<Record<string, unknown> | null> {
  const numbered = sentences.map((s, i) => `${i + 1}. ${s.text}`).join("\n");
  return openaiChatJson(
    `You pick the words for a short on-screen card in a real estate agent's video, from what the agent says.
Use only words, names and numbers that are in the sentences. Never add a number, price, fact or name that is not said. Keep the agent's meaning. No emojis, no quotes.
Return ONLY JSON in this shape:
${SHAPES[kind]}
If the sentences don't have what this card needs, return {"none": true}.`,
    [{ role: "user", content: numbered.slice(0, 12_000) }],
    { maxTokens: 900, label: `studio-cards-${kind}`, timeoutMs: 30_000 },
  );
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/["“”]/g, "").trim().slice(0, max) : "");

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
  }
}

/** A card's words, picked from the sentences and checked. */
export async function cardPlan(kind: Exclude<CardKind, "name">, sentences: Sentence[], phone: string): Promise<Plan | null> {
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

/** A tick inside a gold circle. */
function tick(cx: number, cy: number, r: number): string {
  return `<circle cx="${esc(cx)}" cy="${esc(cy)}" r="${esc(r)}" fill="${GOLD}"/>` +
    `<path d="M${esc(cx - r * 0.45)} ${esc(cy + r * 0.02)} L${esc(cx - r * 0.1)} ${esc(cy + r * 0.38)} L${esc(cx + r * 0.5)} ${esc(cy - r * 0.35)}" ` +
    `fill="none" stroke="${INK}" stroke-width="${esc(r * 0.28)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/**
 * One card as a PNG: the body drawn in design units 420 wide, scaled to
 * `width` pixels, on a cream card with Grok's line and a soft shadow.
 * `body` returns the inside and the card's height in design units.
 */
async function cardPng(width: number, body: (u: number) => { svg: string; h: number; w?: number }, dest: string): Promise<{ w: number; h: number }> {
  const u = width / 420;
  const { svg, h, w = 420 } = body(u);
  const m = 18; // room for the shadow
  const W = Math.round(((w + m * 2) * u) / 2) * 2;
  const H = Math.round(((h + m * 2) * u) / 2) * 2;
  const doc =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${w + m * 2} ${h + m * 2}">` +
    `<defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.28"/></filter>` +
    `<linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#e2b862"/><stop offset="0.5" stop-color="${GOLD}"/><stop offset="1" stop-color="${AMBER}"/></linearGradient></defs>` +
    `<rect x="${m}" y="${m}" width="${w}" height="${h}" rx="22" fill="${CARD}" fill-opacity="0.96" stroke="${LINE}" stroke-width="1.5" filter="url(#s)"/>` +
    `<g transform="translate(${m} ${m})">${svg}</g></svg>`;
  await sharp(Buffer.from(doc)).png().toFile(dest);
  return { w: W, h: H };
}

const PAD = 22;

/** Each state of the card a plan makes, with when it shows. */
interface Frame { draw: (u: number) => { svg: string; h: number; w?: number }; from: number; to: number; fadeIn: boolean }

function framesFor(plan: Plan, s: Sentence[], end: number): Frame[] {
  const { bold, semi } = getFonts();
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
              svg += tick(PAD + 14, cy, 14);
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
          svg += words(plan.a, x + wa / 2, y + 34, size, bold, INK, "middle");
          svg += words("or", x + wa + orW / 2, y + 33, 18, semi, MUTED, "middle");
          svg += `<rect x="${esc(x + wa + orW)}" y="${y}" width="${esc(wb)}" height="${ph}" rx="27" fill="${INK}"/>`;
          svg += words(plan.b, x + wa + orW + wb / 2, y + 34, size, bold, GOLD, "middle");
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
          svg += words(btn, 210, by + 31, bs, bold, INK, "middle");
          return { svg, h: by + 48 + PAD };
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
 * Where a card sits (the mockup's "Where they sit"). Tall: under the face and
 * above the captions on a full avatar video; at the top when the agent is a
 * circle over b-roll. Wide: to the right, near the top.
 */
function placement(W: number, H: number, backdrop: boolean): { cardW: number; x: (w: number) => number; y: number } {
  if (H > W) {
    const cardW = Math.round(W * 0.8);
    return { cardW, x: (w) => Math.round((W - w) / 2), y: Math.round(H * (backdrop ? 0.07 : 0.46)) };
  }
  const cardW = Math.round(W * 0.34);
  return { cardW, x: (w) => Math.round(W - w - W * 0.03), y: Math.round(H * 0.07) };
}

async function overlay(video: Buffer, frames: Frame[], W: number, H: number, backdrop: boolean): Promise<Buffer> {
  const dir = join(tmpdir(), `cards-${randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });
  try {
    const inPath = join(dir, "in.mp4");
    const outPath = join(dir, "out.mp4");
    await fs.writeFile(inPath, video);
    const place = placement(W, H, backdrop);
    const drawn: { path: string; x: number; y: number; f: Frame }[] = [];
    for (let i = 0; i < frames.length; i++) {
      const path = join(dir, `card-${i}.png`);
      const size = await cardPng(place.cardW, frames[i].draw, path);
      drawn.push({ path, x: place.x(size.w), y: place.y, f: frames[i] });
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
        cmd.input(d.path).inputOptions(["-loop", "1", "-framerate", "30", "-t", (d.f.to - d.f.from + 0.5).toFixed(3)]);
      });
      cmd
        .complexFilter(graph)
        .outputOptions([
          "-map", "[outv]", "-map", "0:a?",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-threads", "0",
          "-c:a", "copy",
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
): Promise<{ buf: Buffer; kind: CardKind; cards: number } | null> {
  const startedAt = Date.now();
  try {
    const { data: v } = await admin.from("generated_videos").select("project_id, user_id").eq("id", videoId).maybeSingle();
    const row = v as { project_id: string | null; user_id: string } | null;
    if (!row?.project_id) return null;
    const { data: p } = await admin.from("projects").select("ai_script").eq("id", row.project_id).maybeSingle();
    const ideaId = ((p as { ai_script: Record<string, unknown> | null } | null)?.ai_script?.studio_idea ?? null) as string | null;
    const kind = STUDIO_IDEAS.find((i) => i.id === ideaId)?.card;
    if (!kind) return null;
    if (!srt) {
      console.warn(`[studio-cards] ${videoId}: no captions to time the ${kind} card by; left off`);
      return null;
    }
    const sentences = beatsFromSrt(srt, 0, 500);
    if (sentences.length === 0) return null;
    const end = sentences[sentences.length - 1].end + 0.5;

    const { data: prof } = await admin.from("profiles").select("full_name, company_name, phone, company_phone").eq("id", row.user_id).maybeSingle();
    const pr = (prof ?? {}) as { full_name?: string | null; company_name?: string | null; phone?: string | null; company_phone?: string | null };

    let plan: Plan | null;
    if (kind === "name") {
      const name = (pr.full_name ?? "").trim();
      plan = name ? { kind, name: name.slice(0, 40), company: (pr.company_name ?? "").trim().slice(0, 50) } : null;
    } else {
      plan = await cardPlan(kind, sentences, formatPhone(pr.phone || pr.company_phone));
    }
    if (!plan) {
      console.warn(`[studio-cards] ${videoId}: nothing for a ${kind} card in this script; left off`);
      return null;
    }
    const frames = framesFor(plan, sentences, end);
    if (frames.length === 0) return null;
    const buf = await overlay(video, frames, dim.width, dim.height, backdrop);
    console.log(`[studio-cards] ${videoId}: ${kind}, ${frames.length} card state(s), in ${Math.round((Date.now() - startedAt) / 1000)}s`);
    return { buf, kind, cards: frames.length };
  } catch (err) {
    console.error(`[studio-cards] ${videoId}: cards skipped:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** For a local test: the frames a plan makes, drawn and laid over a video. */
export async function testCards(video: Buffer, plan: Record<string, unknown>, srt: string, dim: { width: number; height: number }, backdrop: boolean): Promise<Buffer> {
  const sentences = beatsFromSrt(srt, 0, 500);
  const end = sentences[sentences.length - 1].end + 0.5;
  return overlay(video, framesFor(plan as unknown as Plan, sentences, end), dim.width, dim.height, backdrop);
}
