"use client";

import { WorkspaceText } from "@/components/workspace-language";
import type { LoginForm as SessionLoginForm } from "@/app/login/login-form";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { resetExperienceCaches } from "@/lib/reset-experience-cache";
import { invalidateExperienceResources } from "@/lib/experience-resource-cache";
import { createPortal } from "react-dom";
import { useExperienceScope } from "@/components/experience-scope";
import { classifyExperienceResponse, experienceMutationTags } from "@/lib/experience-mutations";
import { nextExperienceTraceOperation, recordExperienceTrace } from "@/lib/experience-trace";

type SignInComponent = typeof SessionLoginForm;
type SignInLoad = { promise: Promise<SignInComponent>; failed: boolean };
let signInLoad: SignInLoad | null = null;

function loadSessionSignIn() {
  if (!signInLoad) {
    const load: SignInLoad = {
      promise: import("@/app/login/login-form").then((module) => module.LoginForm),
      failed: false,
    };
    load.promise = load.promise.catch((error) => {
      load.failed = true;
      throw error;
    });
    signInLoad = load;
  }
  return signInLoad;
}

function ExpiredSessionSignIn(props: Parameters<SignInComponent>[0]) {
  const [Form, setForm] = useState<SignInComponent | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<SignInLoad | null>(null);

  useLayoutEffect(() => {
    let active = true;
    const load = loadSessionSignIn();
    request.current = load;
    void load.promise.then((component) => {
      if (active) setForm(() => component);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [attempt]);

  if (Form) return <Form {...props} />;
  if (failed) return <div className="mt-4 grid gap-3">
    <p role="alert"><WorkspaceText text="Sign-in could not be opened. Please try again." /></p>
    <button className="min-h-11 rounded-xl bg-zinc-950 px-4 font-semibold text-white" type="button" onClick={() => {
      if (signInLoad === request.current && signInLoad?.failed) signInLoad = null;
      setFailed(false);
      setAttempt((value) => value + 1);
    }}><WorkspaceText text="Try again" /></button>
  </div>;
  return <p className="mt-4" role="status"><WorkspaceText text="Opening sign-in…" /></p>;
}

export function SessionExpiryPrompt({ authenticated }: { authenticated: boolean }) {
  const scopeId = useExperienceScope()?.context.scope;
  const [expired, setExpired] = useState(false);
  const hadSession = useRef(authenticated);
  const invalidated = useRef(false);
  const sessionGeneration = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (authenticated) hadSession.current = true;
  }, [authenticated]);

  useEffect(() => {
    const originalFetch = window.fetch;
    let disposed = false;
    let pending: Promise<void> | null = null;
    let pendingGeneration = -1;
    let pendingAdmin = false;

    function checkSession() {
      if (!hadSession.current || disposed || !navigator.onLine) return Promise.resolve();
      const generation = sessionGeneration.current;
      const admin = window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/");
      if (pending && pendingGeneration === generation && pendingAdmin === admin) {
        recordExperienceTrace("auth.join", { source: "web" });
        return pending;
      }
      const operation = nextExperienceTraceOperation();
      if (operation) recordExperienceTrace("auth.start", { source: "web", operation });
      const request = originalFetch(`/api/auth/session${admin ? "?scope=admin" : ""}`, { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) return;
          const result = await response.json();
          if (disposed || generation !== sessionGeneration.current || !hadSession.current || pending !== request) return;
          if (result.authenticated === false || result.adminExpired === true) {
            if (!invalidated.current) {
              invalidated.current = true;
              resetExperienceCaches({ reason: "expired", suspend: true, broadcast: true });
            }
            setExpired(true);
          } else if (result.authenticated === true && invalidated.current) {
            invalidated.current = false;
            setExpired(false);
          }
        })
        .catch(() => { /* A connection failure does not prove the session expired. */ })
        .finally(() => {
          if (operation) recordExperienceTrace("auth.end", { source: "web", operation });
          if (pending === request) pending = null;
        });
      pending = request;
      pendingAdmin = admin;
      pendingGeneration = generation;
      return request;
    }

    const monitoredFetch: typeof fetch = async (input, init) => {
      const generation = sessionGeneration.current;
      const response = await originalFetch(input, init);
      // An old account's response must not invalidate or reveal the new account.
      if (disposed || generation !== sessionGeneration.current) return response;
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (url.origin === window.location.origin && url.pathname === "/api/auth/logout" && response.ok) {
        sessionGeneration.current += 1;
        hadSession.current = false;
        invalidated.current = true;
        resetExperienceCaches({ reason: "logout", suspend: true, broadcast: true });
        setExpired(false);
      }
      if (response.ok && url.origin === window.location.origin) {
        const change = classifyExperienceResponse(url.pathname, method, headers, response.headers);
        if (change !== "none") {
          const detail = { scope: scopeId, tags: experienceMutationTags(url.pathname) };
          invalidateExperienceResources(detail);
          // This response belongs to the current mounted session. Nested admin
          // providers have a different grant digest and must also revalidate.
          // Resource invalidation above remains confined to the request scope.
          if (change !== "notification-read") window.dispatchEvent(new CustomEvent(change === "scope" ? "reylumi:experience-scope-changed" : "reylumi:experience-mutation", { detail: { tags: detail.tags } }));
        }
      }
      // Authentication requests must keep their own validation and MFA errors.
      if (url.origin === window.location.origin && !url.pathname.startsWith("/api/auth/") &&
          (response.status === 401 || headers.has("Next-Action") ||
           (response.redirected && new URL(response.url).pathname === "/login"))) {
        // This monitor presents expiry UI. The server still authorizes each
        // action. Let Next decode successful ordinary RSC responses while the
        // same live session check runs. Never defer a suspected denial, admin
        // timeout, workspace/account transition, login or recovery response.
        const validation = checkSession();
        const ordinaryAction = response.status === 200 && !response.redirected &&
          headers.has("Next-Action") && method === "POST" && scopeId && !invalidated.current &&
          response.headers.get("content-type")?.split(";")[0].trim() === "text/x-component" &&
          !response.headers.has("x-action-redirect") && !response.headers.has("x-reylumi-experience-change") &&
          url.pathname === window.location.pathname &&
          /^\/(?:bookings|staff\/(?:appointments|today|my-work|workday)|customers|reports|services|explore|notifications)(?:\/|$)/.test(url.pathname);
        if (!ordinaryAction) await validation;
      }
      return response;
    };
    window.fetch = monitoredFetch;
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkSession();
    };
    const interval = window.setInterval(onVisible, 60_000);
    let lastAdminActivity = 0;
    const onAdminActivity = (event: Event) => {
      if (!event.isTrusted || !hadSession.current || disposed || !navigator.onLine ||
          document.visibilityState !== "visible" ||
          !(window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/")) ||
          Date.now() - lastAdminActivity < 60_000) return;
      lastAdminActivity = Date.now();
      void originalFetch("/api/auth/admin-activity", { method: "POST", cache: "no-store" })
        .then(response => { if (response.status === 401) void checkSession(); })
        .catch(() => { /* Activity can be retried after connectivity returns. */ });
    };
    const activityEvents = ["pointerdown", "keydown", "touchstart", "scroll"];
    for (const name of activityEvents) document.addEventListener(name, onAdminActivity, { passive: true });
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    // A mount discarded in the same turn must not start a second auth read.
    void Promise.resolve().then(() => checkSession());
    return () => {
      disposed = true;
      if (window.fetch === monitoredFetch) window.fetch = originalFetch;
      window.clearInterval(interval);
      for (const name of activityEvents) document.removeEventListener(name, onAdminActivity);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [scopeId]);

  useEffect(() => {
    if (!expired) return;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [expired]);

  if (!expired) return null;
  const nextPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return createPortal(
    <dialog ref={dialog} aria-labelledby="session-expiry-title" aria-describedby="session-expiry-description"
      onCancel={(event) => event.preventDefault()}
      className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-3xl bg-white p-6 text-text-primary shadow-2xl backdrop:bg-zinc-950/50">
      <h2 id="session-expiry-title" className="text-xl font-bold"><WorkspaceText text="Session expired" /></h2>
      <p id="session-expiry-description" className="mt-2 text-sm text-text-secondary">
        <WorkspaceText text="Your session has expired. Please log in to continue." />
      </p>
      <ExpiredSessionSignIn key={scopeId ?? "public"} nextPath={nextPath} resumeMfa onAuthenticated={() => {
        sessionGeneration.current += 1;
        hadSession.current = true;
        invalidated.current = false;
        resetExperienceCaches({ reason: "identity", suspend: true, broadcast: true, preserveBookingHandoff: true });
        setExpired(false);
      }} />
    </dialog>, document.body,
  );
}
