"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Camera, Loader2, Pause, Play, Plus, Trash2, AlertTriangle } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

/**
 * Instagram auto DMs (comment-to-DM), 2026-12-03. One card on Settings →
 * Social Accounts: the agent's rules, each answering by DM anyone who
 * comments a keyword on any post (new ones too), replies to a story, mentions
 * them in a story, or DMs the keyword. Backed by /api/social/auto-dm.
 */

type Trigger = "comment" | "story_reply" | "story_mention" | "dm_keyword";

interface Rule {
  id: string;
  triggers: Trigger[];
  keywords: string[];
  message: string;
  button: { title: string; url: string } | null;
  status: string;
  sent: number;
}

const TRIGGERS: { id: Trigger; label: string }[] = [
  { id: "comment", label: "Comments" },
  { id: "story_reply", label: "Story replies" },
  { id: "story_mention", label: "Story mentions" },
  { id: "dm_keyword", label: "DMs" },
];
const MAX_RULES = 10;

export function AutoDmCard({ allowed, connected, needsReconnect }: {
  allowed: boolean;
  connected: boolean;
  needsReconnect: boolean;
}) {
  const ready = allowed && connected && !needsReconnect;
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Form
  const [triggers, setTriggers] = useState<Trigger[]>(["comment"]);
  const [keywords, setKeywords] = useState("");
  const [message, setMessage] = useState("");
  const [buttonTitle, setButtonTitle] = useState("");
  const [buttonUrl, setButtonUrl] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const res = await fetch("/api/social/auto-dm");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setRules([]); toast.error(data.error || "Couldn't load your auto DMs."); return; }
    setRules(data.rules ?? []);
  }

  useEffect(() => { if (ready) load(); }, [ready]); // eslint-disable-line

  function resetForm() {
    setTriggers(["comment"]); setKeywords(""); setMessage(""); setButtonTitle(""); setButtonUrl("");
    setAdding(false);
  }

  function toggle(t: Trigger) {
    setTriggers((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/social/auto-dm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          triggers,
          keywords: keywords.split(",").map((k) => k.trim()).filter(Boolean),
          message,
          buttonTitle,
          buttonUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That couldn't be saved.");
      toast.success("Auto DM is on.");
      resetForm();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That couldn't be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function change(id: string, action: "pause" | "resume" | "delete") {
    if (action === "delete" && !window.confirm("Delete this auto DM?")) return;
    setBusy(id);
    try {
      const res = await fetch("/api/social/auto-dm", {
        method: action === "delete" ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That didn't work.");
      toast.success(action === "delete" ? "Deleted." : action === "pause" ? "Paused." : "On again.");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  const needsKeyword = triggers.includes("dm_keyword");
  const maxLen = buttonUrl || buttonTitle ? 640 : 1000;

  return (
    <Card id="auto-dm" className="mb-5 scroll-mt-28">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 bg-pink-50 rounded-xl flex items-center justify-center shrink-0">
          <Camera size={20} className="text-pink-500" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-brand-text">Instagram auto DMs</h3>
          <p className="text-sm text-slate-500 mt-0.5">Comment a keyword, get a DM.</p>

          {!allowed ? (
            <div className="mt-3 flex items-center gap-3">
              <p className="text-sm text-slate-500">Comes with a paid plan.</p>
              <Link href="/billing"><Button size="sm">See plans</Button></Link>
            </div>
          ) : !connected || needsReconnect ? (
            <p className="mt-3 text-sm text-slate-500">
              {needsReconnect ? "Reconnect Instagram above to use this." : "Connect Instagram above to use this."}
            </p>
          ) : rules === null ? (
            <div className="mt-3 flex items-center gap-2 text-sm text-slate-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </div>
          ) : (
            <>
              {rules.length > 0 && (
                <div className="mt-4 space-y-2">
                  {rules.map((r) => {
                    const paused = r.status === "paused";
                    const broken = r.status !== "active" && !paused;
                    return (
                      <div key={r.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-brand-text">
                              {r.keywords.length ? r.keywords.map((k) => k.toUpperCase()).join(", ") : "Any comment"}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {TRIGGERS.filter((t) => r.triggers.includes(t.id)).map((t) => t.label).join(" · ")}
                              {" · "}Sent {r.sent}
                            </p>
                            <p className="text-sm text-slate-600 mt-1.5 line-clamp-2 whitespace-pre-line">{r.message}</p>
                            {r.button && (
                              <span className="mt-1.5 inline-block rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600">
                                {r.button.title}
                              </span>
                            )}
                            {broken && (
                              <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-amber-700">
                                <AlertTriangle size={11} /> Stopped. Reconnect Instagram, then delete and add it again.
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1.5">
                            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              paused ? "bg-slate-100 text-slate-600" : broken ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-700"
                            }`}>
                              {paused ? "Paused" : broken ? "Stopped" : "On"}
                            </span>
                            <div className="flex items-center gap-1">
                              {!broken && (
                                <button
                                  type="button"
                                  onClick={() => change(r.id, paused ? "resume" : "pause")}
                                  disabled={busy !== null}
                                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                                  aria-label={paused ? "Turn on" : "Pause"}
                                  title={paused ? "Turn on" : "Pause"}
                                >
                                  {busy === r.id ? <Loader2 size={14} className="animate-spin" /> : paused ? <Play size={14} /> : <Pause size={14} />}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => change(r.id, "delete")}
                                disabled={busy !== null}
                                className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500 disabled:opacity-50"
                                aria-label="Delete"
                                title="Delete"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {adding ? (
                <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1.5">Send when someone…</p>
                    <div className="flex flex-wrap gap-1.5">
                      {TRIGGERS.map((t) => {
                        const on = triggers.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => toggle(t.id)}
                            className={`rounded-full border px-3 py-1 text-sm ${
                              on ? "border-primary-500 bg-primary-500 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                            }`}
                          >
                            {t.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1.5">
                      Keyword{needsKeyword ? "" : " (optional)"}
                    </p>
                    <Input
                      value={keywords}
                      onChange={(e) => setKeywords(e.target.value)}
                      placeholder={needsKeyword ? "GUIDE" : "GUIDE (empty = every comment)"}
                    />
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1.5">Message</p>
                    <textarea
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      rows={4}
                      maxLength={maxLen}
                      placeholder="Thanks for asking! Here's my free buyer's guide."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-brand-text focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                    <p className="text-right text-xs text-slate-400">{message.length}/{maxLen}</p>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-600 mb-1.5">Button (optional)</p>
                    <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                      <Input value={buttonTitle} onChange={(e) => setButtonTitle(e.target.value)} maxLength={20} placeholder="Get the guide" />
                      <Input value={buttonUrl} onChange={(e) => setButtonUrl(e.target.value)} placeholder="https://" />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button size="sm" onClick={save} disabled={saving || !message.trim() || triggers.length === 0} className="gap-1.5">
                      {saving && <Loader2 size={13} className="animate-spin" />} Turn on
                    </Button>
                    <Button size="sm" variant="ghost" onClick={resetForm} disabled={saving}>Cancel</Button>
                  </div>
                </div>
              ) : rules.length < MAX_RULES ? (
                <Button size="sm" variant={rules.length ? "ghost" : "primary"} onClick={() => setAdding(true)} className="mt-4 gap-1.5">
                  <Plus size={14} /> Add an auto DM
                </Button>
              ) : (
                <p className="mt-3 text-xs text-slate-500">That&apos;s the most Instagram allows (10).</p>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}
