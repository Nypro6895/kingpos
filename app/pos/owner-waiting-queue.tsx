"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { subscribePosChanges } from "@/lib/pos-workspace-sync";
import { startPosWaitingClock } from "@/lib/pos-waiting-clock";
import { OwnerPosIcon } from "./owner-pos-icon";
import { AppointmentStaffDialog } from "./appointment-staff-dialog";
import { loadAppointmentVisitStaff, reassignAppointmentVisitStaff } from "@/app/service-relay/actions";
import type { CustomerVisitQueueItem } from "@/types/customer-visit";
import styles from "./owner-waiting-queue.module.css";

type Queue = { ok: true; data: CustomerVisitQueueItem[]; timezone: string; ownerScope: string };
type Props = {
  salonId: string;
  ownerScope: string;
  disabled?: boolean;
  onChoose: (visit: CustomerVisitQueueItem) => Promise<void>;
  load?: () => Promise<Queue>;
};

export function OwnerWaitingQueue({ salonId, ownerScope, disabled, onChoose, load }: Props) {
  const t = useWorkspaceTranslation();
  const [open, setOpen] = useState(false);
  const [assignmentVisit, setAssignmentVisit] = useState<CustomerVisitQueueItem | null>(null);
  const [data, setData] = useState<Queue | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const pending = useRef(false);
  const reading = useRef(false);
  const generation = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useOverlayViewport(dialog, open);
  useNativeDialogNavigation(dialog);
  useTransientOverlay(() => { if (!pending.current) setOpen(false); }, open);

  const refresh = useCallback(async () => {
    if (reading.current || document.visibilityState !== "visible") return;
    if (!navigator.onLine) { setError("You're offline. Reconnect to refresh Waiting."); return; }
    reading.current = true;
    const requestGeneration = generation.current;
    setLoading(true);
    try {
      const next = load ? await load() : await fetch(`/api/pos/owner/waiting?ownerScope=${encodeURIComponent(ownerScope)}`, {
        cache: "no-store", signal: AbortSignal.timeout(8000),
      }).then(async response => {
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Waiting could not be refreshed. Reconnect and try again.");
        return result as Queue;
      });
      if (requestGeneration !== generation.current) return;
      if (next.ownerScope !== ownerScope || !Array.isArray(next.data)) throw new Error("The salon changed. Reopen Waiting.");
      setData(next); setError("");
    } catch (failure) {
      if (requestGeneration === generation.current) setError(failure instanceof Error ? failure.message : "Waiting could not be refreshed. Reconnect and try again.");
    } finally {
      reading.current = false;
      if (requestGeneration === generation.current) setLoading(false);
    }
  }, [load, ownerScope]);

  useEffect(() => {
    generation.current += 1;
    const first = setTimeout(() => { void refresh(); }, 0);
    const stopClock = startPosWaitingClock(() => { void refresh(); });
    const unsubscribe = subscribePosChanges(salonId, change => { if (["waiting", "booking", "tickets"].includes(change.resource)) void refresh(); });
    return () => {
      generation.current += 1;
      clearTimeout(first); stopClock(); unsubscribe();
    };
  }, [refresh, salonId]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  const queue = data?.ownerScope === ownerScope ? data : null;
  return <>
    <button type="button" className={styles.launcher} disabled={disabled} aria-haspopup="dialog" aria-expanded={open}
      aria-label={`Open waiting list${queue ? `, ${queue.data.length} waiting` : ""}`} onClick={() => { setOpen(true); void refresh(); }}>
      <OwnerPosIcon name="employees" /><span><WorkspaceText text="Waiting" />{queue ? ` ${queue.data.length}` : ""}</span>
    </button>
    {open && createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="owner-waiting-title"
      onClose={() => { setOpen(false); setAssignmentVisit(null); }} onCancel={event => { if (pending.current) event.preventDefault(); }}>
      <header className={styles.header}><div><h2 id="owner-waiting-title"><WorkspaceText text="Waiting" />{queue ? ` · ${queue.data.length}` : ""}</h2>
        <p><WorkspaceText text="Customers appear after check-in. Appointments have priority over walk-ins." /></p></div>
        <button type="button" aria-label="Close Waiting" disabled={choosing !== null} onClick={() => setOpen(false)}>×</button></header>
      <div className={styles.content}>
        {error && <p role="alert" className={styles.error}><WorkspaceText text={error} /></p>}
        {!queue && loading ? <p role="status" className={styles.empty}><WorkspaceText text="Loading waiting customers…" /></p> : null}
        {queue?.data.length === 0 ? <p className={styles.empty}><WorkspaceText text="No customers waiting" /></p> : null}
        {queue?.data.map(visit => <div key={visit.id} className={styles.queueRow}><button type="button" className={styles.row} disabled={choosing !== null || disabled}
          aria-busy={choosing === visit.id} onClick={async () => {
            if (pending.current) return;
            pending.current = true; setChoosing(visit.id); setError("");
            try { await onChoose(visit); setOpen(false); void refresh(); }
            catch (failure) { setError(failure instanceof Error ? failure.message : "This customer could not be opened. Try again."); }
            finally { pending.current = false; setChoosing(null); }
          }}>
          <span className={styles.identity}><strong>{visit.customerName}</strong>
            <span>{visit.appointmentStartAt ? <><WorkspaceText text="Appointment" /> {new Intl.DateTimeFormat("en-US", { timeZone: queue.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(visit.appointmentStartAt))}</> : <WorkspaceText text="Walk-in" />}
              {visit.assignedStaffName ? ` · ${visit.assignedStaffName}` : ""}</span>
            {visit.serviceLabel ? <small>{visit.serviceLabel}</small> : null}</span>
          <span className={styles.rowAction}><WorkspaceText text={choosing === visit.id ? "Opening…" : "Open"} /></span>
        </button>{visit.appointmentId && <button type="button" className={styles.changeStaff} aria-label={t(`Change staff for ${visit.customerName}`)}
          disabled={choosing !== null || disabled} onClick={() => setAssignmentVisit(visit)}><WorkspaceText text="Change staff" /></button>}</div>)}
      </div>
      <footer className={styles.footer}><span role="status">{loading && queue ? <WorkspaceText text="Refreshing…" /> : null}</span>
        <button type="button" disabled={loading || choosing !== null} onClick={() => { void refresh(); }}><WorkspaceText text="Refresh" /></button></footer>
    </dialog>, document.body)}
    {assignmentVisit && open && <AppointmentStaffDialog key={`${ownerScope}:${assignmentVisit.id}`} visitId={assignmentVisit.id}
      customerName={assignmentVisit.customerName} load={loadAppointmentVisitStaff} save={reassignAppointmentVisitStaff}
      onSaved={async () => { await refresh(); }} onClose={() => setAssignmentVisit(null)} />}
  </>;
}
