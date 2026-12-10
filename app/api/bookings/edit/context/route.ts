import { bookingEditId, BookingEditError, loadBookingEditContextForCurrentSalon } from "@/lib/booking-edit-server";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function GET(request: Request) {
  try {
    const url = new URL(request.url), ids = url.searchParams.getAll("bookingId");
    if (ids.length !== 1 || [...url.searchParams.keys()].some(key => key !== "bookingId")) throw new BookingEditError(400, "invalid_input", "Invalid appointment.");
    const data = await loadBookingEditContextForCurrentSalon(bookingEditId(ids[0]));
    return Response.json(data, { headers });
  } catch (error) {
    return Response.json({ ok: false, code: error instanceof BookingEditError ? error.code : "unavailable", message: error instanceof BookingEditError ? error.message : "The appointment could not be loaded. Please try again." }, { status: error instanceof BookingEditError ? error.status : 503, headers });
  }
}
