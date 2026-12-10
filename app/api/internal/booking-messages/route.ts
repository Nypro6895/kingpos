import { closeDuePayrollPeriods } from "@/lib/payroll-close-worker";
import { timingSafeEqual } from "node:crypto";
import { enqueueNotificationReminders } from "@/lib/notification-reminders";
import { dispatchBookingMessages } from "@/lib/booking-notifications";

function authorized(request: Request, secret: string | undefined) {
  const supplied = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret ?? ""}`;
  return Boolean(secret && Buffer.byteLength(supplied) === Buffer.byteLength(expected) && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)));
}
function disabled() {
  return process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH === "1" || process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH === "1";
}

export async function POST(request: Request) {
  if (!authorized(request, process.env.BOOKING_MESSAGES_WORKER_SECRET)) return new Response("Unauthorized", { status: 401 });
  if (disabled()) return Response.json({ configured: false, disabled: true, processed: 0 });
  const [messages, reminders, payroll] = await Promise.all([dispatchBookingMessages(), enqueueNotificationReminders().catch(() => ({ configured: false, queued: 0, error: "In-app notifications are temporarily unavailable." })), closeDuePayrollPeriods().catch(() => ({configured:true,published:0,failed:1}))]);
  return Response.json({ ...messages, reminders, payroll });
}

// Vercel cron sends GET with CRON_SECRET. This notification-only path never
// closes payroll periods or changes financial records.
export async function GET(request: Request) {
  if (!authorized(request, process.env.CRON_SECRET)) return new Response("Unauthorized", { status: 401 });
  if (disabled()) return Response.json({ configured: false, disabled: true, processed: 0 });
  try {
    const [messages, reminders] = await Promise.all([dispatchBookingMessages(), enqueueNotificationReminders()]);
    return Response.json({ ...messages, reminders }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Booking notification delivery is temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
