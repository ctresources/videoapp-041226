import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findRecentSales, streetAddressIn } from "@/lib/studio/comps";

/**
 * Recent sales near the draft's home or town, for the agent to approve on
 * Review before they go on the "How I Price Your Home" map (2026-12-13).
 * POST { projectId }
 */
export const maxDuration = 60;

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { projectId?: string };
  const admin = createAdminClient();
  const { data: row } = await admin.from("projects").select("title, ai_script, location_city, location_state").eq("id", b.projectId ?? "").eq("user_id", user.id).maybeSingle();
  const p = row as { title: string | null; ai_script: Record<string, unknown> | null; location_city: string | null; location_state: string | null } | null;
  if (!p) return NextResponse.json({ error: "That draft isn't there any more." }, { status: 404 });
  let city = (p.location_city ?? "").trim(), state = (p.location_state ?? "").trim();
  if (!city) {
    const { data: prof } = await admin.from("profiles").select("location_city, location_state").eq("id", user.id).maybeSingle();
    const pr = (prof ?? {}) as { location_city?: string | null; location_state?: string | null };
    city = (pr.location_city ?? "").trim();
    state = state || (pr.location_state ?? "").trim();
  }
  const ai = p.ai_script ?? {};
  const words = [p.title, ai.topic, ai.title, ai.hook, ai.script].filter((x) => typeof x === "string").join("\n");
  const found = await findRecentSales(city, state, streetAddressIn(words));
  return NextResponse.json(found);
}
