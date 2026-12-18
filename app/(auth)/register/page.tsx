"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import toast from "react-hot-toast";
import { Gift } from "lucide-react";
import { TurnstileWidget, TURNSTILE_SITE_KEY } from "@/components/auth/turnstile-widget";
import { isValidMobile } from "@/lib/utils/format-phone";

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
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
  }

  const hasBetaCode = !!form.inviteCode.trim();

  return (
    <Card>
      <h1 className="text-2xl font-bold text-brand-text mb-1">Create your account</h1>
      <p className="text-sm text-slate-500 mb-6">Start creating viral real estate videos today</p>

      {betaFull && (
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

      {hasBetaCode && !betaFull && (
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 mb-4">
          <Gift size={16} className="text-emerald-600 shrink-0" />
          <p className="text-sm text-emerald-700 font-medium">
            Beta invite detected — you&apos;ll get <strong>1 free AI video + unlimited camera recordings</strong> on signup.
          </p>
        </div>
      )}

      <form onSubmit={handleRegister} className="flex flex-col gap-4">
        <Input
          label="Full Name"
          type="text"
          placeholder="Jane Smith"
          value={form.fullName}
          onChange={(e) => set("fullName", e.target.value)}
          error={errors.fullName}
          autoComplete="name"
        />
        <Input
          label="Email"
          type="email"
          placeholder="you@example.com"
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
          error={errors.email}
          autoComplete="email"
        />
        <Input
          label="Password"
          type="password"
          placeholder="Min. 8 characters"
          value={form.password}
          onChange={(e) => set("password", e.target.value)}
          error={errors.password}
          hint="At least 8 characters"
          autoComplete="new-password"
        />

        {/* Mobile — the agent's own number, not the one printed on their
            videos. That one is asked for in onboarding, where it says so. */}
        <div>
          <Input
            label="Mobile Number"
            type="tel"
            placeholder="(215) 555-0142"
            value={form.mobilePhone}
            onChange={(e) => set("mobilePhone", e.target.value)}
            error={errors.mobilePhone}
            autoComplete="tel"
            hint="Yours, for account help. Never shown on your videos. Outside the US, start with +."
          />
          <label className="mt-2 flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              id="sms-consent"
              checked={smsConsent}
              onChange={(e) => setSmsConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600"
            />
            <span className="text-xs leading-relaxed text-slate-500">
              Text me occasional tips and updates about SparkReels at this number. Message and data
              rates may apply, frequency varies, and you can reply STOP at any time. Not required to
              create an account.
            </span>
          </label>
        </div>

        {/* Invite code */}
        {!(showCode || betaFull || hasBetaCode) ? (
          <button type="button" onClick={() => setShowCode(true)} className="self-start text-xs font-semibold text-slate-500 hover:text-slate-700 hover:underline">
            Have an invite code?
          </button>
        ) : (
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">
            Beta Invite Code <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            type="text"
            value={form.inviteCode}
            onChange={(e) => set("inviteCode", e.target.value.toUpperCase())}
            placeholder="BETA-XXXXXX"
            className={`w-full text-sm px-3 py-2.5 border rounded-xl bg-white focus:outline-none focus:ring-2 uppercase tracking-widest font-mono ${
              hasBetaCode
                ? "border-emerald-300 focus:ring-emerald-400 bg-emerald-50"
                : "border-slate-200 focus:ring-blue-500"
            }`}
          />
        </div>
        )}

        <TurnstileWidget onToken={setCaptchaToken} resetKey={captchaReset} />

        <Button type="submit" loading={loading} size="lg" className={`w-full mt-1 ${hasBetaCode ? "bg-emerald-600 hover:bg-emerald-700" : ""}`}>
          {hasBetaCode ? "Activate Beta Access" : "Create Free Account"}
        </Button>
      </form>

      <div className="relative my-5">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-slate-200" />
        </div>
        <div className="relative flex justify-center text-xs text-slate-400 bg-white px-2">or</div>
      </div>

      <Button variant="outline" size="lg" className="w-full" onClick={handleGoogleRegister}>
        <svg className="w-4 h-4" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
        </svg>
        Continue with Google
      </Button>

      <p className="text-xs text-slate-400 text-center mt-4">
        By signing up, you agree to our{" "}
        <Link href="/terms" className="text-primary-500 hover:underline">Terms</Link>{" "}
        and{" "}
        <Link href="/privacy" className="text-primary-500 hover:underline">Privacy Policy</Link>
      </p>

      <p className="text-center text-sm text-slate-500 mt-4">
        Already have an account?{" "}
        <Link href="/login" className="text-primary-500 font-medium hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse bg-slate-100 rounded-2xl" />}>
      <RegisterForm />
    </Suspense>
  );
}
