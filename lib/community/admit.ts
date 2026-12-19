import { NextResponse } from "next/server";
import { getViewer, type Viewer } from "@/lib/community/store";

/**
 * Who gets past the door, for every Community & Support request (2026-12-19,
 * the owner's rules): the whole page is for paid plans, and posts are also
 * only for people the owner approved. The pages check too; this is what holds.
 *
 *   const { viewer, refused } = await admit("member");
 *   if (refused) return refused;
 */
export async function admit(need: "paid" | "member"): Promise<{ viewer: Viewer; refused: null } | { viewer: null; refused: NextResponse }> {
  const no = (error: string, status: number, code?: string) =>
    ({ viewer: null, refused: NextResponse.json({ error, ...(code && { code }) }, { status }) });
  const viewer = await getViewer();
  if (!viewer) return no("Please sign in again.", 401);
  if (!viewer.paid) return no("Community & Support comes with a paid plan.", 403, "paid");
  if (need === "member" && viewer.me.membership !== "in") return no("Ask to join the Community first.", 403, "member");
  return { viewer, refused: null };
}
