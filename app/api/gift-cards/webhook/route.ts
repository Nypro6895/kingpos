import { matchesBookingPaymentMode } from "@/lib/booking-deposit";
import { giftPaymentReference, verifyGiftSignature, syncGiftOnline } from "@/lib/gift-card-stripe";
import { marketServiceClient } from "@/lib/market-payments";
import { readBoundedRequestText, requestBodyFailure } from "@/lib/request-body";
export async function POST(request: Request) {
  let raw: string;
  try { raw = await readBoundedRequestText(request, 1000000); }
  catch (error) { return requestBodyFailure(error); }
  if (!verifyGiftSignature(raw, request.headers.get("stripe-signature") ?? "")) return new Response("Invalid signature", { status: 400 });
  try {
    const event = JSON.parse(raw); const object = event.data?.object;
    const dispute = event.type === "charge.dispute.created";
    const refund = event.type === "charge.refunded";
    const checkout = event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
    if ((!checkout && !refund && !dispute) || !matchesBookingPaymentMode(event.livemode)) return Response.json({ received: true });
    let id = object?.metadata?.gift_card_order;
    if (!id && !dispute) return Response.json({ received: true });
    const intent = giftPaymentReference(object?.payment_intent);
    if (dispute && !id && intent) {
      const found = await marketServiceClient().from("gift_card_online_orders").select("id,stripe_account").eq("payment_intent", intent).maybeSingle();
      if (found.error) throw new Error("Payment review will retry");
      if (found.data && found.data.stripe_account === event.account) id = found.data.id;
    }
    if (id) {
      if (typeof event.account !== "string" || !event.account ||
          (object.livemode !== undefined && !matchesBookingPaymentMode(object.livemode))) throw new Error("Connected account required");
      const session = checkout ? giftPaymentReference(object.id) : undefined;
      const charge = dispute ? giftPaymentReference(object.charge) : refund ? giftPaymentReference(object.id) : undefined;
      if (checkout ? !session : !charge) throw new Error("Payment reference required.");
      await syncGiftOnline(id, event.account, dispute, { session, intent, charge });
    }
    return Response.json({ received: true });
  } catch { return new Response("Payment reconciliation will retry", { status: 500 }); }
}
