"use client";

import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CompactFilters, dismissCompactFilters } from "@/components/compact-filters";
import { useExperienceScope } from "@/components/experience-scope";
import { useOverlayPortalHost, useTransientOverlay } from "@/components/overlay-dismissal";
import { useDialogViewport } from "@/components/use-dialog-viewport";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { useBookingClock } from "@/components/booking-ui/use-booking-clock";
import { confirmNoShowHistory } from "@/components/booking-ui/no-show-confirmation";
import { getCustomerDisplayName } from "@/lib/customer-identity";
import { appointmentCommittedBooking } from "@/lib/appointment-edit-draft";
import { bookingStatusLabel } from "@/lib/booking-no-show";
import type { BookingWorkspaceItem } from "@/lib/bookings";
import { runBookingStatusAction, type BookingActionResult } from "./actions";
import { AppointmentServicesEditor, type AppointmentServicesEditorHandle } from "./appointment-services-editor";
import styles from "./appointment-row-menu.module.css";

export type AppointmentRowCommand = "confirm" | "cancel" | "mark_no_show" | "mark_no_show_excused";
type Props = {
  booking: BookingWorkspaceItem;
  canManage: boolean;
  timezone: string;
  onDetails: () => void;
  onQuickEdit?: () => void;
  onCommitted?: (command: AppointmentRowCommand, result: BookingActionResult) => boolean | void;
  disabled?: boolean;
  relatedActions?: ReactNode;
};
type Operation = { owner: string; command: AppointmentRowCommand; version: string; note: string; review: boolean };

export function appointmentRowActions(booking: BookingWorkspaceItem, canManage: boolean, now: number) {
  const status = booking.normalizedStatus;
  const ticketed = Boolean(booking.posTicket || booking.pos_ticket_id);
  const terminal = ["completed", "cancelled", "no_show"].includes(status);
  return {
    edit: canManage && !terminal && !ticketed,
    confirm: canManage && !ticketed && status === "pending" && booking.payment_status !== "pending",
    cancel: canManage && !ticketed && ["pending", "confirmed", "checked_in"].includes(status),
    noShow: canManage && !ticketed && (status === "no_show" || (now > 0 && Date.parse(booking.start_at) <= now && ["pending", "confirmed"].includes(status))),
  };
}

function commandLabel(command: AppointmentRowCommand) {
  return command === "confirm" ? "Confirm" : command === "cancel" ? "Cancel appointment" : command === "mark_no_show_excused" ? "No-show with reason" : "No-show";
}

