import { isSameOriginMutation } from "@/lib/request-origin";
import { createAuthenticatedSupabaseServerClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { readBookingAvailability } from "@/lib/booking-availability";
import { prepareManualBookingDeposit, readManualBookingDepositLink } from "@/lib/manual-booking-deposit";
import { portableBookingTime } from "@/lib/portable-booking-time";
import { bookingDate, bookingMinute } from "@/lib/portable-booking-layout";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function GET(request: Request) {
  const url = new URL(request.url), salon = url.searchParams.get("salonId");
  if (!uuid.test(salon ?? "")) return Response.json({message: "Invalid salon."}, {status: 400});
  const client = await createAuthenticatedSupabaseServerClient();
  if (!client) return Response.json({message: "Sign in required."}, {status: 401});
  const {data, error} = await client.rpc(url.searchParams.get("catalog") === "1" ? "staff_booking_creation_catalog" : "salon_staff_booking_creation", {p_salon: salon});
  return Response.json(error ? {message: error.message} : data, {status: error ? 403 : 200, headers: {"Cache-Control": "no-store"}});
}
export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return Response.json({message: "Invalid request origin."}, {status: 403});
  try {
    const input = await request.json();
    if (!uuid.test(input.salonId ?? "")) return Response.json({message: "Invalid salon."}, {status: 400});
    const client = await createAuthenticatedSupabaseServerClient();
    if (!client) return Response.json({message: "Sign in required."}, {status: 401});
    let result;
    if (input.action === "payment-link") {
      if (!uuid.test(input.bookingId ?? "")) return Response.json({message: "Choose a valid appointment."}, {status: 400});
      const [actor, staff] = await Promise.all([
        client.rpc("current_public_user_id"), client.rpc("current_user_staff_id_for_salon", {target_salon_id: input.salonId}),
      ]);
      if (actor.error || !uuid.test(actor.data ?? "")) return Response.json({message: "Sign in again before opening this payment link."}, {status: 401});
      if (staff.error || !uuid.test(staff.data ?? "")) return Response.json({message: "Active staff access is required."}, {status: 403});
      try {
        // The authenticated SQL wrapper checks exact salon/booking and creator.
        // New-creation permission does not revoke recovery of an existing hold.
        const link = await readManualBookingDepositLink({salonId: input.salonId, bookingId: input.bookingId,
          creatorUserId: actor.data, authenticatedClient: client});
        if (!link) return Response.json({paymentRequired: true, checkoutUrl: null, message: "No active staff-created payment link is available. Ask the appointment creator or salon owner for help."}, {headers: {"Cache-Control": "no-store"}});
        if (link.status === "complete") return Response.json({paymentRequired: false, checkoutUrl: null, message: "Payment is complete. Refresh the schedule to see the latest appointment status."}, {headers: {"Cache-Control": "no-store"}});
        if (link.status !== "pending" || !Number.isFinite(Date.parse(link.expiresAt)) || Date.parse(link.expiresAt) <= Date.now()) {
          return Response.json({paymentRequired: true, checkoutUrl: null, message: "This payment hold has ended. Ask the salon owner to review the appointment."}, {headers: {"Cache-Control": "no-store"}});
        }
        return Response.json({paymentRequired: true, checkoutUrl: link.checkoutUrl, expiresAt: link.expiresAt,
          message: "This appointment is waiting for customer payment."}, {headers: {"Cache-Control": "no-store"}});
      } catch {
        return Response.json({message: "This payment link could not be opened. Try again or ask the appointment creator or salon owner."}, {status: 403, headers: {"Cache-Control": "no-store"}});
      }
    } else if (input.action === "customers") {
      if (typeof input.query !== "string" || input.query.trim().length < 2 || input.query.length > 150) return Response.json([], {headers: {"Cache-Control": "no-store"}});
      const {data, error} = await client.rpc("staff_booking_customer_suggestions", {p_salon: input.salonId, p_query: input.query});
      return Response.json(error ? {message: error.message} : data, {status: error ? 403 : 200, headers: {"Cache-Control": "no-store"}});
    } else if (input.action === "availability") {
      if (typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)
        || !uuid.test(input.staffId ?? "") || !Array.isArray(input.serviceIds)
        || input.serviceIds.length < 1 || input.serviceIds.length > 10
        || input.serviceIds.some((id: unknown) => typeof id !== "string" || !uuid.test(id))) {
        return Response.json({message: "Choose a date, professional and services."}, {status: 400});
      }
      // A time lookup has the same active-staff and owner-enable gate as saving.
      // Do not expose appointments, customer identities, or another salon's catalog.
      const catalog = await client.rpc("staff_booking_creation_catalog", {p_salon: input.salonId});
      if (catalog.error) return Response.json({message: catalog.error.message}, {status: 403, headers: {"Cache-Control": "no-store"}});
      if (catalog.data?.enabled !== true || !uuid.test(catalog.data?.staffId ?? "")) {
        return Response.json({message: "The salon owner has turned off staff appointment creation."}, {status: 403, headers: {"Cache-Control": "no-store"}});
      }
      if (!catalog.data.staff?.some((staff: {id: string}) => staff.id === input.staffId)
        || input.serviceIds.some((id: string) => !catalog.data.services?.some((service: {id: string}) => service.id === id))) {
        return Response.json({message: "Choose services and a professional from this salon."}, {status: 400, headers: {"Cache-Control": "no-store"}});
      }
      try {
        const availability = await readBookingAvailability({supabase: client, salonId: input.salonId, date: input.date,
          lines: input.serviceIds.map((serviceId: string) => ({serviceId, staffId: input.staffId}))});
        return Response.json(availability, {headers: {"Cache-Control": "no-store"}});
      } catch {
        return Response.json({message: "Available times could not load. Please retry."}, {status: 503, headers: {"Cache-Control": "no-store"}});
      }
    } else if (input.action === "permission") {
      if (typeof input.enabled !== "boolean") return Response.json({message: "Invalid permission."}, {status: 400});
      result = await client.rpc("salon_staff_booking_creation", {p_salon: input.salonId, p_enabled: input.enabled});
    } else if (input.action === "create") {
      const appointment = input.appointment;
      if (!appointment || typeof appointment !== "object" || typeof appointment.name !== "string" || !appointment.name.trim() || appointment.name.length > 150
        || typeof appointment.phone !== "string" || !appointment.phone.trim() || appointment.phone.length > 40 || appointment.phone.replace(/\D/g, "").length < 7
        || typeof appointment.key !== "string" || appointment.key.length < 10 || appointment.key.length > 100
        || (appointment.customerId && !uuid.test(appointment.customerId)) || (appointment.staffId && !uuid.test(appointment.staffId))
        || !Array.isArray(appointment.serviceIds) || appointment.serviceIds.length < 1 || appointment.serviceIds.length > 10
        || appointment.serviceIds.some((id: unknown) => typeof id !== "string" || !uuid.test(id))
        || (appointment.note != null && (typeof appointment.note !== "string" || appointment.note.length > 2000))
        || typeof appointment.startLocal !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(appointment.startLocal)) {
        return Response.json({message: "Enter customer name, phone, services and an available start time."}, {status: 400});
      }
      const catalog = await client.rpc("staff_booking_creation_catalog", {p_salon: input.salonId});
      if (catalog.error || catalog.data?.enabled !== true || !uuid.test(catalog.data?.staffId ?? "")) {
        return Response.json({message: catalog.error?.message ?? "The salon owner has turned off staff appointment creation."}, {status: 403, headers: {"Cache-Control": "no-store"}});
      }
      const target = appointment.staffId || catalog.data.staffId;
      if (!catalog.data.staff?.some((staff: {id: string}) => staff.id === target)
        || appointment.serviceIds.some((id: string) => !catalog.data.services?.some((service: {id: string}) => service.id === id))) {
        return Response.json({message: "Choose services and a professional from this salon."}, {status: 400});
      }
      const startAt = appointment.startAt == null ? portableBookingTime(appointment.startLocal, catalog.data.timezone)
        : typeof appointment.startAt === "string" ? appointment.startAt : null;
      const instant = startAt ? Date.parse(startAt) : NaN;
      if (!startAt || !Number.isFinite(instant) || instant % 60000 !== 0
        || `${bookingDate(startAt, catalog.data.timezone)}T${String(Math.floor(bookingMinute(startAt, catalog.data.timezone) / 60)).padStart(2, "0")}:${String(bookingMinute(startAt, catalog.data.timezone) % 60).padStart(2, "0")}` !== appointment.startLocal) {
        return Response.json({message: "Choose a valid appointment start in the salon's timezone."}, {status: 400});
      }
      const actor = await client.rpc("current_public_user_id");
      if (actor.error || !uuid.test(actor.data ?? "")) return Response.json({message: "Sign in again before creating an appointment."}, {status: 401});
      // The trusted quote repeats active-staff/owner and locked schedule checks.
      // Run it before another availability read so a retry can reuse its own hold.
      try {
        const deposit = await prepareManualBookingDeposit({salonId: input.salonId, creatorUserId: actor.data, authenticatedClient: client, entry: "staff",
          customer: {customerId: appointment.customerId || null, name: appointment.name, phone: appointment.phone},
          serviceIds: appointment.serviceIds, staffIds: appointment.serviceIds.map(() => target),
          startAt, idempotencyKey: appointment.key, internalNotes: appointment.note || null});
        result = deposit.required ? {data: deposit, error: null}
          : await client.rpc("create_staff_appointment", {p_salon: input.salonId, p_input: input.appointment});
      } catch (error) {
        return Response.json({message: error instanceof Error ? error.message : "Payment hold could not be prepared. Please retry."}, {status: 409, headers: {"Cache-Control": "no-store"}});
      }
    } else return Response.json({message: "Invalid action."}, {status: 400});
    if (result.error) return Response.json({message: result.error.message}, {status: result.error.code === "42501" ? 403 : 409});
    revalidatePath("/staff/appointments"); revalidatePath("/bookings"); revalidatePath("/salon-settings");
    return Response.json(result.data, {headers: {"Cache-Control": "no-store"}});
  } catch { return Response.json({message: "Unable to save. Please try again."}, {status: 500}); }
}
