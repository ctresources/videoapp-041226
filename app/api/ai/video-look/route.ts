/**
 * POST /api/ai/video-look { words, look? } → { look, cannot }
 *
 * "Describe the style" (2026-12-12, mockups/video-style-direction.html): the
 * agent's words, applied to the look they have now. `cannot` says plainly
 * what can't be made and the closest thing that can.
 */
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { noteProbe } from "@/lib/security/probe";
import { sanitizeLook } from "@/lib/video/video-look";
import { lookFromWords } from "@/lib/video/video-look-words";

export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const b = (await req.json().catch(() => ({}))) as { words?: unknown; look?: unknown };
  const words = typeof b.words === "string" ? b.words.trim().slice(0, 500) : "";
  if (!words) return NextResponse.json({ error: "Describe the style first." }, { status: 400 });
  noteProbe({ text: words, source: "video-look", userId: user.id, req });

  const out = await lookFromWords(words, sanitizeLook(b.look));
  if (!out) return NextResponse.json({ error: "Couldn't read that. Try again." }, { status: 502 });
  return NextResponse.json(out);
}
