import { getCurrentAppNotification, markAppNotificationRead } from "@/lib/app-notifications";
import { resolveAppNotificationDestination } from "@/lib/notification-feed-items";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { NOTIFICATION_READ_QUERY } from "@/lib/notification-read-state";
import { notificationPresentation, NOTIFICATION_PREVIEW_QUERY } from "@/lib/notification-presentation";

/** Click payloads contain an ID only. Authority and destination are read anew. */
export async function GET(request: Request, { params }: { params: Promise<{ notificationId: string }> }) {
  const origin = new URL(request.url).origin;
  if ((await headers()).get("x-reylumi-auth-unavailable") === "1")
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const { notificationId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId))
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const notification = await getCurrentAppNotification(notificationId);
  if (!notification) return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const target = resolveAppNotificationDestination(notification);
  if (!target.href.startsWith("/") || target.href.startsWith("//") || /[\\\r\n]|%5c|%00/i.test(target.href))
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  // A user's explicit tap acknowledges this exact, freshly authorized notice.
  // Preloading a shortcut and provider delivery never acknowledge anything.
  const explicitOpen = !/prefetch/i.test(request.headers.get("purpose") ?? request.headers.get("sec-purpose") ?? "") && request.headers.get("next-router-prefetch") !== "1";
  const destination = new URL(target.href, origin);
  destination.searchParams.delete(NOTIFICATION_READ_QUERY);
  destination.searchParams.delete(NOTIFICATION_PREVIEW_QUERY);
  if (explicitOpen && notificationPresentation(notification) === "popup") {
    // Loading or redirecting is not viewing. The authorized popup owns its ACK.
    destination.searchParams.set(NOTIFICATION_PREVIEW_QUERY, notification.id);
  } else if (explicitOpen) {
    // The page remains usable if this acknowledgement fails. Its shared receipt
    // retries the exact authorized ID and reconciles both badges after server ACK.
    await markAppNotificationRead(notificationId).catch(() => false);
    destination.searchParams.set(NOTIFICATION_READ_QUERY, notification.id);
  }
  const destinationHref = destination.pathname + destination.search + destination.hash;
  if (target.workspaceId) {
    const query = new URLSearchParams({ workspace_id: target.workspaceId, destination: destinationHref });
    return NextResponse.redirect(new URL(`/workspace/open?${query}`, origin));
  }
  return NextResponse.redirect(destination);
}
