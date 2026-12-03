"use client";

/**
 * First run.
 *
 * This page was a stub that redirected to /create, which left onboarding_done
 * to be set by an unrelated save deep in Settings — the brand profile form.
 * Most people never opened it, so the flag stayed false forever and the
 * middleware's paid check, which sits behind it, never ran for anyone. Worse,
 * a render hard-fails without a HeyGen photo id, so a new user could pick a
 * topic, record a brief, choose a style, press Generate and only then be told
 * to go and upload a headshot.
 *
 * The headshot is still asked for first, but since 2026-10-23 (the owner's
 * ask) nothing here is a dead end: "Finish later" saves what is filled in and
 * goes to Spark Studio, which reminds them until setup is done, and a render
 * without any headshot says so plainly instead of failing.
 */

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TalkingAvatarUploader, VoiceCloneUploader } from "@/components/settings/brand-profile";
import { FieldMic } from "@/components/ui/field-mic";
import { toStateAbbr } from "@/lib/utils/us-states";
import { Check, ArrowRight, ArrowLeft, Camera, MapPin, Mic } from "lucide-react";
import toast from "react-hot-toast";
import { isValidMobile } from "@/lib/utils/format-phone";
import { WelcomeVideoPopup } from "@/components/help/welcome-tour";

type StepKey = "photo" | "market" | "voice";

const STEPS: { key: StepKey; label: string; icon: React.ElementType }[] = [
  { key: "photo", label: "Your photo", icon: Camera },
  { key: "market", label: "You and your market", icon: MapPin },
  { key: "voice", label: "Your voice", icon: Mic },
];

