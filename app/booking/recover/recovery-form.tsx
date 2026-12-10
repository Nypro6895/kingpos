"use client";
import { useRef, useState } from "react";
import { getAppLocalHost } from "@/lib/app-local-host";
import styles from "@/components/booking-ui/post-booking-account.module.css";

export function BookingLinkRecoveryForm() {
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [contact, setContact] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [challenge, setChallenge] = useState(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  return <form className={styles.form} onSubmit={async event => {
    event.preventDefault(); if (pending) return;
    setPending(true); setMessage(""); setChallenge(false);
    const host = getAppLocalHost();
    if (host.isNative) {
      try { await host.openOnline("/booking/recover"); }
      catch { setFailed(true); setMessage("This page could not open. Reconnect and try again."); }
      finally { setPending(false); }
      return;
    }
    const signature = JSON.stringify([channel, contact.trim()]);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
    try {
      const response = await fetch("/api/public-booking/recover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel, contact, requestId: attempt.current.id }) });
      const result = await response.json();
      if (response.ok && result.ok) attempt.current = null;
      setFailed(!response.ok || !result.ok); setChallenge(result.challengeRequired === true);
      setMessage(typeof result.message === "string" ? result.message : "Please try again.");
    } catch { setFailed(true); setMessage("Your request could not be saved. Reconnect and try again."); }
    finally { setPending(false); }
  }}>
    <label className={styles.label}>Send by<select className={styles.input} value={channel} disabled={pending} onChange={event => { setChannel(event.target.value as "email" | "sms"); setContact(""); setMessage(""); }}><option value="email">Email</option><option value="sms">Text message</option></select></label>
    <label className={styles.label}>{channel === "email" ? "Email used to book" : "Phone number used to book"}<input className={styles.input} type={channel === "email" ? "email" : "tel"} autoComplete={channel === "email" ? "email" : "tel"} value={contact} maxLength={320} disabled={pending} required onChange={event => { setContact(event.target.value); setMessage(""); }} /></label>
    <div className={styles.actions}><button className={styles.primary} type="submit" disabled={pending}>{pending ? "Requesting..." : "Send booking link"}</button><a className={styles.secondary} href="/explore">Back to Explore</a></div>
    {message ? <p className={failed ? styles.error : undefined} role={failed ? "alert" : "status"}>{message}</p> : null}
    {challenge ? <a className={styles.secondary} href="/security-check?next=%2Fbooking%2Frecover">Continue security check</a> : null}
  </form>;
}
