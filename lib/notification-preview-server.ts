import "server-only";

import type { AppNotification } from "@/lib/app-notifications";
import type { CurrentBusinessContext } from "@/lib/current-context";
import { appNotificationToFeedItem, resolveAppNotificationDestination } from "@/lib/notification-feed-items";
import { notificationPresentation, type NotificationPreviewPayload } from "@/lib/notification-presentation";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";

/** Closed, actor-scoped transport. No raw booking, contacts, internal notes or ACK. */
export async function loadNotificationPreview(id: string, context: CurrentBusinessContext): Promise<NotificationPreviewPayload | null> {
  if (!context.user) return null;
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) throw new Error("Notification access is temporarily unavailable.");
  const { data, error } = await client.rpc("notification_preview", { p_id: id });
  if (error) throw new Error("This notification could not be loaded. Please try again.");
  if (!data || data.id !== id || data.recipient_user_id !== context.user.id) return null;
  const notification = data as AppNotification;
  if (notificationPresentation(notification) !== "popup") return null;
  const destination = resolveAppNotificationDestination(notification);
  if (destination.workspaceId && destination.workspaceId !== context.currentWorkspace?.id) return null;
  return {
    presentation: "popup",
    scopeKey: `${context.user.id}:${context.currentWorkspace?.id ?? "personal"}`,
    item: appNotificationToFeedItem(notification),
    destination: { href: destination.href, workspaceId: destination.workspaceId },
    ...(notification.notification_type === "service_relay_offer" && notification.salon_id && /^service-relay:[0-9a-f-]{36}$/i.test(notification.event_key ?? "")
      ? { relay: { offerId: notification.event_key!.split(":")[1], salonId: notification.salon_id } } : {}),
  };
}