export default function OnboardingPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<StepKey>("photo");
  const [saving, setSaving] = useState(false);

  // Step 1
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  // Step 2
  const [fullName, setFullName] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [phone, setPhone] = useState("");
  /** The agent's own mobile, and whether they agreed to be texted on it. */
  const [mobilePhone, setMobilePhone] = useState("");
  const [mobileError, setMobileError] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  // Step 3
  const [voiceId, setVoiceId] = useState<string | null>(null);
  const [heygenVoiceId, setHeygenVoiceId] = useState<string | null>(null);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) { router.replace("/login"); return; }
      setUserId(user.id);
      const { data } = await supabase
        .from("profiles")
        .select("onboarding_done, full_name, location_city, location_state, phone, mobile_phone, sms_consent_at, avatar_url, heygen_photo_id, voice_clone_id, heygen_voice_id")
        .eq("id", user.id)
        .single();
      const p = data as Record<string, string | boolean | null> | null;

      // Already done — nothing here to do, and coming back should not feel
      // like being sent round the loop again.
      if (p?.onboarding_done) { router.replace("/create"); return; }

      setFullName((p?.full_name as string) ?? "");
      setCity((p?.location_city as string) ?? "");
      setState((p?.location_state as string) ?? "");
      setPhone((p?.phone as string) ?? "");
      setMobilePhone((p?.mobile_phone as string) ?? "");
      setSmsConsent(!!p?.sms_consent_at);
      setAvatarUrl((p?.avatar_url as string) ?? null);
      setPhotoId((p?.heygen_photo_id as string) ?? null);
      setVoiceId((p?.voice_clone_id as string) ?? null);
      setHeygenVoiceId((p?.heygen_voice_id as string) ?? null);
      // Someone part-way through starts where they left off.
      if (p?.heygen_photo_id || p?.avatar_url) setStep(p?.location_city ? "voice" : "market");
      setLoading(false);
    });
  }, [router]);

  /**
   * Saves what has been filled in and hands over to Create. `later` keeps
   * setup open: it is marked skipped rather than done.
   */
  const finish = useCallback(async (opts?: { silent?: boolean; later?: boolean }) => {
    if (!userId) return;
    // The mobile is required since 2026-11-22. Email signups give it on the
    // form; Google signups give it here, and none of the ways out skip it.
    if (!isValidMobile(mobilePhone)) {
      setMobileError(true);
      setStep("market");
      toast.error("Add your mobile number first.");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase
      .from("profiles")
      .update({
        full_name: fullName.trim() || null,
        location_city: city.trim() || null,
        location_state: state.trim() || null,
        phone: phone.trim() || null,
        mobile_phone: mobilePhone.trim() || null,
        // Dated when ticked, cleared when unticked, and never stamped without a
        // number to text. Withdrawing consent has to be as easy as giving it.
        sms_consent_at: smsConsent && mobilePhone.trim() ? new Date().toISOString() : null,
        sms_consent_source: smsConsent && mobilePhone.trim() ? "onboarding" : null,
        // The consent box was right here, so the one-time prompt isn't for them.
        sms_prompted_at: new Date().toISOString(),
        // The flag this whole page exists to set honestly.
        ...(opts?.later ? { onboarding_skipped_at: new Date().toISOString() } : { onboarding_done: true }),
      })
      .eq("id", userId);
    if (error) {
      toast.error("Could not save that — try again");
      setSaving(false);
      return;
    }
    if (opts?.later) toast("Saved. Finish setting up any time from Spark Studio.");
    else if (!opts?.silent) toast.success("You're set up. Let's make a video.");
    router.replace("/create");
  }, [userId, fullName, city, state, phone, mobilePhone, smsConsent, router]);

  async function saveMarketAndContinue() {
    if (!isValidMobile(mobilePhone)) {
      setMobileError(true);
      return;
    }
    setStep("voice");
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-lg px-5 py-16">
        <Skeleton className="mb-4 h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const stepIndex = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="min-h-screen bg-spark-paper">
      {/* The welcome video, on a new account's first sign-in (2026-12-03). */}
      <WelcomeVideoPopup on="setup" />
      <div className="mx-auto max-w-lg px-5 py-12 sm:py-16">
        <h1 className="font-display text-[34px] font-semibold leading-[1.05] tracking-[-0.02em] text-spark-ink sm:text-[42px]">
          Let&apos;s set up{" "}
          <span className="bg-gradient-to-r from-spark-amber via-[#52665D] to-spark-blue bg-clip-text text-transparent">
            your studio
          </span>
        </h1>
        <p className="mt-2 text-[14.5px] leading-[1.5] text-spark-ink-muted">
          Three quick things, then every video you make carries your face, your market and your voice.
        </p>
        {/* A way out from every step (2026-10-23, the owner's ask). */}
        <button
          type="button"
          onClick={() => void finish({ later: true })}
          disabled={saving}
          className="mt-3 text-[13px] font-semibold text-[#A3660F] underline-offset-2 hover:underline disabled:opacity-60"
        >
          Finish later →
        </button>

        {/* Where you are. Numbered because this genuinely is a sequence. */}
        <div className="mt-7 flex items-center gap-2">
          {STEPS.map((s, i) => {
            const done = i < stepIndex;
            const active = i === stepIndex;
            return (
              <div key={s.key} className="flex flex-1 items-center gap-2">
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                    done
                      ? "bg-spark-amber text-white"
                      : active
                        ? "border-[1.5px] border-spark-amber bg-white text-[#A3660F]"
                        : "border border-spark-rule bg-white text-spark-ink-faint"
                  }`}
                >
                  {done ? <Check size={13} /> : i + 1}
                </span>
                <span className={`hidden text-[12px] sm:block ${active ? "font-semibold text-spark-ink" : "text-spark-ink-faint"}`}>
                  {s.label}
                </span>
                {i < STEPS.length - 1 && <span className="h-px flex-1 bg-spark-rule" />}
              </div>
            );
          })}
        </div>

        <Card className="mt-6 p-5">
          {step === "photo" && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-[17px] font-semibold text-spark-ink">Upload a headshot</h2>
                <p className="mt-1 text-[13px] leading-[1.5] text-spark-ink-muted">
                  This becomes your on-screen presenter. A clear, front-facing photo works best —
                  the same one you&apos;d use on a listing.
                </p>
              </div>
              {userId && (
                <TalkingAvatarUploader
                  userId={userId}
                  currentPhotoId={photoId}
                  currentAvatarUrl={avatarUrl}
                  onUpdate={(id, url) => { setPhotoId(id); setAvatarUrl(url); }}
                />
              )}
              {/* No skip here, and the reason is said out loud rather than
                  left as a greyed-out button people argue with. */}
              <p className="text-[12px] leading-[1.45] text-spark-ink-faint">
                Your AI videos need this one. If the AI registration says pending, you can still
                continue; it&apos;s retried when you make your first video.
              </p>
              <Button
                onClick={() => setStep("market")}
                disabled={!photoId && !avatarUrl}
                className="gap-1.5 self-start"
              >
                Continue <ArrowRight size={14} />
              </Button>
            </div>
          )}

          {step === "market" && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-[17px] font-semibold text-spark-ink">Your name and market</h2>
                <p className="mt-1 text-[13px] leading-[1.5] text-spark-ink-muted">
                  These go on your closing card and your call to action. You can change the market
                  per video later.
                </p>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-spark-ink-muted">Your name</span>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jane Smith"
                  className="rounded-lg border border-spark-rule px-3 py-2 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber"
                />
              </label>

              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-spark-ink-muted">Your market</span>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="City"
                      className="w-full rounded-lg border border-spark-rule py-2 pl-3 pr-9 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2">
                      <FieldMic onTranscript={(t) => setCity(t.replace(/[.,]\s*$/, "").trim())} title="Say the city" />
                    </span>
                  </div>
                  <input
                    value={state}
                    onChange={(e) => setState(toStateAbbr(e.target.value))}
                    placeholder="ST"
                    maxLength={2}
                    className="w-16 shrink-0 rounded-lg border border-spark-rule px-3 py-2 text-[13.5px] uppercase text-spark-ink outline-none focus:border-spark-amber"
                  />
                </div>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-spark-ink-muted">
                  Phone <span className="font-normal text-spark-ink-faint">· shown on the closing card</span>
                </span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(215) 555-0142"
                  className="rounded-lg border border-spark-rule px-3 py-2 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber"
                />
              </label>

              {/* A second number, deliberately. The one above is published on
                  every video; this one is the agent's own. */}
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-spark-ink-muted">
                  Your mobile <span className="font-normal text-spark-ink-faint">· never shown on your videos</span>
                </span>
                <input
                  type="tel"
                  value={mobilePhone}
                  onChange={(e) => { setMobilePhone(e.target.value); setMobileError(false); }}
                  placeholder="(215) 555-0199"
                  autoComplete="tel"
                  className={`rounded-lg border px-3 py-2 text-[13.5px] text-spark-ink outline-none focus:border-spark-amber ${mobileError ? "border-red-400" : "border-spark-rule"}`}
                />
                {mobileError && (
                  <span className="text-[11.5px] text-red-600">Enter a valid mobile number. Outside the US, start with +.</span>
                )}
              </label>

              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  id="onboarding-sms-consent"
                  checked={smsConsent}
                  onChange={(e) => setSmsConsent(e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-spark-amber"
                />
                <span className="text-[11.5px] leading-relaxed text-spark-ink-faint">
                  Text me occasional tips and updates about SparkReels at this number. Message and
                  data rates may apply, frequency varies, and you can reply STOP at any time. Not
                  required to use SparkReels.
                </span>
              </label>

              {/* The numbered rail above says this is a sequence, and a
                  sequence you can only walk forwards is a trap: swapping the
                  headshot meant finishing setup and going to Settings. */}
              <div className="flex items-center gap-3">
                <Button onClick={saveMarketAndContinue} className="gap-1.5">
                  Continue <ArrowRight size={14} />
                </Button>
                <button
                  type="button"
                  onClick={saveMarketAndContinue}
                  className="text-[12.5px] font-medium text-spark-ink-muted underline underline-offset-2 hover:text-spark-ink"
                >
                  Do this later
                </button>
                <button
                  type="button"
                  onClick={() => setStep("photo")}
                  className="ml-auto flex items-center gap-1 py-1 text-[12.5px] font-medium text-spark-ink-faint hover:text-spark-ink"
                >
                  <ArrowLeft size={13} /> Headshot
                </button>
              </div>
            </div>
          )}

          {step === "voice" && (
            <div className="flex flex-col gap-4">
              <div>
                <h2 className="text-[17px] font-semibold text-spark-ink">Clone your voice</h2>
                <p className="mt-1 text-[13px] leading-[1.5] text-spark-ink-muted">
                  About thirty seconds of you talking, once. Every video from then on speaks in your
                  own voice — skip it and they use a stock voice instead.
                </p>
              </div>
              {userId && (
                <VoiceCloneUploader
                  userId={userId}
                  currentVoiceId={voiceId}
                  currentHeygenVoiceId={heygenVoiceId}
                  agentName={fullName}
                  onUpdate={(eleven, heygen) => { setVoiceId(eleven); setHeygenVoiceId(heygen); }}
                />
              )}
              <div className="flex items-center gap-3">
                <Button onClick={() => finish()} loading={saving} className="gap-1.5">
                  {voiceId ? "Done — start creating" : "Start creating"} <ArrowRight size={14} />
                </Button>
                {!voiceId && (
                  <button
                    type="button"
                    onClick={() => finish()}
                    className="text-[12.5px] font-medium text-spark-ink-muted underline underline-offset-2 hover:text-spark-ink"
                  >
                    Use a stock voice for now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStep("market")}
                  className="ml-auto flex items-center gap-1 py-1 text-[12.5px] font-medium text-spark-ink-faint hover:text-spark-ink"
                >
                  <ArrowLeft size={13} /> Market
                </button>
              </div>
            </div>
          )}
        </Card>

        <p className="mt-4 text-center text-[12px] text-spark-ink-faint">
          Everything here can be changed later in Settings.
        </p>
      </div>
    </div>
  );
}
