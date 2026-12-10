import type { BookingWorkspaceItem, BookingWorkspaceOptions } from "./bookings";
import { ownerAppointmentIsAddOn } from "./owner-appointment-draft";

export type OwnerCalendarStart = { startLocal: string; staffId?: string | null };
export type OwnerRepeatPrefill = {
  customerId: string;
  customer: NonNullable<BookingWorkspaceItem["customer"]>;
  lines: { serviceId: string; staffId: string; parentServiceId?: string }[];
};

/** Repeating an appointment copies identities, never its old schedule, price,
 * confirmation, payment, notes, ticket or idempotency key. */
export function prepareOwnerBookAgain(booking: BookingWorkspaceItem, options: BookingWorkspaceOptions, date: string):
  | { ok: true; prefill: OwnerRepeatPrefill }
  | { ok: false; message: string } {
  const customer = options.customers.find(row => row.id === booking.customer_id)
    ?? (booking.customer?.id === booking.customer_id ? booking.customer : null);
  if (!customer) return { ok: false, message: "This customer profile is unavailable. Choose their current profile in New appointment." };
  const previous = booking.lines.filter(line => line.line_status !== "cancelled").slice().sort((a, b) => a.display_order - b.display_order);
  if (!previous.length) return { ok: false, message: "This appointment has no services to repeat. Choose services in New appointment." };
  if (previous.some(line => !line.service_id || line.line_type === "custom" || Number(line.quantity ?? 1) !== 1)) {
    return { ok: false, message: "This appointment includes a custom or repeated service. Choose its services in New appointment." };
  }
  const services = previous.map(line => options.services.find(service => service.id === line.service_id && service.is_active && service.salon_id === booking.salon_id));
  const missing = services.findIndex(service => !service);
  if (missing !== -1) return { ok: false, message: `${previous[missing].service_name_snapshot || "A previous service"} is no longer available. Choose services in New appointment.` };
  const selected = new Set(previous.map(line => line.service_id!));
  const qualified = (serviceId: string, staffId: string) => options.staff.some(staff => staff.id === staffId && staff.is_active && staff.salon_id === booking.salon_id)
    && options.assignments.some(assignment => assignment.salon_id === booking.salon_id && assignment.service_id === serviceId && assignment.staff_id === staffId && assignment.is_active
      && (!assignment.effective_start_date || assignment.effective_start_date <= date)
      && (!assignment.effective_end_date || assignment.effective_end_date >= date));
  const lines: OwnerRepeatPrefill["lines"] = [];
  for (let index = 0; index < previous.length; index++) {
    const line = previous[index], service = services[index]!;
    const oldParent = line.parent_booking_line_id ? previous.find(parent => parent.id === line.parent_booking_line_id)?.service_id : null;
    const parentId = oldParent ?? service.booking_parent_service_id ?? null;
    if ((line.line_type === "add_on" || ownerAppointmentIsAddOn(service)) && !parentId) {
      return { ok: false, message: `${service.name} needs a primary service. Choose services in New appointment.` };
    }
    if (parentId && (!selected.has(parentId) || parentId === service.id || (service.booking_parent_service_id && service.booking_parent_service_id !== parentId)
      || (!service.booking_parent_service_id && !options.addOnLinks?.some(link => link.parent_service_id === parentId && link.add_on_service_id === service.id && link.is_active)))) {
      return { ok: false, message: `The options for ${service.name} have changed. Choose services in New appointment.` };
    }
    const previousStaff = line.assigned_staff_id ?? "";
    lines.push({ serviceId: service.id, staffId: previousStaff && qualified(service.id, previousStaff) ? previousStaff : "", ...(parentId ? { parentServiceId: parentId } : {}) });
  }
  if (!lines.some(line => !line.parentServiceId)) return { ok: false, message: "Choose a primary service in New appointment before adding extras." };
  if (new Set(lines.map(line => `${line.parentServiceId ?? "primary"}:${line.serviceId}`)).size !== lines.length) return { ok: false, message: "This appointment repeats the same service for one main service. Choose its services in New appointment." };
  for (const line of lines) if (line.parentServiceId) {
    const parent = lines.find(candidate => candidate.serviceId === line.parentServiceId && !candidate.parentServiceId);
    if (!parent) return { ok: false, message: "The primary service for an add-on is unavailable. Choose services in New appointment." };
    line.staffId = parent.staffId;
  }
  for (const parent of lines.filter(line => !line.parentServiceId)) {
    const single = lines.filter(line => line.parentServiceId === parent.serviceId && options.services.find(service => service.id === line.serviceId)?.booking_add_on_group === "one");
    if (single.length > 1) return { ok: false, message: "The add-on choices have changed. Choose one current option in New appointment." };
  }
  return { ok: true, prefill: { customerId: customer.id, customer, lines } };
}

export function ownerCalendarStaffPage(staff: BookingWorkspaceOptions["staff"], selected: string, page: number, count: number) {
  const active = staff.filter(member => member.is_active);
  if (selected !== "all") return { members: active.filter(member => member.id === selected), page: 0, pages: 1, total: active.length };
  const pages = Math.max(1, Math.ceil(active.length / Math.max(1, count)));
  const safePage = Math.min(Math.max(0, page), pages - 1);
  return { members: active.slice(safePage * count, (safePage + 1) * count), page: safePage, pages, total: active.length };
}

/** Staff columns reserve only that professional's actual line times. Legacy
 * appointments without line schedules retain their whole appointment span. */
export function ownerCalendarProfessionalIntervals(booking: BookingWorkspaceItem, staffId: string) {
  const lines = booking.lines.filter(line => line.line_status !== "cancelled" && line.assigned_staff_id === staffId);
  const complete = lines.length > 0 && lines.every(line => line.scheduled_start_at && line.scheduled_end_at
    && Number.isFinite(Date.parse(line.scheduled_start_at)) && Date.parse(line.scheduled_end_at) > Date.parse(line.scheduled_start_at));
  const intervals = complete ? lines.map(line => ({ startAt: line.scheduled_start_at!, endAt: line.scheduled_end_at! }))
    : [{ startAt: booking.start_at, endAt: booking.end_at }];
  const merged: typeof intervals = [];
  for (const interval of intervals.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))) {
    const last = merged.at(-1);
    if (last && Date.parse(interval.startAt) <= Date.parse(last.endAt)) {
      if (Date.parse(interval.endAt) > Date.parse(last.endAt)) last.endAt = interval.endAt;
    } else merged.push({ ...interval });
  }
  return merged;
}
