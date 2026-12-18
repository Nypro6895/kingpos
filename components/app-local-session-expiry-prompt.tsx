"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getAppLocalHost } from "@/lib/app-local-host";
import { WorkspaceText } from "./workspace-language";
import { nextExperienceTraceOperation, recordExperienceTrace } from "@/lib/experience-trace";

// prepareHostedReturn issues a fresh marker after native context verification.
// It stays on the retained document, so the previous marker is not a return.
function hostedReturnMarker() {
  return (window as Window & { __reylumiHostedReturn?: string }).__reylumiHostedReturn;
}

// The language provider remounts its children when the guest scope arrives.
// Keep only the presentation attempt above that key, never session authority.
export function useAppLocalSignInPresentation(authenticated: boolean | null, signInReturnPath?: string | null) {
  const openingRef = useRef<{ previousReturn?: string } | null>(null);
  const autoOpenedPath = useRef<string | null>(null);
  const [opening, setOpening] = useState(false), [error, setError] = useState("");
  const clearOpening = useCallback(() => {
    openingRef.current = null;
    setOpening(false); setError("");
  }, []);
  if (authenticated === true && (opening || error)) { setOpening(false); setError(""); }
  const openSignIn = useCallback(() => {
    if (openingRef.current) return;
    const attempt = { previousReturn: hostedReturnMarker() };
    openingRef.current = attempt;
    setOpening(true); setError("");
    void getAppLocalHost().openOnline(`/login?${new URLSearchParams({ next: signInReturnPath ?? location.pathname + location.search })}`).catch(() => {
      if (openingRef.current !== attempt) return;
      openingRef.current = null; setOpening(false); setError("Sign-in could not be opened. Please try again.");
    });
  }, [signInReturnPath]);
  useEffect(() => {
    if (authenticated === true) { openingRef.current = null; return; }
    if (authenticated !== false || !opening) return;
    // openOnline acknowledges presentation, not completion. A guest context
    // may arrive before or after the retained WebView becomes visible again.
    const returned = () => {
      const marker = hostedReturnMarker(), attempt = openingRef.current;
      if (!attempt || !marker || marker === attempt.previousReturn || document.visibilityState !== "visible") return;
      openingRef.current = null;
      setOpening(false);
    };
    window.addEventListener("reylumi:app-local-return-visible", returned);
    document.addEventListener("visibilitychange", returned);
    returned();
    return () => {
      window.removeEventListener("reylumi:app-local-return-visible", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [authenticated, opening]);
  return { opening, error, openSignIn, clearOpening, autoOpenedPath };
}

/** The installed application signs in on the original HTTPS origin, where its
 * cookie, CAPTCHA and MFA controls already run. No auth form runs on its scheme. */
export function AppLocalSessionExpiryPrompt({ authenticated, scope, enabled = true, checkContext, onContinueAsGuest, signInReturnPath, presentation }: { presentation: ReturnType<typeof useAppLocalSignInPresentation>; authenticated: boolean | null; scope?: string; enabled?: boolean; checkContext?: () => Promise<void>; onContinueAsGuest?: () => void; signInReturnPath?: string | null }) {
  const { opening, error, openSignIn, clearOpening, autoOpenedPath: autoOpenedPathRef } = presentation;
  const dialog = useRef<HTMLDialogElement>(null);
  const sessionEpoch = useRef(0);
  const [session, setSession] = useState({ authenticated, scope, enabled, hadSession: enabled && authenticated === true, expired: false });
  if (session.authenticated !== authenticated || session.scope !== scope || session.enabled !== enabled) {
    setSession({ authenticated, scope, enabled, hadSession: enabled && (session.hadSession || authenticated === true), expired: !enabled || authenticated === true ? false : authenticated === false && session.hadSession ? true : session.expired });
  }
  const expired = enabled && (session.expired || Boolean(signInReturnPath && authenticated !== true));
  const continueAsGuest = () => {
    sessionEpoch.current++;
    clearOpening();
    // This dismisses presentation only. Entry still withdraws all private
    // authority and admits Explore through its ordinary public context read.
    setSession({ authenticated, scope, enabled, hadSession: false, expired: false });
    if (onContinueAsGuest) onContinueAsGuest();
    else window.dispatchEvent(new CustomEvent("reylumi:app-local-navigate", { detail: { path: "/explore" } }));
  };
  useEffect(() => {
    // One presentation per confirmed expiry, including a cold start with no
    // previous React session. Transport outages never set signInReturnPath.
    if (!signInReturnPath || authenticated === true) { autoOpenedPathRef.current = null; return; }
    if (!expired || autoOpenedPathRef.current === signInReturnPath) return;
    autoOpenedPathRef.current = signInReturnPath;
    openSignIn();
  }, [expired, signInReturnPath, authenticated, openSignIn, autoOpenedPathRef]);
  useEffect(() => {
    const logout = (event: Event) => {
      if ((event as CustomEvent<{ reason?: string }>).detail?.reason !== "logout") return;
      sessionEpoch.current++;
      clearOpening();
      setSession(previous => ({ ...previous, hadSession: false, expired: false }));
    };
    window.addEventListener("reylumi:app-local-reset", logout);
    return () => window.removeEventListener("reylumi:app-local-reset", logout);
  }, [clearOpening]);
  useEffect(() => {
    if (!enabled || authenticated !== true || !scope) return;
    let alive = true, pending = false;
    const controller = new AbortController();
    const check = async () => {
      if (!alive || pending || !navigator.onLine || document.visibilityState !== "visible") return;
      pending = true;
      const epoch = sessionEpoch.current;
      const operation = nextExperienceTraceOperation(), began = operation ? performance.now() : 0;
      recordExperienceTrace("auth.start", { source: "app-local", trigger: "interval", operation });
      try {
        // The installed entry owns the same pending check used by foreground,
        // navigation and workspace recovery. Its accepted result updates the
        // authenticated prop; do not issue a separate transport read here.
        if (checkContext) { await checkContext(); return; }
        const value = await getAppLocalHost().context(location.pathname + location.search, { signal: controller.signal, fresh: true });
        if (!alive || controller.signal.aborted || epoch !== sessionEpoch.current || value.offline) return;
        window.dispatchEvent(new CustomEvent("reylumi:app-local-context", { detail: value }));
        if (!value.context.authenticated) setSession(previous => ({ ...previous, expired: true }));
      } catch { /* Unavailable authentication is not a confirmed expiry. */ }
      finally { recordExperienceTrace("auth.end", { source: "app-local", trigger: "interval", operation, durationMs: operation ? performance.now() - began : 0 }); pending = false; }
    };
    // The entry already validates on mount/focus/foreground. Preserve the web
    // shell's minute check without issuing a second initial context request.
    recordExperienceTrace("timer.schedule", { source: "app-local", trigger: "interval", durationMs: 60_000 });
    const timer = setInterval(() => { recordExperienceTrace("timer.fire", { source: "app-local", trigger: "interval" }); void check(); }, 60_000);
    return () => { recordExperienceTrace("timer.cancel", { source: "app-local", trigger: "interval" }); alive = false; controller.abort(); clearInterval(timer); };
  }, [authenticated, scope, enabled, checkContext]);
  useEffect(() => {
    if (!expired) return;
    const element = dialog.current, previous = document.activeElement;
    element?.showModal();
    return () => { element?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, [expired]);
  if (!expired) return null;
  return createPortal(<dialog ref={dialog} onCancel={event => { event.preventDefault(); continueAsGuest(); }} aria-labelledby="app-local-session-expired-title" className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-3xl bg-white p-6 backdrop:bg-zinc-950/50">
    <h2 id="app-local-session-expired-title" className="text-xl font-bold"><WorkspaceText text="Session expired" /></h2>
    <p className="mt-3"><WorkspaceText text="Your session has expired. Please log in to continue." /></p>
    {error ? <p role="alert" className="mt-3"><WorkspaceText text={error} /></p> : null}
    <button type="button" disabled={opening} className="mt-5 min-h-11 rounded-full bg-brand-orange px-5 py-3 font-semibold text-white" onClick={openSignIn}><WorkspaceText text={opening ? "Opening sign-in…" : "Sign in"} /></button>
    <button type="button" className="mt-3 min-h-11 rounded-full border border-zinc-300 px-5 py-3 font-semibold" onClick={continueAsGuest}><WorkspaceText text="Continue as guest" /></button>
  </dialog>, document.body);
}
