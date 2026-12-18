"use client";

import { hasAdminPerks } from "@/lib/utils/roles";
import { Loader2, ArrowRight } from "lucide-react";
import {
  AuthShell, Eyebrow, SideHeadline, GoogleIcon, OrDivider,
  goldButton, outlineButton, creamField,
} from "@/components/auth/auth-shell";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { consentReturnPath } from "@/lib/utils/safe-next";

/**
 * Messages for the `?error=` codes /auth/callback redirects here with.
 *
 * Without these the callback's failures were invisible: it redirects to
 * /login?error=..., this page rendered a clean login form, and the user saw an
 * unexplained bounce back to sign-in with nothing to act on. A rejected Google
 * client secret looks exactly like "nothing happened".
 */
const OAUTH_ERRORS: Record<string, { title: string; body: string }> = {
  missing_code: {
    title: "Couldn't sign you in",
    body: "Google sign-in didn't finish — it was cancelled, or the link expired before it came back. Please try again.",
  },
  auth_failed: {
    title: "Couldn't sign you in",
    body: "We couldn't complete Google sign-in. This is a problem on our end, not something you did. Please sign in with your email and password below, or email support@sparkreels.ai.",
  },
  // Arrives from /auth/reset-password, not from sign-in — so it needs its own
  // wording. It previously fell through to the generic "Sign-in failed", which
  // sent people back to a login form when what they needed was a fresh link.
  reset_failed: {
    title: "That reset link didn't work",
    body: "Password reset links can only be used once, and they expire after a short time. Request a new one below and use the most recent email.",
  },
  // Signing back in will bounce them here again, so the message has to say
  // what to do rather than invite another attempt.
  suspended: {
    title: "This account is suspended",
    body: "Your videos and settings are safe, but the account can't be used while it's suspended. Email support@sparkreels.ai and we'll sort it out.",
  },
};

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [oauthError, setOauthError] = useState<{ title: string; body: string } | null>(null);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});

  // Read straight from the URL rather than useSearchParams(), which would put
  // this page behind a Suspense boundary requirement at build time.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    if (!code) return;
    setOauthError(
      OAUTH_ERRORS[code] ?? {
        title: "Couldn't sign you in",
        body: "Sign-in failed. Please try again.",
      }
    );
    // Drop the param so a refresh doesn't resurrect a stale message.
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setUnconfirmed(false);

    if (!email) return setErrors((p) => ({ ...p, email: "Email is required" }));
    if (!password) return setErrors((p) => ({ ...p, password: "Password is required" }));

    setLoading(true);
    const supabase = createClient();

    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      if (error.message.toLowerCase().includes("email not confirmed")) {
        setUnconfirmed(true);
      } else {
        toast.error(error.message);
      }
      setLoading(false);
      return;
    }

    toast.success("Welcome back!");

    // On the way to connect an AI app (2026-11-22): back to the consent page.
    const back = consentReturnPath(new URLSearchParams(window.location.search).get("next"));
    if (back) {
      router.push(back);
      router.refresh();
      return;
    }

    // Route based on subscription and credits — same logic as auth callback
    const { data: { user } } = await supabase.auth.getUser();
    let destination = "/home";
    if (user) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("onboarding_done, subscription_tier, credits_remaining, long_credits_remaining, purchased_short_videos, purchased_long_videos, role")
        .eq("id", user.id)
        .single();

      if (profile?.onboarding_done) {
        if (!hasAdminPerks(profile.role)) {
          const tier = profile.subscription_tier ?? "free";
          const paidPlans = ["starter", "agent", "pro"];
          const hasCredits = (profile.credits_remaining ?? 0) > 0 || (profile.long_credits_remaining ?? 0) > 0 || (profile.purchased_short_videos ?? 0) > 0 || (profile.purchased_long_videos ?? 0) > 0;
          const hasPaidAccess = paidPlans.includes(tier) || hasCredits;
          if (!hasPaidAccess) destination = "/billing";
        }
      }
    }

    router.push(destination);
    router.refresh();
  }

  async function handleResendConfirmation() {
    if (!email) {
      setErrors((p) => ({ ...p, email: "Enter your email above first" }));
      return;
    }
    setResending(true);
    const supabase = createClient();
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Confirmation email sent — check your inbox.");
      setUnconfirmed(false);
    }
    setResending(false);
  }

  async function handleGoogleLogin() {
    const supabase = createClient();
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: (() => {
          const back = consentReturnPath(new URLSearchParams(window.location.search).get("next"));
          return `${window.location.origin}/auth/callback${back ? `?next=${encodeURIComponent(back)}` : ""}`;
        })(),
      },
    });
  }

  return (
    <AuthShell
      side={
        <div className="lg:max-w-[440px]">
          <Eyebrow>Speak. Spark. Share.</Eyebrow>
          <SideHeadline>Welcome <em>back.</em></SideHeadline>
        </div>
      }
    >
      <h1 className="font-display font-bold text-[34px] sm:text-4xl text-[#151517]">Log In</h1>
      <p className="text-base text-[#6a6355] mt-1.5 mb-6">
        New here?{" "}
        <Link href="/register" className="font-semibold text-[#A3660F] hover:underline">Sign up free</Link>
      </p>

      {/* Sign-in failure redirected here from /auth/callback */}
      {oauthError && (
        <div className="mb-5 p-3 bg-red-50 border border-red-200 rounded-xl" role="alert">
          <p className="text-sm font-semibold text-red-800 mb-1">{oauthError.title}</p>
          <p className="text-xs text-red-700">{oauthError.body}</p>
        </div>
      )}

      <button type="button" onClick={handleGoogleLogin} className={outlineButton}>
        <GoogleIcon /> Continue with Google
      </button>

      <OrDivider label="or with email" />

      <form onSubmit={handleLogin} className="flex flex-col gap-3.5">
        <Input
          label="Email"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setUnconfirmed(false); }}
          error={errors.email}
          autoComplete="email"
          className={creamField}
        />
        <Input
          label="Password"
          type="password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          autoComplete="current-password"
          className={creamField}
        />
        <div className="text-right -mt-1">
          <Link href="/forgot-password" className="text-sm font-semibold text-[#A3660F] hover:underline">
            Forgot password?
          </Link>
        </div>
        <button type="submit" disabled={loading} className={goldButton}>
          {loading && <Loader2 size={18} className="animate-spin" />}
          Log In
          {!loading && <ArrowRight size={18} />}
        </button>
      </form>

      {/* Email not confirmed banner */}
      {unconfirmed && (
        <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-xl">
          <p className="text-sm font-semibold text-amber-800 mb-1">Please confirm your email</p>
          <p className="text-xs text-amber-700 mb-3">
            We sent a confirmation link to <strong>{email}</strong>. Check your inbox (and spam folder).
          </p>
          <button
            type="button"
            disabled={resending}
            onClick={handleResendConfirmation}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 text-amber-700 hover:bg-amber-100 text-sm font-semibold py-2 disabled:opacity-60"
          >
            {resending && <Loader2 size={14} className="animate-spin" />}
            Resend confirmation email
          </button>
        </div>
      )}
    </AuthShell>
  );
}