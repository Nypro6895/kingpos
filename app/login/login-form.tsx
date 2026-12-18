"use client";

import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { readAuthResponse, type AuthResponse } from "@/lib/auth-response";
import { clearImplicitAuthFragment } from "@/lib/auth-fragment";
import { splitGiftAuthReturn, restoreGiftAuthFragment } from "@/lib/auth-return-fragment";
import { resumePendingMfa } from "@/lib/mfa-resume-client";
import { PortableTouchKeyboard } from "@/app/pos/portable/touch-keyboard";
import { DeviceInputSettingsButton } from "@/app/pos/portable/device-input-settings";
import { AUTH_OFFLINE_MESSAGE, SUPABASE_AUTH_CONNECTION_ERROR_MESSAGE } from "@/lib/supabase/auth-errors";
import { fetchWithDeadline } from "@/lib/bounded-get";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";

const inputClassName =
  "mt-2 min-h-[52px] w-full rounded-2xl border bg-white px-4 text-base font-semibold text-text-primary outline-none transition placeholder:text-text-muted focus:border-brand-orange focus:ring-4 focus:ring-brand-orange/10 motion-reduce:transition-none";
const inputDefaultClassName = "border-border-subtle";
const inputErrorClassName = "border-red-300 focus:border-red-500 focus:ring-red-500/10";

function fieldClassName(hasError: boolean) {
  return [
    inputClassName,
    hasError ? inputErrorClassName : inputDefaultClassName,
  ].join(" ");
}

