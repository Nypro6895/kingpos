"use client";

import { BookingNote } from "@/components/booking-ui/booking-note";

import { useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useOverlayPortalHost } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { useExperienceScope } from "@/components/experience-scope";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useBookingClock } from "@/components/booking-ui/use-booking-clock";
import { confirmNoShowHistory } from "@/components/booking-ui/no-show-confirmation";
import { BookingDepositReceipt } from "@/components/booking-deposit-receipt";
import { bookingStatusLabel } from "@/lib/booking-no-show";
import { appointmentState } from "@/lib/appointment-state";
import type { BookingWorkspaceData, BookingWorkspaceItem } from "@/lib/bookings";
import { appointmentCommittedBooking } from "@/lib/appointment-edit-draft";
import { createBookingPosTicketAction, runBookingStatusAction, type BookingActionResult } from "./actions";
import styles from "./appointment-detail.module.css";
import { AppointmentServicesEditor, type AppointmentServicesEditorHandle } from "./appointment-services-editor";

type Props = {
  booking: BookingWorkspaceItem;
  canManage: boolean;
  onClose: () => void;
  onConfirmed?: (booking: NonNullable<BookingActionResult["committedBooking"]>) => void;
  options: BookingWorkspaceData["options"];
  timezone: string;
  inspiration?: ReactNode;
  customerHistory?: ReactNode;
  relatedActions?: (booking: BookingWorkspaceItem, pending: boolean) => ReactNode;
};
type Command = Parameters<typeof runBookingStatusAction>[0]["command"];

