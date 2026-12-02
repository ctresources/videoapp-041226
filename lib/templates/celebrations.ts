/**
 * Celebrations (2026-12-01, the owner's approved mockup,
 * docs/mockups/celebrations-mockup.html): holiday, home anniversary and
 * birthday reels in Quick Reels Templates. The list of holidays, their dates,
 * their starting words and a ready script, so picking one fills the page
 * straight away. No server-only imports here: the page uses this too.
 */

export type Occasion = "holiday" | "home" | "birthday";
export type SceneKind = "lights" | "candles" | "fireworks" | "hearts" | "clover" | "flowers" | "stars" | "leaves" | "night" | "house" | "balloons";
export interface Holiday {
  id: string; name: string; title: string; line2: string;
  /** The picture's two colors, top to bottom. */
  colors: [string, string];
  scene: SceneKind;
  /** A day of remembrance: a respectful script of its own. */
  solemn?: string;
  /** Words in the small label; none when empty. */
  label?: string;
  music: string;
  /** Its dates in a year, or null when not known for that year. */
  on: (year: number) => { start: Date; end: Date } | null;
  /** Shown instead of the date. */
  when?: string;
}

// ── Dates ──────────────────────────────────────────────────────────────────────
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const one = (d: Date) => ({ start: d, end: d });
const fixed = (m: number, d: number) => (y: number) => one(day(y, m, d));
/** The nth weekday (0 = Sunday) of a month; n = -1 is the last. */
const nth = (m: number, weekday: number, n: number) => (y: number) => {
  if (n < 0) {
    const last = new Date(y, m, 0);
    return one(day(y, m, last.getDate() - ((last.getDay() - weekday + 7) % 7)));
  }
  const first = new Date(y, m - 1, 1).getDay();
  return one(day(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7));
};
/** Western Easter Sunday. */
function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return one(day(y, Math.floor(n / 31), (n % 31) + 1));
}
/**
 * Holidays on another calendar, through 2031; the Jewish ones are the evening
 * they begin. Checked against the calendars in tests/parity/celebrations.test.ts.
 */
export const MOVING: Record<"hanukkah" | "passover" | "rosh" | "lunar", Record<number, [number, number]>> = {
  hanukkah: { 2026: [12, 4], 2027: [12, 24], 2028: [12, 12], 2029: [12, 1], 2030: [12, 20], 2031: [12, 9] },
  passover: { 2026: [4, 1], 2027: [4, 21], 2028: [4, 10], 2029: [3, 30], 2030: [4, 17], 2031: [4, 7] },
  rosh: { 2026: [9, 11], 2027: [10, 1], 2028: [9, 20], 2029: [9, 9], 2030: [9, 27], 2031: [9, 17] },
  lunar: { 2026: [2, 17], 2027: [2, 6], 2028: [1, 26], 2029: [2, 13], 2030: [2, 3], 2031: [1, 23] },
};
const moving = (key: keyof typeof MOVING, days = 0) => (y: number) => {
  const md = MOVING[key][y];
  return md ? { start: day(y, md[0], md[1]), end: day(y, md[0], md[1] + days) } : null;
};

