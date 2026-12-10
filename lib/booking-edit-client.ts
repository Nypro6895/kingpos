"use client";

import { fetchWithDeadline } from "@/lib/bounded-get";
import type { BookingEditContext, BookingEditPreviewRequest, BookingEditPreview, BookingEditCandidatesRequest, BookingEditCandidates } from "@/types/booking-edit";

export type BookingEditReadOptions = { scope: string; viewerId?: string | null; signal?: AbortSignal; isCurrent?: () => boolean };
export class BookingEditRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = "BookingEditRequestError"; }
}
let generation = 0, installed = false;
function installResetFence() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  for (const event of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed"]) window.addEventListener(event, () => { ++generation; });
}
function cancelled(options: BookingEditReadOptions, requestGeneration: number) {
  if (options.signal?.aborted) throw options.signal.reason ?? new DOMException("Cancelled", "AbortError");
  if (requestGeneration !== generation || options.isCurrent && !options.isCurrent()) throw new BookingEditRequestError("Your account has changed. Reopen the appointment.", 409, "scope_changed");
}
async function read<T>(path: string, input: unknown, options: BookingEditReadOptions): Promise<T> {
  installResetFence();
  if (!options.scope) throw new BookingEditRequestError("Please reconnect and reopen the appointment.", 409, "scope_required");
  const requestGeneration = generation;
  cancelled(options, requestGeneration);
  const response = await fetchWithDeadline(path, {
    method: input === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", signal: options.signal,
    ...(input === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }),
  }, { maxAttempts: 1, timeoutMs: 12_000, totalTimeoutMs: 12_000, maxBodyBytes: 1024 * 1024 });
  cancelled(options, requestGeneration);
  const data: unknown = await response.json();
  cancelled(options, requestGeneration);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new BookingEditRequestError("The appointment response could not be checked. Please try again.", 503, "invalid_response");
  const result = data as Record<string, unknown>;
  if (!response.ok || result.ok === false) throw new BookingEditRequestError(typeof result.message === "string" ? result.message : "The appointment could not be checked. Please try again.", response.status, typeof result.code === "string" ? result.code : undefined);
  if (result.scopeKey !== options.scope) throw new BookingEditRequestError("Your account has changed. Reopen the appointment.", 409, "scope_changed");
  return data as T;
}
export async function loadBookingEditContext(bookingId: string, options: BookingEditReadOptions) {
  const data = await read<BookingEditContext>(`/api/bookings/edit/context?bookingId=${encodeURIComponent(bookingId)}`, undefined, options);
  if (data.booking?.id !== bookingId || !Array.isArray(data.lines) || !Array.isArray(data.services)) throw new BookingEditRequestError("The appointment could not be loaded. Please try again.", 503, "invalid_response");
  return data;
}
export async function previewBookingEdit(input: BookingEditPreviewRequest, options: BookingEditReadOptions) {
  const data = await read<BookingEditPreview>("/api/bookings/edit/preview", input, options);
  if (data.bookingId !== input.bookingId || !Array.isArray(data.lines) || !Array.isArray(data.conflicts) || typeof data.available !== "boolean" || typeof data.planHash !== "string") throw new BookingEditRequestError("The appointment plan could not be checked. Please try again.", 503, "invalid_response");
  return data;
}
export async function loadBookingEditStaffCandidates(input: BookingEditCandidatesRequest, options: BookingEditReadOptions) {
  const data = await read<BookingEditCandidates>("/api/bookings/edit/staff-candidates", input, options);
  if (data.key !== input.lineKey || !Array.isArray(data.candidates)) throw new BookingEditRequestError("Professionals could not be checked. Please try again.", 503, "invalid_response");
  return data;
}
