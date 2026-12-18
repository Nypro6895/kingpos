"use client";

import { useRef, useState, type FormEvent } from "react";
import { BookingCardPayment } from "./booking-card-payment";
import { BookingPaymentStatus } from "./booking-payment-status";
import { openBookingPayment } from "@/lib/open-market-payment";
import type { PublicBookingActionResult } from "@/lib/public-booking";
import type { manualBookingDepositView } from "@/lib/manual-booking-deposit";

type View = NonNullable<Awaited<ReturnType<typeof manualBookingDepositView>>>;
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export function ManualBookingPayment({ view }: { view: View }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [receipt, setReceipt] = useState<PublicBookingActionResult | null>(null);
  const [payment, setPayment] = useState<PublicBookingActionResult["payment"]>();
  const submitting = useRef(false);
  const dateTime = new Intl.DateTimeFormat("en-US", { timeZone: view.timezone, dateStyle: "medium", timeStyle: "short" });
  if (completed || view.status === "complete" || view.status === "paid" || view.status === "refund_pending" || view.status === "refunded") return <BookingPaymentStatus token={view.token} />;
  if (view.status === "expired" || cancelled) return <section className="grid gap-3 rounded-2xl border border-zinc-200 bg-white p-5"><h2 className="text-lg font-semibold">Appointment hold ended</h2><p>{cancelled ? "The unpaid appointment was cancelled and the time has been released." : "This unpaid appointment hold expired. Contact the salon to choose another appointment."}</p></section>;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/booking-payment/manual", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: view.token, receiptEmail: email }) });
      const next = await response.json() as PublicBookingActionResult;
      if (response.ok && next.ok) { setCompleted(true); return; }
      if (!response.ok || !next.payment) { setError(next.message || "Payment could not open. Please retry."); return; }
      if (next.payment.token.toLowerCase() !== view.token.toLowerCase()) { setError("Payment could not open. Please retry."); return; }
      if (next.payment.url && openBookingPayment(next.payment.url) === "browser") return;
      setPayment(next.payment);
    } catch { setError("Payment could not open. Check your connection and retry."); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function cancel() {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError("");
    try {
      const response = await fetch("/api/booking-payment/manual", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: view.token }) });
      const next = await response.json();
      if (!response.ok || !next.ok) setError(next.message || "The hold could not be cancelled. Please retry.");
      else setCancelled(true);
    } catch { setError("The hold could not be cancelled. Check your connection and retry."); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <section className="grid gap-4 rounded-2xl border border-zinc-200 bg-white p-5" aria-label="Appointment payment checkout">
    <div><h2 className="text-lg font-semibold">Complete your appointment payment</h2><p>Appointment for {view.customerName}</p></div>
    <p>{dateTime.format(new Date(view.startAt))} · {view.timezone}</p>
    <ul className="grid gap-2">{view.services.map((service, index) => <li className="flex justify-between gap-4" key={index}><span>{service.name}</span><span>{money(Math.round(service.price * 100))}</span></li>)}</ul>
    <p>Service total: {money(view.totalCents)} · Due now: <strong>{money(view.amountCents)}</strong></p>
    <p className="text-sm">The salon is holding this time until {dateTime.format(new Date(view.expiresAt))}. Payment is required before the appointment can be confirmed.</p>
    {view.testMode ? <p className="text-sm">Test checkout · No money will be charged.</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {payment?.url ? <BookingPaymentStatus token={payment.token} initialCheckout={payment} onResult={setReceipt} />
      : payment ? <BookingCardPayment payment={payment} /> : <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-2">Email for your receipt<input className="min-h-11 rounded-lg border border-zinc-300 px-3 text-base" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy} /></label>
      <p className="text-sm">Your receipt email does not change the customer or link this appointment to the salon operator’s account.</p>
      <button className="min-h-11 rounded-lg bg-zinc-900 p-3 text-white disabled:opacity-60" type="submit" disabled={busy} aria-busy={busy}>{busy ? "Opening payment…" : "Continue to payment"}</button>
    </form>}
    {!receipt?.ok ? <button className="min-h-11 rounded-lg border border-zinc-300 p-3 disabled:opacity-60" type="button" disabled={busy} onClick={cancel}>Cancel unpaid hold</button> : null}
  </section>;
}
