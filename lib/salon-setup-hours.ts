import type { BookingSettings, StaffAvailabilityRule } from "@/types/booking";
import type { BookingSetupData } from "@/lib/booking-setup";
import type { UpdateBookingSettingsInput } from "@/app/bookings/actions";
import type { SalonOperatingHoursWindow } from "@/types/salon-operating-status";
import { isCatalogAddOn } from "./service-addons";
import { onlineBookingAccessForSave } from "./booking-status";

export type SetupTimeRange = { start: string; end: string };
export type SetupDayHours = { working: SetupTimeRange[]; breaks: SetupTimeRange[] };
export type SetupWeek = Record<number, SetupDayHours>;
export const SETUP_DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

export function emptySetupWeek(): SetupWeek {
  return Object.fromEntries(SETUP_DAYS.map(day => [day, { working: [], breaks: [] }]));
}

export function openingSetupWeek(hours: SalonOperatingHoursWindow[]): SetupWeek {
  const week = emptySetupWeek();
  for (const row of hours) week[row.dayOfWeek]?.working.push({ start: row.opensAtLocal.slice(0, 5), end: row.closesAtLocal.slice(0, 5) });
  return week;
}

export function setupOpeningPayload(week: SetupWeek): SalonOperatingHoursWindow[] {
  return SETUP_DAYS.flatMap(dayOfWeek => week[dayOfWeek].working.map((range, sortOrder) => ({ dayOfWeek, opensAtLocal: range.start, closesAtLocal: range.end, sortOrder })));
}

/** An existing dated/overnight schedule must keep its original authority. Adding
 * an unbounded week beside it can broaden hours, so setup does not replace it. */
export function setupHasAdvancedSchedule(rules: StaffAvailabilityRule[], staffId: string) {
  return rules.some(rule => rule.is_active && (!rule.staff_id || rule.staff_id === staffId) &&
    (rule.effective_start_date || rule.effective_end_date || rule.starts_at_local.slice(0, 5) >= rule.ends_at_local.slice(0, 5)));
}

export function staffSetupWeek(rules: StaffAvailabilityRule[], staffId: string, opening: SetupWeek): SetupWeek {
  const week = emptySetupWeek();
  const active = rules.filter(rule => rule.is_active && !rule.effective_start_date && !rule.effective_end_date);
  const ownWeekExists = active.some(rule => rule.staff_id === staffId && rule.rule_type === "working");
  for (const day of SETUP_DAYS) {
    const scoped = active.filter(rule => rule.day_of_week === day && (!rule.staff_id || rule.staff_id === staffId));
    const ownWorking = scoped.filter(rule => rule.staff_id === staffId && rule.rule_type === "working");
    // Public booking chooses a professional's working rules for the whole week.
    const working = ownWeekExists ? ownWorking : scoped.filter(rule => !rule.staff_id && rule.rule_type === "working");
    const anyWeekExists = active.some(rule => (!rule.staff_id || rule.staff_id === staffId) && rule.rule_type === "working");
    week[day].working = working.length ? working.map(rule => ({ start: rule.starts_at_local.slice(0, 5), end: rule.ends_at_local.slice(0, 5) }))
      : anyWeekExists ? [] : opening[day].working.map(range => ({ ...range }));
    // Shared breaks remain in the database and apply together with staff breaks.
    week[day].breaks = scoped.filter(rule => rule.staff_id === staffId && rule.rule_type === "break")
      .map(rule => ({ start: rule.starts_at_local.slice(0, 5), end: rule.ends_at_local.slice(0, 5) }));
    if (!ownWorking.length && working.length && week[day].working.every(work => week[day].breaks.some(pause => pause.start <= work.start && pause.end >= work.end))) {
      week[day] = { working: [], breaks: [] };
    }
    if (!week[day].working.length) week[day].breaks = [];
  }
  return week;
}

export function setupWeeklyRules(week: SetupWeek, timezoneIana: string, sharedRules: StaffAvailabilityRule[] = []) {
  return SETUP_DAYS.flatMap(dayOfWeek => (["working", "breaks"] as const).flatMap(type => {
    // An empty staff day otherwise falls back to the shared working schedule.
    // Its full shared windows are existing break rules, explicitly making it off.
    const ranges = type === "breaks" && !week[dayOfWeek].working.length
      ? sharedRules.filter(rule => !rule.staff_id && rule.is_active && rule.rule_type === "working" && rule.day_of_week === dayOfWeek && !rule.effective_start_date && !rule.effective_end_date)
        .map(rule => ({ start: rule.starts_at_local.slice(0, 5), end: rule.ends_at_local.slice(0, 5) }))
      : week[dayOfWeek][type];
    // Once any own break exists public reads select own breaks globally. Keep
    // every inherited shared break in the replacement payload as well.
    const retained = type === "breaks" ? [...ranges, ...sharedRules.filter(rule => !rule.staff_id && rule.is_active && rule.rule_type === "break" && rule.day_of_week === dayOfWeek && !rule.effective_start_date && !rule.effective_end_date)
      .flatMap(rule => week[dayOfWeek].working.map(work => ({ start: work.start > rule.starts_at_local.slice(0, 5) ? work.start : rule.starts_at_local.slice(0, 5), end: work.end < rule.ends_at_local.slice(0, 5) ? work.end : rule.ends_at_local.slice(0, 5) })).filter(range => range.start < range.end))] : ranges;
    return retained.filter((range, index) => retained.findIndex(other => other.start === range.start && other.end === range.end) === index).map(range => ({
    dayOfWeek, startsAtLocal: range.start, endsAtLocal: range.end,
    ruleType: type === "working" ? "working" as const : "break" as const, timezoneIana,
  })); }));
}

