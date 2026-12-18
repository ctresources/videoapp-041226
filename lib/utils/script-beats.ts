/**
 * A narration cut into the stretches a picture should change on.
 *
 * The background behind a talking head used to be a handful of clips played
 * for a fixed eight seconds each, in a loop. Even a well chosen clip then
 * landed under whichever sentence happened to be spoken when its turn came.
 * A caption file already says when every phrase is spoken, so the sentences
 * can be timed from it, and each given a picture of its own that is on screen
 * for exactly as long as it is being said.
 *
 * Pure and synchronous: text in, timings out. Nothing here knows about video.
 */
import { parseSrt } from "@/lib/utils/srt";

export interface Beat {
  /** The words spoken in this stretch. */
  text: string;
  /** Seconds from the start of the video. A beat ends where the next begins. */
  start: number;
  end: number;
}

/** "00:01:02,500" to seconds. */
function seconds(stamp: string): number {
  const m = stamp.match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

/**
 * @param minSeconds a sentence shorter than this shares a picture with its
 *   neighbour. "Stay visible. Build trust." is two sentences and one thought,
 *   and a picture that is gone in a second and a half is a flicker.
 * @param maxBeats the most pictures one video gets. Past it the shortest
 *   neighbours are joined, so a long script gets a picture per section.
 */
export function beatsFromSrt(srt: string, minSeconds = 4, maxBeats = 12, maxSeconds = Infinity): Beat[] {
  return beatsFromTimed(timedWordsFromSrt(srt), minSeconds, maxBeats, maxSeconds);
}

/**
 * Every word with a time. A cue only times its first and last word, so the
 * ones between are spread evenly across it, which is near enough for a cut.
 */
function timedWordsFromSrt(srt: string): TimedWord[] {
  const words: TimedWord[] = [];
  for (const cue of parseSrt(srt)) {
    const from = seconds(cue.start);
    const to = Math.max(from, seconds(cue.end));
    const parts = cue.text.split(/\s+/).filter(Boolean);
    parts.forEach((w, i) => {
      words.push({
        w,
        at: from + ((to - from) * i) / parts.length,
        until: from + ((to - from) * (i + 1)) / parts.length,
      });
    });
  }
  return words;
}

/**
 * One beat for each line the agent planned a place for (2026-12-18, AI
 * Avatar in Circle with a new place each line). The lines are the script as
 * written and the captions are the script as spoken, which differ a little
 * ("$700K" said as words), so a spoken word is placed by how far through the
 * whole it is, not matched by spelling. Null when either side is empty.
 */
export function beatsForLines(srt: string, lines: string[]): (Beat & { line: number })[] | null {
  const words = timedWordsFromSrt(srt);
  const counts = lines.map((l) => l.split(/\s+/).filter(Boolean).length);
  const total = counts.reduce((a, b) => a + b, 0);
  if (words.length === 0 || total === 0) return null;
  // Where each line ends, as a share of the whole script.
  const ends: number[] = [];
  let run = 0;
  for (const c of counts) { run += c; ends.push(run / total); }
  const firstAt: (number | null)[] = lines.map(() => null);
  const lastUntil: number[] = lines.map(() => 0);
  words.forEach((w, j) => {
    const share = (j + 0.5) / words.length;
    let k = ends.findIndex((e) => share <= e);
    if (k < 0) k = lines.length - 1;
    if (firstAt[k] === null) firstAt[k] = w.at;
    lastUntil[k] = Math.max(lastUntil[k], w.until);
  });
  const beats: (Beat & { line: number })[] = [];
  lines.forEach((text, k) => {
    const at = firstAt[k];
    if (at === null) return;
    beats.push({ text, start: at, end: lastUntil[k], line: k });
  });
  if (beats.length === 0) return null;
  // One unbroken run from zero, as beatsFromTimed gives.
  return beats.map((b, i) => ({
    text: b.text,
    line: b.line,
    start: i === 0 ? 0 : b.start,
    end: i < beats.length - 1 ? beats[i + 1].start : b.end,
  }));
}

/**
 * The same, from speech that came with a time for every word.
 *
 * @param maxSeconds a beat longer than this is cut in two at a word, so one
 *   long sentence gets two pictures. A clip is only made up to about ten
 *   seconds; past that it would have to hold its last frame.
 */
export function beatsFromWords(
  spoken: { word: string; start: number; end: number }[],
  minSeconds = 4,
  maxBeats = 12,
  maxSeconds = Infinity,
): Beat[] {
  return beatsFromTimed(
    spoken
      .filter((x) => x.word.trim() && Number.isFinite(x.start) && Number.isFinite(x.end))
      .map((x) => ({ w: x.word.trim(), at: x.start, until: Math.max(x.start, x.end) })),
    minSeconds,
    maxBeats,
    maxSeconds,
  );
}

type TimedWord = { w: string; at: number; until: number };

function beatsFromTimed(words: TimedWord[], minSeconds: number, maxBeats: number, maxSeconds: number): Beat[] {
  if (words.length === 0) return [];

  // Sentences. A word that ends one is followed by a break; "SparkReels.ai"
  // has its dot inside the word and is not one.
  const sentences: Beat[] = [];
  let open: typeof words = [];
  const close = () => {
    if (open.length === 0) return;
    sentences.push({ text: open.map((x) => x.w).join(" "), start: open[0].at, end: open[open.length - 1].until });
    open = [];
  };
  for (const word of words) {
    open.push(word);
    if (/[.!?]["')\]]*$/.test(word.w)) close();
  }
  close();

  const join = (a: Beat, b: Beat): Beat => ({ text: `${a.text} ${b.text}`, start: a.start, end: b.end });

  // Short ones take the sentence after them, until there is enough to look at.
  let beats: Beat[] = [];
  for (const s of sentences) {
    const last = beats[beats.length - 1];
    if (last && last.end - last.start < minSeconds) beats[beats.length - 1] = join(last, s);
    else beats.push(s);
  }
  // A short one left at the very end goes back onto the one before it.
  if (beats.length > 1) {
    const tail = beats[beats.length - 1];
    if (tail.end - tail.start < minSeconds) {
      beats = [...beats.slice(0, -2), join(beats[beats.length - 2], tail)];
    }
  }

  // Too many: join the two neighbours that together are shortest, and again.
  while (beats.length > maxBeats) {
    let at = 0;
    let least = Infinity;
    for (let i = 0; i < beats.length - 1; i++) {
      const span = beats[i + 1].end - beats[i].start;
      if (span < least) { least = span; at = i; }
    }
    beats = [...beats.slice(0, at), join(beats[at], beats[at + 1]), ...beats.slice(at + 2)];
  }

  // Too long: cut in two, and again if need be. The words are found again by
  // their times, which is all a beat keeps of them.
  //
  // At a comma when there is one near enough the middle (2026-12-16). Cutting
  // at the middle word split "the scenic walking | trails" and "an inviting
  // living | area", so each half named half a thing and the photo picked for
  // "the scenic walking" was a bedroom. A clause is one thing to show.
  if (Number.isFinite(maxSeconds)) {
    const cut = (b: Beat): Beat[] => {
      if (b.end - b.start <= maxSeconds) return [b];
      const inside = words.filter((x) => x.at >= b.start - 0.001 && x.until <= b.end + 0.001);
      if (inside.length < 4) return [b];
      const middle = (b.start + b.end) / 2;
      let at = 1;
      for (let i = 1; i < inside.length - 1; i++) {
        if (Math.abs(inside[i].at - middle) < Math.abs(inside[at].at - middle)) at = i;
      }
      // A cut after a comma, semicolon or colon, with at least a quarter of
      // the beat on each side, nearest the middle.
      const span = b.end - b.start;
      let clause = -1;
      for (let i = 1; i < inside.length; i++) {
        if (!/[,;:\u2014]["')\]]*$/.test(inside[i - 1].w)) continue;
        const t = inside[i].at;
        if (t - b.start < span / 4 || b.end - t < span / 4) continue;
        if (clause < 0 || Math.abs(t - middle) < Math.abs(inside[clause].at - middle)) clause = i;
      }
      if (clause > 0) at = clause;
      const left = inside.slice(0, at);
      const right = inside.slice(at);
      return [
        ...cut({ text: left.map((x) => x.w).join(" "), start: left[0].at, end: left[left.length - 1].until }),
        ...cut({ text: right.map((x) => x.w).join(" "), start: right[0].at, end: right[right.length - 1].until }),
      ];
    };
    beats = beats.flatMap(cut);
  }

  // One unbroken run from zero: a pause belongs to the picture before it,
  // and the first picture is up before the first word.
  return beats.map((b, i) => ({
    text: b.text,
    start: i === 0 ? 0 : b.start,
    end: i < beats.length - 1 ? beats[i + 1].start : b.end,
  }));
}
