import { bookingDate, bookingMinute } from "./portable-booking-layout";
import { portableBookingTime } from "./portable-booking-time";

export type BookingTimePolicy = {
  autoAssignEnabled?: boolean;
  sameDayBookingEnabled: boolean;
  minimumLeadTimeMinutes: number;
  maximumAdvanceWindowDays: number;
  slotIntervalMinutes: number;
};

export const DEFAULT_BOOKING_TIME_POLICY: BookingTimePolicy = {
  sameDayBookingEnabled: true,
  minimumLeadTimeMinutes: 0,
  maximumAdvanceWindowDays: 60,
  slotIntervalMinutes: 15,
};

function localInput(instant: number, timezone: string) {
  const iso = new Date(instant).toISOString();
  const minute = bookingMinute(iso, timezone);
  return `${bookingDate(iso, timezone)}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function validateBookingStart(startAt: string, _policy: BookingTimePolicy, _timezone: string, now = Date.now()) {
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return "Choose a valid appointment time.";
  if (start <= now) return "Choose a future appointment time. Past times cannot be booked.";
  // Legacy policy fields remain in the DTO for installed clients. All surfaces
  // now use future time plus the same staff/salon availability and conflict checks.
  return null;
}

export function bookingInputBounds(_policy: BookingTimePolicy, timezone: string, now = Date.now()) {
  const earliest = Math.floor(now / 60000) * 60000 + 60000;
  return { min: localInput(earliest, timezone), max: "" };
}

// Suggest a policy-valid starting time; availability is a separate scheduling check.
export function defaultBookingStart(date: string, policy: BookingTimePolicy, timezone: string, now = Date.now()) {
  const bounds = bookingInputBounds(policy, timezone, now);
  let candidate = `${date < bounds.min.slice(0, 10) ? bounds.min.slice(0, 10) : date}T09:00`;
  if (candidate < bounds.min) candidate = bounds.min;
  if (bounds.max && candidate > bounds.max) return "";
  let instant = portableBookingTime(candidate, timezone);
  if (!instant) return "";
  const step = Math.max(1, policy.slotIntervalMinutes);
  const remainder = bookingMinute(instant, timezone) % step;
  if (remainder) instant = new Date(Date.parse(instant) + (step - remainder) * 60000).toISOString();
  return validateBookingStart(instant, policy, timezone, now) ? "" : localInput(Date.parse(instant), timezone);
}
