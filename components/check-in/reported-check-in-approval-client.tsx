"use client";
import { useEffect, useRef, useState } from "react";
import { CHECK_IN_APPROVAL_UNAVAILABLE, readReportedCheckInApproval, type ReportedCheckInApproval } from "@/lib/reported-check-in-approval";
import { WorkspaceText, useWorkspaceLocale } from "@/components/workspace-language";
import styles from "./reported-check-in-approval.module.css";

export function ReportedCheckInApprovalClient({ attemptId, viewerId }: { attemptId: string; viewerId: string }) {
  return <ApprovalSession key={`${viewerId}:${attemptId}`} attemptId={attemptId} viewerId={viewerId} />;
}
function ApprovalSession({ attemptId, viewerId }: { attemptId: string; viewerId: string }) {
  const locale = useWorkspaceLocale();
  const [attempt, setAttempt] = useState<ReportedCheckInApproval>();
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [scopeChanged, setScopeChanged] = useState(false), [now, setNow] = useState(Date.now);
  const epoch = useRef(0), version = useRef(0), acting = useRef(false), reading = useRef(false), mounted = useRef(false), changed = useRef(false);
  const retry = useRef<{ accept: boolean; id: string } | null>(null);
  const controllers = useRef(new Set<AbortController>()), current = useRef(attempt);
  const apply = (value?: ReportedCheckInApproval) => { current.current = value; setAttempt(value); };
  const invalidate = () => { epoch.current++; version.current++; controllers.current.forEach(controller => controller.abort()); };

  async function send(accept?: boolean) {
    const controller = new AbortController(); controllers.current.add(controller);
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      if (accept !== undefined && retry.current?.accept !== accept) retry.current = { accept, id: crypto.randomUUID() };
      const response = await fetch(`/api/notifications/check-in/${attemptId}`, { method: accept === undefined ? "GET" : "POST", cache: "no-store", signal: controller.signal,
        ...(accept === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accept, requestId: retry.current!.id }) }) });
      const data = await response.json();
      const value = readReportedCheckInApproval(data, attemptId);
      if (!response.ok || !value) {
        if ([401, 403].includes(response.status)) throw Error(CHECK_IN_APPROVAL_UNAVAILABLE);
        throw Error(accept === undefined ? "The request could not be refreshed. Reconnect and try again." : "Your response could not be confirmed. Refresh this request or retry.");
      }
      return value;
    } catch (cause) {
      if (cause instanceof Error && [CHECK_IN_APPROVAL_UNAVAILABLE, "The request could not be refreshed. Reconnect and try again.", "Your response could not be confirmed. Refresh this request or retry."].includes(cause.message)) throw cause;
      throw Error(accept === undefined ? "The request could not be refreshed. Reconnect and try again." : "Your response could not be confirmed. Refresh this request or retry.");
    } finally { clearTimeout(timeout); controllers.current.delete(controller); }
  }
  async function load(background = false) {
    if (changed.current || acting.current || reading.current) return;
    reading.current = true;
    const bound = epoch.current, requestVersion = ++version.current;
    if (!background) { setLoading(true); setError(""); }
    try { const value = await send(); if (mounted.current && bound === epoch.current && requestVersion === version.current) { apply(value); setError(""); } }
    catch (cause) { if (mounted.current && bound === epoch.current && requestVersion === version.current && (!background || cause instanceof Error && cause.message === CHECK_IN_APPROVAL_UNAVAILABLE)) { apply(undefined); setError(cause instanceof Error ? cause.message : CHECK_IN_APPROVAL_UNAVAILABLE); } }
    finally { reading.current = false; if (mounted.current && bound === epoch.current && requestVersion === version.current) setLoading(false); }
  }
  useEffect(() => {
    mounted.current = true; queueMicrotask(() => { if (mounted.current) void load(); });
    const reset = (event: Event) => {
      const context = (event as CustomEvent)?.detail?.context;
      if (event.type === "reylumi:app-local-context" && (!context || context.authenticated === true && context.viewerId === viewerId)) return;
      invalidate(); changed.current = true;
      apply(undefined); setError(""); setScopeChanged(true); setLoading(false); setBusy(false);
    };
    const refresh = () => { if (!document.hidden) void load(true); };
    const timer = setInterval(() => { setNow(Date.now()); if (!document.hidden && ["pending", "approved"].includes(current.current?.status ?? "")) void load(true); }, 3000);
    for (const name of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:app-local-context"]) window.addEventListener(name, reset);
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { mounted.current = false; invalidate(); clearInterval(timer);
      for (const name of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:app-local-context"]) window.removeEventListener(name, reset);
      window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
    // Each mounted account/attempt owns its own request epoch and retry identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, viewerId]);
  async function respond(accept: boolean) {
    if (acting.current || changed.current || !attempt || attempt.status !== "pending" || Date.parse(attempt.expiresAt) <= Date.now()) return;
    acting.current = true; version.current++; const bound = epoch.current; setBusy(true); setError("");
    try { const value = await send(accept); if (mounted.current && bound === epoch.current) { apply(value); retry.current = null; } }
    catch (cause) { if (mounted.current && bound === epoch.current) { if (cause instanceof Error && cause.message === CHECK_IN_APPROVAL_UNAVAILABLE) apply(undefined); setError(cause instanceof Error ? cause.message : "Your response could not be confirmed. Please retry."); } }
    finally { acting.current = false; if (mounted.current && bound === epoch.current) setBusy(false); }
  }
  const status = attempt && ["pending", "approved"].includes(attempt.status) && Date.parse(attempt.expiresAt) <= now ? "expired" : attempt?.status;
  const stateText = status === "approved" ? "Your approval is recorded. Return to the salon screen to finish check-in."
    : status === "completed" ? "Your check-in is complete."
    : status === "declined" ? "You marked this request as not yours. The salon screen cannot use this approval."
    : status === "expired" ? "This request expired. Ask the salon to start again."
    : status === "cancelled" ? "This request is no longer active. Ask the salon to start again." : "";
  return <main className={styles.root}><h1><WorkspaceText text="Confirm salon check-in" /></h1><section className={styles.card} aria-busy={loading || busy}>
    {scopeChanged ? <p role="status"><WorkspaceText text="Your account changed. Reopen notifications to review this request." /></p>
      : loading && !attempt ? <p role="status"><WorkspaceText text="Loading check-in request…" /></p>
      : <>{attempt && <><h2>{attempt.salonName}</h2><p className={styles.time}><WorkspaceText text="Requested at" /> {new Date(attempt.requestedAt).toLocaleString(locale, { timeZoneName: "short" })}</p>
        {status === "pending" ? <><p><WorkspaceText text="Is this you checking in at this salon?" /></p><p className={styles.hint}><WorkspaceText text="Confirm only if you started this check-in on the salon screen." /></p><div className={styles.actions}><button className={styles.primary} disabled={busy} onClick={() => void respond(true)}><WorkspaceText text={busy ? "Saving response…" : "Yes, it’s me"} /></button><button className={styles.secondary} disabled={busy} onClick={() => void respond(false)}><WorkspaceText text="Not me" /></button></div></> : <p role="status"><WorkspaceText text={stateText} /></p>}
      </>}{error && <div role="alert"><p className={styles.error}><WorkspaceText text={error} /></p><button className={styles.secondary} disabled={busy} onClick={() => void load()}><WorkspaceText text="Refresh request" /></button></div>}</>}
  </section><a className={`${styles.secondary} ${styles.back}`} href="/notifications"><WorkspaceText text="Back to notifications" /></a></main>;
}