/** The menu opens from data already on the board. Only an explicit mutation contacts the server. */
export function AppointmentRowMenu({ booking, canManage, timezone, onDetails, onQuickEdit, onCommitted, disabled = false, relatedActions }: Props) {
  const translate = useWorkspaceTranslation(), router = useRouter();
  const scope = useExperienceScope()?.context.scope;
  const owner = `${scope ?? "unavailable"}:${booking.id}`;
  const now = useBookingClock();
  const allowed = appointmentRowActions(booking, canManage, now);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [feedback, setFeedback] = useState<{ owner: string; result: BookingActionResult } | null>(null);
  const [acknowledged, setAcknowledged] = useState<{ owner: string; version: string } | null>(null);
  const [busyOwner, setBusyOwner] = useState<string | null>(null);
  const busy = busyOwner === owner;
  const running = useRef(false), sequence = useRef(0), active = useRef(false);
  const reviewController = useRef<AbortController | null>(null);
  const latest = useRef({ owner, canManage, version: booking.updated_at });
  const callbacks = useRef({ onDetails, onQuickEdit, onCommitted });
  useLayoutEffect(() => { latest.current = { owner, canManage, version: booking.updated_at }; callbacks.current = { onDetails, onQuickEdit, onCommitted }; });
  useLayoutEffect(() => {
    active.current = true;
    // This is a mutation generation counter, not a DOM ref to capture at setup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { active.current = false; sequence.current++; running.current = false; reviewController.current?.abort(); };
  }, [owner]);
  const reset = () => { reviewController.current?.abort(); sequence.current++; running.current = false; setBusyOwner(null); setOperation(null); setFeedback(null); };
  useTransientOverlay(reset, true, true);
  useEffect(() => {
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    const clear = () => { reviewController.current?.abort(); sequence.current++; running.current = false; setBusyOwner(null); setOperation(null); setFeedback(null); setAcknowledged(null); };
    for (const event of events) window.addEventListener(event, clear);
    return () => { for (const event of events) window.removeEventListener(event, clear); };
  }, []);
  const currentOperation = operation?.owner === owner && canManage ? operation : null;
  const result = feedback?.owner === owner ? feedback.result : null;
  const waitingForVersion = acknowledged?.owner === owner && acknowledged.version === booking.updated_at;
  const changed = Boolean(currentOperation && currentOperation.version !== booking.updated_at);
  const valid = (command: AppointmentRowCommand) => command === "confirm" ? allowed.confirm : command === "cancel" ? allowed.cancel : allowed.noShow;
  const currentOwner = (epoch: number) => active.current && epoch === sequence.current && latest.current.owner === owner && latest.current.canManage;

  function run(command: AppointmentRowCommand, note = "", expected = booking.updated_at) {
    if (disabled || running.current || waitingForVersion || !valid(command) || expected !== latest.current.version) return;
    running.current = true;
    const epoch = ++sequence.current;
    const controller = new AbortController();
    reviewController.current?.abort(); reviewController.current = controller;
    setBusyOwner(owner); setFeedback(null);
    void (async () => {
      try {
        const input = { bookingId: booking.id, expectedUpdatedAt: expected, command, reason: note };
        let response = await runBookingStatusAction(input);
        if (!currentOwner(epoch)) return;
        if (command === "confirm" && response.noShowHistory?.length) {
          if (!await confirmNoShowHistory(response.noShowHistory, controller.signal)) return;
          if (!currentOwner(epoch) || controller.signal.aborted || latest.current.version !== expected) return;
          response = await runBookingStatusAction({ ...input, acknowledgeNoShow: true });
          if (!currentOwner(epoch)) return;
        }
        setFeedback({ owner, result: response });
        if (response.ok) {
          setAcknowledged({ owner, version: expected }); setOperation(null);
          const projected = callbacks.current.onCommitted?.(command, response) === true;
          if (command !== "confirm" || !projected) router.refresh();
        } else if (response.code === "conflict") {
          setOperation(current => current?.owner === owner ? { ...current, review: true } : { owner, command, version: expected, note, review: true });
        }
      } catch {
        if (currentOwner(epoch)) setFeedback({ owner, result: { ok: false, message: "Could not update this appointment. Your note is kept. Please try again." } });
      } finally {
        if (epoch === sequence.current) { running.current = false; setBusyOwner(null); }
      }
    })();
  }

  function choose(button: HTMLButtonElement, action: "details" | "edit" | AppointmentRowCommand) {
    if (disabled || running.current) return;
    dismissCompactFilters(button);
    if (action === "details") { callbacks.current.onDetails(); return; }
    if (action === "edit") { if (allowed.edit && !waitingForVersion) callbacks.current.onQuickEdit?.(); return; }
    if (!valid(action) || waitingForVersion) return;
    if (action === "confirm") run(action);
    else { setFeedback(null); setOperation({ owner, command: action, version: booking.updated_at, note: "", review: false }); }
  }

  return <span className={styles.root} inert={disabled || undefined} data-appointment-row-menu data-pending={busy} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <CompactFilters label={translate(`Appointment actions for ${getCustomerDisplayName(booking.customer ?? {})}`)} icon={<span aria-hidden="true">⋯</span>}>
      <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={event => choose(event.currentTarget, "details")}><WorkspaceText text="Details" /></button>
        {onQuickEdit && allowed.edit ? <button type="button" disabled={busy || waitingForVersion} onClick={event => choose(event.currentTarget, "edit")}><WorkspaceText text="Quick edit" /></button> : null}
        {allowed.confirm ? <button type="button" disabled={busy || waitingForVersion} onClick={event => choose(event.currentTarget, "confirm")}><WorkspaceText text="Confirm" /></button> : null}
        {relatedActions ? <div className={styles.relatedActions} inert={busy || waitingForVersion || undefined}>{relatedActions}</div> : null}
        {allowed.cancel ? <button type="button" className={styles.destructive} disabled={busy || waitingForVersion} onClick={event => choose(event.currentTarget, "cancel")}><WorkspaceText text="Cancel appointment" /></button> : null}
        {allowed.noShow ? <><button type="button" className={styles.destructive} disabled={busy || waitingForVersion} onClick={event => choose(event.currentTarget, "mark_no_show")}><WorkspaceText text="No-show" /></button><button type="button" className={styles.destructive} disabled={busy || waitingForVersion} onClick={event => choose(event.currentTarget, "mark_no_show_excused")}><WorkspaceText text="No-show with reason" /></button></> : null}
        {booking.payment_status === "pending" ? <p className={styles.feedback}><WorkspaceText text="Awaiting deposit. Open Details to review the payment link." /></p> : null}
        {waitingForVersion ? <p className={styles.feedback} role="status"><WorkspaceText text="Saved. Checking the latest appointment…" /><button type="button" onClick={() => router.refresh()}><WorkspaceText text="Check again" /></button></p> : null}
      </div>
    </CompactFilters>
    {result && !currentOperation ? <span className={styles.message} role={result.ok ? "status" : "alert"}><WorkspaceText text={result.message} /></span> : null}
    {currentOperation ? <AppointmentOperationPrompt key={`${owner}:${currentOperation.command}`} booking={booking} timezone={timezone} command={currentOperation.command} note={currentOperation.note} pending={busy} changed={changed || currentOperation.review} error={result?.ok === false ? result.message : ""}
      onNote={note => setOperation(current => current ? { ...current, note } : null)}
      onReview={() => { router.refresh(); if (currentOperation.version !== booking.updated_at) { setOperation(current => current ? { ...current, version: booking.updated_at, review: false } : null); setFeedback(null); } }}
      canSubmit={valid(currentOperation.command) && !waitingForVersion}
      onClose={() => { if (!running.current) { setOperation(null); setFeedback(null); } }}
      onSubmit={() => run(currentOperation.command, currentOperation.note, currentOperation.version)} /> : null}
  </span>;
}

