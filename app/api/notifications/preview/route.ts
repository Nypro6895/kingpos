import { headers as requestHeaders } from "next/headers";
import { getCurrentBusinessContext } from "@/lib/current-context";
import { loadNotificationPreview } from "@/lib/notification-preview-server";

const headers = { "Cache-Control": "private, no-store", "Vary": "Cookie" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
  const ids = new URL(request.url).searchParams.getAll("id");
  if (ids.length !== 1 || !uuid.test(ids[0])) return Response.json({ error: "Invalid notification." }, { status: 400, headers });
  if ((await requestHeaders()).get("x-reylumi-auth-unavailable") === "1")
    return Response.json({ error: "Please reconnect and try again." }, { status: 503, headers });
  try {
    const context = await getCurrentBusinessContext();
    if (!context.user) return Response.json({ error: "Please sign in again." }, { status: 401, headers });
    const payload = await loadNotificationPreview(ids[0].toLowerCase(), context);
    if (!payload) return Response.json({ error: "This notification is no longer available." }, { status: 404, headers });
    return Response.json(payload, { headers });
  } catch {
    return Response.json({ error: "This notification could not be loaded. Please try again." }, { status: 503, headers });
  }
}
