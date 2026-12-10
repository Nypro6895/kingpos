"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useExperienceScope } from "@/components/experience-scope";
import { WorkspaceText } from "@/components/workspace-language";
import type { RelayWorkspace } from "@/types/service-relay";
import { loadServiceRelay, respondServiceRelay } from "./actions";
import { subscribePosChanges } from "@/lib/pos-workspace-sync";
import styles from "./service-relay.module.css";

async function bounded<T>(task: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Please reconnect and try again.")), 15_000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

/** The same Staff identity, offer and response actions as My Work; no POS or
 * financial write is introduced by showing the existing invitation in a popup. */
type SummaryProps = {
  offerId: string; salonId: string; onResolved?: () => void; onPresented?: () => void;
};
export function NotificationRelaySummary(props: SummaryProps) {
  const experience = useExperienceScope();
  return <NotificationRelaySummarySession key={`${experience?.context.scope}:${experience?.context.viewerId}:${props.salonId}:${props.offerId}`} {...props} />;
}

function NotificationRelaySummarySession({ offerId, salonId, onResolved, onPresented }: SummaryProps) {
  const experience = useExperienceScope();
  const scope = experience?.context.scope, viewer = experience?.context.viewerId;
  const validate = experience?.validate;
  const admitted = Boolean(viewer && experience?.context.authenticated && experience.context.salonId === salonId
    && experience.context.workspaceId === `staff:${salonId}`);
  const identity = `${scope}:${viewer}:${salonId}:${offerId}`;
  const [snapshot, setSnapshot] = useState<{ identity: string; data: RelayWorkspace | null; loaded: boolean; error: string }>({ identity, data: null, loaded: false, error: "" });
  const data = snapshot.identity === identity ? snapshot.data : null;
  const loaded = snapshot.identity === identity && snapshot.loaded;
  const error = snapshot.identity === identity ? snapshot.error : "";
  const [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  const [now, setNow] = useState(0);
  const lifecycle = useRef({ active: false, epoch: 0 });
  const latest = useRef({ scope, viewer, admitted, identity });
  const callbacks = useRef({ onResolved, onPresented }), presented = useRef(false), running = useRef<number | null>(null), sequence = useRef(0);
  useLayoutEffect(() => { latest.current = { scope, viewer, admitted, identity }; callbacks.current = { onResolved, onPresented }; });
  useLayoutEffect(() => {
    const state = lifecycle.current;
    state.active = true;
    presented.current = false; running.current = null;
    const reset = () => { state.active = false; ++state.epoch; running.current = null; setSnapshot({ identity, data: null, loaded: false, error: "" }); };
    const names = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
    names.forEach(name => window.addEventListener(name, reset));
    return () => { state.active = false; ++state.epoch; names.forEach(name => window.removeEventListener(name, reset)); };
  }, [identity]);
  const owned = useCallback(() => lifecycle.current.active && latest.current.admitted && latest.current.identity === identity, [identity]);
  const current = useCallback((epoch: number) => lifecycle.current.active && lifecycle.current.epoch === epoch
    && latest.current.admitted && latest.current.identity === identity, [identity]);
  const refresh = useCallback(async () => {
    const epoch = ++lifecycle.current.epoch;
    try {
      if (!admitted || !validate) return false;
      const valid = await validate(true, true);
      if (!current(epoch)) return false;
      if (!valid) throw new Error("Current access could not be checked.");
      const result = await bounded(loadServiceRelay());
      if (!current(epoch)) return false;
      if (!result.data || result.error) throw new Error("This customer offer could not be loaded.");
      setSnapshot({ identity, data: result.data, error: "", loaded: true }); setNow(Date.now()); return true;
    } catch {
      if (current(epoch)) setSnapshot({ identity, data: null, loaded: false, error: "This customer offer could not be loaded. Please try again." });
      return false;
    }
  }, [admitted, validate, current, identity]);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void refresh(); });
    return () => { active = false; };
  }, [refresh, revision]);
  useEffect(() => {
    if (!loaded || !admitted) return;
    const present = () => { if (!presented.current && document.visibilityState === "visible" && owned()) { presented.current = true; callbacks.current.onPresented?.(); } };
    present(); document.addEventListener("visibilitychange", present);
    return () => document.removeEventListener("visibilitychange", present);
  }, [loaded, admitted, owned]);
  useEffect(() => {
    if (!admitted) return;
    const update = () => { if (owned() && !running.current && navigator.onLine && document.visibilityState === "visible") void refresh(); };
    const unsubscribe = subscribePosChanges(salonId, change => { if (["staff", "waiting", "tickets"].includes(change.resource)) update(); });
    const timer = setInterval(update, 15_000);
    return () => { clearInterval(timer); unsubscribe(); };
  }, [admitted, owned, salonId, refresh]);
  useEffect(() => {
    if (!loaded) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [loaded]);
  const ticket = admitted && data?.installed ? data.tickets.find(item => !item.scanMode && item.offers.some(offer => offer.id === offerId && offer.staffId === data.staffId)) : undefined;
  const offer = ticket?.offers.find(item => item.id === offerId && item.staffId === data?.staffId);
  const expires = offer ? Date.parse(offer.expiresAt) : NaN;
  const expired = offer?.status === "offered" && (!Number.isFinite(expires) || now >= expires);
  const line = ticket?.lines.find(item => item.offerId === offerId && item.staffId === data?.staffId);
  async function respond(accept: boolean) {
    const epoch = lifecycle.current.epoch;
    if (running.current || !current(epoch) || !offer || offer.status !== "offered" || expired || Date.now() >= expires) return;
    const token = ++sequence.current;
    running.current = token; setBusy(true); setSnapshot(value => value.identity === identity ? { ...value, error: "" } : value);
    try {
      if (!validate || !await validate(true, true) || !current(epoch)) {
        if (current(epoch)) setSnapshot({ identity, data: null, loaded: false, error: "This customer offer could not be loaded. Please try again." });
        return;
      }
      const result = await bounded(respondServiceRelay(offerId, accept));
      if (!current(epoch)) return;
      const refreshed = await refresh();
      if (result.error && owned()) setSnapshot(value => value.identity === identity ? { ...value, error: result.error! } : value);
      else if (refreshed && owned()) callbacks.current.onResolved?.();
    } catch {
      if (current(epoch)) setSnapshot({ identity, data: null, loaded: false, error: "The response could not be checked. Refresh before trying again." });
    } finally {
      if (running.current === token) {
        running.current = null;
        if (owned()) setBusy(false);
      }
    }
  }
  if (!admitted) return <p role="status"><WorkspaceText text="This customer offer is no longer available." /></p>;
  if (!loaded) return <div role={error ? "alert" : "status"}><WorkspaceText text={error || "Loading customer offer…"} />{error ? <button type="button" onClick={() => setRevision(value => value + 1)}><WorkspaceText text="Retry" /></button> : null}</div>;
  return <div className={styles.panel}>
    {!offer || !ticket ? <p role="status"><WorkspaceText text="This customer offer is no longer available." /></p> : <div className={styles.card}>
      <h3>{ticket.customerName}</h3><p>{offer.serviceName}</p>
      {line && Number.isFinite(line.amount) ? <p>{new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(line.amount)}</p> : null}
      <p className={styles.muted}>{offer.staffName}</p>
      {offer.status === "offered" && !expired ? <>
        <p className={styles.muted}>{Math.max(0, Math.ceil((expires - now) / 1000))} <WorkspaceText text="seconds left" /></p>
        <div className={styles.actions}><button className={styles.primary} type="button" disabled={busy} onClick={() => void respond(true)}><WorkspaceText text={busy ? "Saving…" : "Accept"} /></button><button type="button" disabled={busy} onClick={() => void respond(false)}><WorkspaceText text="Decline" /></button></div>
      </> : <p role="status"><WorkspaceText text={expired ? "This customer offer has expired." : offer.status === "working" ? "Customer accepted." : "This customer offer has already been handled."} /></p>}
    </div>}
    {error && <p className={styles.notice} role="alert"><WorkspaceText text={error} /></p>}
  </div>;
}
