"use client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { CustomerNotificationSummary } from "@/app/customer-shell-context";
import type { NotificationFeedItem } from "@/types/notifications";
import { experienceResourceCache } from "@/lib/experience-resource-cache";
import { NOTIFICATIONS_SEED, NOTIFICATIONS_REFRESH, NOTIFICATIONS_VIEWED, NOTIFICATIONS_COUNT, confirmedNotificationItems, notificationReadState, publishNotificationCount, replayNativeNotificationCount } from '@/lib/notification-read-sync';
export { NOTIFICATIONS_SEED, NOTIFICATIONS_REFRESH, NOTIFICATIONS_VIEWED, queueViewedNotification } from '@/lib/notification-read-sync';
let generation = 0;
let listeningForReset = false;
function listenForReset() {
  if (listeningForReset || typeof window === 'undefined') return;
  listeningForReset = true;
  window.addEventListener('reylumi:experience-reset', () => { generation++; });
  window.addEventListener('reylumi:app-local-reset', () => { generation++; });
}
export function readFeedItems(items: NotificationFeedItem[], ids: string[]) {
  const set = new Set(ids.map((id) => `app:${id}`));
  return items.map((item) =>
    set.has(item.id) ? { ...item, unread: false, status: "read" } : item,
  );
}
function createNotificationStore(
  initial: CustomerNotificationSummary,
  scope: string,
) {
  const viewerId = scope.split(':')[0];
  const normalize = (summary: CustomerNotificationSummary) => {
    const previewItems = confirmedNotificationItems(summary.previewItems, viewerId);
    const newlyKnown = summary.previewItems.filter((item, index) => item.unread && !previewItems[index]?.unread).length;
    const acceptedCount = notificationReadState.count(viewerId)?.count;
    return { ...summary, previewItems, total: acceptedCount ?? Math.max(0, summary.total - newlyKnown), bookingNotifications: acceptedCount ?? Math.max(0, summary.bookingNotifications - newlyKnown) };
  };
  let snapshot = normalize(initial);
  let running: Promise<void> | null = null;
  let pendingForcedRefresh = false;
  let refreshedAt = Date.now();
  let disposed = false;
  let hasLiveUpdate = false;
  const listeners = new Set<() => void>();
  let controller = new AbortController();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    scope,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    seed(summary:CustomerNotificationSummary,key:string) {
      if(key!==scope || disposed || hasLiveUpdate)return;
      snapshot=normalize(summary);refreshedAt=Date.now();notify();
    },
    snapshot: () => snapshot,
    serverSnapshot: () => initial,
    viewed(ids: string[]) {
      hasLiveUpdate = true;
      const count = snapshot.previewItems.filter(
        (item) => item.unread && ids.includes(item.id.replace(/^app:/, "")),
      ).length;
      snapshot = {
        ...snapshot,
        previewItems: readFeedItems(snapshot.previewItems, ids),
        bookingNotifications: Math.max(
          0,
          snapshot.bookingNotifications - count,
        ),
        total: Math.max(0, snapshot.total - count),
      };
      notify();
    },
    count(count: number, key: string) {
      if (key.split(":")[0] !== viewerId || notificationReadState.identity().viewerId !== viewerId) return;
      hasLiveUpdate = true;
      snapshot = { ...snapshot, total: count, bookingNotifications: count };
      notify();
    },
    refresh(force = false): Promise<void> | null {
      if (disposed || experienceResourceCache.stats().suspended)
        return running;
      if (running) {
        if (force) pendingForcedRefresh = true;
        return running;
      }
      if (!force && Date.now() - refreshedAt < 30000) return null;
      const requestGeneration = generation;
      const readIdentity = notificationReadState.identity();
      const requestController = controller;
      const flight = Promise.resolve().then(async () => {
        try {
          const response = await fetch("/api/notifications?limit=5", {
            cache: "no-store",
            headers: { "x-reylumi-inbox": "actor-v1" },
            signal: requestController.signal,
          });
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
          const currentReadIdentity = notificationReadState.identity();
          if (disposed || requestController !== controller || requestController.signal.aborted || requestGeneration !== generation || experienceResourceCache.stats().suspended || readIdentity.generation !== currentReadIdentity.generation || readIdentity.acknowledgementRevision !== currentReadIdentity.acknowledgementRevision || data.scopeKey?.split(":")[0] !== viewerId) return;
          hasLiveUpdate = true;
          const actionItems = snapshot.previewItems.filter(
            (item) => item.source !== "app",
          );
          snapshot = {
            ...snapshot,
            previewItems: confirmedNotificationItems([...data.items, ...actionItems], viewerId),
            bookingNotifications: data.unreadCount,
            total: data.unreadCount,
          };
          refreshedAt = Date.now();
          publishNotificationCount(data.unreadCount, data.scopeKey);
          void replayNativeNotificationCount();
          notify();
        } catch {
          // Background refresh leaves the current summary readable without a banner.
        } finally {
          if (running === flight) {
            running = null;
            const pending = pendingForcedRefresh;
            pendingForcedRefresh = false;
            const current = notificationReadState.identity();
            // An ACK may advance acknowledgementRevision while this read is
            // running. Its explicit force still needs one fresh server read.
            if (pending && !disposed && !experienceResourceCache.stats().suspended &&
                requestController === controller && !requestController.signal.aborted && requestGeneration === generation &&
                readIdentity.generation === current.generation && readIdentity.viewerId === current.viewerId && current.viewerId === viewerId)
              void this.refresh(true);
          }
        }
      });
      running = flight;
      return running;
    },
    activate() {
      disposed = false;
      if (controller.signal.aborted) controller = new AbortController();
    },
    dispose() {
      disposed = true;
      pendingForcedRefresh = false;
      running = null;
      controller.abort();
    },
  };
}
export function useNotificationSummary(
  initial: CustomerNotificationSummary,
  scope: string,
  enabled = true,
) {
  const store = useMemo(
    () => createNotificationStore(initial, scope),
    [initial, scope],
  );
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.serverSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    listenForReset();
    store.activate();
    const acceptedCount = notificationReadState.count(scope.split(":")[0])?.count;
    publishNotificationCount(store.snapshot().total, scope);
    void replayNativeNotificationCount();
    // Cached props cannot overwrite a newer account ACK, including IDs outside
    // the preview window. A fresh GET remains authoritative for subsequent events.
    const refresh = (event?: Event) => {
      if (document.visibilityState === "visible")
        void store.refresh(
          event instanceof CustomEvent ? event.detail?.force !== false : true,
        );
    };
    const viewed = (event: Event) =>
      store.viewed((event as CustomEvent<string[]>).detail);
    const count = (event: Event) => {
      const detail = (event as CustomEvent<{ count: number; scope: string }>)
        .detail;
      store.count(detail.count, detail.scope);
    };
    const seed=(event:Event)=>{
      const detail=(event as CustomEvent<{summary:CustomerNotificationSummary;scope:string}>).detail;
      if (detail.scope !== scope) return;
      store.seed(detail.summary,detail.scope);
      const accepted = notificationReadState.count(scope.split(":")[0])?.count;
      if (accepted !== undefined && accepted !== detail.summary.total) void store.refresh(true);
    };
    window.addEventListener(NOTIFICATIONS_SEED,seed);
    window.addEventListener(NOTIFICATIONS_REFRESH, refresh);
    window.addEventListener(NOTIFICATIONS_VIEWED, viewed);
    window.addEventListener(NOTIFICATIONS_COUNT, count);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const poll = window.setInterval(refresh, 60000);
    if (acceptedCount !== undefined && acceptedCount !== initial.total) void store.refresh(true);
    return () => {
      window.removeEventListener(NOTIFICATIONS_SEED,seed);
      window.removeEventListener(NOTIFICATIONS_REFRESH, refresh);
      window.removeEventListener(NOTIFICATIONS_VIEWED, viewed);
      window.removeEventListener(NOTIFICATIONS_COUNT, count);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(poll);
      store.dispose();
    };
  }, [store, enabled, scope, initial.total]);
  return snapshot;
}

export async function markAllCenterViewed() {
  const requestGeneration = generation;
  const response = await fetch("/api/notifications", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ all: true }),
  });
  if (!response.ok) throw Error("Could not mark notifications viewed.");
  if (requestGeneration !== generation) return;
  window.dispatchEvent(new Event(NOTIFICATIONS_REFRESH));
}
