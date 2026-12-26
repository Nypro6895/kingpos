import "server-only";
import { createHash } from "node:crypto";
import { marketServiceClient } from "@/lib/market-payments";
import { bookingDepositStatus, checkoutBookingDepositOrder, depositStripe, publicBookingDeposit } from "@/lib/booking-deposit";
import { REYLUMI_METADATA_BASE } from "@/lib/reylumi-config";
import { BOOKING_QUOTE_CHANGED, type ReviewedBookingLine } from "@/lib/booking-reviewed-lines";
import type { BookingConfirmationMode, BookingSource } from "@/types/booking";
import type { SupabaseClient } from "@supabase/supabase-js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export type ManualBookingDepositInput = {
  reviewedLines?: ReviewedBookingLine[];
  salonId: string; creatorUserId: string; entry: "owner" | "staff" | "portable";
  customer: { customerId?: string | null; customerUserId?: string | null; name?: string | null; phone?: string | null; email?: string | null };
  serviceIds: string[]; staffIds: (string | null)[]; parentServiceIds?: (string | null)[]; startAt: string; idempotencyKey: string;
  confirmationMode?: BookingConfirmationMode; publicNotes?: string | null; internalNotes?: string | null;
  source?: BookingSource; sourceReferenceType?: string | null; sourceReferenceId?: string | null;
  authenticatedClient?: SupabaseClient;
};
export type ManualBookingDepositResult = { required: false } | {
  required: true; paymentRequired: true; bookingId: string; checkoutUrl: string; orderToken: string; expiresAt: string; message: string;
};

function checkoutUrl(token: string) { return new URL(`/booking-payment/${token}`, REYLUMI_METADATA_BASE).href; }

/** Caller supplies only its verified server-side operator identity. SQL repeats
 * permissions and resolves prices, customer identity and the complete schedule. */
export async function prepareManualBookingDeposit(input: ManualBookingDepositInput): Promise<ManualBookingDepositResult> {
  if (!UUID.test(input.salonId) || !UUID.test(input.creatorUserId)) throw new Error("Verified booking operator required.");
  const client = input.entry === "portable" ? marketServiceClient() : input.authenticatedClient;
  if (!client) throw new Error("Your booking session could not be verified. Reload before trying again.");
  const payload = { customer: input.customer, serviceIds: input.serviceIds, staffIds: input.staffIds, parentServiceIds: input.parentServiceIds, startAt: input.startAt,
      reviewedLines: input.reviewedLines,
      idempotencyKey: input.idempotencyKey, confirmationMode: input.confirmationMode, publicNotes: input.publicNotes, internalNotes: input.internalNotes,
      source: input.source, sourceReferenceType: input.sourceReferenceType, sourceReferenceId: input.sourceReferenceId };
  const { data, error } = await client.rpc(input.entry === "portable" ? "prepare_manual_booking_deposit" : "prepare_authenticated_booking_deposit",
    input.entry === "portable" ? {p_salon:input.salonId,p_creator:input.creatorUserId,p_entry:input.entry,p_input:payload}
      : {p_salon:input.salonId,p_entry:input.entry,p_input:payload}).abortSignal(AbortSignal.timeout(15_000));
  if (error) {
    if (error.code === "PBQ02") throw new Error(BOOKING_QUOTE_CHANGED);
    if (error.code === "42501") throw new Error("Your booking access changed. Reload before trying again.");
    if (error.code === "23P01" || error.message === "This time is unavailable. Choose another time or professional") throw new Error("This time was just booked. Choose another time or professional.");
    if (["Check the selected customer name and phone", "Enter customer name and phone", "Choose a future appointment time", "Choose a qualified professional", "This booking request changed. Reopen the form before creating another payment link.", "This payment hold has ended. Create a new appointment.", "This request already has an appointment. Open its linked appointment instead.", "This request already has a different payment hold. Open its linked appointment instead.", "This booking request is no longer available.", "This booking request belongs to another customer."].includes(error.message)) throw new Error(error.message);
    throw new Error("Payment hold could not be prepared. Review the appointment and try again.");
  }
  if (data?.required === false) return { required: false };
  if (!UUID.test(data?.bookingId ?? "") || !UUID.test(data?.orderToken ?? "") || !Number.isFinite(Date.parse(data?.expiresAt ?? ""))) throw new Error("Payment hold could not be prepared.");
  return { required: true, paymentRequired: true, bookingId: data.bookingId, orderToken: data.orderToken,
    expiresAt: data.expiresAt, checkoutUrl: checkoutUrl(data.orderToken), message: "Appointment held while the customer completes payment. Share the secure checkout link with the customer." };
}

