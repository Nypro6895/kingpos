"use client";

import { BookingNote } from "@/components/booking-ui/booking-note";
import { useStaffCustomerContactVisibility } from "@/components/staff-customer-contact-privacy";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { WorkspaceText, WorkspaceElement, useWorkspaceTranslation } from "@/components/workspace-language";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { StaffNoShowButton } from "./staff-no-show-button";
import { StaffAppointmentPaymentLink } from "./staff-appointment-payment-link";
import { useStaffConfirmation } from "./staff-schedule-interactions";
import { bookingStatusLabel, type NoShowHistoryItem } from "@/lib/booking-no-show";
import type { StaffAppointmentLine } from "@/lib/staff-appointments";

type Sheet = "details" | "respond" | "cancel" | "history";
export type StaffBookingOutcome = { bookingId: string; status: "confirmed" | "cancelled"; message?: string };
export const StaffBookingChangedContext = createContext<((outcome: StaffBookingOutcome) => void) | undefined>(undefined);

function money(value: number) {
  return Number.isFinite(value) ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value) : "Price unavailable";
}
function time(value: string, timeZone: string, includeDate = false) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", ...(includeDate ? { weekday: "short", month: "short", day: "numeric" } as const : {}) }).format(new Date(value));
}
function estimate(visit: StaffAppointmentLine) {
  return Math.max(5, Math.ceil((Date.parse(visit.endAt) - Date.parse(visit.startAt)) / 300000) * 5);
}
function Chevron() { return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m9 5 7 7-7 7" /></svg>; }

export function BookingSheet({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const translate = useWorkspaceTranslation();
  useDialogViewport(ref, true, "sheet");
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog?.showModal();
    return () => {
      dialog?.close();
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} className="staff-visit-sheet" aria-labelledby={titleId} aria-busy={busy} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onClick={event => { if (event.target === event.currentTarget && !busy) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose(); } }}>
    <div className="staff-visit-handle" aria-hidden="true" />
    <header className="staff-visit-sheet-head"><h2 id={titleId}><WorkspaceText text={title} /></h2><button type="button" className="staff-visit-close" aria-label={translate("Close")} disabled={busy} onClick={onClose}>×</button></header>
    {children}
  </dialog>;
}

function ServiceSummary({ visit }: { visit: StaffAppointmentLine }) {
  const lines = visit.services ?? [visit];
  const main = lines.filter(line => line.lineType !== "add_on");
  const orphanAddons = lines.filter(line => line.lineType === "add_on" && !main.some(parent => parent.id === line.parentBookingLineId));
  return <span className="staff-visit-services">{main.map((line, index) => <span key={line.id}>{index > 0 ? <span className="staff-visit-separator"> · </span> : null}{line.serviceName}{lines.filter(addon => addon.lineType === "add_on" && addon.parentBookingLineId === line.id).map(addon => <small key={addon.id}> (+ {addon.serviceName})</small>)}</span>)}{orphanAddons.map((line, index) => <small key={line.id}>{main.length || index ? " · " : ""}(+ {line.serviceName})</small>)}</span>;
}

export function StaffBookingVisit({ appointment, timezone, showDate = false, detailsOnly = false, onClose, onChanged }: {
  appointment: StaffAppointmentLine; timezone: string; showDate?: boolean; detailsOnly?: boolean; onClose?: () => void; onChanged?: (outcome: StaffBookingOutcome) => void;
}) {
  const contactsVisible = useStaffCustomerContactVisibility();
  const [sheet, setSheet] = useState<Sheet | null>(detailsOnly ? "details" : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<NoShowHistoryItem[]>([]);
  const flight = useRef(false);
  const responseGeneration = useRef(0);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const reset = () => { active.current = false; ++responseGeneration.current; setSheet(null); setError(""); setHistory([]); };
    const names = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
    names.forEach(name => window.addEventListener(name, reset));
    // This is a live request generation, not a DOM ref captured by the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { active.current = false; ++responseGeneration.current; names.forEach(name => window.removeEventListener(name, reset)); };
  }, [appointment.bookingId, appointment.bookingUpdatedAt]);
  const openButton = useRef<HTMLButtonElement>(null);
  const translate = useWorkspaceTranslation();
  const visit = appointment;
  const changed = useContext(StaffBookingChangedContext);
  const local = useStaffConfirmation();
  const pending = ["pending", "confirmed"].includes(visit.status) && (visit.status === "pending" || visit.confirmationStatus === "requested");
  const status = visit.status === "confirmed" && local?.noShows.has(visit.bookingId) ? "no_show" : pending ? "pending" : visit.status;
  const statusLabel = status === "no_show" ? bookingStatusLabel(status, local?.noShows.get(visit.bookingId) ?? visit.noShowKind) : ({ pending: "Pending", confirmed: "Confirmed", cancelled: "Cancelled", completed: "Completed", checked_in: "Checked in", in_service: "In service" } as Record<string, string>)[status] ?? status;
  const lines = visit.services ?? [visit];
  const paymentPending = visit.paymentStatus === "pending";
  const respondable = status === "pending" && !visit.ticketId && !paymentPending;
  const open = (next: Sheet, trigger?: HTMLElement) => { trigger?.focus(); setError(""); setSheet(next); };
  const close = () => { if (!flight.current) { setSheet(null); setError(""); onClose?.(); } };

  async function respond(action: "confirm" | "cancel", acknowledgeNoShow = false) {
    if (flight.current || !active.current) return;
    const generation = responseGeneration.current;
    const current = () => active.current && responseGeneration.current === generation;
    if (!visit.bookingUpdatedAt) { setError("The appointment has changed. Open it to review the current date and time."); return; }
    flight.current = true; setBusy(true); setError("");
    try {
      const response = await fetch(action === "confirm" ? "/api/staff/confirm-booking" : "/api/staff/cancel-booking-request", {
        method: "POST", signal: AbortSignal.timeout(20000), headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: visit.bookingId, expectedUpdatedAt: visit.bookingUpdatedAt, ...(action === "confirm" ? { acknowledgeNoShow } : {}) }),
      });
      const result = await response.json() as { ok: boolean; message?: string; noticeQueued?: boolean; already_cancelled?: boolean; noShowHistory?: import("@/lib/booking-no-show").NoShowHistoryItem[] };
      if (!current()) return;
      if (action === "confirm" && result.noShowHistory?.length) {
        if (acknowledgeNoShow) throw new Error("This request has changed. Refresh the schedule before responding.");
        setHistory(result.noShowHistory);
        setSheet("history");
        return;
      }
      if (!response.ok || !result.ok) throw new Error(result.message ?? "Unable to update this request. Refresh the schedule and try again.");
      if (action === "confirm") local?.markConfirmed(visit.bookingId);
      const message = action === "confirm" ? "Appointment confirmed." : result.already_cancelled ? "This request was already cancelled." : result.noticeQueued ? "Appointment cancelled. The customer notice is queued; delivery is not yet confirmed." : "Appointment cancelled. No customer notification channel is available. Contact the customer directly.";
      setNotice(onChanged || changed ? "" : message);
      setSheet(null);
      (onChanged ?? changed)?.({ bookingId: visit.bookingId, status: action === "confirm" ? "confirmed" : "cancelled", message });
      queueMicrotask(() => openButton.current?.focus());
      if (detailsOnly) onClose?.();
    } catch (failure) {
      if (current()) setError(failure instanceof Error ? failure.message : "Unable to update this request. Refresh the schedule and try again.");
    } finally { flight.current = false; if (current()) setBusy(false); }
  }

  return <>
    {!detailsOnly ? <article className="staff-visit" data-booking-id={visit.bookingId} data-booking-line-ids={lines.map(line => line.id).join(" ")} data-status={status}>
      <button ref={openButton} type="button" className="staff-visit-open" onClick={event => open("details", event.currentTarget)} aria-label={translate("Appointment details") + ": " + visit.customerName}>
        <span className="staff-visit-top"><time dateTime={visit.startAt}>{time(visit.startAt, timezone, showDate)}</time><span className="staff-visit-status" data-status={status}><WorkspaceText text={statusLabel} /></span></span>
        <strong className="staff-visit-name">{visit.customerName}</strong><ServiceSummary visit={visit} />
      </button>
      <div className="staff-visit-footer"><span><WorkspaceText text="About" /> {estimate(visit)} <WorkspaceText text="min" /></span><strong>{money(visit.price)}</strong>{respondable ? <button type="button" className="staff-visit-text-action" onClick={event => open("respond", event.currentTarget)}><WorkspaceText text="Respond" /><Chevron /></button> : <button type="button" className="staff-visit-more" aria-label={translate("Appointment details") + ": " + visit.customerName} onClick={event => open("details", event.currentTarget)}><Chevron /></button>}</div>
      {notice ? <p className="staff-visit-notice" role="status"><WorkspaceText text={notice} /></p> : null}
    </article> : null}
    {sheet ? <BookingSheet title={sheet === "details" ? "Appointment details" : sheet === "cancel" ? "Cancel & request new time" : sheet === "history" ? "Previous no-shows" : "Booking request"} onClose={close} busy={busy}>
      {sheet === "details" ? <>
        <div className="staff-visit-detail-identity"><strong>{visit.customerName}</strong><p>{time(visit.startAt, timezone, true)}</p><span className="staff-visit-status" data-status={status}><WorkspaceText text={statusLabel} /></span></div>
        <section className="staff-visit-detail-section"><h3><WorkspaceText text="Services" /></h3><ul className="staff-visit-prices">{lines.map(line => <li key={line.id} className={line.lineType === "add_on" ? "staff-visit-addon" : undefined}><span>{line.lineType === "add_on" ? "+ " : ""}{line.serviceName}</span><span>{money(line.price)}</span></li>)}</ul><div className="staff-visit-detail-total"><span><WorkspaceText text="About" /> {estimate(visit)} <WorkspaceText text="min" /></span><strong>{money(visit.price)}</strong></div></section>
        {contactsVisible && visit.customerContactVisible ? <section className="staff-visit-detail-section"><h3><WorkspaceText text="Contact" /></h3><div className="staff-visit-contact"><span><WorkspaceText text="Phone" /></span>{visit.customerPhone ? <a href={`tel:${visit.customerPhone.replace(/[^+\d]/g, "")}`}>{visit.customerPhone}</a> : <span><WorkspaceText text="Not provided" /></span>}</div></section> : null}
        {visit.publicNotes ? <section className="staff-visit-detail-section"><h3><WorkspaceText text="Customer note" /></h3><p><BookingNote text={visit.publicNotes} /></p></section> : null}
        {lines.filter(line => line.serviceNote).map(line => <section className="staff-visit-detail-section" key={line.id}><h3>{line.serviceName} · <WorkspaceText text="Service note" /></h3><p>{line.serviceNote}</p></section>)}
        {visit.inspiration ? <section className="staff-visit-detail-section"><h3><WorkspaceText text="Customer inspiration" /></h3><div className="staff-visit-inspiration-row">{visit.inspiration.imageUrl ? <a href={visit.inspiration.imageUrl} target="_blank" rel="noreferrer"><WorkspaceElement as="img" className="staff-visit-inspiration" alt={translate("Customer inspiration")} src={visit.inspiration.imageUrl} /></a> : null}<div><strong>{visit.inspiration.source_title_snapshot ?? translate("Booked look")}</strong><p>{visit.inspiration.service_name_snapshot}</p>{visit.inspiration.credited_staff_name_snapshot ? <p><WorkspaceText text="By" /> {visit.inspiration.credited_staff_name_snapshot}</p> : null}{visit.inspiration.source_caption_snapshot ? <p>{visit.inspiration.source_caption_snapshot}</p> : null}</div></div></section> : null}
        {visit.noShowCount > 0 ? <section className="staff-visit-detail-section"><h3><WorkspaceText text="No-show history" /></h3><p>{visit.noShowCount} <WorkspaceText text="previous no-shows without a reason" /></p></section> : null}
        {visit.noShowReason ? <section className="staff-visit-detail-section"><h3><WorkspaceText text="No-show note" /></h3><p>{visit.noShowReason}</p></section> : null}
        {respondable ? <button className="staff-visit-text-action staff-visit-detail-respond" type="button" onClick={event => open("respond", event.currentTarget)}><WorkspaceText text="Respond to request" /><Chevron /></button> : null}
        {paymentPending ? visit.salonId ? <StaffAppointmentPaymentLink salonId={visit.salonId} bookingId={visit.bookingId} /> : <p><WorkspaceText text="Awaiting customer payment. Refresh the schedule to open its payment link." /></p> : null}
        <StaffNoShowButton bookingId={visit.bookingId} confirmed={!pending} eligible={status === "confirmed" && !visit.ticketId && visit.lineStatus === "scheduled" && visit.noShowEligible && !paymentPending} />
      </> : <>
        <p className="staff-visit-sheet-subtitle">{visit.customerName} · {time(visit.startAt, timezone, true)}</p>
        {sheet === "history" ? <div className="staff-visit-history-review"><p><WorkspaceText text="Review this customer's previous no-shows before confirming." /></p><ul>{history.map(item => <li key={item.id}><strong>{time(item.startAt, item.timezone, true)}</strong><p>{item.services.join(", ")}</p>{item.note ? <p>{item.note}</p> : null}</li>)}</ul><button type="button" className="staff-visit-text-action" disabled={busy} onClick={event => open("respond", event.currentTarget)}><WorkspaceText text="Go back" /></button><button type="button" className="staff-visit-text-action" disabled={busy} onClick={() => void respond("confirm", true)}><WorkspaceText text={busy ? "Confirming…" : "Confirm anyway"} /><Chevron /></button></div> : sheet === "respond" ? <div className="staff-visit-options">
          <button type="button" className="staff-visit-option" disabled={busy || !respondable} onClick={() => void respond("confirm")}><span className="staff-visit-option-icon staff-visit-option-icon--confirm" aria-hidden="true">✓</span><span><strong><WorkspaceText text={busy ? "Saving…" : "Confirm appointment"} /></strong><small><WorkspaceText text="Accept this date and time." /></small></span><Chevron /></button>
          <button type="button" className="staff-visit-option" disabled={busy || !respondable} onClick={() => open("cancel")}><svg className="staff-visit-option-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 3v4M16 3v4M4 10h16M13 21H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M15 18h7m-3-3 3 3-3 3" /></svg><span><strong><WorkspaceText text="Cancel & request new time" /></strong><small><WorkspaceText text="Cancel this appointment and notify the customer to choose another date or time." /></small></span><Chevron /></button>
        </div> : <div className="staff-visit-cancel-review"><p><WorkspaceText text="This cancels the entire appointment, including all services. The customer will be asked to choose another date or time." /></p><p><WorkspaceText text="A new appointment is created only after the customer books again. Notification delivery depends on their available channels and preferences." /></p><button type="button" className="staff-visit-text-action" disabled={busy} onClick={() => void respond("cancel")}><WorkspaceText text={busy ? "Cancelling…" : "Confirm cancellation"} /><Chevron /></button><button type="button" className="staff-visit-text-action" disabled={busy} onClick={event => open("respond", event.currentTarget)}><WorkspaceText text="Keep appointment" /></button></div>}
        {error ? <p className="staff-visit-error" role="alert"><WorkspaceText text={error} /></p> : null}
        <button className="staff-visit-text-action staff-visit-sheet-dismiss" type="button" disabled={busy} onClick={close}><WorkspaceText text="Close" /></button>
      </>}
    </BookingSheet> : null}
  </>;
}
