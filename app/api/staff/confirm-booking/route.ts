import { isSameOriginMutation } from "@/lib/request-origin";
import { confirmStaffBookingWithReviewAction } from "@/app/staff/appointments/actions";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return Response.json({ ok: false, message: "Invalid request origin." }, { status: 403 });
  }
  const started = performance.now();
  try {
    const input = JSON.parse(await readBoundedRequestText(request, 2048));
    if (!input || typeof input !== "object" || Array.isArray(input)) return Response.json({ ok: false, message: "Invalid booking." }, { status: 400 });
    if (typeof input.bookingId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.bookingId) || (input.acknowledgeNoShow !== undefined && typeof input.acknowledgeNoShow !== "boolean")) {
      return Response.json({ ok: false, message: "Invalid booking." }, { status: 400 });
    }
    if (input.expectedUpdatedAt !== undefined && (typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt)))) return Response.json({ ok: false, message: "Invalid booking version." }, { status: 400 });
    const result = await confirmStaffBookingWithReviewAction(input);
    const { timings, ...body } = result;
    const timing = [`confirm;dur=${(performance.now() - started).toFixed(1)}`];
    if (timings) timing.push(`auth;dur=${timings.auth.toFixed(1)}`, `rpc;dur=${timings.rpc.toFixed(1)}`);
    return Response.json(body, { headers: { "Cache-Control": "no-store", "Server-Timing": timing.join(",") } });
  } catch (error) {
    return Response.json({ ok: false, message: "Unable to confirm appointment. Refresh the schedule before trying again." }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
}
