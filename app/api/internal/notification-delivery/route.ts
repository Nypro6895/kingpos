import { timingSafeEqual } from "node:crypto";
import { dispatchNotificationDeliveries } from "@/lib/notification-delivery";
async function dispatch(request: Request, secret: string | undefined) {
  const supplied = request.headers.get("authorization") ?? "", expected = `Bearer ${secret ?? ""}`;
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return new Response("Unauthorized", { status: 401 });
  try { return Response.json(await dispatchNotificationDeliveries(), { headers: { "Cache-Control": "no-store" } }); }
  catch { return Response.json({ error: "Notification delivery is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
export const POST = (request: Request) => dispatch(request, process.env.NOTIFICATION_WORKER_SECRET);
export const GET = (request: Request) => dispatch(request, process.env.CRON_SECRET);
