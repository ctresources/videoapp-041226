// The welcome video (2026-12-03): makes the free cut (without the scenes marked
// "paid" in welcome.json), the stills, uploads both cuts, and writes the
// WELCOME_VIDEO line in lib/help/welcome-video.ts with each cut's chapters.
//
//   node scripts/how-to-videos/welcome-publish.mjs <out-dir>
// (after twin.mjs, record.mjs and combine.mjs have made <out-dir>/welcome.mp4)
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import ffmpegPath from "@ffmpeg-installer/ffmpeg";

const [outDir] = process.argv.slice(2);
const FF = ffmpegPath.path;
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
  .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const video = JSON.parse(fs.readFileSync("scripts/how-to-videos/welcome.json", "utf8"))[0];
const full = path.join(outDir, "welcome.mp4");

// ── When each scene starts (same reading of the captions as record.mjs) ─────
const toSec = (t) => { const [h, m, s] = t.replace(",", ".").split(":"); return +h * 3600 + +m * 60 + +s; };
const cues = fs.readFileSync(path.join(outDir, "welcome.srt"), "utf8").replace(/\r/g, "").split(/\n\n+/)
  .map((b) => b.split("\n")).filter((l) => l.length >= 3)
  .map((l) => { const [a, z] = l[1].split(" --> "); return { start: toSec(a), end: toSec(z), text: l.slice(2).join(" ") }; });
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
const words = [];
for (const c of cues) { const w = norm(c.text); w.forEach((x, i) => words.push({ t: c.start + ((c.end - c.start) * i) / Math.max(1, w.length) })); }
let k = 0;
const starts = video.scenes.map((s) => { const t = words[Math.min(k, words.length - 1)]?.t ?? 0; k += norm(s.say).length; return t; });

const probe = (() => { try { execFileSync(FF, ["-i", full], { stdio: "pipe" }); } catch (e) { return String(e.stderr); } return ""; })();
const [, hh, mm, ss] = probe.match(/Duration: (\d+):(\d+):([\d.]+)/);
const duration = +hh * 3600 + +mm * 60 + +ss;
// Each scene runs from just before its first word to just before the next one's.
const scenes = video.scenes.map((s, i) => ({ ...s, a: i ? Math.max(0, starts[i] - 0.15) : 0, z: i + 1 < starts.length ? starts[i + 1] - 0.15 : duration }));
console.log(scenes.map((s) => `${s.a.toFixed(1)}-${s.z.toFixed(1)}${s.paid ? " paid" : ""} ${s.chapter ?? ""}`).join("\n"));

const chaptersOf = (list) => {
  let t = 0;
  const out = [];
  for (const s of list) { if (s.chapter) out.push({ label: s.chapter, at: Math.round(t * 10) / 10 }); t += s.z - s.a; }
  return out;
};

// ── The free cut: the same video without the paid scenes ───────────────────
const keep = scenes.filter((s) => !s.paid);
const freeFile = path.join(outDir, "welcome-free.mp4");
const parts = keep.map((s, i) => `[0:v]trim=${s.a.toFixed(3)}:${s.z.toFixed(3)},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=${s.a.toFixed(3)}:${s.z.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`);
const filter = `${parts.join(";")};${keep.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${keep.length}:v=1:a=1[v][a]`;
execFileSync(FF, ["-y", "-hide_banner", "-loglevel", "error", "-i", full, "-filter_complex", filter, "-map", "[v]", "-map", "[a]",
  "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", freeFile], { stdio: "inherit" });
const freeSeconds = keep.reduce((n, s) => n + s.z - s.a, 0);

// ── Stills: the poster, and the email's with a play button on it ───────────
const poster = path.join(outDir, "welcome-poster.jpg");
const email = path.join(outDir, "welcome-email.jpg");
execFileSync(FF, ["-y", "-hide_banner", "-loglevel", "error", "-ss", "3", "-i", full, "-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "4", poster]);
const play = "geq=r='if(lte(hypot(X-60,Y-60),60),if(between(X,42,90)*lte(abs(Y-60),(90-X)*0.62),255,186),0)':g='if(lte(hypot(X-60,Y-60),60),if(between(X,42,90)*lte(abs(Y-60),(90-X)*0.62),255,117),0)':b='if(lte(hypot(X-60,Y-60),60),if(between(X,42,90)*lte(abs(Y-60),(90-X)*0.62),255,23),0)':a='if(lte(hypot(X-60,Y-60),60),240,0)'";
execFileSync(FF, ["-y", "-hide_banner", "-loglevel", "error", "-ss", "3", "-i", full,
  "-f", "lavfi", "-i", "color=c=black:s=120x120:d=1,format=rgba",
  "-filter_complex", `[0:v]scale=1120:-2[bg];[1:v]format=rgba,${play}[p];[bg][p]overlay=(W-w)/2:(H-h)/2`,
  "-frames:v", "1", "-q:v", "3", email]);

// --preview: stop here, for the owner to watch both cuts before anything goes live.
if (process.argv.includes("--preview")) { console.log("preview only:", full, freeFile, email); process.exit(0); }

// ── Upload, then write the list the app reads ──────────────────────────────
async function put(bucket, p, file, type) {
  const res = await fetch(`${SUPA}/storage/v1/object/${bucket}/${p}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": type, "x-upsert": "true", "cache-control": "max-age=3600" },
    body: fs.readFileSync(file),
  });
  if (!res.ok) throw new Error(`${bucket}/${p}: ${res.status} ${(await res.text()).slice(0, 150)}`);
  return `${SUPA}/storage/v1/object/public/${bucket}/${p}`;
}
const v = Date.now().toString(36); // a new name each time, so no old copy is served from a cache
const posterUrl = await put("assets", `how-to/welcome-${v}.jpg`, poster, "image/jpeg");
const data = {
  paid: { src: await put("videos", `how-to/welcome-${v}.mp4`, full, "video/mp4"), poster: posterUrl, seconds: Math.round(duration), chapters: chaptersOf(scenes) },
  free: { src: await put("videos", `how-to/welcome-free-${v}.mp4`, freeFile, "video/mp4"), poster: posterUrl, seconds: Math.round(freeSeconds), chapters: chaptersOf(keep) },
  emailImage: await put("assets", `how-to/welcome-email-${v}.jpg`, email, "image/jpeg"),
};
const ts = "lib/help/welcome-video.ts";
const src = fs.readFileSync(ts, "utf8").replace(/export const WELCOME_VIDEO: WelcomeVideos \| null = [^\n]*\n/, `export const WELCOME_VIDEO: WelcomeVideos | null = ${JSON.stringify(data)};\n`);
fs.writeFileSync(ts, src);
console.log("paid", data.paid.seconds, "s, free", data.free.seconds, "s; wrote", ts);
