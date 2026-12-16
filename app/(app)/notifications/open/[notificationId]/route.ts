import { getCurrentAppNotification, markAppNotificationRead } from "@/lib/app-notifications";
import { resolveAppNotificationDestination } from "@/lib/notification-feed-items";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { NOTIFICATION_READ_QUERY } from "@/lib/notification-read-state";
import { notificationPresentation, NOTIFICATION_PREVIEW_QUERY } from "@/lib/notification-presentation";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { runWithReadContext } from "@/lib/read-context-scope";
import { selectWorkspaceContext } from "@/lib/workspace-selection";

/** Click payloads contain an ID only. Authority and destination are read anew. */
export async function GET(request: Request, { params }: { params: Promise<{ notificationId: string }> }) {
  const origin = new URL(request.url).origin;
  if ((await headers()).get("x-reylumi-auth-unavailable") === "1")
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const { notificationId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId))
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const authorized = await runWithReadContext(() => Promise.all([
    getCurrentAppNotification(notificationId.toLowerCase()),
    getCurrentBusinessContext(),
  ])).catch(() => null);
  // One fresh read phase owns both identities. Its cells are no longer active
  // during the cookie selector or any acknowledgement write below.
  if (!authorized) return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const [notification, context] = authorized;
  if (!context.user || !notification || notification.id !== notificationId.toLowerCase() || notification.recipient_user_id !== context.user.id)
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  const target = resolveAppNotificationDestination(notification);
  if (!target.href.startsWith("/") || target.href.startsWith("//") || /[\\\r\n]|%5c|%00/i.test(target.href))
    return NextResponse.redirect(new URL("/notifications?error=unavailable", origin));
  // A user's explicit tap acknowledges this exact, freshly authorized notice.
  // Preloading a shortcut and provider delivery never acknowledge anything.
  const explicitOpen = !/prefetch/i.test(request.headers.get("purpose") ?? request.headers.get("sec-purpose") ?? "") && request.headers.get("next-router-prefetch") !== "1";
  const modes = new URL(request.url).searchParams.getAll("mode");
  const destinationMode = modes.length === 1 && modes[0] === "destination";
  const shouldAcknowledge = explicitOpen && (destinationMode || notificationPresentation(notification) !== "popup");
  const destination = new URL(target.href, origin);
  destination.searchParams.delete(NOTIFICATION_READ_QUERY);
  destination.searchParams.delete(NOTIFICATION_PREVIEW_QUERY);
  if (destinationMode && notification.booking_id && ["owner_manager", "staff"].includes(notification.recipient_kind)
    && ["/bookings", "/staff/appointments"].includes(destination.pathname)) {
    // This is an explicit Details choice. The booking comes from the fresh
    // authorized notice, never a client-provided href or booking identifier.
    destination.searchParams.set("bookingId", notification.booking_id);
  }
  if (explicitOpen && !destinationMode && notificationPresentation(notification) === "popup") {
    // Loading or redirecting is not viewing. The authorized popup owns its ACK.
    destination.searchParams.set(NOTIFICATION_PREVIEW_QUERY, notification.id);
  } else if (explicitOpen) {
    // The page remains usable if this acknowledgement fails. Its shared receipt
    // retries the exact authorized ID and reconciles both badges after server ACK.
    destination.searchParams.set(NOTIFICATION_READ_QUERY, notification.id);
  }
  const destinationHref = destination.pathname + destination.search + destination.hash;
  let selectedDestination = destination;
  if (target.workspaceId) {
    const query = new URLSearchParams({ workspace_id: target.workspaceId, destination: destinationHref });
    const requiresDocument = request.headers.get("rsc") === "1" && target.workspaceId !== context.currentWorkspace?.id;
    // Keep the existing membership/destination checks and cookie writer, in
    // this request. No extra HTTP hop or same-workspace layout reset is needed.
    const selected = await selectWorkspaceContext(context, new URL(`/workspace/open?${query}`, origin), { skipCurrentWrite: true, validateOnly: requiresDocument });
    if (!selected.ok) {
      const error = new URL("/my-place", origin);
      error.searchParams.set("error", selected.error);
      return NextResponse.redirect(error);
    }
    if (requiresDocument) {
      // A retained row can carry an older Staff hint after reassignment. Next's
      // normal non-Flight fallback opens this exact ID as a fresh document.
      // Do not change cookies or acknowledge anything in the older RSC tree.
      return new Response("<!doctype html><html><head><title>Opening notification</title></head><body></body></html>", {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", Vary: "RSC, Cookie" },
      });
    }
    selectedDestination = selected.destination;
  }
  if (shouldAcknowledge) await markAppNotificationRead(notificationId).catch(() => false);
  return NextResponse.redirect(selectedDestination);
}
