import type { BookingWorkspaceOptions } from "./bookings";
import { bookingHintStaff } from "./booking-slot-hints";

export type OwnerAppointmentDraftLine = { serviceId: string; staffId: string; parentServiceId?: string | null };

export function ownerAppointmentIsAddOn(service: BookingWorkspaceOptions["services"][number]) {
  return Boolean(service.booking_parent_service_id || service.booking_add_on_group || /^add[\s-]?ons?$/i.test(service.category?.trim() ?? ""));
}

export function ownerAppointmentAddOns(options: BookingWorkspaceOptions, parentServiceId: string) {
  const parent = options.services.find(service => service.id === parentServiceId && service.is_active);
  if (!parent) return [];
  return options.services.filter(service => service.is_active && service.salon_id === parent.salon_id && service.id !== parent.id
    && (service.booking_parent_service_id === parentServiceId || options.addOnLinks?.some(link => link.is_active
      && link.parent_service_id === parentServiceId && link.add_on_service_id === service.id)));
}

export function ownerAppointmentInitialDate(
  prefill: { calendarDate?: string; startLocal?: string | null } | null,
  calendarDate: string,
) {
  // A fresh calendar entry retains the day being viewed. Only an explicit
  // request/slot carries a time; opening the editor does not choose one.
  if (prefill?.calendarDate) return { date: prefill.calendarDate, time: "" };
  return {
    date: prefill?.startLocal?.slice(0, 10) || calendarDate,
    time: prefill?.startLocal?.slice(11, 16) || "",
  };
}

export function ownerAppointmentLinesForDate(
  options: BookingWorkspaceOptions,
  lines: OwnerAppointmentDraftLine[],
  date: string,
) {
  const primary = lines.map(line => line.staffId && !bookingHintStaff(options, line.serviceId, date).some(staff => staff.id === line.staffId)
    ? { ...line, staffId: "" } : line);
  return primary.map(line => line.parentServiceId ? {...line, staffId: primary.find(parent => !parent.parentServiceId
    && parent.serviceId === line.parentServiceId)?.staffId ?? ""} : line);
}

export function ownerAppointmentEstimate(
  options: BookingWorkspaceOptions,
  lines: OwnerAppointmentDraftLine[],
  date: string,
  cleanupBufferMinutes: number,
) {
  let serviceMinutes = 0, cleanupMinutes = 0, price = 0;
  for (const line of lines) {
    const service = options.services.find(row => row.id === line.serviceId && row.is_active);
    if (!service) continue;
    const assignment = options.assignments.find(row => row.is_active && row.salon_id === service.salon_id
      && row.service_id === service.id && row.staff_id === line.staffId
      && (!row.effective_start_date || row.effective_start_date <= date)
      && (!row.effective_end_date || row.effective_end_date >= date)
      && bookingHintStaff(options, service.id, date).some(staff => staff.id === line.staffId));
    serviceMinutes += Number(assignment?.custom_duration_minutes ?? service.duration_minutes);
    cleanupMinutes += Math.max(0, cleanupBufferMinutes);
    price += Number(assignment?.custom_price ?? service.base_price ?? 0);
  }
  return { serviceMinutes, cleanupMinutes, durationMinutes: serviceMinutes + cleanupMinutes, price };
}
