import "server-only";
import { createHash } from "node:crypto";
import type { PublicBookingActionResult, PublicBookingCreateInput } from "@/lib/public-booking";
import { marketServiceClient } from "@/lib/market-payments";

// Keep the retry proof in the open form only. Neither the originally supplied
// key nor the persisted digest alone can request a receipt through this path.
export function bookingAttemptKey(input: PublicBookingCreateInput, actorId: string | null) {
  const { retry: _retry, ...fields } = input;
  void _retry;
  const bound = Object.entries(fields).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return "review-v1-" + createHash("sha256").update(JSON.stringify([actorId, bound])).digest("hex");
}

/** Read a minimal acknowledgement. Never recover or rotate guest capabilities
 * or expose saved contact data from an idempotency key. */
export async function findBookingAcknowledgement(
  salonId: string, actorId: string | null, key: string, startAt: string,
): Promise<PublicBookingActionResult | null> {
  const client = marketServiceClient();
  const { data, error } = await client.from("bookings")
    .select("id,customer_user_id,start_at,status,confirmation_status,day_reset_at")
    .eq("salon_id", salonId).eq("idempotency_key", key).maybeSingle();
  if (error) throw new Error("Could not confirm the previous request.");
  if (!data) {
    // A payment event may have committed before finalization. A fresh slot or
    // changed deposit setting must not turn that state into another checkout.
    const order = await client.from("booking_deposit_orders").select("actor_id,status")
      .eq("salon_id", salonId).eq("request_key", key).maybeSingle();
    if (order.error) throw new Error("Could not confirm the previous payment.");
    if (!order.data || (order.data.actor_id === actorId && order.data.status === "pending")) return null;
    return { ok: false, code: "check_previous_payment",
      message: "Check your original payment receipt or contact the salon before booking again. No new payment was started." };
  }
  if (data.customer_user_id !== actorId || data.day_reset_at || Date.parse(data.start_at) !== Date.parse(startAt)
    || !["scheduled", "pending", "confirmed"].includes(data.status)) {
    return {ok: false, code: "check_previous_booking", message: "The earlier request has changed. Check your bookings or use Find my booking before trying again."};
  }
  return {ok: true, bookingId: data.id, accountLinked: !!actorId, code: "duplicate",
    status: data.status, confirmationStatus: data.confirmation_status, message: "Your appointment was already submitted."};
}
