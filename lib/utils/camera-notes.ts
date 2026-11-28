/**
 * A script without its camera notes (2026-11-28, the owner's ask).
 *
 * Scripts written elsewhere often carry directions for the speaker in square
 * brackets, usually in bold: "**[Open: smile, look at camera]**", "[Lean in]".
 * A pasted one kept them, so the first "sentence" became the video's opening
 * line, its YouTube title and description and the text on its card, and the
 * voice was handed the notes to say aloud.
 *
 * Removes every bracketed note (not a [text](link)) and every ** marker, then
 * tidies the gaps they leave. Text without either comes back untouched.
 */
export function withoutCameraNotes(text: string): string {
  if (!text || (!text.includes("[") && !text.includes("**"))) return text;
  const out = text
    .replace(/\*{0,2}\[[^\]\n]{1,120}\](?!\()\*{0,2}/g, "")
    .replace(/\*\*/g, "");
  if (out === text) return text;
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
