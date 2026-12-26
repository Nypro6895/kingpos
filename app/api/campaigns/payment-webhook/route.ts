import {
  expireCreditCheckout, fulfillCampaignCardSetup, fulfillCreditPayment,
  matchesCampaignPaymentMode, verifyCampaignWebhook,
} from "@/lib/campaign-payments";
import { readBoundedRequestText, requestBodyFailure } from "@/lib/request-body";

export async function POST(request: Request) {
  let raw: string;
  try {
    raw = await readBoundedRequestText(request, 262144);
  } catch (error) {
    return requestBodyFailure(error);
  }
  if (!verifyCampaignWebhook(raw, request.headers.get("stripe-signature") ?? "")) {
    return new Response("Invalid signature", { status: 400 });
  }
  try {
    const event = JSON.parse(raw);
    const object = event.data?.object;
    const metadata = object?.metadata;
    if (metadata?.campaign_credit_order || metadata?.campaign_card_setup) {
      if (!matchesCampaignPaymentMode(event.livemode)) return Response.json({ received: true });
      if (event.type === "checkout.session.completed" && metadata.campaign_card_setup) {
        await fulfillCampaignCardSetup(object.id);
      } else if (event.type === "payment_intent.succeeded" && metadata.campaign_credit_order) {
        await fulfillCreditPayment(object.id, metadata.campaign_credit_order);
      } else if (event.type === "checkout.session.expired" && metadata.campaign_credit_order) {
        await expireCreditCheckout(metadata.campaign_credit_order, object.id);
      }
    }
    return Response.json({ received: true });
  } catch {
    return new Response("Payment recording will be retried", { status: 500 });
  }
}
