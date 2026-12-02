import sharp from "sharp";
import { SIZE, type Shape } from "@/lib/templates/designs";
import { sceneOf, type SceneKind } from "@/lib/templates/celebrations";

/**
 * The background picture of a Celebrations reel with no photos (2026-12-01,
 * the owner's approved mockup): drawn here, so it costs nothing, always suits
 * the holiday and never shows a stranger's face. composeClean gives it the
 * same slow zoom as a photo.
 */
/** Drawn on a 360x640 (tall) or 640x360 (wide) canvas; the same picture every time. */
export function celebrationSvg(shape: Shape, f: Record<string, string>, scale = 1): string {
  const { scene, colors, kinara } = sceneOf(f);
  const tall = shape === "vertical";
  const W = tall ? 360 : 640, H = tall ? 640 : 360;
  let seed = 77;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: string[] = [];
  const many = (n: number, draw: (x: number, y: number, k: number, i: number) => string) => {
    for (let i = 0; i < n; i++) out.push(draw(r() * W, r() * H, r(), i));
  };
  const n = (x: number) => x.toFixed(1);
  const glow = (x: number, y: number, rad: number) => `<circle cx="${n(x)}" cy="${n(y)}" r="${rad}" fill="url(#gl)"/>`;
  const burst = (x: number, y: number, rays: number, R: number, col: string) => {
    let s = "";
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
      s += `<line x1="${n(x + c * R * 0.32)}" y1="${n(y + d * R * 0.32)}" x2="${n(x + c * R)}" y2="${n(y + d * R)}" stroke="${col}" stroke-width="2" stroke-linecap="round" opacity="0.7"/><circle cx="${n(x + c * R * 1.14)}" cy="${n(y + d * R * 1.14)}" r="1.9" fill="${col}" opacity="0.85"/>`;
    }
    return s;
  };
  const HEART = "M0 6C-14 -8 -8 -18 0 -10C8 -18 14 -8 0 6Z";

  const draw: Record<SceneKind, () => void> = {
    lights: () => {
      many(70, (x, y, k) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(0.8 + k * 2.2)}" fill="#fff" opacity="${n(0.15 + k * 0.4)}"/>`);
      const cols = ["#f2c14e", "#e4574c", "#f7f0df", "#5fb487"];
      for (const [base, dip, off] of [[12, 30, 0], [34, 24, 2]] as const) {
        const span = W / (tall ? 2 : 4);
        const yAt = (x: number) => base + dip * Math.abs(Math.sin((x / span) * Math.PI));
        let d = "";
        for (let x = -6; x <= W + 6; x += 6) d += `${d ? "L" : "M"}${x} ${n(yAt(x))}`;
        out.push(`<path d="${d}" fill="none" stroke="#0a1712" stroke-width="2" opacity="0.65"/>`);
        for (let i = 0, x = 12; x < W; x += 27, i++) out.push(`${glow(x, yAt(x) + 7, 14)}<ellipse cx="${x}" cy="${n(yAt(x) + 7)}" rx="4.2" ry="6.2" fill="${cols[(i + off) % 4]}"/>`);
      }
      out.push(`<path d="M0 ${H}V${H * 0.89}Q${W * 0.25} ${H * 0.83} ${W * 0.5} ${H * 0.88}T${W} ${H * 0.86}V${H}Z" fill="#fff" opacity="0.12"/>`);
    },
    candles: () => {
      many(50, (x, y, k) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(0.7 + k * 1.5)}" fill="#ffe7b0" opacity="${n(0.12 + k * 0.33)}"/>`);
      const count = kinara ? 7 : 9, gap = kinara ? 44 : 36, base = tall ? 72 : 62;
      for (let i = 0; i < count; i++) {
        const x = W / 2 + (i - (count - 1) / 2) * gap, t = !kinara && i === 4 ? base - 48 : base - 37;
        const col = kinara ? (i < 3 ? "#b3272d" : i > 3 ? "#2f7a45" : "#101010") : "#f4ead2";
        out.push(`${glow(x, t - 9, 22)}<path d="M${n(x)} ${t - 20}q7 10 0 16q-7 -6 0 -16Z" fill="#ffcf6b"/><rect x="${n(x - 3.6)}" y="${t}" width="7.2" height="${base - t}" rx="1.6" fill="${col}"/>`);
      }
      out.push(`<rect x="${W / 2 - (count * gap) / 2}" y="${base}" width="${count * gap}" height="5.5" rx="2.7" fill="#c99a3b"/>`);
    },
    fireworks: () => {
      many(60, (x, y, k) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(0.6 + k * 1.1)}" fill="#fff" opacity="${n(0.2 + k * 0.4)}"/>`);
      const at: [number, number, number, number, string][] = tall
        ? [[70, 58, 18, 48, "#f2c14e"], [280, 46, 16, 42, "#f08a7c"], [326, 190, 14, 30, "#f7f0df"], [30, 330, 14, 34, "#8fb6f0"], [250, 372, 14, 30, "#f2c14e"], [110, 440, 14, 38, "#f08a7c"]]
        : [[64, 56, 18, 44, "#f2c14e"], [330, 36, 16, 34, "#f08a7c"], [566, 70, 18, 52, "#8fb6f0"], [490, 210, 14, 34, "#f7f0df"], [40, 250, 14, 34, "#8fb6f0"], [300, 300, 14, 32, "#f2c14e"]];
      at.forEach((a) => out.push(burst(...a)));
    },
    hearts: () => many(26, (x, y, k) => `<path transform="translate(${n(x)} ${n(y)}) scale(${n(0.5 + k * 1.3)}) rotate(${n(k * 40 - 20)})" d="${HEART}" fill="#ffb3c4" opacity="${n(0.14 + k * 0.3)}"/>`),
    clover: () => many(24, (x, y, k) => `<g transform="translate(${n(x)} ${n(y)}) scale(${n(0.5 + k * 0.9)}) rotate(${n(k * 50 - 25)})" fill="#9be0a8" opacity="${n(0.14 + k * 0.26)}"><path d="${HEART}" transform="translate(0 -5)"/><path d="${HEART}" transform="rotate(120) translate(0 -5)"/><path d="${HEART}" transform="rotate(240) translate(0 -5)"/><path d="M-1 2Q2 14 8 18" stroke="#9be0a8" stroke-width="2.4" fill="none"/></g>`),
    flowers: () => many(18, (x, y, k) => {
      let p = "";
      for (let j = 0; j < 5; j++) p += `<ellipse cx="0" cy="-9" rx="5.5" ry="9" transform="rotate(${j * 72})"/>`;
      return `<g transform="translate(${n(x)} ${n(y)}) scale(${n(0.7 + k * 1.1)})" fill="#ffd9e6" opacity="${n(0.15 + k * 0.28)}">${p}<circle r="4" fill="#ffe08a"/></g>`;
    }),
    stars: () => many(36, (x, y, k) => `<path transform="translate(${n(x)} ${n(y)}) scale(${n(0.35 + k * 0.75)}) rotate(${n(k * 30)})" d="M0 -14L4 -4L14 -4L6 3L9 14L0 7L-9 14L-6 3L-14 -4L-4 -4Z" fill="#f7f0df" opacity="${n(0.12 + k * 0.25)}"/>`),
    leaves: () => many(30, (x, y, k) => `<path transform="translate(${n(x)} ${n(y)}) rotate(${n(k * 360)}) scale(${n(0.6 + k)})" d="M0 -16C12 -8 12 8 0 18C-12 8 -12 -8 0 -16ZM0 -14V24" fill="#f0b65a" stroke="#f7dca6" stroke-width="0.8" opacity="${n(0.13 + k * 0.25)}"/>`),
    night: () => {
      many(50, (x, y, k) => `<circle cx="${n(x)}" cy="${n(y * 0.7)}" r="${n(0.5 + k * 1.1)}" fill="#ffe7b0" opacity="${n(0.2 + k * 0.4)}"/>`);
      const mx = W * 0.8, my = tall ? 62 : 56;
      out.push(`<circle cx="${mx}" cy="${my}" r="74" fill="url(#gl)"/><circle cx="${mx}" cy="${my}" r="33" fill="#ffd98a"/>`);
      for (const [x, y, s] of (tall ? [[86, 46, 1], [190, 82, 0.7], [60, 400, 0.9], [230, 350, 0.6]] : [[90, 44, 1], [300, 60, 0.7], [440, 190, 0.9], [60, 250, 0.7]]) as [number, number, number][])
        out.push(`<path transform="translate(${x} ${y}) scale(${s})" d="M0 4C-4 -2 -10 -3 -14 2C-18 -6 -28 -8 -36 -4C-30 -2 -28 4 -28 9C-22 6 -16 8 -13 13C-10 9 -5 9 0 14C5 9 10 9 13 13C16 8 22 6 28 9C28 4 30 -2 36 -4C28 -8 18 -6 14 2C10 -3 4 -2 0 4Z" fill="#0b0710" opacity="0.85"/>`);
    },
    house: () => {
      many(40, (x, y, k) => `<circle cx="${n(x)}" cy="${n(y * 0.75)}" r="${n(0.6 + k * 1.6)}" fill="#ffe7b0" opacity="${n(0.12 + k * 0.28)}"/>`);
      // A home at dusk with its lights on, clear of the words and either circle.
      // Tall: beside the circle, on the other side, below the words.
      const s = tall ? 0.72 : 0.62, hx = tall ? (f.side === "left" ? W * 0.7 : W * 0.3) : W / 2, hy = tall ? 528 : 330;
      out.push(`<ellipse cx="${hx}" cy="${hy - 40}" rx="${190 * s}" ry="${120 * s}" fill="url(#gl)" opacity="0.5"/><g transform="translate(${hx} ${hy}) scale(${s})"><rect x="-82" y="-72" width="164" height="76" fill="#2a1c0e"/><path d="M-98 -70L0 -134L98 -70Z" fill="#1d1309"/><rect x="50" y="-124" width="16" height="34" fill="#1d1309"/><rect x="-13" y="-42" width="26" height="46" rx="2" fill="#7a4d1c"/><circle cx="8" cy="-18" r="1.8" fill="#ffd98a"/>${[-60, 34].map((x) => `<rect x="${x}" y="-50" width="27" height="25" fill="#ffd98a"/><path d="M${x + 13.5} -50V-25M${x} -37.5H${x + 27}" stroke="#2a1c0e" stroke-width="2"/>`).join("")}<circle cx="0" cy="-92" r="9" fill="#ffd98a"/></g><path d="M0 ${H}V${hy}Q${W * 0.5} ${hy - 12 * s} ${W} ${hy + 4}V${H}Z" fill="#120b04"/>`);
    },
    balloons: () => {
      const cols = ["#f2c14e", "#f08a7c", "#8fb6f0", "#f7f0df", "#b98be0"];
      many(60, (x, y, k, i) => `<rect x="${n(x)}" y="${n(y)}" width="3" height="${n(4 + k * 5)}" rx="1" transform="rotate(${n(k * 180)} ${n(x)} ${n(y)})" fill="${cols[i % 5]}" opacity="${n(0.25 + k * 0.4)}"/>`);
      const at: [number, number, number, number][] = tall
        ? [[46, 66, 1, 0], [112, 40, 0.8, 1], [316, 58, 1, 2], [258, 36, 0.75, 4], [40, 430, 0.9, 3], [112, 470, 0.7, 0]]
        : [[40, 70, 0.9, 0], [110, 38, 0.7, 1], [600, 62, 0.9, 2], [540, 34, 0.7, 4], [470, 210, 0.7, 3], [36, 250, 0.7, 1]];
      at.forEach(([x, y, s, c]) => out.push(`<g transform="translate(${x} ${y}) scale(${s})" opacity="0.88"><path d="M0 34Q-8 62 3 96" stroke="#fff" stroke-width="1.1" fill="none" opacity="0.5"/><path d="M-4 37L4 37L0 29Z" fill="${cols[c]}"/><ellipse rx="24" ry="31" fill="${cols[c]}"/><ellipse cx="-8" cy="-11" rx="5" ry="9" fill="#fff" opacity="0.35"/></g>`));
    },
  };
  draw[scene]();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(SIZE[shape].w * scale)}" height="${Math.round(SIZE[shape].h * scale)}" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${colors[0]}"/><stop offset="1" stop-color="${colors[1]}"/></linearGradient><radialGradient id="gl"><stop offset="0" stop-color="#ffd98a" stop-opacity="0.7"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>${out.join("")}</svg>`;
}

/** The picture itself; `scale` 1.5 leaves room for the slow zoom. */
export const celebrationPicture = (shape: Shape, f: Record<string, string>, scale = 1): Promise<Buffer> =>
  sharp(Buffer.from(celebrationSvg(shape, f, scale))).png().toBuffer();
