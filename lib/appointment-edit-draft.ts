import type { BookingWorkspaceItem } from "./bookings";
import type { BookingEditCommittedPlan, BookingEditContext, BookingEditDraft } from "@/types/booking-edit";

export type AppointmentEditDraftState = {
  startLocal: string;
  publicNotes: string;
  internalNotes: string;
  overrideReason: string;
  lines: BookingEditDraft["lines"];
};

export function appointmentLocalInput(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const part = (name: string) => parts.find(item => item.type === name)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

/** Drafts contain identity/selection only. Prices, duration and schedules remain server-owned. */
export function appointmentEditDraftFor(booking: BookingWorkspaceItem, timezone: string): AppointmentEditDraftState {
  return {
    startLocal: appointmentLocalInput(booking.start_at, timezone),
    publicNotes: booking.public_notes ?? booking.notes ?? "",
    internalNotes: booking.internal_notes ?? "",
    overrideReason: "",
    lines: booking.lines.filter(line => !["cancelled", "no_show"].includes(line.line_status)).map(line => ({ key: line.id, lineId: line.id, serviceId: line.service_id, staffId: line.assigned_staff_id, ...(line.parent_booking_line_id ? { parentKey: line.parent_booking_line_id } : {}) })),
  };
}

export function appointmentEditPayload(draft: AppointmentEditDraftState, baseline: AppointmentEditDraftState): BookingEditDraft {
  return {
    lines: draft.lines,
    ...(draft.startLocal !== baseline.startLocal ? { startLocal: draft.startLocal } : {}),
    ...(draft.publicNotes !== baseline.publicNotes ? { publicNotes: draft.publicNotes } : {}),
    ...(draft.internalNotes !== baseline.internalNotes ? { internalNotes: draft.internalNotes } : {}),
    ...(draft.overrideReason.trim() ? { overrideReason: draft.overrideReason.trim() } : {}),
  };
}

export function appointmentEditMaterial(draft: AppointmentEditDraftState, baseline: AppointmentEditDraftState) {
  return draft.startLocal !== baseline.startLocal || JSON.stringify(draft.lines) !== JSON.stringify(baseline.lines);
}
export function appointmentEditDirty(draft: AppointmentEditDraftState, baseline: AppointmentEditDraftState) {
  return appointmentEditMaterial(draft, baseline) || draft.publicNotes !== baseline.publicNotes || draft.internalNotes !== baseline.internalNotes || draft.overrideReason !== baseline.overrideReason;
}

export function appointmentDraftBranch(lines: BookingEditDraft["lines"], key: string) {
  const keys = new Set([key]);
  for (let pass = 0; pass < lines.length; pass++) {
    const before = keys.size;
    for (const line of lines) if (line.parentKey && keys.has(line.parentKey)) keys.add(line.key);
    if (keys.size === before) break;
  }
  return keys;
}

export function removeAppointmentDraftLine(lines: BookingEditDraft["lines"], key: string) {
  const branch = appointmentDraftBranch(lines, key);
  const next = lines.filter(line => !branch.has(line.key));
  return next.some(line => !line.parentKey) ? next : lines;
}

export function replaceAppointmentDraftService(lines: BookingEditDraft["lines"], key: string, serviceId: string, allowedAddOnIds: readonly string[], newKey: string, savedLine?: BookingEditDraft["lines"][number]) {
  const original = lines.find(line => line.key === key);
  if (!original || original.parentKey || original.serviceId === serviceId) return lines;
  const removed = new Set<string>();
  for (const child of lines.filter(line => line.parentKey === key)) {
    if (!child.serviceId || !allowedAddOnIds.includes(child.serviceId)) for (const id of appointmentDraftBranch(lines, child.key)) removed.add(id);
  }
  const nextRoot = savedLine?.serviceId === serviceId ? { ...savedLine, staffId: original.staffId } : { key: newKey, serviceId, staffId: original.staffId };
  return lines.filter(line => !removed.has(line.key)).map(line => line.key === key
    ? nextRoot
    : line.parentKey === key ? { ...line, parentKey: nextRoot.key } : line);
}

export function assignAppointmentDraftStaff(lines: BookingEditDraft["lines"], key: string, staffId: string | null) {
  const branch = appointmentDraftBranch(lines, key);
  return lines.map(line => branch.has(line.key) ? { ...line, staffId } : line);
}

export function setAppointmentDraftAddon(lines: BookingEditDraft["lines"], parentKey: string, serviceId: string, oneGroupIds: readonly string[], newKey: string) {
  const parent = lines.find(line => line.key === parentKey);
  if (!parent || parent.parentKey) return lines;
  const existing = lines.find(line => line.parentKey === parentKey && line.serviceId === serviceId);
  if (existing) return removeAppointmentDraftLine(lines, existing.key);
  const removed = new Set<string>();
  if (oneGroupIds.includes(serviceId)) for (const child of lines.filter(line => line.parentKey === parentKey && line.serviceId && oneGroupIds.includes(line.serviceId))) for (const id of appointmentDraftBranch(lines, child.key)) removed.add(id);
  const next = lines.filter(line => !removed.has(line.key));
  const index = next.findIndex(line => line.key === parentKey);
  let insertAt = index + 1;
  while (insertAt < next.length && next[insertAt].parentKey === parentKey) insertAt++;
  return [...next.slice(0, insertAt), { key: newKey, serviceId, staffId: parent.staffId, parentKey }, ...next.slice(insertAt)];
}

/** Paint only the acknowledged canonical result while a slower RSC refresh catches up. */
export function appointmentCommittedBooking(booking: BookingWorkspaceItem, committed: BookingEditCommittedPlan, staff: BookingEditContext["staff"]): BookingWorkspaceItem {
  if (committed.booking.id !== booking.id || committed.booking.salonId !== booking.salon_id || !Number.isFinite(Date.parse(committed.booking.expectedUpdatedAt)) || committed.lines.some(line => !line.lineId)) throw new Error("The saved appointment details could not be checked.");
  const names = new Map(staff.map(person => [person.id, person.name]));
  const lines = committed.lines.map((line, index) => {
    const previous = booking.lines.find(item => item.id === line.lineId);
    return {
      id: line.lineId!, salon_id: booking.salon_id, booking_id: booking.id, parent_booking_line_id: line.parentKey,
      line_type: line.lineType, service_id: line.serviceId, service_name_snapshot: line.name, service_category_snapshot: line.category,
      service_description_snapshot: line.description, unit_price: line.unitPrice, quantity: line.quantity, line_total: line.lineTotal,
      duration_minutes: line.durationMinutes, cleanup_buffer_minutes: line.cleanupBufferMinutes, display_order: index,
      assigned_staff_id: line.staffId, scheduled_start_at: line.startAt, scheduled_end_at: line.endAt,
      line_status: previous?.line_status ?? "scheduled" as const, started_at: previous?.started_at ?? null,
      completed_at: previous?.completed_at ?? null, performed_by_staff_id: previous?.performed_by_staff_id ?? null,
      service_note: line.serviceNote, internal_staff_note: line.internalStaffNote,
      line_status_updated_at: previous?.line_status_updated_at ?? null, line_status_updated_by_user_id: previous?.line_status_updated_by_user_id ?? null,
      overbooking_override_reason: previous?.overbooking_override_reason ?? null, overbooking_override_by_user_id: previous?.overbooking_override_by_user_id ?? null,
      overbooking_override_at: previous?.overbooking_override_at ?? null, created_at: previous?.created_at ?? committed.booking.expectedUpdatedAt,
      updated_at: committed.booking.expectedUpdatedAt, assignedStaffName: line.staffId ? names.get(line.staffId) ?? previous?.assignedStaffName ?? null : null,
      performedByStaffName: previous?.performedByStaffName ?? null,
    };
  });
  const assignedStaffNames = [...new Set(lines.map(line => line.assignedStaffName).filter((name): name is string => Boolean(name)))];
  const first = lines.find(line => line.assigned_staff_id);
  return {
    ...booking, updated_at: committed.booking.expectedUpdatedAt, start_at: committed.startAt, end_at: committed.endAt,
    status: committed.booking.status as BookingWorkspaceItem["status"], normalizedStatus: (committed.booking.status === "scheduled" ? "confirmed" : committed.booking.status) as BookingWorkspaceItem["normalizedStatus"],
    confirmation_status: committed.booking.confirmationStatus as BookingWorkspaceItem["confirmation_status"],
    public_notes: committed.booking.publicNotes, notes: committed.booking.publicNotes, internal_notes: committed.booking.internalNotes,
    lines, subtotal: committed.total, durationMinutes: (Date.parse(committed.endAt) - Date.parse(committed.startAt)) / 60000,
    serviceNames: lines.map(line => line.service_name_snapshot), assignedStaffNames, staff_id: first?.assigned_staff_id ?? null,
    staff: first?.assigned_staff_id ? { id: first.assigned_staff_id, display_name: first.assignedStaffName ?? "" } : null,
  };
}
