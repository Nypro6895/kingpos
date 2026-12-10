import { isSameOriginMutation } from "@/lib/request-origin";
import { readBoundedRequestText, RequestBodyError } from "@/lib/request-body";
import { BookingEditError, parseBookingEditRequest, previewBookingEditForCurrentSalon } from "@/lib/booking-edit-server";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({ ok: false, message: "Invalid request origin." }, { status: 403, headers });
  try {
    const input = parseBookingEditRequest(JSON.parse(await readBoundedRequestText(request, 64 * 1024)));
    return Response.json(await previewBookingEditForCurrentSalon(input), { headers });
  } catch (error) {
    const status = error instanceof BookingEditError ? error.status : error instanceof RequestBodyError ? error.status : error instanceof SyntaxError ? 400 : 503;
    return Response.json({ ok: false, code: error instanceof BookingEditError ? error.code : "unavailable", message: error instanceof BookingEditError ? error.message : "The appointment plan could not be checked. Please try again." }, { status, headers });
  }
}
