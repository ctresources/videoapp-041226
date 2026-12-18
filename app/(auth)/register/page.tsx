"use client";

import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import toast from "react-hot-toast";
import { Gift, Loader2, ArrowRight } from "lucide-react";
import { TurnstileWidget, TURNSTILE_SITE_KEY } from "@/components/auth/turnstile-widget";
import { isValidMobile } from "@/lib/utils/format-phone";
import { pricingTiers } from "@/components/marketing/pricing-section";
import {
  AuthShell, Eyebrow, SideHeadline, GoogleIcon, OrDivider,
  goldButton, outlineButton, creamField,
} from "@/components/auth/auth-shell";

/**
 * The plan picked on a pricing card, if any (?plan=starter|agent, set by
 * /api/stripe/checkout for a signed-out visitor). Read from the same
 * pricingTiers the cards use, so the name, price and lines always match.
 */
function tierFor(plan: string | null) {
  if (!plan) return null;
  return pricingTiers.find((t) => t.href.endsWith(`plan=${plan}`)) ?? null;
}

/** Where a new account goes to pay for the plan it picked. */
const checkoutPath = (plan: string) => `/api/stripe/checkout?plan=${encodeURIComponent(plan)}`;

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [form, setForm] = useState({ fullName: "", email: "", password: "", inviteCode: "", mobilePhone: "" });
  // Unticked on purpose, and it stays unticked unless the person ticks it: a
  // pre-ticked box is not consent under US texting rules.
  const [smsConsent, setSmsConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The bot check's token (one use each), and a counter that asks for a new one.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);

  // The beta cap. This page previously ignored ?error=full entirely, so a
  // rejected signup landed on a blank form with no explanation — and then
  // succeeded anyway, because email registration wasn't capped.
  const [betaFull, setBetaFull] = useState(false);
  // The invite-code box is folded away (2026-12-17): /beta says no code is
  // needed. It opens on a tap, when a link carries a code, or when beta is full.
  const [showCode, setShowCode] = useState(false);

  // Came from a plan's button: show the plan, then go straight to payment
  // (2026-12-17). Before, the plan was dropped and they landed on Create.
  const plan = searchParams.get("plan");
  const tier = tierFor(plan);

  useEffect(() => {
    const code = searchParams.get("code");
    if (code) setForm((p) => ({ ...p, inviteCode: code.toUpperCase() }));
    if (searchParams.get("error") === "full") setBetaFull(true);

    fetch("/api/auth/capacity")
      .then((r) => r.json())
      .then((c) => { if (c && c.open === false) setBetaFull(true); })
      .catch(() => {});
  }, [searchParams]);

  function set(field: string, value: string) {
    setForm((p) => ({ ...p, [field]: value }));
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    if (!form.fullName.trim()) newErrors.fullName = "Full name is required";
    if (!form.email.trim()) newErrors.email = "Email is required";
    if (form.password.length < 8) newErrors.password = "Password must be at least 8 characters";
    if (!isValidMobile(form.mobilePhone)) newErrors.mobilePhone = "Enter a valid mobile number";
    setErrors(newErrors);
    if (Object.keys(newErrors).length) return;
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      toast.error("One moment, checking you're not a robot. Try again in a second.");
      return;
    }

    setLoading(true);

    // Affiliate attribution: forward the sr_ref cookie set by a ?ref= visit.
    const refCode = document.cookie.match(/(?:^|;\s*)sr_ref=([^;]+)/)?.[1];

    // Create user server-side (auto-confirmed, no email verification needed)
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: form.email,
        password: form.password,
        fullName: form.fullName,
        refCode,
        mobilePhone: form.mobilePhone,
        // Only meaningful with a number to text.
        smsConsent: smsConsent && !!form.mobilePhone.trim(),
        captchaToken,
      }),
    });
    const body = await res.json();

    if (!res.ok) {
      toast.error(body.error || "Registration failed");
      setLoading(false);
      // The token was spent on this try.
      setCaptchaReset((n) => n + 1);
      return;
    }

    // Sign in immediately — user is already confirmed
    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: form.email,
      password: form.password,
    });

    if (signInError) {
      toast.error(signInError.message);
      setLoading(false);
      return;
    }

    // Picked a plan: straight to secure payment for it. A full page load,
    // since the checkout route answers with a redirect to the payment page.
    if (tier && plan) {
      toast.success("Account created. Next: payment.");
      window.location.assign(checkoutPath(plan));
      return;
    }

    // Apply invite code if provided
    if (form.inviteCode.trim()) {
      const codeRes = await fetch("/api/auth/apply-invite-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: form.inviteCode.trim() }),
      });
      if (codeRes.ok) {
        toast.success("Beta access activated! You have 1 free AI video + unlimited camera recordings.");
      } else {
        const { error: codeError } = await codeRes.json();
        toast.error(codeError || "Invite code could not be applied — continuing as free account.");
      }
    } else if (body.paidOnly) {
      // Said once, plainly, rather than letting them hunt for a free video the
      // beta cap already gave away.
      toast.success("Account created. The free beta is full, so pick a plan to start making videos.");
    } else {
      toast.success("Account created! Let's get you started.");
    }

    // No free video to spend means nothing to do on Create — the plans are the
    // next step, not a dead end with an empty allowance.
    router.push(body.paidOnly && !form.inviteCode.trim() ? "/billing" : "/create");
    router.refresh();
  }

  async function handleGoogleRegister() {
    const supabase = createClient();
    // With a plan, the callback sends a new account on to pay for it.
    const next = tier && plan ? `?next=${encodeURIComponent(checkoutPath(plan))}` : "";
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback${next}` },
    });
  }

  const hasBetaCode = !!form.inviteCode.trim();

  // "Start Showing Up" → Start *showing up.*
  const [firstWord, ...restWords] = (tier?.positioning ?? "").split(" ");

  const side = tier ? (
    <div className="lg:max-w-[440px]">
      <Eyebrow>Step 1 of 2 · Your account</Eyebrow>
      <SideHeadline>
        {firstWord} <em>{restWords.join(" ").toLowerCase()}.</em>
      </SideHeadline>
      <div className="mt-8 lg:mt-10 rounded-[22px] border-[1.5px] border-[#D4A24C]/55 bg-[#D4A24C]/[.08] px-6 py-5">
        <p className="text-[13px] font-extrabold tracking-[.14em] uppercase text-[#D4A24C]">Your plan</p>
        <p className="font-display text-3xl mt-1.5">
          {tier.name}{" "}
          <span className="font-body text-[17px] font-medium text-white/65">{tier.price}{tier.period}</span>
        </p>
        <ul className="mt-3 grid gap-2 text-base text-white/85">
          {[tier.main.title, ...tier.highlights.slice(0, 2)].map((line) => (
            <li key={line} className="flex gap-2.5">
              <span className="text-[#D4A24C] font-extrabold">✓</span>
              {line}
            </li>
          ))}
        </ul>
        <Link href="/pricing" className="inline-block mt-3.5 text-sm font-semibold text-[#D4A24C] hover:underline">
          Change plan
        </Link>
      </div>
      <p className="mt-5 text-base text-white/70">Billed monthly. Cancel anytime.</p>
    </div>
  ) : (
    <div className="lg:max-w-[440px]">
      <Eyebrow>Speak. Spark. Share.</Eyebrow>
      <SideHeadline>
        Your first AI video<br className="hidden sm:block" /> is <em>on us.</em>
      </SideHeadline>
      <p className="mt-4 text-lg sm:text-[19px] text-white/70">No credit card. No invite code.</p>
    </div>
  );

  return (
    <AuthShell side={side}>
      <h1 className="font-display font-bold text-[34px] sm:text-4xl text-[#151517]">Create your account</h1>
      <p className="text-base text-[#6a6355] mt-1.5 mb-6">
        {tier ? (
          "Then you'll pay securely on the next step."
        ) : (
          <>
            Already have one?{" "}
            <Link href="/login" className="font-semibold text-[#A3660F] hover:underline">Log In</Link>
          </>
        )}
      </p>

      {betaFull && !tier && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
          <Gift size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800">
            <strong>The free beta is full.</strong> All 100 spots are taken, so this account
            won&apos;t include the free AI video — you can still sign up and{" "}
            <Link href="/#pricing" className="font-semibold underline">pick a plan</Link>, or{" "}
            <Link href="/beta" className="font-semibold underline">join the waitlist</Link> for a
            free spot.
          </p>
        </div>
      )}

      {hasBetaCode && !betaFull && !tier && (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 mb-4">
          <Gift size={16} className="text-emerald-600 shrink-0" />
          <p className="text-sm text-emerald-700 font-medium">
            Beta invite detected — you&apos;ll get <strong>1 free AI video + unlimited camera recordings</strong> on signup.
          </p>
        </div>
      )}

      <button type="button" onClick={handleGoogleRegister} className={outlineButton}>
        <GoogleIcon /> Continue with Google
      </button>

      <OrDivider label="or with email" />

      <form onSubmit={handleRegister} className="flex flex-col gap-3.5">
        <div className="grid sm:grid-cols-2 gap-3.5">
          <Input
            label="Full name"
            type="text"
            placeholder="Jane Smith"
            value={form.fullName}
            onChange={(e) => set("fullName", e.target.value)}
            error={errors.fullName}
            autoComplete="name"
            className={creamField}
          />
          {/* Mobile — the agent's own number, not the one printed on their
              videos. That one is asked for in onboarding, where it says so. */}
          <Input
            label="Mobile number"
            type="tel"
            placeholder="(215) 555-0142"
            value={form.mobilePhone}
            onChange={(e) => set("mobilePhone", e.target.value)}
            error={errors.mobilePhone}
            autoComplete="tel"
            hint="Never shown on your videos."
            className={creamField}
          />
        </div>
        <Input
          label="Email"
          type="email"
          placeholder="you@example.com"
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
          error={errors.email}
          autoComplete="email"
          className={creamField}
        />
        <Input
          label="Password"
          type="password"
          placeholder="At least 8 characters"
          value={form.password}
          onChange={(e) => set("password", e.target.value)}
          error={errors.password}
          autoComplete="new-password"
          className={creamField}
        />

        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            id="sms-consent"
            checked={smsConsent}
            onChange={(e) => setSmsConsent(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#BA7517]"
          />
          <span className="text-xs leading-relaxed text-[#7a7466]">
            Text me occasional tips and updates about SparkReels at this number. Message and data
            rates may apply, frequency varies, and you can reply STOP at any time. Not required to
            create an account.
          </span>
        </label>

        {/* Invite code — not offered on the paid path, where it does nothing. */}
        {!tier && (!(showCode || betaFull || hasBetaCode) ? (
          <button type="button" onClick={() => setShowCode(true)} className="self-start text-sm font-semibold text-[#7a7466] hover:text-[#151517] hover:underline">
            Have an invite code?
          </button>
        ) : (
          <div>
            <label className="text-sm font-medium text-slate-700 block mb-1.5">
              Beta invite code <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              type="text"
              value={form.inviteCode}
              onChange={(e) => set("inviteCode", e.target.value.toUpperCase())}
              placeholder="BETA-XXXXXX"
              className={`w-full text-base px-4 py-3.5 border-[1.5px] rounded-[14px] focus:outline-none focus:ring-2 uppercase tracking-widest font-mono ${
                hasBetaCode
                  ? "border-emerald-300 focus:ring-emerald-400 bg-emerald-50"
                  : "border-[#e8d9b8] bg-white focus:ring-[#D4A24C]"
              }`}
            />
          </div>
        ))}

        <TurnstileWidget onToken={setCaptchaToken} resetKey={captchaReset} />

        <button type="submit" disabled={loading} className={`${goldButton} mt-1`}>
          {loading && <Loader2 size={18} className="animate-spin" />}
          {tier ? "Continue to Payment" : hasBetaCode ? "Activate Beta Access" : "Create Free Account"}
          {!loading && <ArrowRight size={18} />}
        </button>
      </form>

      <p className="text-xs text-[#8a8478] text-center mt-5">
        By signing up, you agree to our{" "}
        <Link href="/terms" className="text-[#A3660F] hover:underline">Terms</Link>{" "}
        and{" "}
        <Link href="/privacy" className="text-[#A3660F] hover:underline">Privacy Policy</Link>
      </p>

      {tier && (
        <p className="text-center text-sm text-[#6a6355] mt-3">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-[#A3660F] hover:underline">Log In</Link>
        </p>
      )}
    </AuthShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#fbf3e4]" />}>
      <RegisterForm />
    </Suspense>
  );
}
