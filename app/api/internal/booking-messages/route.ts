import { closeDuePayrollPeriods } from "@/lib/payroll-close-worker";
import { timingSafeEqual } from "node:crypto";
import { enqueueNotificationReminders } from "@/lib/notification-reminders";
import { dispatchBookingMessages } from "@/lib/booking-notifications";

export async function POST(request: Request) {
  const secret = process.env.BOOKING_MESSAGES_WORKER_SECRET;
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret ?? ""}`;
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return new Response("Unauthorized", { status: 401 });
  const [messages, reminders, payroll] = await Promise.all([dispatchBookingMessages(), enqueueNotificationReminders().catch(() => ({ configured: false, queued: 0, error: "In-app notifications are temporarily unavailable." })), closeDuePayrollPeriods().catch(() => ({configured:true,published:0,failed:1}))]);
  return Response.json({ ...messages, reminders, payroll });
}

// Hosted scheduling sends booking messages only. Keep payroll and the existing
// broader POST worker separate from this minute-by-minute task.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET, supplied = request.headers.get("authorization") ?? "", expected = `Bearer ${secret ?? ""}`;
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return new Response("Unauthorized", { status: 401 });
  try { return Response.json(await dispatchBookingMessages(), { headers: { "Cache-Control": "no-store" } }); }
  catch { return Response.json({ error: "Appointment updates are temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } }); }
}
