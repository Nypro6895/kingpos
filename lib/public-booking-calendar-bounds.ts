type CalendarWindowSettings = {
  onlineBookingWindowEnabled?: boolean;
  minimumLeadTimeMinutes: number;
  maximumAdvanceWindowDays: number;
  timezoneIana: string;
};

function salonDate(value: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone,
  }).formatToParts(new Date(value));
  const read = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

export function publicBookingCalendarBounds(settings: CalendarWindowSettings | null, now = Date.now()) {
  const timezone = settings?.timezoneIana ?? "UTC";
  if (!settings?.onlineBookingWindowEnabled) {
    // Legacy explicit-date booking has no maximum; its search horizon is not a policy.
    return { minDate: salonDate(now, timezone), maxDate: undefined, minStart: undefined, maxStart: undefined };
  }
  const minStart = Math.max(now + 1, now + settings.minimumLeadTimeMinutes * 60_000);
  const maxStart = now + settings.maximumAdvanceWindowDays * 86_400_000;
  return { minDate: salonDate(minStart, timezone), maxDate: salonDate(maxStart, timezone), minStart, maxStart };
}

export function clampPublicBookingCalendarDate(date: string, settings: CalendarWindowSettings | null, now = Date.now()) {
  if (!settings?.onlineBookingWindowEnabled) return date;
  const bounds = publicBookingCalendarBounds(settings, now);
  const parsed = Date.parse(`${date}T12:00:00Z`);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
  if (!valid || date < bounds.minDate) return bounds.minDate;
  return bounds.maxDate && date > bounds.maxDate ? bounds.maxDate : date;
}

export function publicBookingCalendarStartAllowed(startAt: string, settings: CalendarWindowSettings | null, now = Date.now()) {
  if (!settings?.onlineBookingWindowEnabled) return true;
  const start = Date.parse(startAt);
  return Number.isFinite(start) && start > now && start >= now + settings.minimumLeadTimeMinutes * 60_000 && start <= now + settings.maximumAdvanceWindowDays * 86_400_000;
}
