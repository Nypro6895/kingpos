"use client";

import type { ReactNode } from "react";
import type { PublicBookingActionResult } from "@/lib/public-booking";
import { postBookingClaimPath } from "@/lib/post-booking-account";
import { BookingDepositReceipt } from "@/components/booking-deposit-receipt";
import { PostBookingAccount } from "./post-booking-account";
import { BookingAddress } from "./booking-address";
import styles from "./booking-success.module.css";

type Props = {
  title: string;
  confirmed: boolean;
  time: string;
  salon: ReactNode;
  services: { key: string; name: string; detail: string }[];
  estimate: string;
  address?: string;
  policy?: string | null;
  manageHref: string | null;
  accountState: "guest" | "linked" | "unlinked";
  token?: string | null;
  contact?: PublicBookingActionResult["savedContact"];
  salonPhone?: string | null;
  receipt?: PublicBookingActionResult["receipt"];
};

/** One completed-booking view for both the page and the embedded booking flow. */
export function BookingSuccess({ title, confirmed, time, salon, services, estimate, address, policy, manageHref, accountState, token, contact, salonPhone, receipt }: Props) {
  return <section className={styles.root} aria-labelledby="public-booking-confirmation-title" data-testid="booking-success">
    <header className={styles.heading}>
      <span className={styles.mark} aria-hidden="true">{confirmed ? "✓" : "◷"}</span>
      <div><h1 id="public-booking-confirmation-title" tabIndex={-1}>{title}</h1>{!confirmed ? <p>The salon will confirm your appointment.</p> : null}</div>
    </header>
    <div className={styles.receipt}>
      <p className={styles.time}>{time}</p>
      <p className={styles.salon}>{salon}</p>
      <ul className={styles.services}>{services.map(service => <li key={service.key}><strong>{service.name}</strong>{service.detail ? <span>{service.detail}</span> : null}</li>)}</ul>
      <p className={styles.estimate}><span>Estimated total</span><strong>{estimate}</strong></p>
    </div>
    {manageHref ? <a className={accountState === "linked" ? styles.primary : styles.manage} data-testid="booking-success-manage" href={manageHref}>{accountState === "linked" ? "View booking" : "Manage booking"}<span aria-hidden="true">→</span></a> : null}
    {accountState === "linked" ? <p className={styles.accountState}>Saved to your account.</p> : accountState === "unlinked" ? <div className={styles.accountState}><p>Your appointment is saved, but it hasn’t been added to your account yet.</p>{token ? <a className={styles.secondary} href={postBookingClaimPath(token) ?? manageHref ?? "/my-bookings"}>Retry saving to my account</a> : null}</div> : null}
    <details className={styles.details}>
      <summary>Booking details</summary>
      <div className={styles.contact} aria-label="Saved appointment contact">{contact ? <><strong>{contact.name}</strong><span>{contact.email}</span><span>{contact.phone}</span></> : <p>Your contact details are saved with this appointment.</p>}{salonPhone ? <a className={styles.secondary} href={`tel:${salonPhone.replace(/[^\d+]/g, "")}`}>Contact salon to correct these details</a> : null}</div>
      {address ? <div className={styles.more}><strong>Salon address</strong><BookingAddress address={address} /></div> : null}
      {policy ? <div className={styles.more}><strong>Salon booking rules</strong><p>{policy}</p></div> : null}
    </details>
    {receipt ? <BookingDepositReceipt booking={{ deposit_paid_cents: receipt.amountCents, deposit_refunded_cents: receipt.refundedCents, deposit_receipt_url: receipt.url ?? null, deposit_policy_snapshot: receipt.testMode ? { test: true, amount_cents: receipt.amountCents } : undefined }} /> : null}
    {accountState === "guest" && token ? <PostBookingAccount key={token} token={token} compact /> : null}
    <footer className={styles.footer}><a className={styles.secondary} href="/booking/recover">Find my booking</a></footer>
  </section>;
}
