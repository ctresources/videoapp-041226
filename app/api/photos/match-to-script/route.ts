/**
 * POST /api/photos/match-to-script
 *
 * Puts a set of photos in the order the script talks about them.
 *
 * A listing script is written as one block of prose — it has no scenes and no
 * sections — and nothing in the app knows what any photo shows. So photo 3 is
 * "the third file you picked" and nothing more, which is why the narration and
 * the pictures drift apart: the script reaches the kitchen while a bedroom is
 * on screen.
 *
 * Two steps, and only the first costs anything. One vision call labels every
 * photo with a room. Then the SCRIPT is scanned for those same rooms, in the
 * order it first mentions each, and the photos are dealt out to match. The
 * second half is deliberately not an AI call: a deterministic scan can be read,
 * predicted and argued with, and a model asked to "order these" gives an answer
 * nobody can check.
 *
 * Best effort throughout. Without an OPENAI_API_KEY, or on any failure, the
 * caller is told plainly and keeps the order it already had.
 */
import { createClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";
import { labelPhotoRooms, scriptRoomOrder } from "@/lib/utils/photo-rooms";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// The rooms vocabulary and the labeller live in lib/utils/photo-rooms.ts.

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { photoUrls, script } = (await req.json().catch(() => ({}))) as {
    photoUrls?: string[];
    script?: string;
  };

  const urls = (photoUrls ?? []).filter((u) => typeof u === "string" && u.startsWith("http")).slice(0, 20);
  if (urls.length < 2) {
    return NextResponse.json({ error: "Add at least two photos to reorder them." }, { status: 400 });
  }
  if (!script?.trim()) {
    return NextResponse.json({ error: "Write the script first — the order comes from it." }, { status: 400 });
  }

  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json(
      { error: "Photo matching isn't set up on this account yet." },
      { status: 503 },
    );
  }

  let labels: string[];
  try {
    labels = await labelPhotoRooms(urls);
  } catch (err) {
    console.warn("[match-to-script] labelling failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Couldn't read the photos this time. Your order is unchanged." },
      { status: 502 },
    );
  }

  /**
   * Deal the photos out in the script's order.
   *
   * A room the script names more than once still only claims photos once, and
   * a room with several photos keeps them together in their existing relative
   * order — three kitchen shots stay a run of three, rather than being
   * interleaved with something else. Anything the script never mentions keeps
   * its own order and follows at the end, so no photo is ever dropped.
   */
  const order = scriptRoomOrder(script);
  const taken = new Set<number>();
  const sequenced: string[] = [];

  for (const room of order) {
    labels.forEach((label, i) => {
      if (label === room && !taken.has(i)) {
        taken.add(i);
        sequenced.push(urls[i]);
      }
    });
  }
  urls.forEach((u, i) => { if (!taken.has(i)) sequenced.push(u); });

  const moved = sequenced.some((u, i) => u !== urls[i]);
  return NextResponse.json({
    photoUrls: sequenced,
    moved,
    matched: taken.size,
    total: urls.length,
    // Returned so the UI can say what it did rather than silently rearranging
    // the grid — see the button's toast.
    rooms: order,
  });
}
