import type { BookingSettings } from "@/types/booking";

export type BookingWindowSettings = Pick<BookingSettings,
  "online_booking_window_enabled" | "minimum_lead_time_minutes" | "maximum_advance_window_days">;

export function initialBookingWindow(settings: BookingWindowSettings) {
  const enabled = settings.online_booking_window_enabled === true;
  // A value saved before the opt-in was introduced was not enforced. Never
  // silently activate those legacy values when the owner first opts in.
  const minutes = enabled ? settings.minimum_lead_time_minutes : 120;
  const unit = minutes > 0 && minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
  return { enabled, unit, notice: String(minutes / unit), days: String(enabled ? settings.maximum_advance_window_days : 60) };
}

export function readBookingWindow(form: FormData, current: BookingWindowSettings) {
  const enabled = form.has("online_booking_window_enabled");
  const unit = Number(form.get("booking_notice_unit"));
  const notice = String(form.get("booking_notice") ?? "").trim();
  const days = String(form.get("booking_window_days") ?? "").trim();
  const minimum = enabled ? Number(notice) * unit : current.minimum_lead_time_minutes;
  const maximum = enabled ? Number(days) : current.maximum_advance_window_days;
  if (enabled && (![1, 60, 1440].includes(unit) || !notice || !days || !Number.isInteger(Number(notice)) ||
      !validOnlineBookingWindow(minimum, maximum))) {
    throw new Error("Choose a notice period of 0–7 days and a longer booking window of 1–730 days.");
  }
  const changed = enabled !== (current.online_booking_window_enabled === true) ||
    minimum !== current.minimum_lead_time_minutes || maximum !== current.maximum_advance_window_days;
  return {
    ...(changed ? { onlineBookingWindowEnabled: enabled } : {}),
    minimumLeadTimeMinutes: minimum,
    maximumAdvanceWindowDays: maximum,
  };
}

export function validOnlineBookingWindow(minutes: number, days: number) {
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 10080 &&
    Number.isInteger(days) && days >= 1 && days <= 730 && minutes < days * 1440;
}
