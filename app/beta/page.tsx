"use client";

import { CheckCircle, Mail, ArrowRight, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import Link from "next/link";
import { ShinyLogo } from "@/components/marketing/shiny-logo";
import { Eyebrow, GoogleIcon, OrDivider, goldButton, outlineButton } from "@/components/auth/auth-shell";

/**
 * /beta, rebuilt 2026-12-17 from the approved mockup
 * (docs/mockups/signup-path.html): the sign-up buttons are on the first
 * screen, and the free list is four short lines.
 *
 * Still specific on purpose — a vague "1 free AI video" sets people up to be
 * disappointed by the 2-minute cap or to look for a digital twin they don't
 * have. "Spark Tools" stays "most" in spirit: Seller Update, the review video
 * email, Google Reviews replies and Record My Screen are paid-only
 * (lib/access.ts tool_workflows); the FAQ spells that out.
 */
const perks = [
  { mark: "1", text: "1 free AI video, up to 2 minutes" },
  { mark: "✦", text: "Your photo, speaking in your cloned voice" },
  { mark: "14", text: "14 days of camera recording + teleprompter" },
  { mark: "14", text: "14 days of blog posts and Spark Tools" },
];

function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, fullName: name, source: "beta_page" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Something went wrong");
      setDone(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="text-center py-2">
        <CheckCircle size={24} className="text-[#BA7517] mx-auto mb-2" />
        <p className="font-bold text-lg mb-1">You&apos;re on the list.</p>
        <p className="text-[15px] text-[#6a6355]">We&apos;ll email you the moment a spot opens.</p>
      </div>
    );
  }

  const field = "w-full bg-white border-[1.5px] border-[#e8d9b8] rounded-[14px] px-4 py-3.5 text-base focus:outline-none focus:ring-2 focus:ring-[#D4A24C]";
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" className={field} />
      <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your email" className={field} />
      <button type="submit" disabled={busy} className={goldButton}>
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />}
        {busy ? "Adding you…" : "Join the waitlist"}
      </button>
    </form>
  );
}

