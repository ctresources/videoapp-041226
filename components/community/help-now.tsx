import { AskSparkleeButton } from "@/components/community/ask-sparklee-button";

/** Help for anyone who isn't in the Community, or isn't on a paid plan (2026-12-19, the owner's rule). */
export function HelpNow({ sparklee = false }: { sparklee?: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2.5 rounded-2xl border border-[#efd9b0] bg-spark-amber-tint px-5 py-4 text-center text-[15.5px] text-spark-ink-soft">
      {sparklee && <AskSparkleeButton />}
      <span>
        Need help now? {sparklee ? "Ask Sparklee or email" : "Press Ask Sparklee above, or email"}{" "}
        <a href="mailto:support@sparkreels.ai" className="font-semibold text-[#A3660F] underline">support@sparkreels.ai</a>.
      </span>
    </div>
  );
}
