"use client";
import type { NotificationFeedItem } from "@/types/notifications";
import { experienceResourceCache } from "@/lib/experience-resource-cache";
import { getNativeNotificationStatus } from "@/lib/native-notifications";
import { createNotificationViewedQueue } from "@/lib/notification-viewed-queue";
import { createNotificationReadState, notificationReadId, notificationReadMarker, withoutNotificationReadMarker } from "@/lib/notification-read-state";

export const NOTIFICATIONS_SEED = "kingpos:notifications-seed";
export const NOTIFICATIONS_REFRESH = "kingpos:notifications-refresh";
export const NOTIFICATIONS_VIEWED = "kingpos:notifications-viewed";
export const NOTIFICATIONS_COUNT = "kingpos:notifications-count";
export const notificationReadState = createNotificationReadState();
let listening = false;
let nativeCountFlight: { controller: AbortController; promise: Promise<void> } | null = null;
let replayPending = false;

function clearOwnedMarker() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href), id = notificationReadMarker(url);
  const path = id && notificationReadState.owns(id) ? withoutNotificationReadMarker(url, id) : null;
  if (path) window.history.replaceState(null, "", path);
}

export function publishNotificationCount(value: number, scopeKey: string) {
  if (!notificationReadState.acceptCount(value, scopeKey)) return false;
  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_COUNT, { detail: { count: value, scope: scopeKey, viewerId: scopeKey.split(":")[0] } }));
  return true;
}

const queue = createNotificationViewedQueue({
  available: () => typeof window !== "undefined" && Boolean(notificationReadState.identity().viewerId) && !experienceResourceCache.stats().suspended,
  send: async (ids, signal) => {
    const expected = notificationReadState.identity();
    const before = expected.viewerId ? notificationReadState.count(expected.viewerId) : null;
    const response = await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, receipt: "actor-v1" }), signal });
    if (!response.ok) throw Error("Could not save read notifications.");
    const data = await response.json();
    const current = notificationReadState.identity();
    if (expected.generation !== current.generation || !expected.viewerId || data.scopeKey?.split(":")[0] !== expected.viewerId)
      throw Error("Your account changed.");
    // A concurrent server count or a rejected ID needs a new read. Don't
    // overwrite that count with a receipt from a potentially older snapshot.
    const stable = before === notificationReadState.count(expected.viewerId);
    const complete = Array.isArray(data.ids) && ids.every(id => data.ids.includes(id));
    return { ...data, unreadCount: stable ? data.unreadCount : undefined,
      reconciled: stable && complete && data.scopeKey === `${expected.viewerId}:inbox` };
  },
  acknowledge: data => {
    notificationReadState.acknowledge(data.ids);
    if (data.ids.length) window.dispatchEvent(new CustomEvent(NOTIFICATIONS_VIEWED, { detail: data.ids }));
    const counted = typeof data.unreadCount === "number" && typeof data.scopeKey === "string" && publishNotificationCount(data.unreadCount, data.scopeKey);
    if (!counted || !data.reconciled) window.dispatchEvent(new CustomEvent(NOTIFICATIONS_REFRESH, { detail: { force: true } }));
    void replayNativeNotificationCount();
  },
  failed: ids => notificationReadState.failed(ids),
  rejected: ids => notificationReadState.rejected(ids),
});

function invalidatePending(logout: boolean) {
  if (logout) clearOwnedMarker();
  queue.reset(); notificationReadState.reset(logout);
  nativeCountFlight?.controller.abort(); replayPending = false;
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("reylumi:experience-reset", event => invalidatePending((event as CustomEvent<{ reason?: string }>).detail?.reason === "logout"));
  window.addEventListener("reylumi:app-local-reset", event => invalidatePending((event as CustomEvent<{ reason?: string }>).detail?.reason === "logout"));
  const retry = () => { queue.retry(); void replayNativeNotificationCount(); };
  window.addEventListener("online", retry);
  window.addEventListener("focus", retry);
  window.addEventListener("reylumi:foreground", retry);
  window.addEventListener("reylumi:screen-ready", retry);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") retry(); });
}

export function activateNotificationReadContext(viewerId: string, scope: string) {
  listen();
  const previous = notificationReadState.identity();
  if (previous.viewerId && previous.viewerId !== viewerId) clearOwnedMarker();
  if (notificationReadState.activate(viewerId, scope)) {
    queue.reset(); nativeCountFlight?.controller.abort(); replayPending = false;
  }
}

export function queueViewedNotification(value: string) {
  listen(); const id = notificationReadId(value);
  if (!id || !notificationReadState.identity().viewerId || experienceResourceCache.stats().suspended) return;
  notificationReadState.pending(id); queue.enqueue(id);
}

export function retryNotificationRead(value: string) { queueViewedNotification(value); queue.retry(); }
export function confirmedNotificationItems(items: NotificationFeedItem[], viewerId: string | null | undefined) { return notificationReadState.apply(items, viewerId); }

function nativeBinding(signal: AbortSignal) {
  return new Promise<Awaited<ReturnType<typeof getNativeNotificationStatus>>>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new Error("Notification refresh cancelled.")); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); reject(new Error("Notification refresh timed out.")); }, 8_000);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    void getNativeNotificationStatus().then(value => { clearTimeout(timer); signal.removeEventListener("abort", abort); resolve(value); }, () => { clearTimeout(timer); signal.removeEventListener("abort", abort); reject(new Error("Notification refresh unavailable.")); });
  });
}

/** Build113's status promise completes its private viewer binding before the count event. */
export function replayNativeNotificationCount() {
  if (typeof window === "undefined" || !window.__reylumiNativeNotifications || !notificationReadState.identity().viewerId) return Promise.resolve();
  if (nativeCountFlight) { replayPending = true; return nativeCountFlight.promise; }
  const expected = notificationReadState.identity(), controller = new AbortController();
  const flight = { controller, promise: Promise.resolve() };
  flight.promise = (async () => {
    try {
      const status = await nativeBinding(controller.signal);
      const bound = notificationReadState.identity();
      if (!status.supported || controller.signal.aborted || bound.generation !== expected.generation) return;
      const acknowledgementRevision = bound.acknowledgementRevision;
      const timeout = setTimeout(() => controller.abort(), 8_000);
      let data: { unreadCount?: unknown; scopeKey?: string };
      try {
        const cancelled = new Promise<never>((_, reject) => { controller.signal.addEventListener("abort", () => reject(new Error("Notification refresh cancelled.")), { once: true }); });
        const body = async () => {
          const response = await fetch("/api/notifications?limit=1", { cache: "no-store", signal: controller.signal, headers: { "x-reylumi-inbox": "actor-v1" } });
          if (!response.ok) throw Error("Notification refresh unavailable.");
          return response.json();
        };
        data = await Promise.race([body(), cancelled]);
      } finally { clearTimeout(timeout); }
      const current = notificationReadState.identity();
      if (controller.signal.aborted || expected.generation !== current.generation) return;
      if (acknowledgementRevision !== current.acknowledgementRevision) { replayPending = true; return; }
      if (data.scopeKey?.split(":")[0] === expected.viewerId && typeof data.unreadCount === "number") publishNotificationCount(data.unreadCount, data.scopeKey);
    } catch { /* Badge refresh never blocks the opened page or invents a read. */ }
    finally {
      if (nativeCountFlight === flight) {
        nativeCountFlight = null;
        if (replayPending) { replayPending = false; queueMicrotask(() => { void replayNativeNotificationCount(); }); }
      }
    }
  })();
  nativeCountFlight = flight; return flight.promise;
}
