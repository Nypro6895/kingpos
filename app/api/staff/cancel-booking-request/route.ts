import { isSameOriginMutation } from "@/lib/request-origin";
import { cancelStaffBookingRequestAction } from "@/app/staff/appointments/actions";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ ok: false, message: "Invalid request origin." }, { status: 403 });
  try {
    const input: unknown = JSON.parse(await readBoundedRequestText(request, 2048));
    if (!input || typeof input !== "object" || Array.isArray(input) || !("bookingId" in input) || typeof input.bookingId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.bookingId)) {
      return Response.json({ ok: false, message: "Invalid booking." }, { status: 400 });
    }
    const expectedUpdatedAt = "expectedUpdatedAt" in input ? input.expectedUpdatedAt : undefined;
    if (expectedUpdatedAt !== undefined && (typeof expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(expectedUpdatedAt)))) return Response.json({ ok: false, message: "Invalid booking version." }, { status: 400 });
    const result = await cancelStaffBookingRequestAction(input.bookingId, expectedUpdatedAt);
    return Response.json(result, { status: result.ok ? 200 : 409, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json({ ok: false, message: "Unable to cancel this request. Refresh the schedule before trying again." }, { status: error instanceof RequestBodyError ? error.status : 400 });
  }
}
