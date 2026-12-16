import { getSalonOnlineBookingStatus } from "./booking-status";
import { addLocalDays, dayOfWeek, parseLocalTimeToMinutes as minutes } from "./salon-operating-status-core";
import { getSalonDiscoveryReadiness } from "./salon-publication-readiness";
import { isCatalogAddOn } from "./service-addons";
import type { BookingSetupData } from "./booking-setup";
import type { BookingSettings, StaffAvailabilityRule, StaffServiceAssignment } from "@/types/booking";
import type { SalonOperatingHoursSettings } from "@/types/salon-operating-status";
import type { SalonSetting } from "@/types/salon-setting";

export const setupParts = ["info", "staff", "services", "opening", "shifts", "booking", "profile", "finish"] as const;
export type SetupPart = typeof setupParts[number];
export const setupPartIndex = (part: SetupPart) => [0, 1, 2, 3, 3, 3, 4, 5][setupParts.indexOf(part)];
export type SetupBooking = Pick<BookingSettings, "booking_enabled" | "online_booking_visible" |
  "guest_booking_enabled" | "timezone_iana" | "slot_interval_minutes" | "default_cleanup_buffer_minutes">;

function effectiveOn(row: StaffAvailabilityRule | StaffServiceAssignment, date: string) {
  return (!row.effective_start_date || row.effective_start_date <= date) && (!row.effective_end_date || row.effective_end_date >= date);
}

// Carry over overnight openings and merge abutting windows, as in salonBookingIntervalAvailable.
function weeklyWindows(hours: SalonOperatingHoursSettings, day: number) {
  const ranges: number[][] = [];
  for (const window of hours.weeklyHours) {
    const from = minutes(window.opensAtLocal), to = minutes(window.closesAtLocal);
    if (from === null || to === null || from === to) continue;
    if (window.dayOfWeek === day) ranges.push([from, to < from ? 1440 : to]);
    if (to < from && (window.dayOfWeek + 1) % 7 === day) ranges.push([0, to]);
  }
  const merged: number[][] = [];
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && last[1] >= range[0]) last[1] = Math.max(last[1], range[1]);
    else merged.push(range);
  }
  return merged;
}

// Structural fit only. A full calendar, a holiday or a temporary block is not a setup failure.
// Mirror the public generator's staff-first rule selection, start grid and half-open intervals.
function fitsWeeklySchedule(assignment: StaffServiceAssignment, duration: number,
  hours: SalonOperatingHoursSettings, rules: StaffAvailabilityRule[], interval: number) {
  const select = (kind: StaffAvailabilityRule["rule_type"]) => {
    const active = rules.filter(r => r.is_active && r.rule_type === kind);
    const own = active.filter(r => r.staff_id === assignment.staff_id);
    return own.length ? own : active.filter(r => !r.staff_id);
  };
  if (!(interval > 0 && duration > 0)) return false;
  // Reservation validation also enforces salon-wide breaks.
  const breaks = rules.filter(r => r.is_active && r.rule_type === "break" && (!r.staff_id || r.staff_id === assignment.staff_id));
  return select("working").some(rule => {
    const day = rule.day_of_week;
    const start = minutes(rule.starts_at_local), end = minutes(rule.ends_at_local);
    if (start === null || end === null || start >= end) return false;
    const pauses = breaks.filter(b => b.day_of_week === day);
    const first = [hours.status.localDate, rule.effective_start_date || "", assignment.effective_start_date || ""].sort().at(-1)!;
    // The first matching weekday, and dates where a dated break expires, cover every
    // possible improvement in availability without scanning an unbounded calendar.
    const dates = [first, ...pauses.flatMap(b => b.effective_end_date && b.effective_end_date >= first
      && b.effective_end_date < "9999-12-24" ? [addLocalDays(b.effective_end_date, 1)] : [])];
    return dates.some(from => {
      const date = addLocalDays(from, (day - dayOfWeek(from) + 7) % 7);
      if (!effectiveOn(rule, date) || !effectiveOn(assignment, date)) return false;
      const blocked = pauses.filter(b => effectiveOn(b, date));
      return weeklyWindows(hours, day).some(([open, close]) => {
        const firstSlot = start + Math.max(0, Math.ceil((open - start) / interval)) * interval;
        for (let slot = firstSlot; slot + duration <= Math.min(end, close); slot += interval) {
          if (!blocked.some(b => (minutes(b.starts_at_local) ?? 0) < slot + duration &&
            (minutes(b.ends_at_local) ?? 1440) > slot)) return true;
        }
        return false;
      });
    });
  });
}

export function salonSetupReadiness(input: {
  setting: SalonSetting; salonStatus: string; hours: SalonOperatingHoursSettings;
  setup: Pick<BookingSetupData, "assignments" | "staff" | "services" | "availabilityRules">;
  booking: SetupBooking | null; profileLive: boolean; bookingLive: boolean;
}) {
  const { setting, salonStatus, setup, hours, booking, profileLive, bookingLive } = input;
  const staff = new Set(setup.staff.filter(s => s.is_active && s.online_booking_enabled).map(s => s.id));
  const catalog = new Map(setup.services.filter(s => s.is_active && s.online_booking_enabled && !isCatalogAddOn(s)).map(s => [s.id, s]));
  const info = getSalonDiscoveryReadiness({ setting, salonStatus, activeServiceCount: catalog.size })
    .items.every(item => item.id === "active-service" || item.complete);
  const pairs = setup.assignments.flatMap(a => {
    const service = catalog.get(a.service_id);
    if (!staff.has(a.staff_id) || !a.online_bookable || !a.is_active || !service ||
        (a.effective_end_date && a.effective_end_date < hours.status.localDate)) return [];
    const duration = a.custom_duration_minutes ?? service.duration_minutes;
    const price = Number(a.custom_price ?? service.base_price);
    return duration > 0 && Number.isFinite(price) && price >= 0 ? [{ assignment: a, duration, price, name: service.name, showDuration: service.show_duration_on_booking !== false }] : [];
  });
  const opening = Boolean(hours.timeZone && hours.weeklyHours.length);
  const fit = opening && pairs.find(pair => fitsWeeklySchedule(pair.assignment,
    pair.duration + (booking?.default_cleanup_buffer_minutes ?? 0), hours,
    setup.availabilityRules, booking?.slot_interval_minutes ?? 15));
  const enabled = getSalonOnlineBookingStatus(booking).onlineBookingOpen && booking?.timezone_iana === hours.timeZone;
  // The public RPC itself requires a published profile. Before consent only
  // evaluate the saved configuration, otherwise step 5 could never be reached.
  const available = !!fit && enabled && (!profileLive || bookingLive);
  const published = !!setting.public_discovery_enabled && profileLive;
  const checks = [info, staff.size > 0, pairs.length > 0, available, published];
  const next: SetupPart = !info ? "info" : !staff.size ? "staff" : !pairs.length ? "services" : !opening ? "opening" :
    !fit ? "shifts" : !available ? "booking" : !published ? "profile" : "finish";
  const sample = fit || pairs[0];
  return {
    checks, next, complete: next === "finish", count: checks.filter(Boolean).length,
    staffCount: staff.size, serviceCount: new Set(pairs.map(p => p.assignment.service_id)).size,
    service: sample ? { name: sample.name, duration: sample.showDuration ? sample.duration : null, price: sample.price } : null,
  };
}
