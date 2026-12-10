"use client";
import { useRef, useState } from "react";
import { requestBookingLinkAction } from "@/app/bookings/actions";
import { WorkspaceText } from "@/components/workspace-language";
import styles from "./post-booking-account.module.css";

export function ResendBookingLink({ bookingId, email, phone }: { bookingId: string; email?: string | null; phone?: string | null }) {
  const [channel, setChannel] = useState<"email" | "sms">(email ? "email" : "sms");
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  if (!email && !phone) return null;
  return <details><summary className={styles.secondary}><WorkspaceText text="Send booking link" /></summary><div className={styles.form}>
    <label className={styles.label}><WorkspaceText text="Send to" /><select className={styles.input} value={channel} disabled={pending} onChange={event => { setChannel(event.target.value as "email" | "sms"); setMessage(""); }}>{email ? <option value="email">Email - {email}</option> : null}{phone ? <option value="sms">Text - {phone}</option> : null}</select></label>
    <div className={styles.actions}><button type="button" className={styles.secondary} disabled={pending} onClick={async () => {
      if (pending) return; setPending(true); setMessage("");
      const signature = JSON.stringify([bookingId, channel, channel === "email" ? email : phone]);
      if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
      try { const result = await requestBookingLinkAction({ bookingId, channel, requestId: attempt.current.id }); setMessage(result.message); setFailed(!result.ok); if (result.ok) attempt.current = null; }
      catch { setFailed(true); setMessage("The link could not be requested. Please try again."); }
      finally { setPending(false); }
    }}><WorkspaceText text={pending ? "Requesting..." : "Send link"} /></button></div>
    {message ? <p className={failed ? styles.error : undefined} role={failed ? "alert" : "status"}><WorkspaceText text={message} /></p> : null}
  </div></details>;
}
