import "server-only";
import { headers } from "next/headers";
import { getCurrentBusinessContext, isSalonManageContext } from "@/lib/current-context";
import { getExperienceContext } from "@/lib/experience-context";
import { requirePermission } from "@/lib/permissions";
import { BOOKING_PERMISSIONS, localDateTimeToUtcIso } from "@/lib/bookings";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import type { BookingEditContext, BookingEditDraft, BookingEditPreviewRequest, BookingEditCandidatesRequest, BookingEditPreview, BookingEditCandidates, BookingEditSaveRequest, BookingEditSaveResult } from "@/types/booking-edit";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const keys = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
export class BookingEditError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); this.name = "BookingEditError"; }
}
const invalid = (message = "Invalid appointment edit."): never => { throw new BookingEditError(400, "invalid_input", message); };
export function bookingEditId(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) return invalid("Invalid appointment.");
  return value.toLowerCase();
}
export function parseBookingEditDraft(value: unknown): BookingEditDraft {
  if (!record(value) || !keys(value, ["startLocal", "lines", "publicNotes", "internalNotes", "overrideReason"]) || !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 40) return invalid();
  const seen = new Set<string>();
  const lines = value.lines.map(row => {
    if (!record(row) || !keys(row, ["key", "lineId", "serviceId", "staffId", "parentKey"])) return invalid();
    const key = bookingEditId(row.key), lineId = row.lineId == null ? undefined : bookingEditId(row.lineId);
    if (seen.has(key)) return invalid("A service is listed more than once.");
    seen.add(key);
    const serviceId = row.serviceId === null && lineId ? null : bookingEditId(row.serviceId);
    const staffId = row.staffId == null ? null : bookingEditId(row.staffId);
    const parentKey = row.parentKey == null ? undefined : bookingEditId(row.parentKey);
    if (parentKey && (!seen.has(parentKey) || parentKey === key)) return invalid("Choose the main service before its add-ons.");
    return { key, ...(lineId ? { lineId } : {}), serviceId, staffId, ...(parentKey ? { parentKey } : {}) };
  });
  const draft: BookingEditDraft = { lines };
  if (value.startLocal !== undefined) {
    if (typeof value.startLocal !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value.startLocal)) return invalid("Choose a valid appointment date and time.");
    draft.startLocal = value.startLocal;
  }
  for (const field of ["publicNotes", "internalNotes", "overrideReason"] as const) {
    if (value[field] === undefined) continue;
    if (typeof value[field] !== "string" || value[field].length > 2000) return invalid("Keep each note within 2000 characters.");
    draft[field] = value[field];
  }
  return draft;
}
export function parseBookingEditRequest(value: unknown, mode: "preview" | "candidates" | "save" = "preview") {
  const extras = mode === "candidates" ? ["lineKey", "query"] : mode === "save" ? ["requestId", "planHash"] : [];
  if (!record(value) || !keys(value, ["bookingId", "expectedUpdatedAt", "draft", ...extras])) return invalid();
  const bookingId = bookingEditId(value.bookingId);
  if (typeof value.expectedUpdatedAt !== "string" || value.expectedUpdatedAt.length > 64 || !Number.isFinite(Date.parse(value.expectedUpdatedAt))) return invalid("Invalid appointment version.");
  const input: BookingEditPreviewRequest = { bookingId, expectedUpdatedAt: value.expectedUpdatedAt, draft: parseBookingEditDraft(value.draft) };
  if (mode === "candidates") {
    const lineKey = bookingEditId(value.lineKey);
    if (!input.draft.lines.some(line => line.key === lineKey)) return invalid("Choose a service in this appointment.");
    if (value.query !== undefined && (typeof value.query !== "string" || value.query.length > 100)) return invalid("Search with no more than 100 characters.");
    return { ...input, lineKey, ...(value.query === undefined ? {} : { query: value.query }) } as BookingEditCandidatesRequest;
  }
  if (mode === "save") {
    if (typeof value.planHash !== "string" || !/^[a-f0-9]{64}$/i.test(value.planHash)) return invalid("Review the current appointment plan before saving.");
    return { ...input, requestId: bookingEditId(value.requestId), planHash: value.planHash.toLowerCase() } as BookingEditSaveRequest;
  }
  return input;
}

