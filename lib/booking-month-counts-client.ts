"use client";

import { readBookingMonthCounts } from "@/app/bookings/actions";
import { getAppLocalHost } from "@/lib/app-local-host";
import { fetchBoundedGet } from "@/lib/bounded-get";

type MonthCounts = { counts?: Record<string, number>; error?: string };

/** Calendar hints never occupy the web Server Action mutation queue. Installed
 * clients retain their pinned, scoped read until the next bundle is installed. */
export async function loadBookingMonthCounts(month: string, scope: string | undefined, signal?: AbortSignal): Promise<MonthCounts> {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
  if (!scope) return { error: "Reconnect to load booking dates." };
  if (getAppLocalHost().isNative) {
    const result = await readBookingMonthCounts(month);
    if (signal?.aborted) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
    return result;
  }
  const response = await fetchBoundedGet(`/api/bookings/month-counts?${new URLSearchParams({month, scope})}`, {
    signal, credentials: "same-origin", cache: "no-store",
  }, {maxAttempts: 1, timeoutMs: 10_000, totalTimeoutMs: 10_000, maxBodyBytes: 64 * 1024});
  if (!response.ok) throw Error("Booking markers could not be loaded. Close Calendar and try again.");
  const data = await response.json() as MonthCounts & {scope?: string};
  if (data.scope !== scope || !data.counts || typeof data.counts !== "object" || Array.isArray(data.counts)
    || Object.entries(data.counts).some(([date, count]) => !date.startsWith(month + "-") || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(count) || count < 0 || count > 5000))
    throw Error("Booking dates changed. Close Calendar and open it again.");
  return {counts: data.counts};
}
