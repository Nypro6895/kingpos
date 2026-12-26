import { marketAccessActive, marketPaidActive } from "@/lib/market-access";
import { membershipPluginAccess, reylumiMembershipRuntime } from "@/lib/reylumi-membership-runtime";
import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { marketServiceClient, marketPaymentSettings } from "@/lib/market-payments";
import { marketPluginContext } from "@/lib/market-plugins";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { bookingDepositCents, EMPTY_BOOKING_DEPOSIT, type BookingDepositSettings, type BookingDepositState } from "@/types/booking-deposit";
import type { PublicBookingActionResult } from "@/lib/public-booking";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import { changedBookingReview, reviewedDeposit } from "@/lib/public-booking-review";
import { bookingCheckoutUrl } from "@/lib/booking-checkout-url";

// Internal test bookings never use Stripe. A dedicated Stripe test key is
// useful for development, but must never authorize a production mutation.
function bookingProviderMode(): "live" | "test" | "disabled" {
  if (!/^(sk|rk)_test_/.test(process.env.BOOKING_STRIPE_SECRET_KEY ?? "")) return "live";
  return process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production" ? "disabled" : "test";
}
export function bookingStripeConfigured() {
  return Boolean(process.env.BOOKING_STRIPE_SECRET_KEY) && bookingProviderMode() !== "disabled";
}
export function matchesBookingPaymentMode(livemode: unknown) {
  const mode = bookingProviderMode();
  return mode !== "disabled" && livemode === (mode === "live");
}