export async function manualBookingDepositRequired(salonId: string) {
  const { data, error } = await marketServiceClient().rpc("manual_booking_deposit_required", { p_salon: salonId }).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw new Error("Booking payment settings could not load. Please retry.");
  return data === true;
}

export async function readManualBookingDepositLink(input: { salonId: string; bookingId: string; creatorUserId: string; authenticatedClient?: SupabaseClient }) {
  if (!input.authenticatedClient) throw new Error("Your booking session could not be verified. Reload before trying again.");
  const { data, error } = await input.authenticatedClient.rpc("read_authenticated_manual_booking_deposit", {
    p_salon: input.salonId, p_booking: input.bookingId,
  }).abortSignal(AbortSignal.timeout(15_000));
  if (error) throw new Error("The appointment payment link could not load. Please retry.");
  return data?.orderToken && UUID.test(data.orderToken) ? { checkoutUrl: checkoutUrl(data.orderToken), expiresAt: data.expiresAt as string, status: data.status as string } : null;
}

export async function releaseExpiredManualBookingDeposits(salonId: string) {
  const { error } = await marketServiceClient().rpc("release_expired_manual_booking_deposits", { p_salon: salonId }).abortSignal(AbortSignal.timeout(15_000));
  if (error && !["PGRST202", "42883"].includes(error.code)) throw new Error("Appointment availability could not refresh. Please retry.");
}

async function manualOrder(token: string) {
  if (!UUID.test(token)) throw new Error("Invalid payment link.");
  const client = marketServiceClient();
  const { data, error } = await client.from("booking_deposit_orders").select("*").eq("token", token).abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
  if (error) throw new Error("Payment could not load. Please retry.");
  if (!data?.manual_entry) return null;
  await releaseExpiredManualBookingDeposits(data.salon_id);
  const current = await client.from("booking_deposit_orders").select("*").eq("id", data.id).abortSignal(AbortSignal.timeout(15_000)).single();
  if (current.error) throw new Error("Payment could not load. Please retry.");
  return current.data;
}

export async function manualBookingDepositView(token: string) {
  const order = await manualOrder(token);
  if (!order) return null;
  const { data: booking, error } = await marketServiceClient().from("bookings").select("salon_timezone_snapshot").eq("id", order.booking_id).abortSignal(AbortSignal.timeout(15_000)).single();
  if (error) throw new Error("The appointment could not load. Please retry.");
  const args = order.args as Record<string, unknown>;
  const rawLines = Array.isArray(args.p_lines) ? args.p_lines as Array<Record<string, unknown>> : [];
  return { token, customerName: typeof args.customer_name === "string" ? args.customer_name : "Customer",
    startAt: String(args.p_start_at), endAt: String(args.p_end_at), timezone: booking.salon_timezone_snapshot ?? "America/Chicago",
    services: rawLines.map(line => ({ name: String(line.service_name_snapshot), price: Number(line.unit_price) })),
    amountCents: order.amount_cents as number, totalCents: order.total_cents as number, expiresAt: order.manual_expires_at as string,
    status: order.result ? "complete" : order.status as string, testMode: order.is_test === true };
}

/** A receipt email belongs to checkout, never to the operator's account or to
 * an automatically linked customer identity. The frozen booking stays intact. */
