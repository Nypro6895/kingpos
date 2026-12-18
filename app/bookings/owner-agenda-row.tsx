"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { OwnerAgendaCells } from "./owner-agenda-layout";
import { useRouter } from "next/navigation";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useExperienceScope } from "@/components/experience-scope";
import { BookingNote } from "@/components/booking-ui/booking-note";
import { BookingDepositReceipt } from "@/components/booking-deposit-receipt";
import { useBookingClock } from "@/components/booking-ui/use-booking-clock";
import { bookingStatusLabel } from "@/lib/booking-no-show";
import { appointmentState } from "@/lib/appointment-state";
import { getCustomerDisplayName } from "@/lib/customer-identity";
import type { BookingWorkspaceItem } from "@/lib/bookings";
import { createBookingPosTicketAction, type BookingActionResult } from "./actions";
import { AppointmentRowMenu, AppointmentRowQuickEditor } from "./appointment-row-menu";
import { OwnerBookingPaymentLink } from "./owner-booking-payment-link";
import { canApplyBookingConfirmation, type BookingConfirmationReceipt } from "@/lib/booking-status-receipt";
import { bookingPhoneDisplay } from "@/lib/booking-phone-display";

/** Already authorized board data; opening this section performs no detail read. */
export function OwnerAppointmentInlineDetails({ booking, timezone, canManage, inspiration, relatedActions }: {
  booking: BookingWorkspaceItem; timezone: string; canManage: boolean; inspiration?: ReactNode; relatedActions?: ReactNode;
}) {
  const router = useRouter(), scope = useExperienceScope()?.context.scope;
  const now = useBookingClock(), running = useRef(false), activeRef = useRef(false);
  const [feedback, setFeedback] = useState<{ scope: string | undefined; bookingId: string; result: BookingActionResult } | null>(null);
  const [pendingOwner, setPendingOwner] = useState<string | null>(null);
  const [created, setCreated] = useState<{ owner: string; ticketId: string } | null>(null);
  const owner = `${scope}:${booking.id}`;
  const latest = useRef({ scope, bookingId: booking.id, canManage });
  useLayoutEffect(() => { latest.current = { scope, bookingId: booking.id, canManage }; });
  useLayoutEffect(() => { activeRef.current = true; return () => { activeRef.current = false; }; }, [owner]);
  useEffect(() => {
    const invalidate = () => { activeRef.current = false; setCreated(null); setFeedback(null); setPendingOwner(null); };
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    for (const event of events) window.addEventListener(event, invalidate);
    return () => { for (const event of events) window.removeEventListener(event, invalidate); };
  }, []);
  const ticketId = created?.owner === owner ? created.ticketId : booking.posTicket?.id;
  const pending = pendingOwner === owner;
  const result = feedback && feedback.scope === scope && feedback.bookingId === booking.id ? feedback.result : null;
  const canTicket = canManage && !ticketId && !booking.pos_ticket_id && now > 0 && Date.parse(booking.start_at) <= now
    && ["confirmed", "checked_in", "in_service"].includes(booking.normalizedStatus)
    && !["requested", "cancelled", "declined", "expired"].includes(booking.confirmation_status) && booking.payment_status !== "pending";
  function createTicket() {
    if (running.current || !canTicket) return;
    running.current = true; setPendingOwner(owner); setFeedback(null);
    void (async () => {
      try {
        let response = await createBookingPosTicketAction({ bookingId: booking.id });
        if (!activeRef.current || latest.current.scope !== scope || latest.current.bookingId !== booking.id || !latest.current.canManage) return;
        if (response.ok && !response.ticketId) response = { ok: false, message: "Ticket could not be created. Please try again." };
        setFeedback({ scope, bookingId: booking.id, result: response });
        if (response.ok && response.ticketId) { setCreated({ owner, ticketId: response.ticketId }); router.refresh(); }
      } catch {
        if (activeRef.current && latest.current.scope === scope && latest.current.bookingId === booking.id && latest.current.canManage)
          setFeedback({ scope, bookingId: booking.id, result: { ok: false, message: "Could not create the ticket. Please try again." } });
      } finally { running.current = false; setPendingOwner(null); }
    })();
  }
  const time = (value: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(new Date(value));
  const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  const currentStatus = appointmentState(booking.normalizedStatus, booking.start_at, now);
  return <section className="owner-appointment-details" data-booking-inline-details aria-label="Appointment details">
    <header className="owner-appointment-details-header">
      <div className="owner-appointment-datetime">
        <span className="owner-appointment-date">{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: timezone }).format(new Date(booking.start_at))}</span>
        <span className="owner-appointment-time">{time(booking.start_at)} – {time(booking.end_at)} · {booking.durationMinutes} <WorkspaceText text="min" /></span>
      </div>
      <span className="owner-appointment-details-status" data-status={currentStatus}><WorkspaceText text={bookingStatusLabel(currentStatus, booking.no_show_kind)} /></span>
    </header>
    {booking.lines?.length ? <dl className="owner-appointment-lines">{booking.lines.map(line => <div key={line.id}>
      <dt><WorkspaceText text={line.service_name_snapshot} /><span className="owner-appointment-line-staff"> · {line.assignedStaffName || booking.assignedStaffNames.join(", ") || <WorkspaceText text="Unassigned" />}</span></dt>
      <dd>{money(Number(line.line_total))}</dd>
      {line.service_note ? <p className="owner-agenda-note"><BookingNote text={line.service_note} /></p> : null}
    </div>)}</dl> : null}
    {(booking.public_notes || booking.notes) ? <p className="owner-agenda-note"><WorkspaceText text="Customer note" />: <BookingNote text={booking.public_notes || booking.notes || ""} /></p> : null}
    {canManage && booking.internal_notes ? <p className="owner-agenda-note"><WorkspaceText text="Internal note" />: {booking.internal_notes}</p> : null}
    {canManage && booking.no_show_reason ? <p className="owner-agenda-note"><WorkspaceText text="No-show reason" />: {booking.no_show_reason}</p> : null}
    {booking.cancellation_reason ? <p className="owner-agenda-note"><WorkspaceText text="Cancellation" />: {booking.cancellation_reason}</p> : null}
    {Boolean(booking.noShowCount) ? <p className="owner-agenda-note">{booking.noShowCount} <WorkspaceText text="previous no-show" /></p> : null}
    {inspiration}
    <BookingDepositReceipt booking={booking} />
    {canManage && booking.payment_status === "pending" ? <OwnerBookingPaymentLink bookingId={booking.id} /> : null}
    {canManage || relatedActions || ticketId ? <footer className="owner-appointment-details-footer">
      <div className="owner-appointment-contacts">
        {canManage && booking.customer?.phone ? <a href={`tel:${booking.customer.phone}`}>{bookingPhoneDisplay(booking.customer.phone)}</a> : null}
        {canManage && booking.customer?.email ? <a href={`mailto:${booking.customer.email}`}>{booking.customer.email}</a> : null}
        {canManage && !booking.customer?.phone && !booking.customer?.email ? <span><WorkspaceText text="No contact information" /></span> : null}
      </div>
      <div className="owner-agenda-actions owner-appointment-primary" aria-busy={pending}>
        {canTicket ? <button type="button" disabled={pending} onClick={createTicket}><WorkspaceText text={pending ? "Creating…" : "Create ticket"} /></button> : null}
        {ticketId ? <a href={`/pos-tickets/${ticketId}`}><WorkspaceText text="POS ticket" /></a> : null}
        {relatedActions}
      </div>
    </footer> : null}
    {result ? <p role={result.ok ? "status" : "alert"} className="owner-agenda-result"><WorkspaceText text={result.message} /></p> : null}
  </section>;
}