function AppointmentOperationPrompt({ booking, timezone, command, note, pending, changed, error, canSubmit, onNote, onReview, onClose, onSubmit }: {
  booking: BookingWorkspaceItem; timezone: string; command: AppointmentRowCommand; note: string; pending: boolean; changed: boolean; error: string; canSubmit: boolean;
  onNote: (note: string) => void; onReview: () => void; onClose: () => void; onSubmit: () => void;
}) {
  const translate = useWorkspaceTranslation(), host = useOverlayPortalHost();
  const ref = useRef<HTMLDialogElement>(null), title = useId();
  useDialogViewport(ref, Boolean(host), "sheet");
  useLayoutEffect(() => {
    const node = ref.current; if (!node || !host) return;
    const opener = document.activeElement; node.showModal();
    return () => { node.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [host]);
  if (!host) return null;
  const label = commandLabel(command);
  return createPortal(<dialog ref={ref} className={styles.prompt} aria-labelledby={title} onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pending) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); if (!pending && !changed && canSubmit && (command !== "mark_no_show_excused" || note.trim())) onSubmit(); }}>
      <header><h2 id={title}><WorkspaceText text={label} />?</h2><button type="button" aria-label={translate("Close")} disabled={pending} onClick={onClose}>×</button></header>
      <p>{getCustomerDisplayName(booking.customer ?? {})}</p><p>{new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(booking.start_at))}</p>
      <p>{booking.serviceNames.join(" / ")}</p>
      <label><WorkspaceText text={command === "mark_no_show_excused" ? "Reason (required)" : "Reason or note (optional)"} /><textarea autoFocus rows={2} maxLength={2000} required={command === "mark_no_show_excused"} value={note} disabled={pending} onChange={event => onNote(event.target.value)} /></label>
      {Number(booking.deposit_paid_cents) > 0 ? <p><WorkspaceText text="The existing deposit stays recorded. This action does not issue a refund." /></p> : null}
      {changed ? <p role="alert"><WorkspaceText text="This appointment changed. Your note is kept. Review the latest appointment before saving." /><button type="button" disabled={pending} onClick={onReview}><WorkspaceText text="Review latest" /></button></p> : null}
      {error ? <p role="alert"><WorkspaceText text={error} /></p> : null}
      {!canSubmit && !changed ? <p role="status"><WorkspaceText text="This action is no longer available for this appointment." /></p> : null}
      <footer><button type="button" disabled={pending} onClick={onClose}><WorkspaceText text="Back" /></button><button type="submit" className={styles.destructive} disabled={pending || changed || !canSubmit || command === "mark_no_show_excused" && !note.trim()}><WorkspaceText text={pending ? "Saving…" : label} /></button></footer>
    </form>
  </dialog>, host);
}

/** Inline host for the existing canonical editor, including draft, preview and save safeguards. */
export function AppointmentRowQuickEditor({ ref, booking, timezone, onBack, onSaved, onPendingChange }: {
  ref?: Ref<AppointmentServicesEditorHandle>; booking: BookingWorkspaceItem; timezone: string; onBack: () => void; onSaved: (booking: BookingWorkspaceItem) => void; onPendingChange?: (pending: boolean) => void;
}) {
  const scope = useExperienceScope()?.context.scope;
  const editor = useRef<AppointmentServicesEditorHandle>(null);
  const [pending, setPending] = useState(false);
  const latest = useRef({ scope, bookingId: booking.id, onSaved });
  useLayoutEffect(() => { latest.current = { scope, bookingId: booking.id, onSaved }; });
  useImperativeHandle(ref, () => ({ requestBack: () => editor.current?.requestBack(), isPending: () => editor.current?.isPending() ?? false }));
  return <section className={styles.quickEditor} data-testid="appointment-inline-edit" aria-label="Quick edit appointment">
    <header><h2><WorkspaceText text="Quick edit" /></h2><button type="button" disabled={pending} onClick={() => editor.current?.requestBack()}><WorkspaceText text="Back" /></button></header>
    <AppointmentServicesEditor key={`${scope}:${booking.id}`} ref={editor} booking={booking} timezone={timezone} statusLabel={bookingStatusLabel(booking.normalizedStatus, booking.no_show_kind)} onBack={onBack}
      onPendingChange={value => { setPending(value); onPendingChange?.(value); }}
      onSaved={(committed, staff) => { if (latest.current.scope === scope && latest.current.bookingId === booking.id) latest.current.onSaved(appointmentCommittedBooking(booking, committed, staff)); }} />
  </section>;
}
