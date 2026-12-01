import { createAdminClient } from "@/lib/supabase/admin";
import { getCapacity } from "@/lib/capacity";
import { NextResponse } from "next/server";

// Counted on every visit. Without these it was set once, at deploy (2026-12-01).
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET() {
  const capacity = await getCapacity(createAdminClient());
  return NextResponse.json(capacity);
}
