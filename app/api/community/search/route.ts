import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { admit } from "@/lib/community/admit";
import { searchEverything } from "@/lib/community/search";

export const dynamic = "force-dynamic";

/** GET /api/community/search?q= → How It Works, Community posts and What's New. */
export async function GET(req: NextRequest) {
  const { viewer, refused } = await admit("paid");
  if (refused) return refused;
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  return NextResponse.json({ me: viewer.me, ...(await searchEverything(createAdminClient(), viewer, q)) });
}
