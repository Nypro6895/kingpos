"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { BookingWorkspaceItem } from "@/lib/bookings";
import type { StaffAppointmentLine } from "@/lib/staff-appointments";
import type { StaffScheduleReadData } from "@/lib/staff-read-view";

type BookingCommitContext = { scope: string; viewerId: string; salonId: string };
export type NotificationBookingCommitInput = BookingCommitContext & {
  expectedUpdatedAt: string;
  committedBooking: { id: string; status: string; confirmationStatus: string; updatedAt: string };
};
export type NotificationBookingCommit = NotificationBookingCommitInput & {
  committedBooking: { id: string; status: "confirmed" | "cancelled"; confirmationStatus: "confirmed" | "cancelled" | "declined"; updatedAt: string };
};
export type NotificationBookingHint = { resource: string; ids?: string[]; bookingUpdatedAt?: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const empty: readonly NotificationBookingCommit[] = Object.freeze([]);

/** PostgreSQL revisions can differ inside one millisecond. Keep those digits. */
export function notificationBookingRevision(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return null;
  const seconds = Date.parse(parts[1] + parts[3]);
  return Number.isFinite(seconds) ? BigInt(seconds) * BigInt(1000) + BigInt((parts[2] ?? "").padEnd(6, "0")) : null;
}
function contextKey(value: BookingCommitContext) {
  return JSON.stringify([value.scope, value.viewerId.toLowerCase(), value.salonId.toLowerCase()]);
}
function validContext(value: BookingCommitContext) {
  return typeof value.scope === "string" && value.scope.length > 0 && value.scope.length <= 8192
    && uuid.test(value.viewerId) && uuid.test(value.salonId);
}
function sameId(left: string, right: string) { return left.toLowerCase() === right.toLowerCase(); }

/** Receipts contain only acknowledged booking identity/status/version fields.
 * They never establish access, reseed a full DTO or change resource freshness. */
export function createNotificationBookingCommitStore({ now = Date.now, maxEntries = 100, retainForMs = 30 * 60_000 } = {}) {
  const receipts = new Map<string, { receipt: NotificationBookingCommit; at: number }>();
  const selections = new Map<string, { value: readonly NotificationBookingCommit[]; expiresAt: number }>();
  const pending = new Map<string, { context: BookingCommitContext; bookingId: string; expected: bigint; tokens: Set<symbol> }>();
  const listeners = new Set<() => void>(), waiting = new Set<() => void>();
  let revision = 0;
  const wake = () => { for (const callback of [...waiting]) callback(); };
  const emit = () => { revision++; selections.clear(); for (const listener of listeners) listener(); wake(); };
  function prune() {
    for (const [key, item] of receipts) if (now() - item.at >= retainForMs) receipts.delete(key);
    while (receipts.size >= Math.max(1, maxEntries)) receipts.delete(receipts.keys().next().value!);
  }
  function publish(input: NotificationBookingCommitInput): boolean {
    if (!validContext(input) || !uuid.test(input.committedBooking?.id ?? "")) return false;
    const expected = notificationBookingRevision(input.expectedUpdatedAt), committed = notificationBookingRevision(input.committedBooking.updatedAt);
    const { status, confirmationStatus } = input.committedBooking;
    if (expected === null || committed === null || committed <= expected
      || !(status === "confirmed" && confirmationStatus === "confirmed"
        || status === "cancelled" && ["cancelled", "declined"].includes(confirmationStatus))) return false;
    const key = contextKey(input) + ":" + input.committedBooking.id.toLowerCase() + ":" + expected;
    const previous = receipts.get(key);
    if (previous && notificationBookingRevision(previous.receipt.committedBooking.updatedAt)! >= committed) return false;
    prune();
    const receipt = Object.freeze({ ...input, committedBooking: Object.freeze({ ...input.committedBooking }) }) as NotificationBookingCommit;
    receipts.set(key, { receipt, at: now() }); emit(); return true;
  }
  function begin(input: BookingCommitContext & { bookingId: string; expectedUpdatedAt: string }) {
    const expected = notificationBookingRevision(input.expectedUpdatedAt);
    if (!validContext(input) || !uuid.test(input.bookingId) || expected === null) return () => {};
    const key = contextKey(input) + ":" + input.bookingId.toLowerCase(), token = Symbol();
    let entry = pending.get(key);
    if (!entry && pending.size >= Math.max(1, maxEntries)) { pending.delete(pending.keys().next().value!); wake(); }
    if (!entry) { entry = { context: input, bookingId: input.bookingId, expected, tokens: new Set() }; pending.set(key, entry); }
    entry.tokens.add(token);
    let finished = false;
    return () => {
      if (finished) return; finished = true;
      const current = pending.get(key); current?.tokens.delete(token);
      if (current && !current.tokens.size) pending.delete(key);
      wake();
    };
  }
  function select(scope?: string, viewerId?: string | null, salonId?: string | null): readonly NotificationBookingCommit[] {
    if (!scope || !viewerId || !salonId) return empty;
    const key = contextKey({ scope, viewerId, salonId }), selectedAt = now(), previous = selections.get(key);
    if (previous && selectedAt < previous.expiresAt) return previous.value;
    const items = [...receipts.values()].filter(item => selectedAt - item.at < retainForMs && item.receipt.scope === scope
      && sameId(item.receipt.viewerId, viewerId) && sameId(item.receipt.salonId, salonId));
    const selected = items.map(item => item.receipt)
      .sort((left, right) => notificationBookingRevision(left.committedBooking.updatedAt)! < notificationBookingRevision(right.committedBooking.updatedAt)! ? -1 : 1);
    if (!selected.length) return empty;
    while (selections.size >= Math.max(1, maxEntries)) selections.delete(selections.keys().next().value!);
    const value = Object.freeze(selected);
    selections.set(key, { value, expiresAt: Math.min(...items.map(item => item.at + retainForMs)) });
    return value;
  }
  function acknowledged(hint: NotificationBookingHint, scope: string, salonId: string) {
    const updated = notificationBookingRevision(hint.bookingUpdatedAt), bookingId = hint.ids?.length === 1 ? hint.ids[0] : undefined;
    return hint.resource === "booking" && updated !== null && Boolean(bookingId) && [...receipts.values()].some(({ receipt, at }) =>
      now() - at < retainForMs && receipt.scope === scope && sameId(receipt.salonId, salonId) && sameId(receipt.committedBooking.id, bookingId!)
      && notificationBookingRevision(receipt.committedBooking.updatedAt) === updated);
  }
  function settle(hint: NotificationBookingHint, scope: string, salonId: string, timeoutMs = 1000): Promise<boolean> {
    if (acknowledged(hint, scope, salonId)) return Promise.resolve(true);
    const updated = notificationBookingRevision(hint.bookingUpdatedAt), bookingId = hint.ids?.length === 1 ? hint.ids[0] : undefined;
    const hasPending = () => hint.resource === "booking" && updated !== null && Boolean(bookingId) && [...pending.values()].some(entry =>
      entry.context.scope === scope && sameId(entry.context.salonId, salonId) && sameId(entry.bookingId, bookingId!) && updated > entry.expected);
    if (!hasPending()) return Promise.resolve(false);
    return new Promise(resolve => {
      const done = (result: boolean) => { clearTimeout(timer); waiting.delete(check); resolve(result); };
      const check = () => { if (acknowledged(hint, scope, salonId)) done(true); else if (!hasPending()) done(false); };
      const timer = setTimeout(() => done(acknowledged(hint, scope, salonId)), Math.max(1, Math.min(1000, timeoutMs)));
      waiting.add(check); check();
    });
  }
  return { publish, begin, select, acknowledged, settle,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getRevision: () => revision,
    clear: () => { receipts.clear(); pending.clear(); emit(); },
    size: () => receipts.size,
  };
}

const store = createNotificationBookingCommitStore();
export function publishNotificationBookingCommit(input: NotificationBookingCommitInput) { return typeof window !== "undefined" && store.publish(input); }
export function beginNotificationBookingCommit(input: BookingCommitContext & { bookingId: string; expectedUpdatedAt: string }) {
  return typeof window === "undefined" ? () => {} : store.begin(input);
}
export function settleNotificationBookingHint(hint: NotificationBookingHint, scope: string, salonId: string) { return store.settle(hint, scope, salonId); }
export function useNotificationBookingCommits(scope?: string, viewerId?: string | null, salonId?: string | null) {
  // The live value itself is the external-store snapshot. A numeric revision
  // beside an otherwise memoized selector can be discarded by React Compiler.
  const snapshot = useCallback(() => store.select(scope, viewerId, salonId), [scope, viewerId, salonId]);
  return useSyncExternalStore(store.subscribe, snapshot, () => empty);
}
if (typeof window !== "undefined") {
  for (const event of ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed", "reylumi:offline-clear", "reylumi:offline-grant-invalidated"])
    window.addEventListener(event, () => store.clear());
}

function applyReceipt<T extends { id: string; salon_id: string; updated_at: string; status: string; confirmation_status: string }>(row: T, receipts: readonly NotificationBookingCommit[]) {
  let current = row;
  for (const receipt of receipts) {
    if (!sameId(current.id, receipt.committedBooking.id) || !sameId(current.salon_id, receipt.salonId)) continue;
    const actual = notificationBookingRevision(current.updated_at), expected = notificationBookingRevision(receipt.expectedUpdatedAt), committed = notificationBookingRevision(receipt.committedBooking.updatedAt);
    if (actual === null || actual !== expected || committed === null || committed <= actual) continue;
    current = { ...current, status: receipt.committedBooking.status, confirmation_status: receipt.committedBooking.confirmationStatus, updated_at: receipt.committedBooking.updatedAt };
  }
  const actual = notificationBookingRevision(current.updated_at);
  const dirty = receipts.some(receipt => sameId(row.id, receipt.committedBooking.id) && sameId(row.salon_id, receipt.salonId)
    && (actual === null || notificationBookingRevision(receipt.committedBooking.updatedAt)! > actual));
  return { row: current, dirty };
}
export function projectNotificationOwnerBookings(bookings: BookingWorkspaceItem[], receipts: readonly NotificationBookingCommit[], statusFilter: string | null) {
  if (!receipts.length) return { bookings, dirtyBookingIds: [] as string[] };
  const dirtyBookingIds: string[] = [];
  const projected = bookings.flatMap(booking => {
    const result = applyReceipt(booking, receipts);
    if (result.dirty) dirtyBookingIds.push(booking.id);
    if (result.row === booking) return [booking];
    const updated = { ...result.row, normalizedStatus: result.row.status === "confirmed" ? "confirmed" as const : "cancelled" as const };
    if (statusFilter && (statusFilter === "scheduled" ? "confirmed" : statusFilter) !== updated.normalizedStatus) return [];
    return [updated];
  });
  return { bookings: projected, dirtyBookingIds };
}
export function projectNotificationStaffSchedule(source: StaffScheduleReadData, receipts: readonly NotificationBookingCommit[], salonId: string | null, now: number) {
  if (!receipts.length) return { data: source, dirtyBookingIds: [] as string[] };
  const dirty = new Set<string>(), cancelled = new Set<string>();
  const apply = (line: StaffAppointmentLine): StaffAppointmentLine => {
    if (!salonId || line.salonId && !sameId(line.salonId, salonId)) return line;
    const before = { id: line.bookingId, salon_id: salonId, updated_at: line.bookingUpdatedAt ?? "", status: line.status, confirmation_status: line.confirmationStatus };
    const result = applyReceipt(before, receipts);
    if (result.dirty) dirty.add(line.bookingId);
    const children = line.services?.map(apply);
    if (result.row === before && !children?.some((child, index) => child !== line.services?.[index])) return line;
    if (result.row !== before && result.row.status === "cancelled" && line.status !== "cancelled" && Date.parse(line.startAt) > now) cancelled.add(line.bookingId);
    return { ...line, ...(children ? { services: children } : {}), ...(result.row === before ? {} : {
      status: result.row.status as "confirmed" | "cancelled", confirmationStatus: result.row.confirmation_status as "confirmed" | "cancelled" | "declined", bookingUpdatedAt: result.row.updated_at,
    }) };
  };
  const appointments = source.appointments.map(apply), next = source.nextAppointmentDays.appointments.map(apply), selectedAppointment = source.selectedAppointment ? apply(source.selectedAppointment) : null;
  return { data: { ...source, appointments, nextAppointmentDays: { ...source.nextAppointmentDays, appointments: next }, selectedAppointment, upcomingCount: Math.max(0, source.upcomingCount - cancelled.size) }, dirtyBookingIds: [...dirty] };
}
