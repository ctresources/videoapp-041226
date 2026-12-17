"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/providers/supabase-provider";

interface Hub {
  available: boolean;
  email: string | null;
  name: string | null;
  linked: boolean;
  linkedAt: string | null;
  waiting: boolean;
}

/**
 * Settings → eXp Hub (2026-12-17): connect the agent's Hub account, so
 * Sparklee can message them there when a video is ready and when their
 * week's ideas are drafted. Sparklee sends a link to their Hub inbox; tapping
 * it brings them back here with ?hub=<token>, which finishes the connection.
 * Hidden until the Hub key is set.
 */
export function ExpHubCard() {
  const { user } = useAuth();
  const [hub, setHub] = useState<Hub | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const confirming = useRef(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/exp-hub/link").catch(() => null);
    if (r?.ok) setHub((await r.json()) as Hub);
  }, []);

  // The link from the Hub inbox: finish connecting, then tidy the address.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("hub");
    if (!token || confirming.current) { void load(); return; }
    confirming.current = true;
    void (async () => {
      const r = await fetch("/api/exp-hub/confirm", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      }).catch(() => null);
      const out = (await r?.json().catch(() => ({}))) as { error?: string } | undefined;
      if (r?.ok) toast.success("Your eXp Hub account is connected.");
      else toast.error(out?.error || "Couldn't connect your eXp Hub account. Try again.");
      const url = new URL(window.location.href);
      url.searchParams.delete("hub");
      window.history.replaceState(null, "", url.pathname + url.search + "#exp-hub");
      await load();
      cardRef.current?.scrollIntoView({ block: "start" });
    })();
  }, [load]);

  useEffect(() => {
    if (hub && window.location.hash === "#exp-hub") cardRef.current?.scrollIntoView({ block: "start" });
  }, [hub]);

  useEffect(() => {
    if (!email && (hub?.email || user?.email)) setEmail(hub?.email || user?.email || "");
  }, [hub, user, email]);

  async function send() {
    setBusy(true);
    try {
      const r = await fetch("/api/exp-hub/link", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }),
      });
      const out = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) { toast.error(out.error || "Couldn't send the link. Try again."); return; }
      toast.success("Sparklee sent you a link in the eXp Hub. Tap it to finish.");
      await load();
    } finally { setBusy(false); }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect your eXp Hub account? Sparklee will stop messaging you there.")) return;
    const r = await fetch("/api/exp-hub/link", { method: "DELETE" });
    if (r.ok) { toast.success("Disconnected."); setEmail(""); await load(); }
    else toast.error("Couldn't do that. Try again.");
  }

  if (!hub?.available) return null;

  return (
    <Card id="exp-hub" className="scroll-mt-28">
      <div ref={cardRef} className="scroll-mt-28" />
      <h3 className="mb-1 text-[19px] font-semibold text-spark-ink">eXp Hub</h3>
      <p className="text-sm text-spark-ink-muted">
        Get Sparklee&apos;s messages in the eXp Hub: when a video is ready, and when your week&apos;s ideas are drafted.
      </p>

      {hub.linked ? (
        <div className="mt-4 flex flex-col gap-3 border-t border-spark-rule pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-base font-bold text-spark-ink">{hub.name || hub.email}</p>
            <p className="mt-0.5 text-[13px] text-spark-ink-faint">
              Connected{hub.linkedAt ? ` ${new Date(hub.linkedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""} · {hub.email}
            </p>
          </div>
          <button type="button" onClick={() => void disconnect()}
            className="self-start rounded-xl border border-red-200 bg-white px-3.5 py-2 text-sm font-semibold text-red-700 sm:self-center">
            Disconnect
          </button>
        </div>
      ) : (
        <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (email.trim()) void send(); }}>
          <label htmlFor="exp-hub-email" className="text-sm font-semibold text-spark-ink">The email you sign in to the eXp Hub with</label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input id="exp-hub-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="you@exprealty.com" autoComplete="email"
              className="min-w-0 flex-1 rounded-xl border border-spark-rule bg-white px-3.5 py-2.5 text-sm outline-none focus:border-spark-amber" />
            <button type="submit" disabled={busy || !email.trim()}
              className="rounded-xl bg-spark-amber px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
              {busy ? "Sending…" : hub.waiting ? "Send a new link" : "Connect"}
            </button>
          </div>
          <p className="mt-2 text-[13px] text-spark-ink-muted">
            {hub.waiting
              ? `Sparklee sent a link to ${hub.email} in the eXp Hub. Tap it there while you're signed in here to finish.`
              : "Sparklee sends a link to your Hub messages. Tap it to finish connecting."}
          </p>
        </form>
      )}
    </Card>
  );
}
