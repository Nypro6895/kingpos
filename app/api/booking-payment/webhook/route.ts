import { marketServiceClient } from "@/lib/market-payments";
import { matchesBookingPaymentMode, syncBookingDeposit, verifyDepositWebhook } from "@/lib/booking-deposit";
import { readBoundedRequestText, requestBodyFailure } from "@/lib/request-body";

export async function POST(request: Request) {
  let payload: string;
  try { payload = await readBoundedRequestText(request, 262144); }
  catch (error) { return requestBodyFailure(error); }
  if (!verifyDepositWebhook(payload, request.headers.get("stripe-signature") ?? "")) return Response.json({ error: "Invalid signature" }, { status: 400 });
  try {
    const event = JSON.parse(payload), object = event.data?.object;
    if (!/^acct_[a-zA-Z0-9]+$/.test(event.account ?? "")) return Response.json({ error: "Connected account required" }, { status: 400 });
    const synchronize = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "charge.refunded"].includes(event.type);
    if (!synchronize && event.type !== "checkout.session.expired" && event.type !== "account.application.deauthorized") {
      return Response.json({ received: true });
    }
    // Connect can deliver both test and live events. Filter before even the
    // direct expiration and deauthorization writes, which do not read Stripe.
    if (!matchesBookingPaymentMode(event.livemode)) return Response.json({ received: true });
    if (object?.livemode !== undefined && object.livemode !== event.livemode) throw new Error("Payment mode mismatch.");
    if (synchronize) {
      let id = object?.metadata?.booking_deposit_order;
      if (!id && event.type === "charge.refunded" && typeof object.payment_intent === "string") {
        const { data, error } = await marketServiceClient().from("booking_deposit_orders").select("id").eq("stripe_intent", object.payment_intent).eq("stripe_account", event.account).maybeSingle();
        if (error) throw new Error("Refund lookup failed.");
        id = data?.id;
      }
      if (id) {
        if (event.type === "charge.refunded") {
          if (!/^ch_[a-zA-Z0-9]+$/.test(object.id ?? "") || !/^pi_[a-zA-Z0-9]+$/.test(object.payment_intent ?? "")) throw new Error("Invalid refund reference.");
          await syncBookingDeposit(id, event.account, { chargeId: object.id, intentId: object.payment_intent });
        } else {
          if (!/^cs_[a-zA-Z0-9_]{1,237}$/.test(object.id ?? "")) throw new Error("Invalid checkout reference.");
          await syncBookingDeposit(id, event.account, { sessionId: object.id, intentId: object.payment_intent ?? undefined });
        }
      }
    }
    if (event.type === "checkout.session.expired" && object.metadata?.booking_deposit_order) {
      if (!/^cs_[a-zA-Z0-9_]{1,237}$/.test(object.id ?? "")) throw new Error("Invalid checkout reference.");
      const { error } = await marketServiceClient().from("booking_deposit_orders").update({ status: "expired" }).eq("id", object.metadata.booking_deposit_order).eq("stripe_account", event.account).eq("stripe_session", object.id).eq("is_test", false).eq("status", "pending");
      if (error) throw new Error("Expiry update failed.");
    }
    if (event.type === "account.application.deauthorized") {
      const { error } = await marketServiceClient().from("booking_deposit_subscriptions").update({ enabled: false, stripe_account: null }).eq("stripe_account", event.account);
      if (error) throw new Error("Connection update failed.");
    }
    return Response.json({ received: true });
  } catch { return Response.json({ error: "Payment update is being retried" }, { status: 500 }); }
}