const GREET = "Season's Greetings";
export const HOLIDAYS: Holiday[] = [
  { id: "happy_holidays", name: "Happy Holidays", title: "Happy Holidays", line2: "Wishing you a warm and joyful season", colors: ["#12372a", "#0b1f1a"], scene: "lights", label: GREET, music: "warm festive holiday", on: (y) => ({ start: day(y, 12, 1), end: day(y, 12, 31) }), when: "December" },
  { id: "hanukkah", name: "Hanukkah", title: "Happy Hanukkah", line2: "Wishing you eight nights of light", colors: ["#173a6b", "#0b1b38"], scene: "candles", label: GREET, music: "warm gentle acoustic", on: moving("hanukkah", 8) },
  { id: "christmas", name: "Christmas", title: "Merry Christmas", line2: "From my home to yours", colors: ["#7a1620", "#360a10"], scene: "lights", label: GREET, music: "christmas holiday bells", on: fixed(12, 25) },
  { id: "kwanzaa", name: "Kwanzaa", title: "Happy Kwanzaa", line2: "Wishing you unity, purpose and joy", colors: ["#22402a", "#170d0d"], scene: "candles", label: GREET, music: "warm uplifting percussion", on: (y) => ({ start: day(y, 12, 26), end: day(y + 1, 1, 1) }) },
  { id: "new_year", name: "New Year", title: "Happy New Year", line2: "Here's to a wonderful year", colors: ["#1d2450", "#080a1c"], scene: "fireworks", label: GREET, music: "upbeat celebration", on: fixed(1, 1) },
  { id: "mlk", name: "MLK Day", title: "Remembering Dr. King", line2: "Honoring a legacy of service", colors: ["#2d3347", "#12151f"], scene: "stars", music: "gentle reflective piano", on: nth(1, 1, 3),
    solemn: "Today we remember Dr. Martin Luther King Jr. and his life of service. May we each find a way to lift up the people around us." },
  { id: "lunar_new_year", name: "Lunar New Year", title: "Happy Lunar New Year", line2: "Wishing you good fortune and health", colors: ["#8f1d1d", "#420b0b"], scene: "fireworks", music: "bright celebration", on: moving("lunar") },
  { id: "valentines", name: "Valentine's Day", title: "Happy Valentine's Day", line2: "Love where you live", colors: ["#92294a", "#430f22"], scene: "hearts", music: "sweet romantic acoustic", on: fixed(2, 14) },
  { id: "st_patricks", name: "St. Patrick's Day", title: "Happy St. Patrick's Day", line2: "Wishing you a little extra luck", colors: ["#1d6038", "#0b2a18"], scene: "clover", music: "cheerful celtic folk", on: fixed(3, 17) },
  { id: "easter", name: "Easter", title: "Happy Easter", line2: "Wishing you a bright spring day", colors: ["#6c5796", "#2f2450"], scene: "flowers", music: "bright spring acoustic", on: easter },
  { id: "passover", name: "Passover", title: "Happy Passover", line2: "Wishing you peace and time together", colors: ["#2b4d74", "#122237"], scene: "flowers", music: "warm gentle acoustic", on: moving("passover", 8) },
  { id: "mothers_day", name: "Mother's Day", title: "Happy Mother's Day", line2: "Thank you for all you do", colors: ["#97476b", "#451b30"], scene: "flowers", music: "tender warm piano", on: nth(5, 0, 2) },
  { id: "memorial_day", name: "Memorial Day", title: "Memorial Day", line2: "We remember and honor", colors: ["#1f2f55", "#0c1429"], scene: "stars", music: "solemn reflective piano", on: nth(5, 1, -1),
    solemn: "Today we remember the men and women who gave their lives for our country. We honor them, and we hold their families close." },
  { id: "juneteenth", name: "Juneteenth", title: "Happy Juneteenth", line2: "Celebrating freedom", colors: ["#7b2026", "#15210f"], scene: "stars", music: "uplifting soulful", on: fixed(6, 19) },
  { id: "fathers_day", name: "Father's Day", title: "Happy Father's Day", line2: "Thank you for all you do", colors: ["#26475c", "#0f1f2a"], scene: "stars", music: "warm feel good acoustic", on: nth(6, 0, 3) },
  { id: "july_4", name: "Fourth of July", title: "Happy Fourth of July", line2: "Wishing you a safe and happy day", colors: ["#1c2f63", "#0a1230"], scene: "fireworks", music: "upbeat summer celebration", on: fixed(7, 4) },
  { id: "labor_day", name: "Labor Day", title: "Happy Labor Day", line2: "Enjoy a well-earned day off", colors: ["#24466b", "#0f2036"], scene: "stars", music: "upbeat feel good", on: nth(9, 1, 1) },
  { id: "rosh_hashanah", name: "Rosh Hashanah", title: "Shanah Tovah", line2: "Wishing you a sweet new year", colors: ["#6d4a17", "#2e1e08"], scene: "leaves", music: "warm gentle acoustic", on: moving("rosh", 2) },
  { id: "halloween", name: "Halloween", title: "Happy Halloween", line2: "Be safe and have fun", colors: ["#4a2413", "#140d1c"], scene: "night", music: "playful spooky", on: fixed(10, 31) },
  { id: "veterans_day", name: "Veterans Day", title: "Thank You, Veterans", line2: "With gratitude for your service", colors: ["#22345c", "#0d162d"], scene: "stars", music: "respectful inspiring piano", on: fixed(11, 11),
    solemn: "To every veteran and every military family, thank you. Today we honor your service and all you've given." },
  { id: "thanksgiving", name: "Thanksgiving", title: "Happy Thanksgiving", line2: "Thankful for you", colors: ["#7a431a", "#371c0a"], scene: "leaves", music: "warm thankful acoustic", on: nth(11, 4, 4) },
];
export const holidayById = (id: string | undefined) => HOLIDAYS.find((h) => h.id === id) ?? null;

export interface Upcoming { holiday: Holiday; year: number; when: string }
/** Every holiday with its next date, soonest first; one with no known date goes last. */
export function upcomingHolidays(now: Date): Upcoming[] {
  const today = day(now.getFullYear(), now.getMonth() + 1, now.getDate()).getTime();
  const md = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return HOLIDAYS.map((holiday) => {
    for (const y of [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]) {
      const d = holiday.on(y);
      if (d && d.end.getTime() >= today) return { holiday, year: y, at: d.start.getTime(), when: holiday.when ?? md(d.start) };
    }
    return { holiday, year: now.getFullYear(), at: Infinity, when: "" };
  }).sort((a, b) => (a.at === b.at ? 0 : a.at - b.at)).map(({ holiday, year, when }) => ({ holiday, year, when }));
}