async function authority() {
  if ((await headers()).get("x-reylumi-auth-unavailable") === "1") throw new BookingEditError(503, "unavailable", "Please reconnect and try again.");
  const context = await getCurrentBusinessContext();
  if (!context.user) throw new BookingEditError(401, "unauthenticated", "Sign in required.");
  if (!isSalonManageContext(context) || !context.currentAccount || !context.currentSalon || context.currentSalon.account_id !== context.currentAccount.id) throw new BookingEditError(403, "invalid_context", "Open the appointment from its Business workspace.");
  try { await requirePermission(BOOKING_PERMISSIONS.manage, context); }
  catch { throw new BookingEditError(403, "forbidden", "You do not have permission to manage bookings."); }
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) throw new BookingEditError(503, "unavailable", "Please reconnect and try again.");
  return { context, client, salonId: context.currentSalon.id, scopeKey: getExperienceContext(context).scope };
}
type Authority = Awaited<ReturnType<typeof authority>>;
async function rpc(auth: Authority, name: string, args: Record<string, unknown>) {
  const { data, error } = await auth.client.rpc(name, args);
  if (error) {
    if (error.code === "42501" || error.code === "P0001" && error.message === "Not authorized") throw new BookingEditError(403, "forbidden", "This appointment is not available in this workspace.");
    if (error.code === "23P01") throw new BookingEditError(409, "slot_conflict", "These services do not fit at this time. Choose an available time or professional.");
    // Only controlled business messages cross this boundary. SQL/provider
    // internals remain a generic availability error.
    const conflicts: Record<string, string> = {
      "This appointment changed on another screen. Review the latest appointment before saving.": "stale_booking",
      "The appointment or its services changed. Review the latest changes before saving.": "plan_changed",
      "The service details changed. Review this appointment before saving.": "plan_changed",
      "These services do not fit at this time. Choose an available time or professional.": "slot_conflict",
      "This salon is not active.": "blocked",
      "Manage this appointment from its current service or ticket.": "blocked",
      "This appointment has reached the front desk. Manage it there.": "blocked",
      "A service has already started. Manage it from the front desk.": "blocked",
      "This save request has changed. Review the appointment before saving.": "request_changed",
      "Appointment services changed. Review this appointment.": "plan_changed",
      "A saved service is linked to a ticket and cannot be removed here.": "blocked",
      "The appointment must include this professional's service duration and the salon cleanup buffer.": "slot_conflict",
      "Professional is unavailable: check service eligibility, working hours, breaks, time off, and overlapping appointments.": "slot_conflict",
      "This professional was just booked at that time. Choose another available time.": "slot_conflict",
      "Choose a future appointment time. Past times cannot be booked.": "slot_conflict",
      "Same-day booking is disabled. Choose tomorrow or a later date.": "slot_conflict",
      "Appointment salon does not match.": "invalid_plan",
      "Add-on is attached to the wrong service.": "invalid_plan",
    };
    const invalidPlan = ["Choose between 1 and 40 appointment services.", "Notes must be no longer than 2000 characters.", "Choose a valid appointment start time.", "Choose valid appointment services.", "Each appointment service must be selected once.", "Choose a valid new appointment service.", "Choose a current salon service.", "Keep add-ons attached to a main service.", "Add-ons must be attached to a main service.", "Select the main service before its add-ons.", "This add-on is not available for the selected service.", "Choose at most one add-on from the single-choice group; duplicate extras are not allowed.", "An add-on uses the same professional as its main service.", "Keep at least one main service.", "Search with no more than 100 characters.", "Choose a main service to select its professional.", "Review these changes before saving."];
    const timePolicy = /^(?:Allow at least \d+ minutes before the appointment\.|Appointments can be booked up to \d+ days ahead\.)$/.test(error.message);
    if (error.code === "P0001" && (Object.hasOwn(conflicts, error.message) || invalidPlan.includes(error.message) || timePolicy)) throw new BookingEditError(409, conflicts[error.message] ?? (timePolicy ? "slot_conflict" : "invalid_plan"), error.message);
    throw new BookingEditError(503, "unavailable", "The appointment could not be checked. Please try again.");
  }
  if (!record(data)) throw new BookingEditError(404, "not_found", "This appointment is no longer available.");
  if (data.ok === false) throw new BookingEditError(409, typeof data.code === "string" ? data.code : "changed", typeof data.message === "string" ? data.message : "The appointment has changed. Review it before saving.");
  return data;
}
async function contextFor(auth: Authority, bookingId: string): Promise<BookingEditContext> {
  const data = await rpc(auth, "get_booking_edit_context", { p_booking: bookingId });
  if (!record(data.booking) || data.booking.id !== bookingId || data.booking.salonId !== auth.salonId || typeof data.booking.timeZone !== "string" || !Array.isArray(data.lines) || !Array.isArray(data.services) || !Array.isArray(data.staff) || !Array.isArray(data.assignments) || !Array.isArray(data.addOnLinks)) throw new BookingEditError(403, "invalid_context", "This appointment is not available in this workspace.");
  const editable = data.editable === true;
  const notesEditable = !["cancelled", "completed", "no_show"].includes(String(data.booking.status));
  return { ...data, scopeKey: auth.scopeKey, editable, notesEditable, editMode: editable ? "full" : notesEditable ? "notes" : "none", overrideAllowed: data.overrideAllowed === true,
    ticketHref: typeof data.booking.ticketId === "string" && uuid.test(data.booking.ticketId) ? `/pos-tickets/${data.booking.ticketId}` : null } as BookingEditContext;
}
function sqlDraft(input: BookingEditPreviewRequest, context: BookingEditContext) {
  const { startLocal, ...draft } = input.draft;
  if (startLocal === undefined) return draft;
  const startAt = localDateTimeToUtcIso(startLocal, context.booking.timeZone);
  if (!startAt) return invalid("Choose a valid appointment date and time.");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: context.booking.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(startAt));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  if (`${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}` !== startLocal) return invalid("Choose a valid appointment date and time.");
  return { ...draft, startAt };
}
export async function loadBookingEditContextForCurrentSalon(bookingId: string) { return contextFor(await authority(), bookingEditId(bookingId)); }
export async function previewBookingEditForCurrentSalon(input: BookingEditPreviewRequest): Promise<BookingEditPreview> {
  const auth = await authority(), context = await contextFor(auth, input.bookingId);
  if (!context.editable) throw new BookingEditError(409, "notes_only", context.blockedReason ?? "Only notes can be edited for this appointment.");
  const result = await rpc(auth, "preview_booking_edit", { p_booking: input.bookingId, p_expected: input.expectedUpdatedAt, p_draft: sqlDraft(input, context) });
  if (result.bookingId !== input.bookingId || !Array.isArray(result.lines) || !Array.isArray(result.conflicts) || typeof result.planHash !== "string" || typeof result.available !== "boolean") throw new BookingEditError(503, "invalid_response", "The appointment plan could not be checked. Please try again.");
  return { ...result, scopeKey: auth.scopeKey } as BookingEditPreview;
}
export async function loadBookingEditCandidatesForCurrentSalon(input: BookingEditCandidatesRequest): Promise<BookingEditCandidates> {
  const auth = await authority(), context = await contextFor(auth, input.bookingId);
  if (!context.editable) throw new BookingEditError(409, "notes_only", context.blockedReason ?? "Only notes can be edited for this appointment.");
  const result = await rpc(auth, "booking_edit_staff_candidates", { p_booking: input.bookingId, p_expected: input.expectedUpdatedAt, p_draft: sqlDraft(input, context), p_line_key: input.lineKey, p_query: input.query ?? "" });
  if (result.key !== input.lineKey || !Array.isArray(result.candidates) || !Array.isArray(result.alternativeTimes)) throw new BookingEditError(503, "invalid_response", "Professionals could not be checked. Please try again.");
  return { ...result, scopeKey: auth.scopeKey } as BookingEditCandidates;
}
export async function saveBookingEditForCurrentSalon(input: BookingEditSaveRequest): Promise<{ result: BookingEditSaveResult; salonId: string }> {
  const parsed = parseBookingEditRequest(input, "save") as BookingEditSaveRequest;
  const auth = await authority(), context = await contextFor(auth, parsed.bookingId);
  // The atomic RPC replays an already committed request before applying its
  // current edit-state guard. Do not block that safe replay after later check-in.
  const result = await rpc(auth, "save_booking_edit", { p_booking: parsed.bookingId, p_expected: parsed.expectedUpdatedAt, p_request: parsed.requestId, p_plan_hash: parsed.planHash, p_draft: sqlDraft(parsed, context) });
  if (result.bookingId !== parsed.bookingId || typeof result.replayed !== "boolean" || typeof result.revisionId !== "string" || typeof result.updatedAt !== "string") throw new BookingEditError(503, "invalid_response", "The save result could not be checked. Reopen the appointment before trying again.");
  return { result: { ...result, ok: true, scopeKey: auth.scopeKey } as BookingEditSaveResult, salonId: auth.salonId };
}
