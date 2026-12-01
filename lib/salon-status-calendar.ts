import { isSalonStatusDate } from "./salon-status-override";
import { addLocalDays, dayOfWeek } from "./salon-operating-status-core";

export function shiftStatusMonth(month: string, offset: number) {
  const [year, index] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, index - 1 + offset, 1, 12));
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Monday-first month layout; UTC arithmetic preserves local date keys across DST. */
export function statusCalendarDays(month: string) {
  const first = `${month}-01`;
  const start = addLocalDays(first, -(dayOfWeek(first) + 6) % 7);
  const last = addLocalDays(`${shiftStatusMonth(month, 1)}-01`, -1);
  const count = Math.ceil(((dayOfWeek(first) + 6) % 7 + Number(last.slice(-2))) / 7) * 7;
  return Array.from({ length: count }, (_, index) => addLocalDays(start, index));
}

export function statusCalendarKey(date: string, key: string) {
  const weekIndex = (dayOfWeek(date) + 6) % 7;
  const offset = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekIndex, End: 6 - weekIndex } as Record<string, number>)[key];
  if (offset !== undefined) { const next = addLocalDays(date, offset); return isSalonStatusDate(next) ? next : null; }
  if (key !== "PageUp" && key !== "PageDown") return null;
  const month = shiftStatusMonth(date.slice(0, 7), key === "PageUp" ? -1 : 1);
  const lastDay = Number(addLocalDays(`${shiftStatusMonth(month, 1)}-01`, -1).slice(-2));
  const next = `${month}-${String(Math.min(Number(date.slice(-2)), lastDay)).padStart(2, "0")}`;
  return isSalonStatusDate(next) ? next : null;
}
