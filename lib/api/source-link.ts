import { hostOf, type SourceLink } from "@/lib/utils/source-link";

/**
 * Whether a link the agent added is on their own website or one of their
 * Halo sites (2026-12-07). Null when it isn't a usable web address.
 *
 * Same host, "www." ignored, so https://www.janesmith.com/blog/post matches a
 * saved website of "janesmith.com".
 */
export async function resolveSourceLink(
  admin: { from: (t: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any
  userId: string,
  url: unknown,
): Promise<SourceLink | null> {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!/^https?:\/\/\S+\.\S+/i.test(raw) || raw.length > 2000) return null;
  const host = hostOf(raw);
  if (!host) return null;

  const [{ data: prof }, { data: sites }] = await Promise.all([
    admin.from("profiles").select("website").eq("id", userId).maybeSingle(),
    admin.from("halo_sites").select("url").eq("user_id", userId),
  ]);
  const own = new Set<string>(
    [
      (prof as { website?: string | null } | null)?.website ?? "",
      ...(((sites ?? []) as { url?: string | null }[]).map((s) => s.url ?? "")),
    ].map(hostOf).filter(Boolean),
  );
  return { url: raw, own: own.has(host) };
}
