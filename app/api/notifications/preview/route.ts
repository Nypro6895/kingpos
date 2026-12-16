import { headers as requestHeaders } from "next/headers";
import { createHash } from "node:crypto";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { loadNotificationPreview, loadRetainedNotificationPreview, NotificationWorkspaceMismatchError, NotificationWorkspacePresentationError } from "@/lib/notification-preview-server";
import { runWithReadAbortSignal, runWithReadContext } from "@/lib/read-context-scope";
import { AuthRejectionError } from "@/lib/supabase/auth-rejection";
import { isNotificationPreviewRequestBinding, NOTIFICATION_PREVIEW_REQUEST_HEADER, NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER, NOTIFICATION_PREVIEW_VIEWER_HEADER } from "@/lib/notification-presentation";

const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  if (request.signal.aborted) return cancelledRead();
  return runWithReadContext(() => runWithReadAbortSignal(request.signal, () => readPreview(request)));
}

function cancelledRead() {
  return Response.json({ error: "Notification read cancelled." }, { status: 499, headers });
}

async function readPreview(request: Request) {
  const url = new URL(request.url), ids = url.searchParams.getAll("id");
  if (ids.length !== 1 || !uuid.test(ids[0])) return Response.json({ error: "Invalid notification." }, { status: 400, headers });
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1")
    return Response.json({ error: "Please reconnect and try again." }, { status: 503, headers });
  try {
    if (url.searchParams.get("v") === "2") {
      const binding = { id: request.headers.get(NOTIFICATION_PREVIEW_REQUEST_HEADER), originScope: request.headers.get(NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER) };
      if (url.searchParams.getAll("v").length !== 1 || !isNotificationPreviewRequestBinding(binding))
        return Response.json({ error: "Invalid notification request." }, { status: 400, headers });
      const payload = await loadRetainedNotificationPreview(ids[0].toLowerCase(), binding);
      if (request.signal.aborted) return cancelledRead();
      if (!payload) return Response.json({ error: "This notification is no longer available." }, { status: 404, headers });
      // A conditional response is permission-checked and data-checked every
      // time. Only the closed payload is hashed; a nonce is transport binding.
      const closedPayload = { ...payload, requestBinding: undefined };
      const etag = `"${createHash("sha256").update(JSON.stringify(closedPayload)).digest("base64url")}"`;
      const responseHeaders = { ...headers, Vary: "Cookie, x-reylumi-notification-origin-scope", ETag: etag,
        [NOTIFICATION_PREVIEW_VIEWER_HEADER]: payload.viewerId,
        [NOTIFICATION_PREVIEW_REQUEST_HEADER]: binding.id,
        [NOTIFICATION_PREVIEW_ORIGIN_SCOPE_HEADER]: binding.originScope };
      if (request.headers.get("if-none-match")?.split(",").map(value => value.trim()).includes(etag))
        return new Response(null, { status: 304, headers: responseHeaders });
      return Response.json(payload, { headers: responseHeaders });
    }
    const context = await getCurrentBusinessContext();
    if (request.signal.aborted) return cancelledRead();
    if (!context.user) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    const payload = await loadNotificationPreview(ids[0].toLowerCase(), context);
    if (request.signal.aborted) return cancelledRead();
    if (!payload) return Response.json({ error: "This notification is no longer available." }, { status: 404, headers });
    return Response.json(payload, { headers });
  } catch (error) {
    if (request.signal.aborted) return cancelledRead();
    if (error instanceof AuthRejectionError)
      return Response.json({ error: error.message }, { status: error.status, headers });
    if (error instanceof NotificationWorkspacePresentationError)
      return Response.json({ code: "workspace_presentation_required", error: error.message, viewerId: error.viewerId, reopenHref: error.reopenHref }, { status: 409, headers });
    if (error instanceof NotificationWorkspaceMismatchError)
      return Response.json({ error: error.message, viewerId: error.viewerId, reopenHref: error.reopenHref }, { status: 409, headers });
    return Response.json({ error: "This notification could not be loaded. Please try again." }, { status: 503, headers });
  }
}
