import type { NotificationFeedItem } from "@/types/notifications";

export const NOTIFICATION_PREVIEW_QUERY = "notificationPreview";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type NotificationPresentation = "popup" | "destination";

/** Only known concise events opt in. Unknown/new events retain their own page. */
export function notificationPresentation(notification: {
  notification_type: string; recipient_kind: string; booking_id?: string | null; event_key?: string | null; salon_id?: string | null;
}): NotificationPresentation {
  if (["login_alert", "security_account_changed", "security_two_factor_changed", "admin_message", "profile_followed"].includes(notification.notification_type)) return "popup";
  if (notification.notification_type === "service_relay_offer" && notification.recipient_kind === "staff"
    && uuid.test(notification.salon_id ?? "") && /^service-relay:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notification.event_key ?? "")) return "popup";
  if (["public_booking_created", "booking_change"].includes(notification.notification_type)
    && ["owner_manager", "staff"].includes(notification.recipient_kind)
    && uuid.test(notification.booking_id ?? "")) return "popup";
  return "destination";
}

export function notificationPreviewId(url: URL) {
  const ids = url.searchParams.getAll(NOTIFICATION_PREVIEW_QUERY);
  return ids.length === 1 && uuid.test(ids[0]) ? ids[0].toLowerCase() : null;
}

export function withoutNotificationPreview(url: URL, id: string) {
  if (notificationPreviewId(url) !== id) return null;
  const target = new URL(url); target.searchParams.delete(NOTIFICATION_PREVIEW_QUERY);
  return target.pathname + target.search + target.hash;
}

export function safeNotificationDestination(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
    && !/[\\\r\n]|%5c|%00/i.test(value);
}

export type NotificationPreviewPayload = {
  scopeKey: string;
  item: NotificationFeedItem;
  destination: { href: string; workspaceId: string | null };
  presentation: "popup";
  relay?: { offerId: string; salonId: string };
};

/** The response is still authorized server-side; these guards reject stale or malformed transport. */
export function isNotificationPreviewPayload(value: unknown, id: string, viewerId: string): value is NotificationPreviewPayload {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<NotificationPreviewPayload>, item = data.item;
  if (data.relay && (item?.notificationType !== "service_relay_offer" || !uuid.test(data.relay.offerId) || !uuid.test(data.relay.salonId))) return false;
  if (item?.notificationType === "service_relay_offer" && !data.relay) return false;
  return data.presentation === "popup" && typeof data.scopeKey === "string" && data.scopeKey.split(":")[0] === viewerId
    && Boolean(item && item.id === `app:${id}` && item.source === "app" && typeof item.title === "string"
      && (item.body === null || typeof item.body === "string") && typeof item.meta === "string"
      && item.action?.type === "open-app" && item.action.notificationId === id
      && safeNotificationDestination(item.action.href)
      && data.destination && safeNotificationDestination(data.destination.href)
      && (data.destination.workspaceId === null || /^(manage|staff):[0-9a-f-]{36}$/i.test(data.destination.workspaceId)));
}
