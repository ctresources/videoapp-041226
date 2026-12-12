/**
 * Address short forms said as whole words (2026-12-12, the owner's ask:
 * "St", "Ln", "Rd" were read out as two letters in every video but the
 * Full AI Avatar one).
 *
 * Used where words go to a voice — the avatar render, the avatar-only
 * render, the cloned voice and the stock voice — so every video type and
 * Listen say the same. The script on screen keeps what was typed.
 *
 * Every change is one word for one word ("sq ft" is two for two), so word
 * timings still line up with the script by position.
 */

const STREET: Record<string, string> = {
  Ln: "Lane",
  Rd: "Road",
  Ave: "Avenue",
  Blvd: "Boulevard",
  Ct: "Court",
  Cir: "Circle",
  Pl: "Place",
  Pkwy: "Parkway",
  Hwy: "Highway",
  Ter: "Terrace",
  Trl: "Trail",
  Pt: "Point",
  Sq: "Square",
  Apt: "Apartment",
  Ste: "Suite",
  Bldg: "Building",
  Twp: "Township",
};

const DIRECTION: Record<string, string> = {
  NE: "Northeast",
  NW: "Northwest",
  SE: "Southeast",
  SW: "Southwest",
};

const SINGLE_DIRECTION: Record<string, string> = {
  N: "North",
  S: "South",
  E: "East",
  W: "West",
};

/** Ends a short form: a space, punctuation or the end. */
const END = "(?=\\s|,|\\.|$|!|\\?|;|:|\\))";

/**
 * One short form said in full. Its full stop is kept where it also ends the
 * sentence ("on Valley Forge Dr." then a new sentence), so the voice pauses.
 */
function whole(text: string, short: string, full: string): string {
  // Any case for the short form, but a real capital after it.
  const anyCase = short.split("").map((c) => `[${c.toUpperCase()}${c.toLowerCase()}]`).join("");
  return text
    .replace(new RegExp(`\\b${anyCase}\\.(?=\\s*$|\\s+[A-Z])`, "g"), `${full}.`)
    .replace(new RegExp(`\\b${short}\\.?${END}`, "gi"), full);
}

export function spokenAddressWords(text: string): string {
  if (!text) return text;
  let out = text;

  // Square feet first, or "Sq" would become "Square" and leave "ft".
  out = out.replace(/\bsq\.?\s*ft\b\.?/gi, "square feet");

  // "St." and "Dr." before a name, and not after a street's own name, are
  // Saint ("in St. Davids") and Doctor ("Dr. Smith"). After a name or a
  // number they are the street: "Main St", "5th St Blue Bell", "Valley Dr".
  // "Mt" before a name is Mount.
  out = out.replace(/(\S+\s+)?\b(St|Dr)\.?(\s+)(?=[A-Z][a-z])/g, (m, before: string | undefined, short: string, gap: string) => {
    const prev = (before ?? "").trim().replace(/[^\w'’]+$/, "");
    const endsSentence = before ? /[.!?:;,]\s*$/.test(before) : true;
    const streetName = prev && !endsSentence && /^([A-Z]|\d)/.test(prev);
    if (streetName) return m;
    return `${before ?? ""}${short === "St" ? "Saint" : "Doctor"}${gap}`;
  });
  out = out.replace(/\bMt\.?\s+(?=[A-Z])/g, (m) => `Mount${m.replace(/^Mt\.?/, "")}`);
  for (const [short, full] of [["St", "Street"], ["Dr", "Drive"], ...Object.entries(STREET)]) {
    out = whole(out, short, full);
  }
  for (const [short, full] of Object.entries(DIRECTION)) {
    out = out.replace(new RegExp(`\\b${short}\\.?${END}`, "g"), full);
  }
  // One-letter directions only inside an address: "123 N Oak Lane".
  for (const [short, full] of Object.entries(SINGLE_DIRECTION)) {
    out = out.replace(new RegExp(`(\\d+\\s+)${short}\\.?(\\s+[A-Z])`, "g"), `$1${full}$2`);
  }
  return out;
}
