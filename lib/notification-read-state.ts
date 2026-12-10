import type { NotificationFeedItem } from "@/types/notifications";

export const NOTIFICATION_READ_QUERY = "notificationReadId";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type NotificationReadStatus = "pending" | "failed" | "unavailable" | "confirmed" | undefined;

export function notificationReadId(value: string | null | undefined) {
  return typeof value === "string" && uuid.test(value) ? value.toLowerCase() : null;
}

/** A navigation hint only. The existing acknowledgement API still authorizes every ID. */
export function notificationReadMarker(url: URL) {
  const values = url.searchParams.getAll(NOTIFICATION_READ_QUERY);
  return values.length === 1 ? notificationReadId(values[0]) : null;
}

export function withoutNotificationReadMarker(url: URL, id: string) {
  if (notificationReadMarker(url) !== id) return null;
  const target = new URL(url);
  target.searchParams.delete(NOTIFICATION_READ_QUERY);
  return target.pathname + target.search + target.hash;
}

/** Session memory only: accepted reads survive role/filter changes, never another person. */
export function createNotificationReadState() {
  let viewer: string | null = null;
  let scope: string | null = null;
  let generation = 0;
  let acknowledgementRevision = 0;
  let revision = 0;
  let count: { count: number; scopeKey: string } | null = null;
  const confirmed = new Set<string>();
  const statuses = new Map<string, NotificationReadStatus>();
  const listeners = new Set<() => void>();
  const notify = () => { ++revision; listeners.forEach(listener => listener()); };
  const clearPending = () => { for (const [id, state] of statuses) if (state !== "confirmed") statuses.delete(id); };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    identity: () => ({ viewerId: viewer, scope, generation, acknowledgementRevision }),
    revision: () => revision,
    status: (id: string) => statuses.get(id),
    owns: (id: string) => statuses.has(id),
    activate(viewerId: string, nextScope: string) {
      if (viewer === viewerId && scope === nextScope) return false;
      ++generation;
      if (viewer !== viewerId) { confirmed.clear(); statuses.clear(); count = null; ++acknowledgementRevision; }
      else clearPending();
      viewer = viewerId; scope = nextScope; notify(); return true;
    },
    reset(logout = false) {
      ++generation; clearPending();
      if (logout) { viewer = null; scope = null; confirmed.clear(); statuses.clear(); count = null; ++acknowledgementRevision; }
      notify();
    },
    pending(id: string) { if (!confirmed.has(id)) { statuses.set(id, "pending"); notify(); } },
    failed(ids: string[]) { ids.forEach(id => { if (!confirmed.has(id)) statuses.set(id, "failed"); }); notify(); },
    rejected(ids: string[]) { ids.forEach(id => { if (!confirmed.has(id)) statuses.set(id, "unavailable"); }); notify(); },
    acknowledge(ids: string[]) {
      let changed = false;
      ids.forEach(id => { if (!confirmed.has(id)) changed = true; confirmed.add(id); statuses.set(id, "confirmed"); });
      if (changed) ++acknowledgementRevision;
      notify();
    },
    apply(items: NotificationFeedItem[], viewerId: string | null | undefined) {
      if (!viewerId || viewerId !== viewer || !confirmed.size) return items;
      return items.map(item => item.id.startsWith("app:") && confirmed.has(item.id.slice(4))
        ? { ...item, unread: false, status: "read" } : item);
    },
    acceptCount(value: number, scopeKey: string) {
      if (!viewer || scopeKey.split(":")[0] !== viewer || !Number.isSafeInteger(value) || value < 0) return false;
      count = { count: value, scopeKey }; return true;
    },
    count: (viewerId: string) => viewerId === viewer ? count : null,
  };
}
