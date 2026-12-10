import { addLocalDays, dayOfWeek, getZonedLocalParts, normalizeOperatingTimeZone, parseLocalTimeToMinutes } from "./salon-operating-status-core";
import { portableBookingTime } from "./portable-booking-time";
import type { SalonOperatingHoursWindow, SalonOperatingStatusInput } from "@/types/salon-operating-status";

/** Full-interval salon opening check, shared by public reads and SQL parity tests.
 * Old salons without profile hours retain their configured staff working hours
 * as the fallback; an explicit special day/override always takes precedence. */
export function salonBookingIntervalAvailable(input: {
  startAt: string; endAt: string; operating: SalonOperatingStatusInput;
  fallbackHours?: SalonOperatingHoursWindow[];
}) {
  const start = Date.parse(input.startAt), end = Date.parse(input.endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 86_400_000) return false;
  const operating = input.operating;
  if (operating.lifecycleStatus && operating.lifecycleStatus !== "active") return false;
  const timezone = normalizeOperatingTimeZone(operating.timeZone);
  const date = getZonedLocalParts(input.startAt, timezone).date;
  const lastDate = getZonedLocalParts(new Date(end - 1).toISOString(), timezone).date;
  if (date !== lastDate) return false;
  const applies = (day: string) => operating.override && day >= operating.override.startsOn
    && (!operating.override.reopensOn || day < operating.override.reopensOn);
  if (applies(date) && operating.override?.mode === "closed") return false;
  const specialToday = operating.specialHours.find(row => row.localDate === date);
  if (!applies(date) && specialToday?.status === "closed") return false;
  const windows: Array<[number, number]> = [];
  const hours = operating.weeklyHours.length ? operating.weeklyHours : input.fallbackHours ?? [];
  for (const day of [addLocalDays(date, -1), date]) {
    if (day !== date && specialToday) continue;
    if (applies(day)) {
      if (operating.override?.mode === "open") {
        const a = portableBookingTime(`${day}T00:00`, timezone), b = portableBookingTime(`${addLocalDays(day, 1)}T00:00`, timezone);
        if (a && b) windows.push([Date.parse(a), Date.parse(b)]);
      }
      continue;
    }
    const special = operating.specialHours.find(row => row.localDate === day);
    const rows = special ? special.status === "custom_hours" ? [special] : []
      : hours.filter(row => row.dayOfWeek === dayOfWeek(day));
    for (const row of rows) {
      const opens = parseLocalTimeToMinutes(row.opensAtLocal), closes = parseLocalTimeToMinutes(row.closesAtLocal);
      if (opens === null || closes === null || opens === closes) continue;
      const a = portableBookingTime(`${day}T${row.opensAtLocal!.slice(0, 5)}`, timezone);
      const b = portableBookingTime(`${closes < opens ? addLocalDays(day, 1) : day}T${row.closesAtLocal!.slice(0, 5)}`, timezone);
      if (a && b) windows.push([Date.parse(a), Date.parse(b)]);
    }
  }
  windows.sort((a, b) => a[0] - b[0]);
  let coveredUntil = start;
  for (const [from, through] of windows) {
    if (from > coveredUntil) break;
    if (through > coveredUntil) coveredUntil = through;
    if (coveredUntil >= end) return true;
  }
  return false;
}
