"use client";
import { useTransientOverlay, useNativeDialogNavigation, useOverlayPortalHost } from "@/components/overlay-dismissal";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { dismissCompactFilters } from "@/components/compact-filters";
import { useExperienceScope } from "@/components/experience-scope";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { loadHistoryEvidenceAction, setHistoryLinkAction } from "./history-link-actions";
import { historyTicketTotals, type HistoryEvidence } from "@/lib/booking-history";
import styles from "@/app/bookings/appointment-row-menu.module.css";

export function HistoryLinkControl({ bookingId, evidence: initial, timezone = "America/Chicago", owner = false, onChanged, menu = false }: {
  bookingId: string; evidence?: HistoryEvidence; timezone?: string; owner?: boolean; onChanged?:()=>void; menu?: boolean;
}) {
  const scope = useExperienceScope()?.context.scope, key = `${scope}:${bookingId}:${owner}`;
  const host = useOverlayPortalHost(), translate = useWorkspaceTranslation(), title = useId();
  const [snapshot, setSnapshot] = useState<{ key: string; evidence?: HistoryEvidence }>({ key, evidence: initial });
  const [feedback, setFeedback] = useState<{ key: string; message: string } | null>(null);
  const [work, setWork] = useState<{ key: string; kind: "read" | "write" } | null>(null);
  const [transitionPending, startTransition] = useTransition();
  const evidence = snapshot.key === key ? snapshot.evidence : initial;
  const error = feedback?.key === key ? feedback.message : "";
  const pending = transitionPending && work?.key === key;
  const loading = pending && work?.kind === "read", saving = pending && work?.kind === "write";
  const dialog = useRef<HTMLDialogElement>(null), opener = useRef<HTMLElement | null>(null);
  const requestEpoch = useRef(0), running = useRef(false), active = useRef(false), latest = useRef(key);
  useLayoutEffect(() => { latest.current = key; });
  useLayoutEffect(() => {
    active.current = true;
    // This ref is a request generation counter, not a captured DOM node.
    const generation = requestEpoch;
    return () => { active.current = false; generation.current++; running.current = false; opener.current = null; };
  }, [key]);
  const hide = useCallback((restoreFocus = false) => {
    dialog.current?.close();
    if (restoreFocus && opener.current?.isConnected && opener.current.getClientRects().length) opener.current.focus({ preventScroll: true });
    opener.current = null;
  }, []);
  const invalidate = useCallback(() => {
    requestEpoch.current++; running.current = false; hide(); setFeedback(null); setWork(null);
  }, [hide]);
  const revoke = useCallback(() => {
    invalidate(); setSnapshot({ key, evidence: undefined });
  }, [key, invalidate]);
  useNativeDialogNavigation(dialog);
  useTransientOverlay(invalidate, true, true);
  useDialogViewport(dialog, menu && Boolean(host), "sheet");
  useEffect(() => {
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    for (const event of events) window.addEventListener(event, revoke);
    return () => { for (const event of events) window.removeEventListener(event, revoke); };
  }, [revoke]);
  useLayoutEffect(() => { const element = dialog.current; return () => { if (element?.open) element.close(); }; }, [key]);
  const router = useRouter();
  const time = (value: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: timezone }).format(new Date(value));
  const current = (epoch: number) => active.current && latest.current === key && requestEpoch.current === epoch;
  function open(source: HTMLButtonElement) {
    if (running.current) return;
    if (menu) dismissCompactFilters(source, true);
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : source;
    running.current = true;
    const epoch = ++requestEpoch.current;
    setWork({ key, kind: "read" }); setFeedback(null);
    if (menu) dialog.current?.showModal();
    startTransition(async () => {
      try {
        const result = await loadHistoryEvidenceAction(bookingId);
        if (!current(epoch)) return;
        if (result.error) { setFeedback({ key, message: result.error }); return; }
        setSnapshot({ key, evidence: result.evidence });
        if (!menu) dialog.current?.showModal();
      } catch {
        if (current(epoch)) setFeedback({ key, message: "Could not load visit history. Please try again." });
      } finally { if (current(epoch)) running.current = false; }
    });
  }
  function save(targetId: string, kind: "ticket" | "visit", unlink = false) {
    if (running.current) return;
    running.current = true;
    const epoch = ++requestEpoch.current;
    setWork({ key, kind: "write" }); setFeedback(null);
    startTransition(async () => {
      try {
        const result = await setHistoryLinkAction({ bookingId, targetId, kind, unlink });
        if (!current(epoch)) return;
        if (result.error) { setFeedback({ key, message: result.error }); return; }
        hide(true);
        const fresh = await loadHistoryEvidenceAction(bookingId);
        if (!current(epoch)) return;
        setSnapshot({ key, evidence: fresh.evidence });
        if(onChanged)onChanged();else router.refresh();
      } catch {
        if (current(epoch)) setFeedback({ key, message: "Could not update visit history. Please try again." });
      } finally { if (current(epoch)) running.current = false; }
    });
  }
  if (!owner && !evidence?.manualLink && !evidence?.candidates.length) return null;
  const panel = <dialog ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!saving) { requestEpoch.current++; running.current = false; setWork(null); hide(true); } }}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget && !saving) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) { requestEpoch.current++; running.current = false; setWork(null); hide(true); } } }}
    onKeyDown={event => event.stopPropagation()} className={menu ? styles.prompt : "fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm max-h-[75dvh] overflow-y-auto rounded-xl border border-border-subtle bg-white p-4 text-text-primary shadow-xl backdrop:bg-black/30"}>
      {menu ? <header><h2 id={title}><WorkspaceText text="Appointment & salon visit" /></h2><button type="button" disabled={saving} aria-label={translate("Close visit history")} onClick={() => { requestEpoch.current++; running.current = false; setWork(null); hide(true); }}>×</button></header> : <h2 id={title} className="text-sm font-extrabold"><WorkspaceText text="Appointment & salon visit" /></h2>}
      <p className="mt-1 text-xs text-text-secondary"><WorkspaceText text="Merge matching history. Original records are kept." /></p>
      {loading ? <p role="status"><WorkspaceText text="Loading visit history…" /></p> : <>
      {evidence?.appointmentAt ? <p className="mt-3 text-xs"><strong><WorkspaceText text={time(evidence.appointmentAt)} /> <WorkspaceText text="? Est. $" />{Number(evidence.estimate ?? 0).toFixed(2)}</strong><br />{evidence.appointmentServices?.join(", ")}</p> : null}
      {evidence?.ticket ? <p className="mt-3"><WorkspaceText text="Ticket" /> {evidence.ticket.ticketNumber} <WorkspaceText text="· Paid at salon $" />{historyTicketTotals(evidence.ticket).total.toFixed(2)}</p> : null}
      {evidence?.checkedInAt ? <p className="mt-2"><WorkspaceText text="Checked in ·" /> <WorkspaceText text={time(evidence.checkedInAt)} /></p> : null}
      {evidence?.manualLink ? <button disabled={pending} type="button" onClick={() => save(bookingId, "visit", true)} className="mt-3 min-h-9 font-bold text-brand-orange"><WorkspaceText text="Undo merge" /></button> : evidence?.candidates.map(candidate => <div key={candidate.id} className="mt-3 flex items-center justify-between gap-3 border-t border-border-subtle pt-3">
        <div><p className="font-bold"><WorkspaceText text={candidate.label} />{candidate.ticket ? ` · $${historyTicketTotals(candidate.ticket).total.toFixed(2)}` : ""}</p><p className="mt-1 text-text-secondary"><WorkspaceText text={time(candidate.at)} /></p>{candidate.ticket ? <p>{candidate.ticket.services.map(service => service.name).join(", ")}</p> : null}</div>
        <button type="button" disabled={pending} onClick={() => save(candidate.id, candidate.kind)} className="min-h-9 rounded-lg bg-brand-teal px-3 font-bold text-white disabled:opacity-50"><WorkspaceText text="Merge" /></button>
      </div>)}
      {!evidence?.manualLink && !evidence?.candidates.length ? <p className="mt-3"><WorkspaceText text="No unlinked same-day visits." /></p> : null}
      </>}
      {error ? <p role="alert" className="mt-2 text-red-700"><WorkspaceText text={error} /></p> : null}
      {!menu ? <button type="button" disabled={saving} onClick={() => { requestEpoch.current++; running.current = false; setWork(null); hide(true); }} className="mt-3 min-h-9 font-bold"><WorkspaceText text="Close" /></button> : null}
    </dialog>;
  return <span className={menu ? undefined : "inline-block text-xs"}>
    <button type="button" disabled={pending} onClick={event => open(event.currentTarget)} className={menu ? undefined : "min-h-9 px-2 font-bold text-brand-teal disabled:opacity-50"}><WorkspaceText text={evidence?.manualLink ? "Manage merge" : owner ? "Visit history" : "Same-day visit · Merge"} /></button>
    {error && !menu ? <span role="alert"><WorkspaceText text={error} /></span> : null}
    {menu ? host ? createPortal(panel, host) : null : panel}
  </span>;
}
