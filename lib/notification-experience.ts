import type { NotificationFeedItem } from "@/types/notifications";
import type { NotificationCursor } from "@/lib/notification-center";

export type NotificationExperienceSnapshot = { items: NotificationFeedItem[]; cursor: NotificationCursor | null };

type Position = Pick<NotificationFeedItem, "createdAt" | "id">;
// The keyset query orders by timestamptz, then UUID. Date.parse alone loses
// PostgreSQL's last three fractional digits, including across page boundaries.
const micros = (at: string) => Number((/\.(\d+)/.exec(at)?.[1] ?? "").padEnd(6, "0").slice(3, 6));
export function notificationOrder(a: Position, b: Position) {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || micros(b.createdAt) - micros(a.createdAt)
    || b.id.replace(/^app:/, "").localeCompare(a.id.replace(/^app:/, ""));
}

/** Replace the freshly covered window, preserving older pages outside that window. */
export function reconcileNotificationWindow(previous: NotificationExperienceSnapshot, fresh: NotificationExperienceSnapshot): NotificationExperienceSnapshot {
  if (!fresh.cursor || !fresh.items.length) return fresh;
  const last = fresh.items.at(-1)!;
  const incoming = new Set(fresh.items.map(item => item.id));
  const older = previous.items.filter(item => !incoming.has(item.id) && notificationOrder(item, last) > 0);
  const overlap = previous.items.some(item => incoming.has(item.id));
  // An older page can be retained as a reading anchor without proving that
  // everything between it and the new head has been loaded.
  const coveredCursor = previous.cursor && notificationOrder({ createdAt: previous.cursor.at, id: previous.cursor.id }, last) <= 0;
  return { items: [...fresh.items, ...older], cursor: older.length && overlap && !coveredCursor ? previous.cursor : fresh.cursor };
}

export function appendNotificationWindow(previous: NotificationExperienceSnapshot, page: NotificationExperienceSnapshot): NotificationExperienceSnapshot {
  const merged = new Map([...previous.items, ...page.items].map(item => [item.id, item]));
  return { items: [...merged.values()].sort(notificationOrder), cursor: page.cursor };
}