export function OwnerAgendaRow({ booking: incomingBooking, timezone, canManage, inspiration, relatedActions, relatedMenuActions, onSaved, onEditingChange, onConfirmed }: {
  booking: BookingWorkspaceItem; timezone: string; canManage: boolean;
  onOpen?: (booking: BookingWorkspaceItem) => void;
  inspiration?: ReactNode; relatedActions?: ReactNode; relatedMenuActions?: ReactNode; onSaved?: (booking: BookingWorkspaceItem) => void; onEditingChange?: (editing: boolean) => void;
  onConfirmed?: (receipt: BookingConfirmationReceipt, expectedUpdatedAt: string) => boolean;
}) {
  const translate = useWorkspaceTranslation(), scope = useExperienceScope()?.context.scope;
  const now = useBookingClock();
  const row = useRef<HTMLDetailsElement>(null);
  const [expanded, setExpanded] = useState(false);
  const owner = `${scope}:${incomingBooking.id}`;
  const [selection, setSelection] = useState<{ owner: string; view: "details" | "edit" } | null>(null);
  const view = selection?.owner === owner ? selection.view : "details";
  const [editPending, setEditPending] = useState(false);
  const [saved, setSaved] = useState<{ scope: string | undefined; booking: BookingWorkspaceItem } | null>(null);
  const authorityKey = `${owner}:${canManage ? "manage" : "view"}`;
  const [previousAuthority, setPreviousAuthority] = useState(authorityKey);
  if (previousAuthority !== authorityKey) {
    setPreviousAuthority(authorityKey); setSelection(null); setSaved(null); setEditPending(false);
  }
  useEffect(() => {
    const reset = () => { setSelection(null); setSaved(null); setEditPending(false); setExpanded(false); if (row.current) row.current.open = false; };
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    for (const event of events) window.addEventListener(event, reset);
    return () => { for (const event of events) window.removeEventListener(event, reset); };
  }, []);
  const booking = canManage && saved && saved.scope === scope && saved.booking.id === incomingBooking.id && Date.parse(saved.booking.updated_at) > Date.parse(incomingBooking.updated_at) ? saved.booking : incomingBooking;
  const status = booking.normalizedStatus;
  const active = ["pending", "confirmed", "checked_in", "in_service"].includes(status);
  const editAllowed = canManage && !booking.posTicket && !booking.pos_ticket_id && !["completed", "cancelled", "no_show"].includes(status);
  const editing = view === "edit" && editAllowed;
  const editingCallback = useRef(onEditingChange);
  useLayoutEffect(() => { editingCallback.current = onEditingChange; });
  useLayoutEffect(() => { editingCallback.current?.(editing); return () => editingCallback.current?.(false); }, [editing]);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(booking.subtotal);
  function open(next: "details" | "edit") {
    if (editPending) return;
    setSelection({ owner, view: next }); if (row.current) row.current.open = true;
  }
  return <details ref={row} className="owner-agenda-item" name="owner-appointment" data-busy={editPending || editing} data-booking-id={booking.id} onToggle={event => { if (editing && !event.currentTarget.open) { event.currentTarget.open = true; return; } setExpanded(event.currentTarget.open); }}>
    <summary className="owner-agenda-row" aria-label={translate(`Appointment for ${getCustomerDisplayName(booking.customer ?? {})}`)} onClick={event => { if (editing) { event.preventDefault(); if (row.current) row.current.open = true; } }}>
      <OwnerAgendaCells startAt={booking.start_at} timezone={timezone} staffNames={booking.assignedStaffNames}
        serviceNames={booking.serviceNames} customerName={getCustomerDisplayName(booking.customer ?? {})}
        details={<>{booking.durationMinutes} <WorkspaceText text="min" /> · {money}</>}
        status={!active || booking.posTicket ? <WorkspaceText text={bookingStatusLabel(appointmentState(status, booking.start_at, now), booking.no_show_kind)} /> : null} />
      <AppointmentRowMenu booking={booking} canManage={canManage && !editing} disabled={editing} timezone={timezone} relatedActions={relatedMenuActions} onDetails={() => open("details")} onQuickEdit={editAllowed ? () => open("edit") : undefined}
        onCommitted={(command, result) => command === "confirm" && canApplyBookingConfirmation(booking, booking.updated_at, result.committedBooking)
          && onConfirmed?.(result.committedBooking, booking.updated_at) === true} />
    </summary>
    {expanded || editing ? <div className="owner-agenda-expanded">
      {editing ? <AppointmentRowQuickEditor booking={booking} timezone={timezone} onPendingChange={setEditPending} onBack={() => setSelection({ owner, view: "details" })} onSaved={next => { setSaved({ scope, booking: next }); setSelection({ owner, view: "details" }); onSaved?.(next); }} />
        : <OwnerAppointmentInlineDetails booking={booking} timezone={timezone} canManage={canManage} inspiration={inspiration} relatedActions={relatedActions} />}
    </div> : null}
  </details>;
}