export function setupWeekError(week: SetupWeek, opening = false): string | null {
  const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  for (const day of SETUP_DAYS) {
    const value = week[day];
    for (const type of ["working", "breaks"] as const) {
      const sorted = [...value[type]].sort((a, b) => a.start.localeCompare(b.start));
      for (let index = 0; index < sorted.length; index++) {
        const range = sorted[index];
        if (!validTime(range.start) || !validTime(range.end) || range.start === range.end || (!opening && range.start > range.end)) return "Enter a valid start and end for every time range.";
        if (index && sorted[index - 1].end > range.start) return "Time ranges on the same day must not overlap.";
        if (type === "breaks" && !value.working.some(work => work.start <= range.start && work.end >= range.end)) return "Every break must be inside that day's working hours.";
      }
    }
  }
  return null;
}

export function setupHoursFingerprint(value: unknown): string {
  if (!Array.isArray(value)) return JSON.stringify(value);
  return JSON.stringify(value.map(row => {
    const source = row as Record<string, unknown>;
    return Object.fromEntries(Object.entries(source).filter(([key]) => !["id", "created_at", "updated_at", "created_by_user_id", "updated_by_user_id"].includes(key)).sort(([a], [b]) => a.localeCompare(b)));
  }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}

export type SetupBookingEdits = {
  online: boolean;
  confirmationMode: BookingSettings["confirmation_mode"];
  slotIntervalMinutes: number;
  defaultCleanupBufferMinutes: number;
  timezoneIana: string;
};

/** Only the controls shown by setup change; all advanced preferences come from
 * a fresh server read rather than an earlier wizard snapshot. */
export function setupBookingPayload(current: BookingSettings, edits: SetupBookingEdits): UpdateBookingSettingsInput {
  return {
    autoAssignEnabled: current.auto_assign_enabled ?? true,
    reminderEnabled: current.reminder_enabled ?? false,
    confirmationEmailEnabled: current.confirmation_email_enabled ?? false,
    confirmationSmsEnabled: current.confirmation_sms_enabled !== false,
    anyProfessionalEnabled: current.any_professional_enabled,
    ...onlineBookingAccessForSave(current, edits.online),
    cancellationWindowMinutes: current.cancellation_window_minutes,
    confirmationMode: edits.confirmationMode,
    defaultCleanupBufferMinutes: edits.defaultCleanupBufferMinutes,
    maximumAdvanceWindowDays: current.maximum_advance_window_days,
    minimumLeadTimeMinutes: current.minimum_lead_time_minutes,
    sameDayBookingEnabled: current.same_day_booking_enabled,
    slotIntervalMinutes: edits.slotIntervalMinutes,
    splitStaffAppointmentEnabled: current.split_staff_appointment_enabled,
    ticketCreationMode: current.ticket_creation_mode,
    timezoneIana: edits.timezoneIana,
  };
}

/** A weekly illustration of an actual assigned main service, never a claim that
 * the slot is free. The canonical availability read still checks dates/conflicts. */
export function setupLastStartExample(setup: BookingSetupData, opening: SetupWeek, cleanup: number, interval: number) {
  for (const assignment of setup.assignments) {
    const service = setup.services.find(row => row.id === assignment.service_id && row.is_active && row.online_booking_enabled && !isCatalogAddOn(row));
    const staff = setup.staff.find(row => row.id === assignment.staff_id && row.is_active && row.online_booking_enabled);
    if (!assignment.is_active || !assignment.online_bookable || !service || !staff || setupHasAdvancedSchedule(setup.availabilityRules, staff.id)) continue;
    const duration = Number(assignment.custom_duration_minutes ?? service.duration_minutes);
    const occupied = duration + cleanup;
    if (!Number.isFinite(occupied) || occupied <= 0 || interval <= 0) continue;
    const week = staffSetupWeek(setup.availabilityRules, staff.id, emptySetupWeek());
    for (const day of SETUP_DAYS) {
      let latest: { start: number; finish: number } | null = null;
      const minutes = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
      const sharedBreaks = setup.availabilityRules.filter(row => row.is_active && !row.staff_id && row.rule_type === "break" && row.day_of_week === day && !row.effective_start_date && !row.effective_end_date).map(row => ({start: row.starts_at_local, end: row.ends_at_local}));
      for (const salon of opening[day].working) for (const shift of week[day].working) {
        const begin = Math.max(minutes(salon.start), minutes(shift.start));
        const finish = Math.min(minutes(salon.end), minutes(shift.end));
        const anchor = minutes(shift.start);
        for (let start = anchor + Math.floor((finish - occupied - anchor) / interval) * interval; start >= begin; start -= interval) {
          if ([...week[day].breaks, ...sharedBreaks].some(range => minutes(range.start) < start + occupied && minutes(range.end) > start)) continue;
          if (!latest || start > latest.start) latest = { start, finish };
          break;
        }
      }
      if (latest) {
        const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
        return { day, serviceName: service.name, staffName: staff.staff_profile_display_name || staff.display_name, duration, cleanup, start: clock(latest.start), end: clock(latest.start + occupied), close: clock(latest.finish) };
      }
    }
  }
  return null;
}
