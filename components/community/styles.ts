/** Looks shared by the Trainings and Reviews tabs (2026-12-19). */
export const GOLD_BTN = "rounded-full bg-gradient-to-br from-[#D4A24C] to-[#BA7517] px-6 py-2.5 text-[16px] font-bold text-[#151517] hover:brightness-105 disabled:opacity-45";
export const DARK_BTN = "rounded-full bg-[#151517] px-4 py-2 text-[15px] font-semibold text-white hover:opacity-90 disabled:opacity-45";
export const TEXT_BTN = "rounded-full px-3 py-2 text-[15px] font-semibold text-[#A3660F] hover:bg-spark-amber-tint disabled:opacity-45";
export const CARD = "rounded-2xl border border-spark-rule bg-white p-4 shadow-brand sm:p-5";
export const FIELD = "mt-1.5 block h-[48px] w-full rounded-xl border border-spark-rule bg-[#fffdf8] px-3.5 text-[16px] font-normal text-spark-ink outline-none placeholder:text-spark-ink-faint focus:border-spark-amber";
export const HEAD = "mb-3 text-[18px] font-bold text-spark-ink";

/** A request that says what went wrong, in the words the server sent. */
export async function send(url: string, method: string, body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const res = await fetch(url, { method, ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as Record<string, unknown> | null;
  if (res?.ok && data) return { ok: true, data };
  return { ok: false, error: typeof data?.error === "string" ? data.error : "That didn't go through. Please try again." };
}
