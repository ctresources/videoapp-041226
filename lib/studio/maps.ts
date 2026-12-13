/**
 * Google Maps for the on-screen map cards (2026-12-13, the owner's pick of
 * Google over Mapbox; docs/mockups/studio-maps.html). Real street maps in the
 * cards' cream and gold, the place found from what the agent says, and the
 * real roads between places.
 *
 * Needs GOOGLE_MAPS_API_KEY (Maps Static, Geocoding, Places (New), Routes).
 * Without it every call answers null and the video goes without a map.
 *
 * Server only.
 */

const KEY = () => process.env.GOOGLE_MAPS_API_KEY?.trim() || "";
let warned = false;
function hasKey(): boolean {
  if (KEY()) return true;
  if (!warned) { console.warn("[maps] GOOGLE_MAPS_API_KEY is not set; maps are left off"); warned = true; }
  return false;
}

export interface LatLng { lat: number; lng: number }
export interface Found extends LatLng { name: string; address: string; exact: boolean }

async function getJson(url: string, init?: RequestInit, timeoutMs = 12_000): Promise<Record<string, unknown> | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) { console.warn(`[maps] ${new URL(url).pathname} ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`); return null; }
    return (await r.json()) as Record<string, unknown>;
  } catch (e) {
    console.warn(`[maps] ${new URL(url).pathname} failed: ${e instanceof Error ? e.message : e}`);
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** An address or a place in a town, found on the map. `exact` = a real street address. */
export async function geocode(q: string): Promise<Found | null> {
  if (!hasKey() || !q.trim()) return null;
  const j = await getJson(`https://maps.googleapis.com/maps/api/geocode/json?${new URLSearchParams({ address: q, key: KEY() })}`);
  const r = (j?.results as Record<string, unknown>[] | undefined)?.[0];
  if (!r) return null;
  const loc = (r.geometry as { location?: LatLng } | undefined)?.location;
  if (!loc) return null;
  const types = (r.types as string[] | undefined) ?? [];
  return {
    lat: loc.lat, lng: loc.lng, name: q, address: String(r.formatted_address ?? q),
    exact: types.some((t) => t === "street_address" || t === "premise" || t === "subpremise"),
  };
}

/** A named place (a school, shops, a station) near a point. */
export async function findPlace(q: string, near: LatLng, radiusM = 12_000): Promise<Found | null> {
  if (!hasKey() || !q.trim()) return null;
  const j = await getJson("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY(), "X-Goog-FieldMask": "places.displayName,places.location,places.formattedAddress" },
    body: JSON.stringify({ textQuery: q, maxResultCount: 1, locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: radiusM } } }),
  });
  const p = (j?.places as Record<string, unknown>[] | undefined)?.[0];
  const loc = p?.location as { latitude?: number; longitude?: number } | undefined;
  if (!p || loc?.latitude === undefined || loc.longitude === undefined) return null;
  const at = { lat: loc.latitude, lng: loc.longitude };
  // Too far to be "nearby": a same-named place in another town.
  if (metersBetween(at, near) > radiusM * 1.5) return null;
  return { ...at, name: String((p.displayName as { text?: string } | undefined)?.text ?? q), address: String(p.formattedAddress ?? ""), exact: false };
}

/** The drive between two points: minutes and the road's line. */
export async function driveRoute(from: LatLng, to: LatLng): Promise<{ minutes: number; points: LatLng[] } | null> {
  if (!hasKey()) return null;
  const j = await getJson("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": KEY(), "X-Goog-FieldMask": "routes.duration,routes.polyline.encodedPolyline" },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
      destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
      travelMode: "DRIVE",
    }),
  });
  const r = (j?.routes as Record<string, unknown>[] | undefined)?.[0];
  if (!r) return null;
  const secs = Number(String(r.duration ?? "").replace(/s$/, ""));
  const enc = (r.polyline as { encodedPolyline?: string } | undefined)?.encodedPolyline;
  if (!enc || !Number.isFinite(secs)) return null;
  return { minutes: Math.max(1, Math.round(secs / 60)), points: decodePolyline(enc) };
}

/** Google's encoded polyline, as points. */
export function decodePolyline(s: string): LatLng[] {
  const out: LatLng[] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < s.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b: number;
      do { b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < s.length);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lng += d;
    }
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}

export function metersBetween(a: LatLng, b: LatLng): number {
  const R = 6_371_000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ── The map picture ──────────────────────────────────────────────────────────
/** The cards' look: cream land, white roads, soft blue water, green parks, no shop pins. */
const STYLE = [
  "feature:all|element:labels.text.fill|color:0x8f8572",
  "feature:all|element:labels.text.stroke|color:0xfffdf8",
  "feature:landscape|element:geometry|color:0xf3ead8",
  "feature:poi|visibility:off",
  "feature:poi.park|element:geometry|visibility:on|color:0xcfe3c0",
  "feature:poi.school|element:geometry|visibility:on|color:0xeadfc8",
  "feature:road|element:geometry.fill|color:0xffffff",
  "feature:road|element:geometry.stroke|color:0xe2d5bb",
  "feature:road.highway|element:geometry.fill|color:0xfbeed4",
  "feature:road|element:labels.icon|visibility:off",
  "feature:transit|visibility:off",
  "feature:water|element:geometry|color:0xbcd6e4",
  "feature:administrative|element:geometry.stroke|visibility:off",
];

/** A real street map, `w`×`h` in design units, drawn at 2× for sharpness. A PNG data URL. */
export async function staticMap(center: LatLng, zoom: number, w: number, h: number): Promise<string | null> {
  if (!hasKey()) return null;
  const qs = new URLSearchParams({ center: `${center.lat},${center.lng}`, zoom: String(zoom), size: `${Math.round(w)}x${Math.round(h)}`, scale: "2", format: "png", key: KEY() });
  for (const s of STYLE) qs.append("style", s);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(`https://maps.googleapis.com/maps/api/staticmap?${qs}`, { signal: ctl.signal });
    if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) {
      console.warn(`[maps] staticmap ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
      return null;
    }
    return `data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`;
  } catch (e) {
    console.warn(`[maps] staticmap failed: ${e instanceof Error ? e.message : e}`);
    return null;
  } finally {
    clearTimeout(t);
  }
}

// Web Mercator, as Google's map pictures are drawn: 256 units round the world at zoom 0.
function world(p: LatLng, zoom: number): [number, number] {
  const s = 256 * 2 ** zoom;
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin((p.lat * Math.PI) / 180)));
  return [s * ((p.lng + 180) / 360), s * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI))];
}

/** Where a point lands on a map picture centred on `center`, in design units. */
export function toPicture(p: LatLng, center: LatLng, zoom: number, w: number, h: number): [number, number] {
  const [x, y] = world(p, zoom);
  const [cx, cy] = world(center, zoom);
  return [w / 2 + (x - cx), h / 2 + (y - cy)];
}

/** The centre and the closest zoom that shows every point with room round the edge. */
export function fitView(points: LatLng[], w: number, h: number, pad: number, maxZoom = 16): { center: LatLng; zoom: number } {
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  const center = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
  for (let z = maxZoom; z >= 3; z--) {
    const ok = points.every((p) => {
      const [x, y] = toPicture(p, center, z, w, h);
      return x >= pad && x <= w - pad && y >= pad && y <= h - pad;
    });
    if (ok) return { center, zoom: z };
  }
  return { center, zoom: 3 };
}