export async function depositStripe(path: string, account?: string, form?: URLSearchParams, key?: string) {
  const secret = process.env.BOOKING_STRIPE_SECRET_KEY;
  if (!bookingStripeConfigured()) throw new Error("Booking payments are not connected yet.");
  const checkout = path === "checkout/sessions" || path.startsWith("checkout/sessions/");
  const sessionId = checkout ? path.split(/[/?]/)[2] : undefined;
  if (account !== undefined && !/^acct_[a-zA-Z0-9]+$/.test(account)) throw new Error("Payment account mismatch.");
  if (sessionId !== undefined && !/^cs_[a-zA-Z0-9_]{1,237}$/.test(sessionId)) throw new Error("Invalid checkout reference.");
  const response = await fetch(`https://api.stripe.com/v1/${path}`, { method: form ? "POST" : "GET",
    headers: { Authorization: `Bearer ${secret}`, ...(account ? { "Stripe-Account": account } : {}),
      ...(path === "checkout/sessions" && form?.has("payment_method_types[0]") ? { "Stripe-Version": "2024-06-20" } : {}),
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
    body: form?.toString(), cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Stripe could not complete this request. Please retry.");
  const data = await response.json();
  // Manual appointment cancellations and gift cards also use this transport.
  // A response for another session must never release an appointment hold.
  if (checkout && (!matchesBookingPaymentMode(data.livemode) || data.mode !== "payment" ||
      typeof data.id !== "string" || !/^cs_[a-zA-Z0-9_]{1,237}$/.test(data.id) ||
      (sessionId !== undefined && data.id !== sessionId))) throw new Error("Payment checkout mismatch.");
  if (path.startsWith("accounts/") && data.id !== path.slice("accounts/".length)) throw new Error("Payment account mismatch.");
  return data;
}
export async function publicBookingDeposit(salonId: string): Promise<BookingDepositSettings | null> {
  const client = await createSupabaseServerClient();
  if (!client) throw new Error("Booking settings could not load.");
  const { data, error } = await client.rpc("public_booking_deposit", { p_salon: salonId });
  // Existing salons keep working before the additive migration is applied; confirmation RPC still enforces the gate.
  if (error?.code === "PGRST202" || error?.code === "42883") return null;
  if (error) throw new Error("Booking payment settings could not load. Please retry.");
  return normalizePublicBookingDeposit(data);
}
export function normalizePublicBookingDeposit(value: unknown): BookingDepositSettings | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Booking payment settings could not load. Please retry.");
  const row = value as Record<string, unknown>;
  if (row.enabled === false) return null;
  if (row.enabled !== true || !["fixed", "percent", "full"].includes(String(row.mode)) ||
    !["both", "embedded", "hosted"].includes(String(row.checkout)) || typeof row.value !== "number" ||
    !Number.isFinite(row.value) || row.value <= 0 || row.value > 999999 ||
    (row.mode === "percent" && row.value > 100) || (row.testMode !== undefined && typeof row.testMode !== "boolean") ||
    (row.scope !== undefined && row.scope !== "online" && row.scope !== "all")) {
    throw new Error("Booking payment settings could not load. Please retry.");
  }
  return { enabled: true, mode: row.mode as BookingDepositSettings["mode"], value: row.value,
    checkout: row.checkout as BookingDepositSettings["checkout"], scope: row.scope === "all" ? "all" : "online", testMode: row.testMode === true };
}
export async function bookingDepositState(salonId: string): Promise<BookingDepositState> {
  const scope = await marketPluginContext();
  if (scope.salonId !== salonId) throw new Error("Choose this salon in your Owner workspace first.");
  const { data, error } = await marketServiceClient().from("booking_deposit_subscriptions").select("*").eq("salon_id", salonId).maybeSingle();
  if (error) throw new Error("Booking Deposit requires the latest database update.");
  let connected = false;
  if (data?.stripe_account) {
    try {
      const account = await depositStripe(`accounts/${data.stripe_account}`);
      connected = account.charges_enabled === true && account.payouts_enabled === true;
    } catch { /* Owners must still be able to turn payment requirements off during a provider outage. */ }
  }
  const testMode = (await marketPaymentSettings()).booking_deposit_test_enabled === true;
  const membership = await reylumiMembershipRuntime(salonId);
  return { ...EMPTY_BOOKING_DEPOSIT, enabled: data?.enabled ?? false, mode: data?.mode ?? "fixed", checkout: data?.checkout ?? "both", scope: data?.booking_scope === "all" ? "all" : "online", value: Number(data?.value ?? 20), testMode, installed: membershipPluginAccess(membership, "booking-deposit", Boolean(data?.installed)),
    active: membershipPluginAccess(membership, "booking-deposit", Boolean(data?.installed && marketAccessActive(data))), paid: marketPaidActive(data), subscribed: Boolean(data?.stripe_subscription), connected };
}
export async function prepareBookingDeposit(args: Record<string, unknown>, totalCents: number, actorId: string | null, requested: "embedded" | "hosted", expectedDeposit?: string): Promise<PublicBookingActionResult | null> {
  const salonId = String(args.p_salon_id);
  const settings = await publicBookingDeposit(salonId);
  if (expectedDeposit !== undefined && reviewedDeposit(settings, totalCents) !== expectedDeposit) {
    return changedBookingReview(settings);
  }
  if (!settings) return null;
  const amount = bookingDepositCents(totalCents, settings);
  if (amount < 50) throw new Error("This booking needs a payment of at least $0.50. Please contact the salon.");
  if (!settings.testMode && !process.env.NEXT_PUBLIC_BOOKING_STRIPE_PUBLISHABLE_KEY && requested === "embedded") throw new Error("Card entry is not connected yet. Choose Stripe checkout.");
  const checkout = settings.checkout === "both" ? requested : settings.checkout;
  const client = marketServiceClient();
  const { data: config, error: configError } = await client.from("booking_deposit_subscriptions").select("stripe_account").eq("salon_id", salonId).single();
  if (configError || (!settings.testMode && !config?.stripe_account)) throw new Error("The salon has not connected Stripe.");
  if (!settings.testMode) {
    const account = await depositStripe(`accounts/${config.stripe_account}`);
    if (!account.charges_enabled || !account.payouts_enabled) throw new Error("The salon's Stripe account is not ready to receive payments.");
  }
  const hash = createHash("sha256").update(JSON.stringify({ args, actorId, totalCents, amount, checkout, testMode: Boolean(settings.testMode) })).digest("hex");
  const requestKey = String(args.p_idempotency_key);
  // The unique request key reserves one immutable amount, customer and appointment across retries.
  const inserted = await client.from("booking_deposit_orders").insert({ salon_id: salonId, actor_id: actorId, request_key: requestKey, request_hash: hash,
    args, total_cents: totalCents, amount_cents: amount, mode: settings.mode, checkout, stripe_account: settings.testMode ? "test" : config.stripe_account, is_test: Boolean(settings.testMode) });
  if (inserted.error && inserted.error.code !== "23505") throw new Error("Payment could not be prepared.");
  const { data: order, error } = await client.from("booking_deposit_orders").select("*").eq("salon_id", salonId).eq("request_key", requestKey).single();
  if (error || !order || order.request_hash !== hash) throw new Error("Your booking changed. Refresh and choose your appointment again.");
  if (order.result) return depositOrderResult(order);
  if (order.status !== "pending") throw new Error("This payment has already been processed. Open your payment receipt.");
  return checkoutBookingDepositOrder(order, settings, String(args.p_customer_email ?? ""));
}

export type BookingDepositCheckoutOrder = {
  id: string; token: string; args: Record<string, unknown>; created_at: string; checkout: "embedded" | "hosted";
  amount_cents: number; stripe_account: string; stripe_session: string | null; is_test?: boolean; manual_checkout_started_at?: string | null;
};

function verifyBookingSession(session: {
  client_reference_id?: unknown; metadata?: { booking_deposit_order?: unknown }; amount_total?: unknown; currency?: unknown;
}, order: Pick<BookingDepositCheckoutOrder, "id" | "amount_cents">) {
  if (session.client_reference_id !== order.id || session.metadata?.booking_deposit_order !== order.id ||
      session.amount_total !== order.amount_cents || session.currency !== "usd") throw new Error("Payment amount or order mismatch.");
}

export async function checkoutBookingDepositOrder(order: BookingDepositCheckoutOrder, settings: BookingDepositSettings, receiptEmail: string): Promise<PublicBookingActionResult> {
  const client = marketServiceClient(), checkout = order.checkout, amount = order.amount_cents;
  if (order.is_test) return { ok: false, code: "payment_required", message: "Test checkout — no money will be charged.", payment: { token: order.token, checkout, account: "test", amountCents: amount, testMode: true } };
  let session;
  if (order.stripe_session) session = await depositStripe(`checkout/sessions/${order.stripe_session}`, order.stripe_account);
  else {
    if (Date.parse(order.created_at) + 1800000 <= Date.now()) throw new Error("Payment expired. Refresh and choose your appointment again.");
    const returnUrl = new URL(`/booking-payment/${order.token}`, REYLUMI_METADATA_BASE).href;
    const form = new URLSearchParams({ mode: "payment", ui_mode: checkout, client_reference_id: order.id,
      "payment_method_types[0]": "card", "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": String(amount), "line_items[0][price_data][product_data][name]": settings.mode === "full" ? "Appointment prepayment" : "Appointment deposit",
      "metadata[booking_deposit_order]": order.id, "payment_intent_data[metadata][booking_deposit_order]": order.id,
      "payment_intent_data[receipt_email]": receiptEmail, customer_email: receiptEmail,
      expires_at: String(Math.floor(Date.parse(order.manual_checkout_started_at ?? order.created_at) / 1000) + (order.manual_checkout_started_at ? 1800 : 3600)) });
    if (checkout === "embedded") { form.set("return_url", returnUrl); form.set("redirect_on_completion", "if_required"); }
    else { form.set("success_url", returnUrl); form.set("cancel_url", `${returnUrl}?cancelled=1`); }
    session = await depositStripe("checkout/sessions", order.stripe_account, form, `booking-deposit:${order.id}`);
  }
  verifyBookingSession(session, order);
  if (!order.stripe_session) {
    const saved = await client.from("booking_deposit_orders").update({ stripe_session: session.id })
      .eq("id", order.id).eq("stripe_account", order.stripe_account).eq("status", "pending").eq("is_test", false)
      .is("stripe_session", null).select("id").maybeSingle();
    if (saved.error) throw new Error("Payment could not be saved. Please retry.");
    if (!saved.data) {
      // Concurrent retries may only reuse the exact session another request saved.
      const current = await client.from("booking_deposit_orders").select("id").eq("id", order.id)
        .eq("stripe_account", order.stripe_account).eq("status", "pending").eq("is_test", false)
        .eq("stripe_session", session.id).single();
      if (current.error || !current.data) throw new Error("Payment could not be saved. Please retry.");
    }
  }
  if (session.status === "expired") throw new Error("Payment expired. Refresh and choose your appointment again.");
  if (session.status === "complete") return { ok: false, message: "Payment received. Confirming your appointment…", payment: { token: order.token, checkout, account: order.stripe_account, amountCents: amount } };
  const url = checkout === "hosted" ? bookingCheckoutUrl(session.url) : null;
  if (checkout === "hosted" && !url) throw new Error("Secure checkout could not open.");
  return { ok: false, code: "payment_required", message: "Pay before confirming your appointment.",
    payment: { token: order.token, checkout, account: order.stripe_account, amountCents: amount, url: url ?? undefined, clientSecret: session.client_secret } };
}

// Only return the minimum customer-facing receipt; never expose the stored booking input.
function depositOrderResult(order: { result: { booking_id: string; manage_token: string; status: string; confirmation_status?: string }; actor_id: string | null; amount_cents: number; refunded_cents: number; receipt_url: string | null; is_test?: boolean }): PublicBookingActionResult {
  return { ok: true, bookingId: order.result.booking_id, manageToken: order.result.manage_token,
    accountLinked: Boolean(order.actor_id), status: order.result.status, confirmationStatus: order.result.confirmation_status,
    message: order.is_test ? "Test checkout completed. No money was charged. Appointment submitted." : "Payment received and appointment submitted.", receipt: { amountCents: order.amount_cents, refundedCents: order.refunded_cents, url: order.receipt_url, testMode: order.is_test } };
}
export function verifyDepositWebhook(payload: string, signature: string) {
  const secret = process.env.BOOKING_STRIPE_WEBHOOK_SECRET;
  const timestamp = signature.split(",").find(part => part.startsWith("t="))?.slice(2);
  if (!secret || !timestamp || !Number.isFinite(Number(timestamp)) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest();
  return signature.split(",").filter(part => part.startsWith("v1=")).some(part => { const actual = Buffer.from(part.slice(3), "hex"); return actual.length === expected.length && timingSafeEqual(actual, expected); });
}
export async function syncBookingDeposit(id: string, expectedAccount?: string, expected?: {
  sessionId?: string; intentId?: string; chargeId?: string;
}) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid payment reference.");
  const client = marketServiceClient();
  const { data: order, error } = await client.from("booking_deposit_orders").select("*").eq("id", id).single();
  if (error || !order || (expectedAccount && expectedAccount !== order.stripe_account)) throw new Error("Payment account mismatch.");
  if (order.is_test) throw new Error("Test checkout cannot process Stripe payments.");
  if (expected?.sessionId && expected.sessionId !== order.stripe_session) throw new Error("Payment checkout mismatch.");
  if (!order.stripe_session) return;
  const session = await depositStripe(`checkout/sessions/${order.stripe_session}?expand[]=payment_intent.latest_charge`, order.stripe_account);
  verifyBookingSession(session, order);
  if (session.payment_status !== "paid" || session.status !== "complete") return;
  const intent = session.payment_intent;
  if (!matchesBookingPaymentMode(intent?.livemode) || !/^pi_[a-zA-Z0-9]+$/.test(intent?.id ?? "") ||
      (order.stripe_intent && order.stripe_intent !== intent.id) || (expected?.intentId && expected.intentId !== intent.id) ||
      intent.metadata?.booking_deposit_order !== id || intent.status !== "succeeded" ||
      intent.amount_received !== order.amount_cents || intent.currency !== "usd") throw new Error("Verified payment required.");
  const charge = intent.latest_charge;
  if (!matchesBookingPaymentMode(charge?.livemode) || !/^ch_[a-zA-Z0-9]+$/.test(charge?.id ?? "") ||
      (expected?.chargeId && expected.chargeId !== charge.id) || charge.payment_intent !== intent.id ||
      !Number.isSafeInteger(charge.amount_refunded) || charge.amount_refunded < 0 || charge.amount_refunded > order.amount_cents)
    throw new Error("Verified charge required.");
  const refunded = charge.amount_refunded;
  const receiptUrl = typeof charge?.receipt_url === "string" && new URL(charge.receipt_url).hostname === "pay.stripe.com" ? charge.receipt_url : null;
  const recorded = await client.rpc("booking_deposit_record_payment", { p_order: id, p_intent: intent.id, p_refunded: refunded, p_receipt: receiptUrl });
  if (recorded.error) throw new Error("Receipt could not be recorded.");
  // Refund totals only increase under a row lock; stale polling cannot reverse a newer refund webhook.
  if ((recorded.data?.booking_id && !order.manual_entry) || Number(recorded.data?.refunded_cents) >= order.amount_cents) return;
  const finalized = await client.rpc("booking_deposit_finalize", { p_order: id });
  if (finalized.error) throw new Error("Appointment confirmation is being retried.");
  if (finalized.data?.refund) {
    // A database lock reserves the refund first, so concurrent retries can never confirm the appointment afterward.
    const refund = await depositStripe("refunds", order.stripe_account, new URLSearchParams({ payment_intent: intent.id }), `booking-refund:${id}`);
    // A refund can cover the remainder following a partial dashboard refund.
    if (refund.status !== "succeeded" || refund.payment_intent !== intent.id || refund.charge !== charge.id ||
        refund.currency !== "usd" || refund.amount !== order.amount_cents - refunded ||
        (refund.livemode !== undefined && !matchesBookingPaymentMode(refund.livemode))) throw new Error("Refund is being processed.");
    const saved = await client.from("booking_deposit_orders").update({ status: "refunded", refunded_cents: order.amount_cents })
      .eq("id", id).eq("stripe_account", order.stripe_account).eq("stripe_session", session.id).eq("stripe_intent", intent.id);
    if (saved.error) throw new Error("Refund could not be recorded.");
  }
}
export async function confirmBookingDepositTest(token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) throw new Error("Invalid test checkout.");
  const client = marketServiceClient();
  const { data: order, error } = await client.from("booking_deposit_orders").select("*").eq("token", token).single();
  if (error || !order?.is_test) throw new Error("Test checkout was not found.");
  if (!order.result) {
    const finalized = await client.rpc("booking_deposit_finalize", { p_order: order.id });
    if (finalized.error) throw new Error("This appointment cannot be booked. Please choose another available time.");
  }
  return bookingDepositStatus(token);
}
export async function bookingDepositStatus(token: string) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) throw new Error("Invalid payment link.");
  const client = marketServiceClient();
  const { data: before, error } = await client.from("booking_deposit_orders").select("*").eq("token", token).single();
  if (error || !before) throw new Error("Payment link was not found.");
  if (before.result) return depositOrderResult(before);
  if (before.stripe_session) await syncBookingDeposit(before.id);
  const { data: order, error: readError } = await client.from("booking_deposit_orders").select("*").eq("id", before.id).single();
  if (readError || !order) throw new Error("Payment could not be checked.");
  if (order.result) return depositOrderResult(order);
  if (order.status === "pending" && order.checkout === "hosted" && order.stripe_session) {
    const session = await depositStripe(`checkout/sessions/${order.stripe_session}`, order.stripe_account);
    verifyBookingSession(session, order);
    if (session.status === "expired") return { ok: false, code: "expired", message: "Payment expired. Return to the salon booking page to choose an appointment." };
    const url = bookingCheckoutUrl(session.url);
    if (session.status === "open" && url) return { ok: false, message: "Your appointment will be submitted after payment.", payment: { token, checkout: "hosted" as const, account: order.stripe_account, amountCents: order.amount_cents, url } };
  }
  return { ok: false, code: order.status, message: order.status === "refunded" ? "The appointment could not be booked. Your payment was refunded." : "Waiting for payment confirmation…" };
}