function localInput(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const part = (name: string) => parts.find(item => item.type === name)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function actionsFor(status: string): { command: Command; label: string }[] {
  switch (status) {
    case "pending": return [{ command: "confirm", label: "Confirm appointment" }, { command: "cancel", label: "Cancel appointment" }];
    case "confirmed": return [{ command: "check_in", label: "Customer arrived" }, { command: "cancel", label: "Cancel appointment" }, { command: "mark_no_show", label: "No-show" }, { command: "mark_no_show_excused", label: "No-show with reason" }];
    case "checked_in": return [{ command: "start_service", label: "Start service" }, { command: "cancel", label: "Cancel appointment" }];
    case "in_service": return [{ command: "complete", label: "Complete service" }];
    case "no_show": return [{ command: "mark_no_show", label: "No-show" }, { command: "mark_no_show_excused", label: "No-show with reason" }];
    default: return [];
  }
}

/** Existing appointment only. Viewing and editing are separate screens in the same modal lifecycle. */
export function AppointmentDetailDialog({ booking: incomingBooking, canManage, onClose, onConfirmed, timezone, inspiration, customerHistory, relatedActions }: Props) {
  const translate = useWorkspaceTranslation();
  const router = useRouter();
  const scope = useExperienceScope()?.context.scope;
  const [savedProjection, setSavedProjection] = useState<{ scope: string | undefined; booking: BookingWorkspaceItem } | null>(null);
  const booking = savedProjection && savedProjection.scope === scope && savedProjection.booking.id === incomingBooking.id && Date.parse(savedProjection.booking.updated_at) > Date.parse(incomingBooking.updated_at) ? savedProjection.booking : incomingBooking;
  const host = useOverlayPortalHost();
  const dialog = useRef<HTMLDialogElement>(null);
  useDialogViewport(dialog, Boolean(host));
  const [editing, setEditing] = useState(false);
  const editorRef = useRef<AppointmentServicesEditorHandle>(null);
  const [editPending, setEditPending] = useState(false);
  const [result, setResult] = useState<BookingActionResult | null>(null);
  const [operation, setOperation] = useState<{ command: Command; label: string } | null>(null);
  const [reason, setReason] = useState("");
  const [more, setMore] = useState(false);
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const latest = useRef({ scope, bookingId: booking.id, canManage });
  const active = useRef(false);
  const reviewController = useRef<AbortController | null>(null);
  const clock = useBookingClock();
  const terminal = ["completed", "cancelled", "no_show"].includes(booking.normalizedStatus);
  const canEdit = canManage && !terminal;
  const editVisible = editing && canEdit;
  const requestClose = useRef(() => {});
  useLayoutEffect(() => {
    latest.current = { scope, bookingId: booking.id, canManage };
    requestClose.current = () => {
      if (running.current || editorRef.current?.isPending()) return;
      if (editVisible) { editorRef.current?.requestBack(); return; }
      onClose();
    };
  });
  useLayoutEffect(() => {
    const controller = new AbortController();
    reviewController.current = controller;
    active.current = true;
    const node = dialog.current;
    if (!host || !node) return () => { active.current = false; controller.abort(); };
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    const clearSaved = () => setSavedProjection(null);
    const resetEvents = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"];
    resetEvents.forEach(event => window.addEventListener(event, clearSaved));
    document.body.style.overflow = "hidden";
    node.showModal();
    node.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    return () => {
      active.current = false; controller.abort();
      if (reviewController.current === controller) reviewController.current = null;
      node.close(); document.body.style.overflow = overflow;
      resetEvents.forEach(event => window.removeEventListener(event, clearSaved));
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [host]);
  const money = (amount: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
  const time = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
  const date = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", year: "numeric", month: "short", day: "numeric" }).format(new Date(value));
  const displayStatus = appointmentState(booking.normalizedStatus, booking.start_at, clock);
  const statusLabel = displayStatus === "overdue" ? "Overdue / needs action" : bookingStatusLabel(displayStatus, booking.no_show_kind);
  const actions = canManage ? actionsFor(booking.normalizedStatus) : [];
  const primary = actions.find(action => !["cancel", "mark_no_show", "mark_no_show_excused"].includes(action.command));
  const secondary = actions.filter(action => action !== primary);
  const ticketBlocked = ["pending", "cancelled", "no_show"].includes(booking.normalizedStatus) || ["requested", "cancelled", "declined"].includes(booking.confirmation_status);
  function beginEdit() {
    if (!canEdit || running.current) return;
    setEditing(true); setMore(false); setResult(null);
    dialog.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }
  function run(task: () => Promise<BookingActionResult>, returnToList = false) {
    if (running.current || !canManage) return;
    const owner = latest.current;
    running.current = true; setResult(null); setMore(false);
    startTransition(async () => {
      try {
        const response = await task();
        if (!active.current || latest.current.scope !== owner.scope || latest.current.bookingId !== owner.bookingId || !latest.current.canManage) return;
        setResult(response);
        if (response.ok) {
          setOperation(null);
          if (returnToList) {
            if (response.committedBooking?.id === owner.bookingId) onConfirmed?.(response.committedBooking);
            // Close through the caller, preserving its day, filters and scroll.
            // The server action already invalidates the booking read; a second
            // route refresh would keep the completed dialog waiting needlessly.
            onClose();
            if (!response.committedBooking) router.refresh();
          } else router.refresh();
        }
      } catch {
        if (active.current && latest.current.scope === owner.scope && latest.current.bookingId === owner.bookingId)
          setResult({ ok: false, message: "Could not save this appointment. Your changes are still here. Please try again." });
      } finally { running.current = false; }
    });
  }
  function status(command: Command, note = "") {
    if (!actions.some(action => action.command === command)) return;
    if (command.startsWith("mark_no_show") && booking.normalizedStatus !== "no_show" && Date.parse(booking.start_at) > clock) return;
    const input = { bookingId: booking.id, expectedUpdatedAt: booking.updated_at, command, reason: note };
    run(async () => {
      const response = await runBookingStatusAction(input);
      if (!active.current || latest.current.scope !== scope || latest.current.bookingId !== booking.id || !latest.current.canManage)
        return { ok: false, message: "Your access changed. Reopen this appointment." };
      if (!response.noShowHistory?.length) return response;
      const signal = reviewController.current?.signal;
      if (!signal || signal.aborted || !await confirmNoShowHistory(response.noShowHistory, signal)) return { ok: false, message: "Confirmation cancelled. The appointment is unchanged." };
      if (signal.aborted || !active.current || latest.current.scope !== scope || latest.current.bookingId !== booking.id || !latest.current.canManage) return { ok: false, message: "Your access changed. Reopen this appointment." };
      return runBookingStatusAction({ ...input, acknowledgeNoShow: true });
    }, command === "confirm");
  }
  if (!host) return null;
  return createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="appointment-detail-heading" data-testid="appointment-detail-dialog"
    onCancel={event => { event.preventDefault(); if (operation) { if (!pending) setOperation(null); } else requestClose.current(); }}
    onClick={event => { if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose.current(); } }}>
    <header className={styles.header} inert={operation ? true : undefined}>
      <button type="button" className={styles.back} aria-label={translate(editVisible ? "Back to appointment details" : "Back to Book")} disabled={pending || editPending} onClick={() => requestClose.current()}>‹</button>
      <h1 id="appointment-detail-heading" tabIndex={-1}><WorkspaceText text={editVisible ? "Edit appointment" : "Appointment details"} /></h1>
      {!editVisible && canEdit ? <button className={styles.textAction} type="button" onClick={beginEdit} disabled={pending}><WorkspaceText text="Edit" /></button> : <span />}
    </header>
    <div className={editVisible ? styles.editFrame : styles.content} inert={operation ? true : undefined}>
      {result ? <p className={result.ok ? styles.success : styles.error} role={result.ok ? "status" : "alert"}><WorkspaceText text={result.message} /></p> : null}
      {!editVisible ? <div className={styles.customerHeading}><h2>{booking.customer?.name || translate("Unknown customer")}</h2><span className={styles.status} data-status={displayStatus}><WorkspaceText text={statusLabel} /></span></div> : null}
      {editVisible ? <AppointmentServicesEditor key={`${scope}:${booking.id}`} ref={editorRef} booking={booking} timezone={timezone} statusLabel={statusLabel} onPendingChange={setEditPending} onBack={() => { setEditing(false); setResult(null); }} onSaved={(committed, staff) => { setSavedProjection({ scope, booking: appointmentCommittedBooking(booking, committed, staff) }); setEditing(false); setResult(null); router.refresh(); }} /> : <>
        <div className={styles.timeSummary}><p><WorkspaceText text={date(booking.start_at)} /></p><strong>{time(booking.start_at)} – {time(booking.end_at)}</strong>{localInput(booking.start_at, timezone).slice(0, 10) !== localInput(booking.end_at, timezone).slice(0, 10) ? <small><WorkspaceText text={date(booking.end_at)} /></small> : null}</div>
        <section className={styles.group}><h3><WorkspaceText text="Services" /></h3>
          {booking.lines.map(line => <div className={styles.serviceRow} key={line.id}><div><strong>{line.service_name_snapshot}</strong><p>{line.assignedStaffName || translate("Unassigned")} · {line.duration_minutes} <WorkspaceText text="min" /></p>
            {booking.lines.length > 1 && line.scheduled_start_at ? <p>{time(line.scheduled_start_at)}{line.scheduled_end_at ? ` – ${time(line.scheduled_end_at)}` : ""}</p> : null}
            {line.service_note ? <p>{line.service_note}</p> : null}
            {line.performedByStaffName ? <p><WorkspaceText text="Performed by" /> {line.performedByStaffName}</p> : null}
            {line.overbooking_override_reason ? <p><WorkspaceText text="Override reason" />: {line.overbooking_override_reason}</p> : null}
          </div><div className={styles.price}><small><WorkspaceText text="Service price" /></small><strong>{money(Number(line.line_total))}</strong></div></div>)}
          {booking.lines.length > 1 ? <div className={styles.total}><WorkspaceText text="Subtotal" /><strong>{money(booking.subtotal)}</strong></div> : null}
        </section>
        {canManage && (booking.customer?.phone || booking.customer?.email) ? <section className={styles.group}><h3><WorkspaceText text="Contact" /></h3>
          {booking.customer.phone ? <div className={styles.contactRow}><span>{booking.customer.phone}</span><a href={`tel:${booking.customer.phone}`}><WorkspaceText text="Call" /></a></div> : null}
          {booking.customer.email ? <div className={styles.contactRow}><span>{booking.customer.email}</span><a href={`mailto:${booking.customer.email}`}><WorkspaceText text="Email" /></a></div> : null}
        </section> : null}
        {(booking.public_notes || booking.notes) ? <section className={styles.group}><h3><WorkspaceText text="Customer notes" /></h3><p className={styles.note}><BookingNote text={booking.public_notes || booking.notes || ""} /></p></section> : null}
        {canManage && booking.internal_notes ? <section className={styles.group}><h3><WorkspaceText text="Internal notes" /></h3><p className={styles.note}>{booking.internal_notes}</p></section> : null}
        {canManage && booking.no_show_reason ? <section className={styles.group}><h3><WorkspaceText text="No-show reason" /></h3><p className={styles.note}>{booking.no_show_reason}</p></section> : null}
        {booking.cancellation_reason ? <section className={styles.group}><h3><WorkspaceText text="Cancellation" /></h3><p className={styles.note}>{booking.cancellation_reason}</p></section> : null}
        {inspiration}
        <BookingDepositReceipt booking={booking} />
        {booking.posTicket ? <section className={`${styles.group} ${styles.ticket}`}><div><h3><WorkspaceText text="Ticket" /> #{booking.posTicket.ticketNumber}</h3><p><WorkspaceText text={booking.posTicket.paymentStatus} /></p></div><a className={styles.textAction} href={`/pos-tickets/${booking.posTicket.id}`}><WorkspaceText text="Open ticket" /> ↗</a>
          {booking.normalizedStatus === "completed" && booking.posTicket.paymentStatus !== "paid" ? <p className={styles.warning}><WorkspaceText text="Payment pending: the appointment is complete, but this POS ticket is not fully paid." /></p> : null}
          {booking.normalizedStatus === "cancelled" ? <p className={styles.warning}><WorkspaceText text="This appointment was cancelled after ticket creation. Review the POS ticket separately." /></p> : null}
        </section> : null}
        {canManage ? <div className={styles.historyLink}>{customerHistory}</div> : null}
        {relatedActions?.(booking, pending)}
        {booking.events.length ? <details className={styles.disclosure}><summary><WorkspaceText text="Appointment history" /></summary><div className={styles.history}>{booking.events.map(event => <div key={event.id}><strong><WorkspaceText text={event.event_type.replace(/_/g, " ")} /></strong><span><WorkspaceText text={date(event.created_at)} /> · {time(event.created_at)}</span></div>)}</div></details> : null}
        {Boolean(booking.noShowCount) ? <p className={styles.warning}>{booking.noShowCount} <WorkspaceText text="previous no-show" /></p> : null}
      </>}
    </div>
    {editVisible ? null : (primary || secondary.length || (canManage && !booking.posTicket && !ticketBlocked)) ? <footer className={styles.footer} inert={operation ? true : undefined}>
      <div className={styles.footerActions}>{primary ? <button type="button" className={styles.primary} disabled={pending} aria-busy={pending} onClick={() => status(primary.command)}><WorkspaceText text={pending ? "Updating…" : primary.label} /></button> : null}
        {secondary.length ? <button type="button" className={styles.more} disabled={pending} aria-label={translate("More appointment actions")} aria-expanded={more} onClick={() => setMore(value => !value)}>⋯</button> : null}
      </div>
      {canManage && !booking.posTicket && !ticketBlocked ? <button type="button" className={styles.ticketAction} disabled={pending} onClick={() => run(() => createBookingPosTicketAction({ bookingId: booking.id }))}><WorkspaceText text="Create POS ticket" /></button> : null}
      {more ? <div className={styles.moreMenu}>{secondary.map(action => <button key={action.command} type="button" disabled={pending || (action.command.startsWith("mark_no_show") && booking.normalizedStatus !== "no_show" && Date.parse(booking.start_at) > clock)} onClick={() => { setOperation(action); setReason(""); setMore(false); setResult(null); }}><WorkspaceText text={action.label} /></button>)}</div> : null}
    </footer> : null}
    {operation ? <div className={styles.prompt} role="alertdialog" aria-modal="true" aria-labelledby="appointment-operation-heading"><div><h2 id="appointment-operation-heading"><WorkspaceText text={operation.label} />?</h2><p>{booking.customer?.name}</p><label><WorkspaceText text="Note (optional)" /><textarea autoFocus rows={2} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} disabled={pending} /></label>{result && !result.ok ? <p role="alert" className={styles.error}><WorkspaceText text={result.message} /></p> : null}<div className={styles.promptActions}><button type="button" disabled={pending} onClick={() => setOperation(null)}><WorkspaceText text="Back" /></button><button type="button" disabled={pending} className={styles.danger} onClick={() => status(operation.command, reason)}><WorkspaceText text={pending ? "Updating…" : operation.label} /></button></div></div></div> : null}
  </dialog>, host);
}
