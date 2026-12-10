"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { SecurityChallenge, type SecurityChallengeHandle } from "@/components/security-challenge";
import { readAuthResponse } from "@/lib/auth-response";
import { AUTH_OFFLINE_MESSAGE } from "@/lib/supabase/auth-errors";
import { postBookingAccountPath, postBookingClaimPath } from "@/lib/post-booking-account";
import { getAppLocalHost } from "@/lib/app-local-host";
import styles from "./post-booking-account.module.css";

const subscribeNative = () => () => {};
const nativeSnapshot = () => getAppLocalHost().isNative;
const hostedSnapshot = () => false;
type SavedContact = { name: string | null; email: string | null; phone: string | null };

export function PostBookingAccount({ token, contact, salonPhone, skipHref, compact = false }: { token: string; contact?: SavedContact; salonPhone?: string | null; skipHref?: string; compact?: boolean }) {
  const router = useRouter();
  const [skipped, setSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [challengeRequired, setChallengeRequired] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [accountExists, setAccountExists] = useState(false);
  const native = useSyncExternalStore(subscribeNative, nativeSnapshot, hostedSnapshot);
  const form = useRef<HTMLFormElement>(null);
  const security = useRef<SecurityChallengeHandle>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);
  const returnPath = postBookingClaimPath(token);
  const loginHref = `/login?next=${encodeURIComponent(returnPath ?? "/beauty")}`;
  function skip() { form.current?.reset(); if (skipHref) { router.replace(skipHref); router.refresh(); } else setSkipped(true); }
  async function handoff(path: string) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try { await getAppLocalHost().openOnline(path); }
    catch { setError("The secure page could not be opened. Reconnect and try again."); }
    finally { if (mounted.current) { locked.current = false; setBusy(false); } }
  }

  useLayoutEffect(() => {
    mounted.current = true;
    const mountedForm = form.current;
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
      locked.current = false;
      setBusy(false);
      // Activity may retain this form after hiding it. Never retain a blocked
      // request or credentials across that navigation boundary.
      mountedForm?.reset();
      setShowPassword(false);
    };
  }, []);

  async function createAccount() {
    if (locked.current || !mounted.current || !returnPath || !form.current?.reportValidity()) return;
    if (!navigator.onLine) { setError(AUTH_OFFLINE_MESSAGE); return; }
    locked.current = true;
    setBusy(true);
    setError("");
    // Password lives only in this mounted form. Booking drafts never receive it.
    const body = new FormData(form.current);
    body.set("booking_token", token);
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    let navigating = false;
    try {
      const response = await fetch("/api/auth/signup", { method: "POST", headers: { Accept: "application/json" }, body, signal: controller.signal });
      const result = await readAuthResponse(response, "Your account could not be created. Please try again.");
      if (!mounted.current || request.current !== controller) return;
      if (!response.ok || result.error) {
        if (result.challengeRequired || result.code === "security_check_required") { setChallengeRequired(true); return; }
        if (result.accountExists) { form.current?.reset(); setAccountExists(true); }
        setError(result.error ?? "Your account could not be created. Please try again.");
        return;
      }
      if (form.current) form.current.reset();
      navigating = true;
      router.replace(result.redirectTo ?? returnPath);
      router.refresh();
    } catch {
      if (!mounted.current || request.current !== controller) return;
      // A lost response may follow a completed signup. Sign-in safely resumes
      // the same booking; do not automatically repeat account creation.
      form.current?.reset();
      setUncertain(true);
      setError("Your account may have been created. Sign in to finish saving this appointment.");
    } finally {
      clearTimeout(timeout);
      if (mounted.current && request.current === controller && !navigating) {
        request.current = null;
        locked.current = false;
        setBusy(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (challengeRequired) await security.current?.verify();
    else await createAccount();
  }

  if (skipped || !returnPath) return null;
  return <section className={`${styles.root} ${compact ? styles.compact : ""}`} aria-label="Save appointment to an account" data-testid="post-booking-account">
    <div><h2>{compact ? "Save to your account (optional)" : "Keep this appointment in your account"}</h2><p>{native ? "Continue securely using the details saved with this appointment." : compact ? "Use your saved details. Just choose a password." : "Your name, email and phone are already filled in. Just choose a password."}</p></div>
    {contact ? <div className={styles.contact} aria-label="Saved appointment contact"><strong>{contact.name}</strong><span>{contact.email}</span><span>{contact.phone}</span>{salonPhone ? <a className={styles.secondary} href={`tel:${salonPhone.replace(/[^\d+]/g, "")}`}>Contact salon to correct these details</a> : null}</div> : null}
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {native ? <div className={styles.actions}><button className={styles.primary} type="button" disabled={busy} onClick={() => void handoff(postBookingAccountPath(token)!)}>{busy ? "Opening secure page…" : "Create account"}</button><button className={styles.secondary} type="button" disabled={busy} onClick={skip}>Skip</button></div> : uncertain || accountExists ? <a className={styles.primary} href={loginHref}>{accountExists ? "Sign in to save appointment" : "Sign in to finish"}</a> : <form ref={form} className={styles.form} onSubmit={submit} aria-busy={busy}>
      <label className={styles.label}>Password<span className={styles.passwordField}><input className={styles.input} name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" required disabled={busy} /><button className={styles.visibility} type="button" disabled={busy} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{showPassword ? <path d="m3 3 18 18" /> : null}</svg></button></span></label>
      {challengeRequired ? <SecurityChallenge ref={security} disabled={busy} submitLabel="Verify and create account" onVerified={async () => { setChallengeRequired(false); await createAccount(); }} /> : <div className={styles.actions}><button className={styles.primary} type="submit" disabled={busy}>{busy ? "Saving your account…" : "Create account"}</button><button className={styles.secondary} type="button" disabled={busy} onClick={skip}>Skip</button></div>}
    </form>}
    <div className={styles.actions}>{native ? <button className={styles.secondary} type="button" disabled={busy} onClick={() => void handoff(loginHref)}>Already have an account? Sign in</button> : <a className={styles.secondary} href={loginHref} aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }}>Already have an account? Sign in</a>}{!native && (uncertain || accountExists || challengeRequired) ? <button className={styles.secondary} type="button" disabled={busy} onClick={skip}>Skip</button> : null}</div>
    {!native ? <p>By creating an account, you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p> : null}
  </section>;
}
