/**
 * Recent sales for the "How I Price Your Home" map (2026-12-13, the owner's
 * approved plan, docs/mockups/studio-maps.html section 4).
 *
 * BoldTrail's MLS search is closed to apps it hasn't made partners, so the
 * sales come from a web search (Perplexity) of Redfin, Zillow, Realtor.com and
 * the like, and are only kept when:
 *   1. the page they came from is given, and they sold in the last 6 months;
 *   2. Google finds the address as a real street address near the home;
 *   3. the agent leaves them ticked on Review (the video only uses those).
 *
 * Server only.
 */
import { perplexityChat } from "@/lib/api/perplexity";
import { geocode, metersBetween, type LatLng } from "@/lib/studio/maps";

export interface Sale { address: string; price: string; date: string; source: string; url: string; lat: number; lng: number }
export interface CompsSet { home: ({ address: string } & LatLng) | null; sales: Sale[] }

const SOURCES: [RegExp, string][] = [
  [/(^|\.)redfin\.com$/, "Redfin"], [/(^|\.)zillow\.com$/, "Zillow"], [/(^|\.)realtor\.com$/, "Realtor.com"],
  [/(^|\.)homes\.com$/, "Homes.com"], [/(^|\.)trulia\.com$/, "Trulia"], [/(^|\.)compass\.com$/, "Compass"],
  [/(^|\.)movoto\.com$/, "Movoto"], [/(^|\.)coldwellbankerhomes\.com$/, "Coldwell Banker"], [/(^|\.)century21\.com$/, "Century 21"],
];
const sourceOf = (url: string): string | null => {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return SOURCES.find(([re]) => re.test(host))?.[1] ?? null;
  } catch { return null; }
};

/** A street address in the words, e.g. "24 Oak Street". */
export function streetAddressIn(text: string): string | null {
  const m = text.match(/\b\d{1,6}\s+(?:[A-Z][\w.'-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Court|Ct|Circle|Cir|Way|Boulevard|Blvd|Place|Pl|Terrace|Ter|Pike|Parkway|Pkwy|Trail|Trl|Highway|Hwy)\b\.?/);
  return m ? m[0].trim() : null;
}

const usDate = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export async function findRecentSales(town: string, state: string, near: string | null): Promise<CompsSet> {
  const place = [town, state].filter(Boolean).join(", ");
  if (!place) return { home: null, sales: [] };
  const homeFound = near ? await geocode(`${near}, ${place}`) : null;
  const home = homeFound?.exact ? { address: near!, lat: homeFound.lat, lng: homeFound.lng } : null;
  const center = home ?? (await geocode(place));
  if (!center) return { home: null, sales: [] };

  const since = new Date(Date.now() - 183 * 86_400_000);
  const where = home ? `near ${near}, ${place} (within about 2 miles)` : `in ${place}`;
  let text = "";
  try {
    text = await perplexityChat([
      { role: "system", content: "You find real recent home sales on real estate sites. You answer only with JSON. You never guess or make up an address, price or date." },
      { role: "user", content:
        `Find up to 8 homes that SOLD ${where} since ${since.toISOString().slice(0, 7)}, from their pages on Redfin, Zillow, Realtor.com or Homes.com.
Only include a home if its own page shows the sold price and the sold date. Leave out rentals and homes only listed or pending.
Return ONLY JSON: {"sales": [{"address": "street address only, e.g. 118 Elm St", "city": "city", "state": "two letters", "sold_price": number, "sold_date": "YYYY-MM", "source_url": "the page's full https address"}]}
If you find none, return {"sales": []}.` },
    ], "sonar-pro", { search_after_date_filter: usDate(since) }, { timeoutMs: 45_000 });
  } catch (e) {
    console.warn(`[comps] search failed: ${e instanceof Error ? e.message : e}`);
    return { home, sales: [] };
  }
  let raw: unknown[] = [];
  try {
    const j = JSON.parse(text.replace(/^[\s\S]*?(\{)/, "$1").replace(/\}[^}]*$/, "}"));
    raw = Array.isArray(j?.sales) ? j.sales : [];
  } catch { raw = []; }

  const cutoff = since.toISOString().slice(0, 7);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const seen = new Set<string>();
  const checked = await Promise.all(raw.slice(0, 10).map(async (o): Promise<Sale | null> => {
    const r = (o ?? {}) as Record<string, unknown>;
    const address = typeof r.address === "string" ? r.address.trim().slice(0, 80) : "";
    const price = Number(String(r.sold_price ?? "").replace(/[$,\s]/g, ""));
    const date = typeof r.sold_date === "string" ? r.sold_date.trim().slice(0, 7) : "";
    const url = typeof r.source_url === "string" ? r.source_url.trim() : "";
    const source = sourceOf(url);
    if (!address || !/^\d/.test(address) || !(price >= 30_000 && price <= 30_000_000)) return null;
    if (!/^\d{4}-\d{2}$/.test(date) || date < cutoff || date > thisMonth) return null;
    if (!source) return null;
    const city = typeof r.city === "string" && r.city.trim() ? r.city.trim() : town;
    const st = typeof r.state === "string" && r.state.trim() ? r.state.trim() : state;
    const g = await geocode(`${address}, ${city}, ${st}`);
    if (!g?.exact || metersBetween(g, center) > (home ? 5_000 : 12_000)) return null;
    return { address: `${address}, ${city}`, price: money(price), date, source, url: url.slice(0, 300), lat: g.lat, lng: g.lng };
  }));
  const sales = checked.filter((s): s is Sale => {
    if (!s) return false;
    const k = s.address.toLowerCase().replace(/\W+/g, "");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 6);
  console.log(`[comps] ${place}${home ? " (home found)" : ""}: ${raw.length} found, ${sales.length} kept`);
  return { home, sales };
}

/** The agent's picks, as sent from Review: made safe before they're saved. */
export function cleanComps(v: unknown): CompsSet | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const o = (v ?? {}) as Record<string, unknown>;
  const s = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const ll = (x: Record<string, unknown>) => (Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng)) && Math.abs(Number(x.lat)) <= 90 && Math.abs(Number(x.lng)) <= 180
    ? { lat: Number(x.lat), lng: Number(x.lng) } : null);
  const h = o.home && typeof o.home === "object" ? (o.home as Record<string, unknown>) : null;
  const hp = h ? ll(h) : null;
  const sales = (Array.isArray(o.sales) ? o.sales : []).slice(0, 6).map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const p = ll(r);
    const sale = { address: s(r.address, 80), price: s(r.price, 16), date: s(r.date, 7), source: s(r.source, 30), url: s(r.url, 300) };
    return p && sale.address && /\d/.test(sale.price) ? { ...sale, ...p } : null;
  }).filter((x): x is Sale => !!x);
  return { home: h && hp ? { address: s(h.address, 80), ...hp } : null, sales };
}