function PasswordVisibilityIcon({ isVisible }: { isVisible: boolean }) {
  if (isVisible) {
    return (
      <svg
        aria-hidden="true"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        viewBox="0 0 24 24"
      >
        <path d="M3 3l18 18" />
        <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
        <path d="M9.9 4.4A10.7 10.7 0 0 1 12 4c5 0 9 5 10 8a13.4 13.4 0 0 1-2.1 3.5" />
        <path d="M6.6 6.6A13.1 13.1 0 0 0 2 12c1 3 5 8 10 8a10.8 10.8 0 0 0 4.1-.8" />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function maskPhone(value: string | null | undefined) {
  const digits = (value ?? "").replace(/\D/g, "");

  if (digits.length < 4) {
    return "your profile phone";
  }

  return `*** *** ${digits.slice(-4)}`;
}

export function LoginForm({
  nextPath = "/explore",
  showRecoveryHelpInitially = false,
  onAuthenticated,
  resumeMfa = false,
}: {
  nextPath?: string;
  showRecoveryHelpInitially?: boolean;
  onAuthenticated?: () => void;
  resumeMfa?: boolean;
}) {
  const __vt = useWorkspaceTranslation();

  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [showRecoveryHelp, setShowRecoveryHelp] = useState(
    showRecoveryHelpInitially,
  );
  const [submissionPhase, setSubmissionPhase] = useState<"login" | "verify" | "method" | "opening" | null>(resumeMfa ? "verify" : null);
  const isSubmitting = submissionPhase !== null;
  const [mfaChallenge, setMfaChallenge] = useState<AuthResponse["mfa"] | null>(
    null,
  );
  const [showPassword, setShowPassword] = useState(false);
  const submitting = useRef(false);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const giftFragment = useRef(splitGiftAuthReturn(nextPath).fragment);
  const serverNextPath = splitGiftAuthReturn(nextPath).serverPath;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
      submitting.current = false;
      setSubmissionPhase(null);
    };
  }, []);

  useEffect(() => {
    if (!giftFragment.current && serverNextPath.split("?")[0] === "/gift-cards" && /^#card=[a-f0-9]{64}$/.test(window.location.hash)) giftFragment.current = window.location.hash;
    if (window.location.pathname === "/login") {
      clearImplicitAuthFragment(window.location, window.history);
    }
  }, [serverNextPath]);

  useEffect(() => {
    if (!resumeMfa) return;
    let active = true;
    submitting.current = true;
    void resumePendingMfa().then(({ ok, status, result }) => {
      if (!active || !mounted.current) return;
      if (ok && result.mfa) setMfaChallenge(result.mfa);
      else if (status !== 401) setError(result.error ?? "Unable to continue two-factor verification.");
    }).catch(() => {
      if (active && mounted.current) setError(SUPABASE_AUTH_CONNECTION_ERROR_MESSAGE);
    }).finally(() => {
      if (active && mounted.current) { submitting.current = false; setSubmissionPhase(null); }
    });
    return () => { active = false; };
  }, [resumeMfa]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !mounted.current) return;
    if (!navigator.onLine) {
      setError(AUTH_OFFLINE_MESSAGE);
      return;
    }
    setError(null);
    const controller = new AbortController();
    request.current = controller;
    submitting.current = true;
    setSubmissionPhase("login");
    setMfaChallenge(null);
    let navigating = false;

    try {
      const formData = new FormData(event.currentTarget);
      formData.set("next", serverNextPath);
      const response = await fetchWithDeadline("/api/auth/login", {
        headers: {
          Accept: "application/json",
        },
        method: "POST",
        body: formData,
        signal: controller.signal,
      }, { timeoutMs: 30_000, totalTimeoutMs: 30_000, maxAttempts: 1 });
      const result = await readAuthResponse(response, "Unable to log in.");
      if (controller.signal.aborted || !mounted.current || request.current !== controller) return;

      if (!response.ok || result.error) {
        setError(result.error ?? "Unable to log in.");
        setShowRecoveryHelp(true);
        return;
      }

      if (result.mfa) {
        setShowRecoveryHelp(false);
        setMfaChallenge(result.mfa);
        return;
      }

      if (onAuthenticated) {
        onAuthenticated();
        router.refresh();
        return;
      }
      navigating = true;
      setSubmissionPhase("opening");
      router.push(restoreGiftAuthFragment(result.redirectTo ?? "/explore", giftFragment.current));
      router.refresh();
    } catch {
      navigating = false;
      if (!controller.signal.aborted && mounted.current && request.current === controller) {
        setError(navigator.onLine ? SUPABASE_AUTH_CONNECTION_ERROR_MESSAGE : AUTH_OFFLINE_MESSAGE);
        setShowRecoveryHelp(true);
      }
    } finally {
      if (!controller.signal.aborted && mounted.current && request.current === controller && !navigating) {
        request.current = null;
        submitting.current = false;
        setSubmissionPhase(null);
      }
    }
  }

  async function chooseMfaMethod(factorId: string) {
    if (submitting.current || !mounted.current) return;
    if (!navigator.onLine) { setError(AUTH_OFFLINE_MESSAGE); return; }
    const controller = new AbortController();
    request.current = controller;
    submitting.current = true;
    setSubmissionPhase("method");
    setError(null);
    try {
      const { ok, result } = await resumePendingMfa(factorId);
      if (controller.signal.aborted || !mounted.current || request.current !== controller) return;
      if (ok && result.mfa) setMfaChallenge(result.mfa);
      else setError(result.error ?? "This verification method could not be started. Use recovery help if you cannot access your enrolled methods.");
    } catch {
      if (!controller.signal.aborted && mounted.current && request.current === controller) setError(SUPABASE_AUTH_CONNECTION_ERROR_MESSAGE);
    } finally {
      if (!controller.signal.aborted && mounted.current && request.current === controller) {
        request.current = null; submitting.current = false; setSubmissionPhase(null);
      }
    }
  }

  async function handleMfaSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !mounted.current) return;
    if (!navigator.onLine) {
      setError(AUTH_OFFLINE_MESSAGE);
      return;
    }

    if (!mfaChallenge) {
      setError("Two-factor verification expired. Log in again.");
      return;
    }

    setError(null);
    const controller = new AbortController();
    request.current = controller;
    submitting.current = true;
    setSubmissionPhase("verify");
    let navigating = false;

    try {
      const formData = new FormData(event.currentTarget);
      formData.set("factor_id", mfaChallenge.factorId);
      formData.set("challenge_id", mfaChallenge.challengeId);
      formData.set("next", serverNextPath);

      const response = await fetchWithDeadline("/api/auth/mfa/verify", {
        headers: {
          Accept: "application/json",
        },
        method: "POST",
        body: formData,
        signal: controller.signal,
      }, { timeoutMs: 30_000, totalTimeoutMs: 30_000, maxAttempts: 1 });
      const result = await readAuthResponse(
        response,
        "Unable to verify two-factor code.",
      );
      if (controller.signal.aborted || !mounted.current || request.current !== controller) return;

      if (!response.ok || result.error) {
        setError(result.error ?? "Unable to verify two-factor code.");
        setShowRecoveryHelp(true);
        return;
      }

      if (onAuthenticated) {
        onAuthenticated();
        router.refresh();
        return;
      }
      navigating = true;
      setSubmissionPhase("opening");
      router.push(restoreGiftAuthFragment(result.redirectTo ?? "/explore", giftFragment.current));
      router.refresh();
    } catch {
      navigating = false;
      if (!controller.signal.aborted && mounted.current && request.current === controller) {
        setError(navigator.onLine ? SUPABASE_AUTH_CONNECTION_ERROR_MESSAGE : AUTH_OFFLINE_MESSAGE);
        setShowRecoveryHelp(true);
      }
    } finally {
      if (!controller.signal.aborted && mounted.current && request.current === controller && !navigating) {
        request.current = null;
        submitting.current = false;
        setSubmissionPhase(null);
      }
    }
  }

  return (
    <div data-login-touch-shell>
      <PortableTouchKeyboard desktopOnly scopeSelector="[data-login-touch-shell]" />
      <div className="flex justify-end"><DeviceInputSettingsButton desktopOnly /></div>
      {serverNextPath.split("?")[0] === "/gift-cards" ? <p className="mt-4 text-sm text-text-secondary"><WorkspaceText text="After using a sign-in link or account recovery, reopen your original Gift Card link." /></p> : null}
      {error ? (
        <p
          className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
          id="login-form-error"
          role="alert"
        >
          <WorkspaceText text={error} />
        </p>
      ) : null}

      {mfaChallenge ? (
        <form
          key="mfa"
          aria-describedby={error ? "login-form-error" : undefined}
          aria-busy={isSubmitting}
          className="relative z-10 mt-6 space-y-5"
          onSubmit={handleMfaSubmit}
        >
          <div>
            <p className="text-xs font-extrabold uppercase text-brand-orange">
              <WorkspaceText text="Two-factor verification" />
            </p>
            <h3 className="mt-2 text-xl font-semibold tracking-normal text-text-primary">
              <WorkspaceText text="Enter your security code" />
            </h3>
            <p className="mt-2 text-sm leading-6 text-text-secondary">
              <WorkspaceText text={mfaChallenge.factorType === "phone"
                ? `We sent an SMS code to ${maskPhone(mfaChallenge.phone)}.`
                : "Use the 6-digit code from your authenticator app."} />
            </p>
          </div>

          {mfaChallenge.methods && mfaChallenge.methods.length > 1 ? (
            <fieldset disabled={isSubmitting} className="grid gap-2">
              <legend className="mb-2 text-sm font-semibold text-text-primary"><WorkspaceText text="Use another enrolled method" /></legend>
              {mfaChallenge.methods.filter(method => method.factorId !== mfaChallenge.factorId).map(method => (
                <button key={method.factorId} type="button" onClick={() => void chooseMfaMethod(method.factorId)} className="min-h-11 rounded-2xl border border-border-subtle px-4 py-3 text-left text-sm font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:opacity-70">
                  <WorkspaceText text={method.factorType === "totp" ? "Use authenticator app" : `Use SMS to ${maskPhone(method.phone)}`} />
                </button>
              ))}
            </fieldset>
          ) : null}
          <Link className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-orange underline" href={`/account-recovery?issue=lost-mfa&next=${encodeURIComponent(serverNextPath)}`}><WorkspaceText text="Cannot access these methods? Get recovery help" /></Link>

          <div>
            <label className="block text-sm font-extrabold text-text-primary" htmlFor="mfa_code">
              <WorkspaceText text="Security code" />
            </label>
            <input
              key={mfaChallenge.challengeId}
              aria-invalid={Boolean(error)}
              autoComplete="one-time-code"
              className={fieldClassName(Boolean(error))}
              id="mfa_code"
              inputMode="numeric"
              maxLength={8}
              name="code"
              required
              type="text"
            />
          </div>

          <button
            aria-busy={isSubmitting}
            className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-orange px-5 text-sm font-extrabold text-white shadow-[0_14px_32px_rgba(242,111,61,0.24)] transition hover:bg-brand-orange-hover active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:cursor-wait disabled:opacity-70 motion-reduce:transform-none motion-reduce:transition-none"
            disabled={isSubmitting}
            type="submit"
          >
            <span
              aria-hidden={!isSubmitting}
              className={[
                "h-4 w-4 rounded-full border-2 border-white/40 border-t-white",
                isSubmitting ? "animate-spin motion-reduce:animate-none" : "hidden",
              ].join(" ")}
            />
            <WorkspaceText text={submissionPhase === "opening" ? "Opening your account..." : submissionPhase === "method" ? "Switching method..." : isSubmitting ? "Verifying..." : "Verify and log in"} />
          </button>

          <button
            className="inline-flex min-h-11 w-full items-center justify-center text-sm font-extrabold text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange motion-reduce:transition-none"
            onClick={() => {
              setError(null);
              setMfaChallenge(null);
              setShowRecoveryHelp(false);
            }}
            disabled={isSubmitting}
            type="button"
          >
            <WorkspaceText text="Use a different account" />
          </button>
        </form>
      ) : (
        <form
        key="login"
        action="/api/auth/login"
        aria-describedby={error ? "login-form-error" : undefined}
        aria-busy={isSubmitting}
        className="relative z-10 mt-6 space-y-5"
        method="post"
        onSubmit={handleSubmit}
      >
        <input name="next" type="hidden" value={serverNextPath} />
        <div>
          <label className="block text-sm font-extrabold text-text-primary" htmlFor="email">
            <WorkspaceText text="Email" />
          </label>
          <input
            aria-invalid={Boolean(error)}
            className={fieldClassName(Boolean(error))}
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <label className="block text-sm font-extrabold text-text-primary" htmlFor="password">
              <WorkspaceText text="Password" />
            </label>
            <Link
              className="inline-flex min-h-11 items-center text-sm font-extrabold text-brand-orange underline-offset-4 transition hover:text-brand-orange-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange motion-reduce:transition-none"
              href={serverNextPath === "/tax" ? "/tax/forgot-password" : `/forgot-password?next=${encodeURIComponent(serverNextPath)}`}
            >
              <WorkspaceText text="Forgot password?" />
            </Link>
          </div>
          <div className="relative">
            <input
              aria-invalid={Boolean(error)}
              className={[fieldClassName(Boolean(error)), "pr-14"].join(" ")}
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
            />
            <button
              aria-label={__vt(showPassword ? "Hide password" : "Show password")}
              className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 mt-1 place-items-center rounded-full text-text-secondary transition hover:bg-surface-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange motion-reduce:transition-none"
              onClick={() => setShowPassword((value) => !value)}
              type="button"
            >
              <PasswordVisibilityIcon isVisible={showPassword} />
            </button>
          </div>
        </div>

        <label className="flex min-h-11 items-center gap-3 text-sm font-bold text-text-secondary">
          <input
            className="size-4 shrink-0 accent-brand-orange focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange"
            name="remember_me"
            type="checkbox"
          />
          <span><WorkspaceText text="Remember me" /></span>
        </label>

        <button
          aria-busy={isSubmitting}
          className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-orange px-5 text-sm font-extrabold text-white shadow-[0_14px_32px_rgba(242,111,61,0.24)] transition hover:bg-brand-orange-hover active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange disabled:cursor-wait disabled:opacity-70 motion-reduce:transform-none motion-reduce:transition-none"
          disabled={isSubmitting}
          type="submit"
        >
          <span
            aria-hidden={!isSubmitting}
            className={[
              "h-4 w-4 rounded-full border-2 border-white/40 border-t-white",
              isSubmitting ? "animate-spin motion-reduce:animate-none" : "hidden",
            ].join(" ")}
          />
          <WorkspaceText text={submissionPhase === "opening" ? "Opening your account..." : isSubmitting ? "Logging in..." : "Log in"} />
        </button>
        </form>
      )}

      {showRecoveryHelp ? (
        <Link
          className="mt-5 inline-flex min-h-11 w-full items-center justify-center text-sm font-extrabold text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-orange motion-reduce:transition-none"
          href={`/account-recovery?next=${encodeURIComponent(serverNextPath)}`}
        >
          <WorkspaceText text="Lost access or recovery code?" />
        </Link>
      ) : null}
    </div>
  );
}
