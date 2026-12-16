import "server-only";

import type { AppNotification } from "@/lib/app-notifications";
import type { CurrentBusinessContext } from "@/lib/current-context";
import { appNotificationToFeedItem, resolveAppNotificationDestination } from "@/lib/notification-feed-items";
import { notificationPresentation, type NotificationPreviewPayload, type NotificationPreviewRequestBinding, type RetainedNotificationPreviewPayload } from "@/lib/notification-presentation";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { getExperienceContext } from "@/lib/experience-context";
import { AuthRejectionError } from "@/lib/supabase/auth-rejection";

export class NotificationWorkspaceMismatchError extends Error {
  constructor(readonly viewerId: string, readonly reopenHref: string) {
    super("Open this notification in its authorized workspace.");
  }
}

export class NotificationWorkspacePresentationError extends Error {
  constructor(readonly viewerId: string, readonly reopenHref: string) {
    super("Open this notification in its authorized workspace.");
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The SQL reader authenticates the original recipient and current exact-salon
 * authority. Shell selection and correlation headers are never read grants. */
export async function loadRetainedNotificationPreview(id: string, requestBinding: NotificationPreviewRequestBinding): Promise<RetainedNotificationPreviewPayload | null> {
  const client = await createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true });
  if (!client) throw new AuthRejectionError(401);
  const { data, error } = await client.rpc("notification_preview", { p_id: id });
  if (error?.code === "PT401" || error?.code === "PT403") throw new AuthRejectionError(error.code === "PT403" ? 403 : 401);
  if (error) throw new Error("This notification could not be loaded. Please try again.");
  if (!data || data.id !== id || !uuid.test(data.recipient_user_id ?? "")) return null;
  const notification = data as AppNotification;
  const viewerId = data.recipient_user_id as string;
  if (notificationPresentation(notification) !== "popup") return null;
  // Relay's child currently requires the global Staff context for its own
  // summary/actions. Preserve that admission boundary until it has a scoped API.
  if (notification.notification_type === "service_relay_offer")
    throw new NotificationWorkspacePresentationError(viewerId, `/notifications/open/${id}`);
  const destination = resolveAppNotificationDestination(notification);
  return {
    schemaVersion: 2,
    viewerId,
    requestBinding,
    target: { workspaceId: destination.workspaceId, salonId: notification.salon_id, recipientKind: notification.recipient_kind },
    presentation: "popup",
    scopeKey: `${viewerId}:${destination.workspaceId ?? "personal"}`,
    authorizationScope: `notification:${viewerId}:${destination.workspaceId ?? "personal"}:${notification.recipient_kind}`,
    item: appNotificationToFeedItem(notification),
    destination: { href: destination.href, workspaceId: destination.workspaceId },
  };
}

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
  if (destination.workspaceId && destination.workspaceId !== context.currentWorkspace?.id) {
    // A valid recipient can arrive with retained Staff context after an Owner
    // handoff. Reopen through the normal verified cookie writer, without
    // releasing any preview content into that older workspace.
    if (context.workspaceOptions?.some(option => option.id === destination.workspaceId))
      throw new NotificationWorkspaceMismatchError(context.user.id, `/notifications/open/${id}`);
    return null;
  }
  return {
    presentation: "popup",
    scopeKey: `${context.user.id}:${context.currentWorkspace?.id ?? "personal"}`,
    authorizationScope: getExperienceContext(context).scope,
    item: appNotificationToFeedItem(notification),
    destination: { href: destination.href, workspaceId: destination.workspaceId },
    ...(notification.notification_type === "service_relay_offer" && notification.salon_id && /^service-relay:[0-9a-f-]{36}$/i.test(notification.event_key ?? "")
      ? { relay: { offerId: notification.event_key!.split(":")[1], salonId: notification.salon_id } } : {}),
  };
}
