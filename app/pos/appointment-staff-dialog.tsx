"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useNativeDialogNavigation, useTransientOverlay } from "@/components/overlay-dismissal";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import type { AppointmentVisitAssignmentState, AppointmentVisitStaffInput, AppointmentVisitStaffResult } from "@/types/service-relay";
import styles from "./owner-waiting-queue.module.css";

export function AppointmentStaffDialog({ visitId, customerName, load, save, onSaved, onClose }: {
  visitId: string;
  customerName: string;
  load: (visitId: string) => Promise<AppointmentVisitStaffResult>;
  save: (input: AppointmentVisitStaffInput) => Promise<AppointmentVisitStaffResult>;
  onSaved: (state: AppointmentVisitAssignmentState) => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useWorkspaceTranslation();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const [data, setData] = useState<AppointmentVisitAssignmentState | null>(null);
  const [lineId, setLineId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useOverlayViewport(dialog, true);
  useNativeDialogNavigation(dialog);
  useTransientOverlay(() => { if (!pending.current) onClose(); }, true);

  const refresh = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    try {
      const result = await load(visitId);
      if (request !== generation.current) return;
      if (!result.data || result.error) throw new Error(result.error ?? "Could not load assigned staff.");
      setData(result.data);
      const first = result.data.appointmentAssignments.find(line => line.canReassign !== false) ?? result.data.appointmentAssignments[0];
      setLineId(first?.bookingLineId ?? "");
      setStaffId(first?.staffId ?? "");
      setError("");
    } catch (failure) {
      if (request === generation.current) setError(failure instanceof Error ? failure.message : "Could not load assigned staff.");
    } finally { if (request === generation.current) setLoading(false); }
  }, [load, visitId]);

  useEffect(() => {
    dialog.current?.showModal();
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => { clearTimeout(timer); generation.current += 1; };
  }, [refresh]);

  const line = data?.appointmentAssignments.find(item => item.bookingLineId === lineId);
  const staff = data?.staff.filter(member => member.serviceIds.includes(line?.serviceId ?? "")) ?? [];
  const validStaff = staff.some(member => member.id === staffId);
  return createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} data-pos-appointment-assignment
    onCancel={event => { event.preventDefault(); if (!pending.current) onClose(); }}>
    <header className={styles.header}><div><h2 id={titleId}><WorkspaceText text="Change staff" /></h2>
      <p className={styles.customerName}>{customerName}</p></div>
      <button type="button" aria-label={t("Close")} disabled={busy} onClick={onClose}>×</button></header>
    <form className={styles.assignmentForm} onSubmit={async event => {
      event.preventDefault();
      if (!data || !line || !validStaff || line.canReassign === false || pending.current) return;
      pending.current = true; setBusy(true); setError("");
      const request = generation.current;
      try {
        const result = await save({ visitId, bookingLineId: line.bookingLineId, staffId, revision: data.revision });
        if (request !== generation.current) return;
        if (!result.data || result.error) throw new Error(result.error ?? "Could not change assigned staff.");
        setData(result.data);
        await onSaved(result.data);
        if (request === generation.current) onClose();
      } catch (failure) {
        if (request === generation.current) setError(failure instanceof Error ? failure.message : "Could not change assigned staff.");
      } finally { pending.current = false; if (request === generation.current) setBusy(false); }
    }}>
      <div className={styles.assignmentFields}>
        {loading ? <p role="status"><WorkspaceText text="Loading assigned staff…" /></p> : data?.appointmentAssignments.length ? <>
          <label><span><WorkspaceText text="Service" /></span><select aria-label={t("Service")} value={lineId} disabled={busy}
            onChange={event => { const next = data.appointmentAssignments.find(item => item.bookingLineId === event.target.value); setLineId(event.target.value); setStaffId(next?.staffId ?? ""); }}>
            {data.appointmentAssignments.map(item => <option key={item.bookingLineId} value={item.bookingLineId}>{item.serviceName}</option>)}
          </select></label>
          <label><span><WorkspaceText text="Assigned staff" /></span><select aria-label={t("Assigned staff")} value={staffId} disabled={busy || line?.canReassign === false || staff.length === 0}
            onChange={event => setStaffId(event.target.value)}>
            {!validStaff && <option value={staffId}>{line?.staffName ?? t("Select staff")}</option>}
            {staff.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select></label>
          <p className={styles.assignmentHelp}><WorkspaceText text={line?.canReassign === false ? "This service has started. Adjust staff in the ticket." : staff.length === 0 ? "No eligible staff are available for this service." : "Applies to this visit. The previous staff invitation will be withdrawn."} /></p>
        </> : <p><WorkspaceText text="No appointment services available to reassign." /></p>}
        {error && <p role="alert" className={styles.error}><WorkspaceText text={error} /></p>}
      </div>
      <footer className={styles.footer}>
        <button type="button" disabled={busy || loading} onClick={() => { void refresh(); }}><WorkspaceText text="Refresh" /></button>
        <button type="submit" className={styles.primaryAction} disabled={busy || loading || !line || line.canReassign === false || !validStaff} aria-busy={busy}>
          <WorkspaceText text={busy ? "Saving…" : "Save"} />
        </button>
      </footer>
    </form>
  </dialog>, document.body);
}
