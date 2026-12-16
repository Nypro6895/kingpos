"use client";

import { fetchBoundedGet } from "@/lib/bounded-get";
import { nextExperienceTraceOperation, recordExperienceTrace } from "@/lib/experience-trace";
import {
  isRetainedNotificationPreviewPayload,
  NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER,
  NOTIFICATION_PREVIEW_REQUEST_HEADER,
  NOTIFICATION_PREVIEW_VIEWER_HEADER,
  type RetainedNotificationPreviewPayload,
} from "@/lib/notification-presentation";
import type { NotificationFeedItem } from "@/types/notifications";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type RetainedNotificationOpen = {
  id: string; viewerId: string; scope: string; generation: number; location: string; fromPush?: boolean;
  trace?: { operation: number; started: number };
};
let opened: RetainedNotificationOpen | null = null, generation = 0, cacheEpoch = 0;
const listeners = new Set<() => void>();
const cached = new Map<string, { etag: string; payload: RetainedNotificationPreviewPayload; expires: number }>();
const keyFor = (id: string, viewerId: string, scope: string) => JSON.stringify([viewerId, scope, id]);
const emit = () => listeners.forEach(listener => listener());

export function subscribeRetainedNotificationOpen(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function getRetainedNotificationOpen() { return opened; }
export function getServerRetainedNotificationOpen() { return null; }
export function resetRetainedNotificationPreviews() { cached.clear(); opened = null; ++generation; ++cacheEpoch; emit(); }
export function closeRetainedNotificationPreview(request: RetainedNotificationOpen) {
  if (opened?.generation === request.generation) { opened = null; emit(); }
}
export function openRetainedNotificationPreview(input: { id: string; viewerId: string; scope: string; fromPush?: boolean }) {
  if (typeof window === "undefined" || !uuid.test(input.id) || !uuid.test(input.viewerId) || !input.scope) return false;
  const id = input.id.toLowerCase();
  if (opened?.id === id && opened.viewerId === input.viewerId && opened.scope === input.scope) return true;
  const operation = nextExperienceTraceOperation();
  const trace = operation ? { operation, started: performance.now() } : undefined;
  if (trace) recordExperienceTrace("notification.open", { operation });
  opened = { ...input, id, generation: ++generation, location: location.pathname + location.search + location.hash, trace };
  emit(); return true;
}

/** Feed hints choose presentation only. Fresh server authority supplies content. */
export function canRetainNotificationPopup(item: NotificationFeedItem) {
  if (item.source !== "app" || item.action.type !== "open-app" || !uuid.test(item.action.notificationId)) return false;
  if (["login_alert", "security_account_changed", "security_two_factor_changed", "admin_message", "profile_followed"].includes(item.notificationType ?? "")) return true;
  return ["public_booking_created", "booking_change"].includes(item.notificationType ?? "") && Boolean(item.booking && uuid.test(item.booking.id)
    && ["owner_manager", "staff"].includes(item.booking.recipientKind));
}

function nonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16)); bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const text = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}
export class NotificationPreviewReadError extends Error {
  constructor(readonly status: number) { super("This notification could not be loaded. Please try again."); }
}
export function forgetRetainedNotificationPreview(id: string, viewerId: string, scope: string) { cached.delete(keyFor(id, viewerId, scope)); }

/** A cached private body is reusable only AFTER this request's fresh server
 * grant/data check. The origin scope/nonce correlate replies; neither is a grant. */
export async function readRetainedNotificationPreview(input: { id: string; viewerId: string; scope: string; signal: AbortSignal }) {
  const { id, viewerId, scope, signal } = input, binding = { id: nonce(), originScope: scope }, key = keyFor(id, viewerId, scope), startedEpoch = cacheEpoch;
  const previous = cached.get(key), reusable = previous && previous.expires > Date.now() ? previous : undefined;
  const headers: Record<string, string> = { [NOTIFICATION_PREVIEW_REQUEST_HEADER]: binding.id, [NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER]: scope };
  if (reusable) headers["If-None-Match"] = reusable.etag;
  const response = await fetchBoundedGet(`/api/notifications/preview?id=${encodeURIComponent(id)}&v=2`, { signal, credentials: "same-origin", cache: "no-store", headers },
    { maxAttempts: 1, timeoutMs: 10_000, totalTimeoutMs: 10_000, maxBodyBytes: 64 * 1024 });
  if (signal.aborted || startedEpoch !== cacheEpoch) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
  let payload: RetainedNotificationPreviewPayload;
  if (response.status === 304) {
    if (!reusable || response.headers.get("etag") !== reusable.etag || response.headers.get(NOTIFICATION_PREVIEW_VIEWER_HEADER) !== viewerId
      || response.headers.get(NOTIFICATION_PREVIEW_REQUEST_HEADER) !== binding.id || response.headers.get(NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER) !== scope)
      throw new NotificationPreviewReadError(409);
    payload = { ...reusable.payload, requestBinding: binding };
  } else {
    if (!response.ok) { cached.delete(key); throw new NotificationPreviewReadError(response.status); }
    const value: unknown = await response.json();
    if (!isRetainedNotificationPreviewPayload(value, id, viewerId, binding)) { cached.delete(key); throw new NotificationPreviewReadError(409); }
    payload = value;
  }
  if (signal.aborted || startedEpoch !== cacheEpoch) throw signal.reason ?? new DOMException("Cancelled", "AbortError");
  const etag = response.headers.get("etag");
  if (etag) { cached.delete(key); cached.set(key, { etag, payload, expires: Date.now() + 120_000 }); }
  while (cached.size > 64) cached.delete(cached.keys().next().value!);
  return payload;
}
