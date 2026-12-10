"use client";
import { useRef, useState } from "react";
import { WorkspaceText } from "@/components/workspace-language";
import { readOwnerAppointmentPaymentLinkAction, type BookingActionResult } from "./actions";
import styles from "./owner-booking-shortcuts.module.css";

export function OwnerBookingPaymentLink({ bookingId, read = readOwnerAppointmentPaymentLinkAction }: {
  bookingId: string; read?: (bookingId: string) => Promise<BookingActionResult>;
}) {
  const [loading, setLoading] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  return <section className={styles.payment} aria-label="Appointment payment link">
    <button type="button" className={styles.repeatButton} disabled={loading} aria-busy={loading} onClick={async () => {
      if (pending.current) return;
      pending.current = true; setLoading(true); setError(""); setNotice(""); setUrl("");
      try {
        const result = await read(bookingId);
        if (!result.ok || !result.checkoutUrl) { setError(result.message || "This appointment has no active payment link."); return; }
        let checkout: URL;
        try { checkout = new URL(result.checkoutUrl); } catch { setError("This appointment has no active payment link."); return; }
        if (checkout.protocol !== "https:") { setError("This appointment has no active payment link."); return; }
        setUrl(checkout.href);
      } catch { setError("The payment link could not load. Try again."); }
      finally { pending.current = false; setLoading(false); }
    }}><WorkspaceText text={loading ? "Loading payment link…" : error ? "Retry payment link" : "Payment link"} /></button>
    {url ? <><p className={styles.repeatNote}><WorkspaceText text="Share this secure payment link with the customer. Payment is still pending." /></p>
      <input ref={input} className={styles.paymentUrl} aria-label="Secure payment link" value={url} readOnly onFocus={event => event.target.select()} />
      <div className={styles.paymentActions}><button type="button" onClick={async () => {
        try {
          if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
          await navigator.clipboard.writeText(url); setNotice("Payment link copied.");
        } catch { input.current?.focus(); input.current?.select(); setNotice("Select and copy the payment link."); }
      }}><WorkspaceText text="Copy link" /></button><a href={url} target="_blank" rel="noopener noreferrer"><WorkspaceText text="Open payment link" /></a></div>
    </> : null}
    {error ? <p role="alert" className={styles.repeatNote}><WorkspaceText text={error} /></p> : null}
    {notice ? <p role="status" className={styles.repeatNote}><WorkspaceText text={notice} /></p> : null}
  </section>;
}
