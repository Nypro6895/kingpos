import { marketAccessActive, marketPaidActive } from "@/lib/market-access";
import { membershipPluginActive, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import { taxPaymentReturnPath } from "@/lib/tax-flow";
import "server-only";
import { randomUUID } from "node:crypto";
import { marketPluginContext } from "@/lib/market-plugins";
import {
  marketServiceClient,
  marketStripe,
  marketPaymentReady,
  marketPaymentSettings,
  assertLegacyMarketCheckoutAllowed,
} from "@/lib/market-payments";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import {
  TAX_COMPANY_PLUGIN,
  TAX_COMPANY_MONTHLY_CENTS,
  type TaxCompanyState,
} from "@/types/tax-company";

export async function taxCompanySubscription(
  salonId: string,
): Promise<TaxCompanyState> {
  const scope = await marketPluginContext();
  if (scope.salonId !== salonId)
    throw new Error("Salon owner access required.");
  const { data, error } = await marketServiceClient()
    .from("tax_company_subscriptions")
    .select("paid_until,trial_ends_at,stripe_subscription")
    .eq("salon_id", salonId)
    .maybeSingle();
  if (error)
    throw new Error("Tax Company requires the latest database update.");
  const membership = await reylumiMembershipRuntime(salonId);
  return {
    active: marketAccessActive(data) || membershipPluginActive(membership, "tax-company"),
    paid: marketPaidActive(data),
    subscribed: Boolean(data?.stripe_subscription),
  };
}
export async function syncTaxCompanySubscription(id: string) {
  if (!/^sub_[a-zA-Z0-9]+$/.test(id)) throw new Error("Invalid subscription.");
  const subscription = await marketStripe(
    `subscriptions/${id}?expand[]=latest_invoice`,
  );
  if (subscription.metadata?.reylumi_plugin !== TAX_COMPANY_PLUGIN) return;
  const salonId = subscription.metadata?.salon_id,
    ownerId = subscription.metadata?.owner_id;
  if (
    ![salonId, ownerId].every((value) => /^[0-9a-f-]{36}$/i.test(value ?? ""))
  )
    throw new Error("Invalid subscription metadata.");
  const item = subscription.items?.data?.[0];
  if (
    subscription.items?.data?.length !== 1 ||
    item?.quantity !== 1 ||
    item.price?.unit_amount !== TAX_COMPANY_MONTHLY_CENTS ||
    item.price?.currency !== "usd" ||
    item.price?.recurring?.interval !== "month" ||
    item.price?.recurring?.interval_count !== 1
  )
    throw new Error("Invalid tax company plugin price.");
  const client = marketServiceClient();
  const { data: row, error: readError } = await client
    .from("tax_company_subscriptions")
    .select("stripe_subscription,payment_owner")
    .eq("salon_id", salonId)
    .single();
  if (
    readError ||
    !row ||
    row.payment_owner !== ownerId ||
    (row.stripe_subscription && row.stripe_subscription !== id)
  )
    throw new Error("Subscription is not linked to this salon.");
  if (subscription.status === "canceled" && row.stripe_subscription !== id)
    return;
  const end = item.current_period_end ?? subscription.current_period_end;
  const { error } = await client
    .from("tax_company_subscriptions")
    .update({
      stripe_subscription: subscription.status === "canceled" ? null : id,
      stripe_customer:
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer?.id,
      paid_until:
        ["active", "canceled"].includes(subscription.status) &&
        subscription.latest_invoice?.status === "paid" &&
        typeof end === "number"
          ? new Date(end * 1000).toISOString()
          : null,
      ...(subscription.status === "canceled"
        ? { stripe_checkout: null, checkout_reference: randomUUID() }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("salon_id", salonId);
  if (error) throw new Error("Booking rules subscription could not be saved.");
}
export async function taxCompanyPayment(
  salonId: string,
  ownerId: string,
  portal: boolean,
  returnPath?: string,
) {
  const client = marketServiceClient();
  const { data: row, error } = await client
    .from("tax_company_subscriptions")
    .select(
      "stripe_subscription,stripe_checkout,stripe_customer,payment_owner,checkout_reference,paid_until",
    )
    .eq("salon_id", salonId)
    .maybeSingle();
  if (error) throw new Error("Apply the Tax Company database update first.");
  if (portal) {
    if (!row?.stripe_customer || row.payment_owner !== ownerId)
      throw new Error("Only the subscription payer can manage billing.");
    const session = await marketStripe(
      "billing_portal/sessions",
      new URLSearchParams({
        customer: row.stripe_customer,
        return_url: new URL(
          taxPaymentReturnPath(returnPath, salonId) ?? `/market?salon=${encodeURIComponent(salonId)}`,
          REYLUMI_METADATA_BASE,
        ).href,
      }),
    );
    if (
      typeof session.url !== "string" ||
      new URL(session.url).hostname !== "billing.stripe.com"
    )
      throw new Error("Billing portal could not open.");
    return session.url as string;
  }
  await assertLegacyMarketCheckoutAllowed();
  if (row?.stripe_subscription)
    throw new Error("Use Manage subscription to update your plan.");
  if (row?.paid_until && Date.parse(row.paid_until) > Date.now())
    throw new Error(
      "Your paid access is still active. Subscribe again after the current paid period ends.",
    );
  if (row?.payment_owner && row.payment_owner !== ownerId)
    throw new Error(
      "Another owner has started checkout. Contact that owner to continue.",
    );
  if (!marketPaymentReady() || !(await marketPaymentSettings()).enabled)
    throw new Error("Market payments are not connected yet.");
  if (row?.stripe_checkout) {
    if (!/^cs_[a-zA-Z0-9_]+$/.test(row.stripe_checkout))
      throw new Error("Invalid checkout session.");
    const pending = await marketStripe(
      `checkout/sessions/${row.stripe_checkout}`,
    );
    if (pending.status === "complete")
      throw new Error("Payment is being confirmed. Refresh Market shortly.");
    if (pending.status === "open") {
      if (
        typeof pending.url !== "string" ||
        new URL(pending.url).hostname !== "checkout.stripe.com"
      )
        throw new Error("Secure checkout could not open.");
      return pending.url as string;
    }
    if (pending.status !== "expired")
      throw new Error("Checkout could not be checked. Please retry.");
  }
  if (!row || !row.payment_owner) {
    const { error: insertError } = row
      ? await client
          .from("tax_company_subscriptions")
          .update({ payment_owner: ownerId })
          .eq("salon_id", salonId)
          .is("payment_owner", null)
          .select("salon_id")
          .single()
      : await client
          .from("tax_company_subscriptions")
          .insert({ salon_id: salonId, payment_owner: ownerId });
    if (insertError)
      throw new Error("Checkout is already being prepared. Try again.");
  }
  const { data: reservation, error: reservationError } = await client
    .from("tax_company_subscriptions")
    .select("checkout_reference")
    .eq("salon_id", salonId)
    .eq("payment_owner", ownerId)
    .single();
  if (reservationError || !reservation?.checkout_reference)
    throw new Error("Checkout could not be prepared. Please retry.");
  const form = new URLSearchParams({
    mode: "subscription",
    success_url: new URL(
      `/market?payment=received&salon=${encodeURIComponent(salonId)}`,
      REYLUMI_METADATA_BASE,
    ).href,
    cancel_url: new URL(
      `/market?payment=cancelled&salon=${encodeURIComponent(salonId)}`,
      REYLUMI_METADATA_BASE,
    ).href,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(TAX_COMPANY_MONTHLY_CENTS),
    "line_items[0][price_data][recurring][interval]": "month",
    "line_items[0][price_data][product_data][name]": "Reylumi Tax Company",
    "subscription_data[metadata][reylumi_plugin]": TAX_COMPANY_PLUGIN,
    "subscription_data[metadata][salon_id]": salonId,
    "subscription_data[metadata][owner_id]": ownerId,
  });
  const session = await marketStripe(
    "checkout/sessions",
    form,
    `tax-company:${reservation.checkout_reference}:${row?.stripe_checkout ?? "initial"}`,
  );
  if (
    typeof session.url !== "string" ||
    new URL(session.url).hostname !== "checkout.stripe.com"
  )
    throw new Error("Secure checkout could not open.");
  const { error: saveError } = await client
    .from("tax_company_subscriptions")
    .update({ stripe_checkout: session.id })
    .eq("salon_id", salonId)
    .eq("payment_owner", ownerId);
  if (saveError) throw new Error("Checkout could not be saved. Please retry.");
  return session.url as string;
}
