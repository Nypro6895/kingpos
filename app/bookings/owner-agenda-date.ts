import type { BookingWorkspaceFilters } from "@/lib/bookings";

export function dateParts(value: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(new Date(value));
  const getPart = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    date: `${getPart("year")}-${getPart("month")}-${getPart("day")}`,
    time: `${getPart("hour")}:${getPart("minute")}`,
  };
}

export function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (value: number) => value.toString().padStart(2, "0");

  return `${utcDate.getUTCFullYear()}-${pad(utcDate.getUTCMonth() + 1)}-${pad(
    utcDate.getUTCDate(),
  )}`;
}

export function todayInTimeZone(timeZone: string) {
  return dateParts(new Date().toISOString(), timeZone).date;
}

export function formatDateOnly(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone,
  }).format(new Date(value));
}

function formatToolbarDate(date: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: timezone,
    weekday: "long",
  }).format(new Date(`${date}T12:00:00Z`));
}

export function formatToolbarRange(filters: BookingWorkspaceFilters, timezone: string) {
  if (filters.dateRange === "all") {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      timeZone: timezone,
      year: "numeric",
    }).format(new Date(`${filters.date.slice(0, 7)}-01T12:00:00Z`));
  }

  if (filters.dateRange === "next7") {
    return `${formatShortDateFromDate(filters.date, timezone)} - ${formatShortDateFromDate(
      addDays(filters.date, 6),
      timezone,
    )}`;
  }

  if (filters.view === "week") {
    const weekStart = addDays(filters.date, -new Date(`${filters.date}T12:00:00Z`).getUTCDay());

    return `${formatShortDateFromDate(weekStart, timezone)} - ${formatShortDateFromDate(
      addDays(weekStart, 6),
      timezone,
    )}`;
  }

  return formatToolbarDate(filters.date, timezone);
}

export function formatShortDateFromDate(date: string, timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: timezone,
  }).format(new Date(`${date}T12:00:00Z`));
}
