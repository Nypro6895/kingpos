import type { NotificationFeedItem } from "@/types/notifications";

export const NOTIFICATION_PREVIEW_QUERY = "notificationPreview";
export const NOTIFICATION_PREVIEW_REQUEST_HEADER = "x-reylumi-notification-request";
export const NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER = "x-reylumi-notification-origin-scope";
export const NOTIFICATION_PREVIEW_VIEWER_HEADER = "x-reylumi-notification-viewer";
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
  authorizationScope: string;
  item: NotificationFeedItem;
  destination: { href: string; workspaceId: string | null };
  presentation: "popup";
  relay?: { offerId: string; salonId: string };
};

/** Correlation only. Neither field grants access to a salon or operation. */
export type NotificationPreviewRequestBinding = { id: string; originScope: string };
export type RetainedNotificationPreviewPayload = NotificationPreviewPayload & {
  schemaVersion: 2;
  viewerId: string;
  requestBinding: NotificationPreviewRequestBinding;
  target: { workspaceId: string | null; salonId: string | null; recipientKind: "customer" | "owner_manager" | "staff" };
};

export function isNotificationPreviewRequestBinding(value: unknown): value is NotificationPreviewRequestBinding {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<NotificationPreviewRequestBinding>;
  return typeof data.id === "string" && /^[A-Za-z0-9._:-]{8,128}$/.test(data.id)
    && typeof data.originScope === "string" && /^[A-Za-z0-9:_-]{1,256}$/.test(data.originScope);
}

/** The response is still authorized server-side; these guards reject stale or malformed transport. */
export function isNotificationPreviewPayload(value: unknown, id: string, viewerId: string): value is NotificationPreviewPayload {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<NotificationPreviewPayload>, item = data.item;
  if (data.relay && (item?.notificationType !== "service_relay_offer" || !uuid.test(data.relay.offerId) || !uuid.test(data.relay.salonId))) return false;
  if (item?.notificationType === "service_relay_offer" && !data.relay) return false;
  return data.presentation === "popup" && typeof data.authorizationScope === "string" && typeof data.scopeKey === "string" && data.scopeKey.split(":")[0] === viewerId
    && Boolean(item && item.id === `app:${id}` && item.source === "app" && typeof item.title === "string"
      && (item.body === null || typeof item.body === "string") && typeof item.meta === "string"
      && item.action?.type === "open-app" && item.action.notificationId === id
      && safeNotificationDestination(item.action.href)
      && data.destination && safeNotificationDestination(data.destination.href)
      && (data.destination.workspaceId === null || /^(manage|staff):[0-9a-f-]{36}$/i.test(data.destination.workspaceId)));
}

/** Target authority is server-derived and may differ from the retained shell. */
export function isRetainedNotificationPreviewPayload(value: unknown, id: string, viewerId: string, binding: NotificationPreviewRequestBinding): value is RetainedNotificationPreviewPayload {
  if (!isNotificationPreviewPayload(value, id, viewerId)) return false;
  const data = value as Partial<RetainedNotificationPreviewPayload>;
  return data.schemaVersion === 2 && data.viewerId === viewerId && uuid.test(viewerId)
    && isNotificationPreviewRequestBinding(data.requestBinding)
    && data.requestBinding.id === binding.id && data.requestBinding.originScope === binding.originScope
    && Boolean(data.target && ["customer", "owner_manager", "staff"].includes(data.target.recipientKind)
      && (data.target.salonId === null || uuid.test(data.target.salonId))
      && data.target.workspaceId === data.destination?.workspaceId);
}

/** A mismatch can only reopen this exact notice through its authorized route. */
export function notificationWorkspaceRecoveryHref(value: unknown, id: string, viewerId: string): string | null {
  if (!value || typeof value !== "object") return null;
  const data = value as { viewerId?: unknown; reopenHref?: unknown };
  return data.viewerId === viewerId && data.reopenHref === `/notifications/open/${id}` ? data.reopenHref : null;
}
