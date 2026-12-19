import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { searchEverything } from "@/lib/community/search";
import { getViewer } from "@/lib/community/store";

export const dynamic = "force-dynamic";

/** GET /api/community/search?q= → How It Works, Community posts and What's New. */
export async function GET(req: NextRequest) {
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  return NextResponse.json({ me: viewer.me, ...(await searchEverything(createAdminClient(), viewer, q)) });
}