/** The background picture for what was picked (fields.occ, fields.hol). */
export function sceneOf(f: Record<string, string>): { scene: SceneKind; colors: [string, string]; kinara: boolean } {
  if (f.occ === "home") return { scene: "house", colors: ["#6a4a24", "#1d1408"], kinara: false };
  if (f.occ === "birthday") return { scene: "balloons", colors: ["#4c2d6b", "#1e102e"], kinara: false };
  const h = holidayById(f.hol) ?? HOLIDAYS[0];
  return { scene: h.scene, colors: h.colors, kinara: h.id === "kwanzaa" };
}
export function celebrationMusic(f: Record<string, string>): string {
  if (f.occ === "home") return "warm heartfelt acoustic";
  if (f.occ === "birthday") return "happy upbeat celebration";
  return (holidayById(f.hol) ?? HOLIDAYS[0]).music;
}

/** A day of remembrance (MLK Day, Memorial Day, Veterans Day). */
export const isSolemn = (f: Record<string, string>) => f.occ !== "home" && f.occ !== "birthday" && !!holidayById(f.hol)?.solemn;

// ── Words and scripts ──────────────────────────────────────────────────────────
export interface Choice { occ: Occasion; hol: string; first: string; years: string; year?: number }
const yearsOf = (v: string) => Math.min(99, Math.max(1, parseInt(v, 10) || 1));

/** The words on screen a choice starts with. */
export function celebrationWords(p: Choice): { headline: string; title: string; line2: string } {
  const n = p.first.trim();
  if (p.occ === "home") {
    const y = yearsOf(p.years);
    return { headline: "Thinking of You", title: `${y === 1 ? "1 Year" : `${y} Years`} Home${n ? `, ${n}` : ""}`, line2: "Happy home anniversary" };
  }
  if (p.occ === "birthday") return { headline: "Today's the Day", title: `Happy Birthday${n ? `, ${n}` : ""}`, line2: "Wishing you a wonderful year ahead" };
  const h = holidayById(p.hol) ?? HOLIDAYS[0];
  return { headline: h.label ?? "", title: h.title, line2: h.id === "new_year" && p.year ? `Here's to a wonderful ${p.year}` : h.line2 };
}

/** A ready script for a choice. `variant` picks one of three, so agents don't all post the same words. */
export function celebrationScript(p: Choice, variant = 0): string {
  const n = p.first.trim();
  const of = (list: string[]) => list[Math.abs(variant) % list.length];
  if (p.occ === "home") {
    const y = yearsOf(p.years);
    const ago = y === 1 ? "One year ago" : `${y} years ago`;
    const hi = n ? `Hi ${n}! Happy home anniversary!` : "Happy home anniversary!";
    return `${hi} ${of([
      `${ago} you got the keys, and I hope your home has been full of good memories ever since. Thank you for trusting me with such a big day. If you ever need anything for the house, I'm just a call away.`,
      `Can you believe you got the keys ${ago.toLowerCase()}? I hope the place feels more like yours every day. It meant a lot to be part of it. If you ever need anything for the house, just call me.`,
      `${ago} you walked through that door as the owner for the first time. I hope you've filled it with people you love. Thank you for letting me be part of it. I'm here any time you need me.`,
    ])}`;
  }
  if (p.occ === "birthday") {
    return `${n ? `Happy birthday, ${n}!` : "Happy birthday!"} ${of([
      "I hope your day is full of people you love and a little something sweet. Thank you for being part of my world. Here's to a wonderful year ahead.",
      "Today is all about you. I hope you get to slow down, laugh a lot and have the biggest slice of cake. Wishing you a great year.",
      "I'm so glad I get to celebrate you today. I hope this year brings you good health, good news and plenty of reasons to smile.",
    ])}`;
  }
  const h = holidayById(p.hol) ?? HOLIDAYS[0];
  if (h.solemn) return h.solemn;
  const hi = h.id === "new_year" && p.year ? `Happy New Year! Here's to a wonderful ${p.year}.` : h.id === "rosh_hashanah" ? "Shanah Tovah! I wish you a sweet new year." : `${h.title}!`;
  return `${hi} ${of([
    "I'm so grateful for my clients, my neighbors and the friends I've made in this community. Thank you for being part of it. Enjoy every moment.",
    "Thank you for being part of my community. I hope your day is full of good company and good memories. Take care of each other.",
    "I'm taking a moment to say thank you. Getting to know the people in this community is the best part of what I do. I hope you have a wonderful day.",
  ])}`;
}

/** Post copy for a greeting: what was said, the agent's line and a tag or two. Never a sales post. */
export function celebrationPost(title: string, script: string, f: Record<string, string>): Record<string, unknown> {
  // A client's name never goes into the tags.
  const h = f.occ === "home" || f.occ === "birthday" ? null : holidayById(f.hol) ?? HOLIDAYS[0];
  const hashtags = h ? [`#${h.name.replace(/[^A-Za-z0-9]/g, "")}`] : f.occ === "home" ? ["#HomeAnniversary"] : ["#HappyBirthday"];
  const body = [script, (f.agent ?? "").trim()].filter(Boolean).join("\n\n");
  const tagged = `${body}\n\n${hashtags.join(" ")}`;
  return {
    title, meta_description: script.slice(0, 155), slug: title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    keywords: [title], hashtags, youtube_title: title, youtube_description: body,
    instagram_caption: tagged, linkedin_post: body, facebook_post: body, email_blurb: script,
  };
}
