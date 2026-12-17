"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import toast from "react-hot-toast";

interface Status {
  configured: boolean;
  app?: string | null;
  authenticated?: boolean;
  webhook?: { active: boolean; failures: number; events: string[] } | null;
  secretStored?: boolean;
  linked: number;
  error?: string;
}

/**
 * Admin → Users: Sparklee in the eXp Hub (2026-12-17). Whether the Hub key
 * works, whether the Hub is sending messages to us, and the button that sets
 * that up (once, or again if it stops).
 */
export function ExpHubCard() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetch("/api/admin/exp-hub").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => setS(null));
  }, []);
  useEffect(load, [load]);

  async function setUp() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/exp-hub", { method: "POST" });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(out.error || "Couldn't set it up."); return; }
      toast.success("The Hub now sends Sparklee's messages here.");
      load();
    } finally { setBusy(false); }
  }

  const ready = !!s?.configured && !!s.authenticated && !!s.webhook?.active && !!s.secretStored;
  return (
    <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold text-slate-800">Sparklee in the eXp Hub</h3>
      <p className="mt-0.5 text-sm text-slate-500">
        Sparklee messages linked agents in the Hub when a video is ready and when their week&apos;s ideas are drafted,
        and answers anyone who messages it with a link into SparkReels.
      </p>
      {s === null ? (
        <Loader2 size={16} className="mt-3 animate-spin text-slate-400" />
      ) : (
        <ul className="mt-3 space-y-1 text-sm text-slate-700">
          <li>Key: {!s.configured ? "not set (add EXP_HUB_API_KEY in Vercel)" : s.error ? `error: ${s.error}` : s.authenticated ? `working${s.app ? ` (${s.app})` : ""}` : "not accepted"}</li>
          <li>Messages to Sparklee: {s.webhook ? (s.webhook.active ? (s.secretStored ? "arriving" : "set up, but the secret is lost: set up again") : `turned off by the Hub after ${s.webhook.failures} failures: set up again`) : "not set up"}</li>
          <li>Agents linked: {s.linked}</li>
        </ul>
      )}
      {s?.configured && !s.error && (
        <button type="button" onClick={() => void setUp()} disabled={busy}
          className="mt-3 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Setting up…" : ready ? "Set up again" : "Set up messages"}
        </button>
      )}
    </div>
  );
}