export default function BetaPage() {
  const [capacity, setCapacity] = useState<{ open: boolean; remaining?: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [bouncedFull, setBouncedFull] = useState(false);

  useEffect(() => {
    fetch("/api/auth/capacity")
      .then((r) => r.json())
      .then(setCapacity)
      .catch(() => setCapacity({ open: true }));

    // ?full=1 — bounced here by the OAuth callback because the beta filled up
    // between loading this page and finishing Google sign-in. Read from
    // location rather than useSearchParams, which would need this whole page
    // wrapped in a Suspense boundary.
    const qs = new URLSearchParams(window.location.search);
    if (qs.get("full") === "1") {
      setBouncedFull(true);
      toast.error("The last beta spot went while you were signing in.");
    }
    // Google signup refused by the spam screen — say why, since otherwise the
    // person is bounced back here with no explanation at all.
    const rejected = qs.get("rejected");
    if (rejected) toast.error(rejected, { duration: 8000 });
  }, []);

  async function handleGoogle() {
    // Not blocked when the beta is full. The cap decides who gets the free
    // video, not who may create an account: past 100 the callback keeps the
    // account and takes the free video back, so a paying customer still gets in.
    setLoading(true);
    const supabase = createClient();
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
  }

  const isFull = bouncedFull || (capacity ? !capacity.open : false);
  const remaining = capacity?.remaining;

  return (
    <div className="min-h-screen bg-[#151517] bg-[radial-gradient(900px_520px_at_80%_30%,rgba(212,162,76,.22),transparent_60%)] text-white">
      <nav className="max-w-[1240px] mx-auto flex items-center justify-between px-5 sm:px-10 lg:px-14 py-5">
        <Link href="/"><ShinyLogo className="w-[150px] sm:w-[200px]" onDark /></Link>
        <Link href="/login" className="text-[15px] text-white/75 hover:text-white">
          <span className="hidden sm:inline">Already have an account? </span>
          <span className="text-[#D4A24C] font-semibold">Log In</span>
        </Link>
      </nav>

      <main className="max-w-[1240px] mx-auto px-5 sm:px-10 lg:px-14 pt-4 lg:pt-10 pb-16 grid lg:grid-cols-[1.15fr_1fr] gap-x-14 gap-y-7 items-start">
        {/* Headline — first on every screen */}
        <div>
          <Eyebrow>{isFull ? "Beta · Full" : "Beta · First 100 agents"}</Eyebrow>
          <h1 className="text-white font-display font-bold text-[38px] sm:text-5xl lg:text-[58px] leading-[1.06]">
            {isFull ? (
              <>All 100 free spots <em className="text-[#D4A24C]">are taken.</em></>
            ) : (
              <>Make your first<br className="hidden sm:block" /> AI video <em className="text-[#D4A24C]">free.</em></>
            )}
          </h1>
          <p className="text-lg sm:text-xl text-white/70 mt-4 lg:mt-5 max-w-[520px]">
            {isFull
              ? "Join the waitlist, or start today on a plan."
              : "See your avatar and hear your voice before you decide anything."}
          </p>
        </div>

        {/* Sign-up card — right column on a laptop, straight after the headline on a phone */}
        <div className="lg:col-start-2 lg:row-start-1 lg:row-span-2 bg-white text-[#151517] rounded-[26px] p-6 sm:p-9 shadow-[0_30px_70px_-20px_rgba(0,0,0,.6)]">
          {isFull ? (
            <>
              <h2 className="font-display font-bold text-3xl mb-1.5">Join the waitlist</h2>
              <p className="text-base text-[#6a6355] mb-5">We&apos;ll email you when a free spot opens.</p>
              <WaitlistForm />
              <OrDivider />
              {/* The other door: start today and pay. Plans aren't capped. */}
              <Link href="/#pricing" className={outlineButton}>
                See plans <ArrowRight size={18} />
              </Link>
            </>
          ) : (
            <>
              {typeof remaining === "number" && remaining <= 25 && (
                <span className="inline-block bg-[#fbf3e4] text-[#A3660F] font-bold text-sm px-3.5 py-1.5 rounded-full mb-4">
                  {remaining} free {remaining === 1 ? "spot" : "spots"} left
                </span>
              )}
              <h2 className="font-display font-bold text-3xl sm:text-[34px] mb-1.5">Start free</h2>
              <p className="text-base text-[#6a6355] mb-6">No credit card. No invite code.</p>
              <button onClick={handleGoogle} disabled={loading || !capacity} className={outlineButton}>
                <GoogleIcon />
                {loading ? "Redirecting…" : "Continue with Google"}
              </button>
              {/* Not everyone has a Google account. */}
              <OrDivider />
              <Link href="/register" className={goldButton}>
                Sign up with email <ArrowRight size={18} />
              </Link>
            </>
          )}
          <p className="text-center text-sm text-[#8a8478] mt-5">
            Questions?{" "}
            <a href="mailto:support@sparkreels.ai" className="text-[#A3660F] font-semibold hover:underline">
              support@sparkreels.ai
            </a>
          </p>
        </div>

        {/* What's free — under the buttons on a phone */}
        {!isFull && (
          <div>
            <ul className="grid gap-3.5">
              {perks.map(({ mark, text }) => (
                <li key={text} className="flex items-center gap-3.5 text-base sm:text-[19px] text-white/90">
                  <span className="shrink-0 w-8 h-8 sm:w-[34px] sm:h-[34px] rounded-full bg-[#D4A24C]/15 text-[#D4A24C] grid place-items-center font-extrabold text-sm">
                    {mark}
                  </span>
                  {text}
                </li>
              ))}
            </ul>
            <p className="mt-6 text-[15px] text-white/55 max-w-[520px]">
              The 14 days start when you make your free video. No auto-charge.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