export async function startManualBookingDepositCheckout(token: string, receiptEmail: string) {
  const email = receiptEmail.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) throw new Error("Enter a valid email address for your receipt.");
  let order = await manualOrder(token);
  if (!order) throw new Error("Payment link was not found.");
  if (order.result) return bookingDepositStatus(token);
  if (order.status !== "pending" || Date.parse(order.manual_expires_at) <= Date.now()) throw new Error("This payment hold has ended. Contact the salon to choose another appointment.");
  const booking = await marketServiceClient().from("bookings").select("status,payment_status").eq("id", order.booking_id).eq("salon_id", order.salon_id).abortSignal(AbortSignal.timeout(15_000)).single();
  if (booking.error) throw new Error("The appointment could not be checked. Please retry.");
  if (booking.data?.status !== "pending" || booking.data?.payment_status !== "pending") throw new Error("This appointment hold changed or ended. Contact the salon before continuing.");
  const settings = await publicBookingDeposit(order.salon_id);
  if (!settings || !await manualBookingDepositRequired(order.salon_id) || Boolean(settings.testMode) !== Boolean(order.is_test)) throw new Error("The salon's payment settings changed. Contact the salon before continuing.");
  if (!settings.testMode) {
    const account = await depositStripe(`accounts/${order.stripe_account}`);
    if (!account.charges_enabled || !account.payouts_enabled) throw new Error("The salon is not ready to receive payments. Please contact the salon.");
    if (order.checkout === "embedded" && !process.env.NEXT_PUBLIC_BOOKING_STRIPE_PUBLISHABLE_KEY) throw new Error("Card entry is not connected. Please contact the salon.");
  }
  if (order.manual_receipt_email && order.manual_receipt_email !== email) throw new Error("This checkout already has a receipt email. Continue with the original email.");
  if (!order.manual_checkout_started_at) {
    const now = new Date();
    const saved = await marketServiceClient().from("booking_deposit_orders").update({ manual_receipt_email: email,
      manual_checkout_started_at: now.toISOString(), manual_expires_at: new Date(now.getTime() + 35 * 60_000).toISOString() })
      .eq("id", order.id).eq("status", "pending").is("manual_checkout_started_at", null).select("id").abortSignal(AbortSignal.timeout(15_000)).maybeSingle();
    if (saved.error) throw new Error("Checkout could not be prepared. Please retry.");
    const current = await marketServiceClient().from("booking_deposit_orders").select("*").eq("id", order.id).abortSignal(AbortSignal.timeout(15_000)).single();
    if (current.error || current.data?.manual_receipt_email !== email) throw new Error("This checkout already has a receipt email. Continue with the original email.");
    order = current.data;
  }
  return checkoutBookingDepositOrder(order, settings, email);
}

export async function cancelManualBookingDeposit(token: string) {
  const order = await manualOrder(token);
  if (!order || order.result || order.status !== "pending") throw new Error("This payment can no longer be cancelled here.");
  let providerExpired = false;
  if (order.stripe_session) {
    const session = await depositStripe(`checkout/sessions/${order.stripe_session}`, order.stripe_account);
    if (session.status === "complete") throw new Error("Payment is being confirmed. Please wait for your receipt.");
    if (session.status === "open") {
      const cancelled = await depositStripe(`checkout/sessions/${order.stripe_session}/expire`, order.stripe_account, new URLSearchParams(), `manual-checkout-cancel:${createHash("sha256").update(order.id).digest("hex")}`);
      if (cancelled.status !== "expired") throw new Error("Checkout is still being confirmed. Please retry.");
    }
    providerExpired = session.status === "expired" || session.status === "open";
  }
  const { data, error } = await marketServiceClient().rpc("cancel_manual_booking_deposit", { p_token: token, p_session_expired: providerExpired }).abortSignal(AbortSignal.timeout(15_000));
  if (error || data !== true) throw new Error("This payment can no longer be cancelled here.");
  return { ok: true, message: "Payment checkout cancelled. The unpaid appointment hold has been released." };
}
