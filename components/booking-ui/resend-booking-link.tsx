"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { requestBookingLinkAction } from "@/app/bookings/actions";
import { WorkspaceText } from "@/components/workspace-language";
import styles from "./post-booking-account.module.css";

export function ResendBookingLink({ bookingId, email, phone, expanded = false }: { bookingId: string; email?: string | null; phone?: string | null; expanded?: boolean }) {
  const [channel, setChannel] = useState<"email" | "sms">(email ? "email" : "sms");
  const [pending, setPending] = useState(false), [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ signature: string; id: string } | null>(null);
  const active = useRef(false), epoch = useRef(0), running = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    const generation = epoch;
    return () => {
      active.current = false; generation.current++; running.current = false;
      // Activity retains the form and its retry identity while disconnecting effects.
      queueMicrotask(() => { if (!active.current) setPending(false); });
    };
  }, []);
  const reset = useCallback(() => {
    epoch.current++; running.current = false; attempt.current = null;
    setPending(false); setMessage(""); setFailed(false); setChannel(email ? "email" : "sms");
  }, [email]);
  useEffect(() => {
    const events = ["reylumi:experience-reset", "reylumi:app-local-reset", "reylumi:experience-scope-changed", "reylumi:experience-access-changed", "reylumi:app-local-access-changed"];
    for (const event of events) window.addEventListener(event, reset);
    return () => { for (const event of events) window.removeEventListener(event, reset); };
  }, [reset]);
  if (!email && !phone) return null;
  const form = <div className={styles.form}>
    <label className={styles.label}><WorkspaceText text="Send to" /><select className={styles.input} value={channel} disabled={pending} onChange={event => { setChannel(event.target.value as "email" | "sms"); setMessage(""); }}>{email ? <option value="email">Email - {email}</option> : null}{phone ? <option value="sms">Text - {phone}</option> : null}</select></label>
    <div className={styles.actions}><button type="button" className={styles.secondary} disabled={pending} onClick={async () => {
      if (pending || running.current) return; running.current = true; const requestEpoch = epoch.current; setPending(true); setMessage("");
      const signature = JSON.stringify([bookingId, channel, channel === "email" ? email : phone]);
      if (attempt.current?.signature !== signature) attempt.current = { signature, id: crypto.randomUUID() };
      try { const result = await requestBookingLinkAction({ bookingId, channel, requestId: attempt.current.id }); if (!active.current || epoch.current !== requestEpoch) return; setMessage(result.message); setFailed(!result.ok); if (result.ok) attempt.current = null; }
      catch { if (active.current && epoch.current === requestEpoch) { setFailed(true); setMessage("The link could not be requested. Please try again."); } }
      finally { if (active.current && epoch.current === requestEpoch) { running.current = false; setPending(false); } }
    }}><WorkspaceText text={pending ? "Requesting..." : "Send link"} /></button></div>
    {message ? <p className={failed ? styles.error : undefined} role={failed ? "alert" : "status"}><WorkspaceText text={message} /></p> : null}
  </div>;
  return expanded ? form : <details><summary className={styles.secondary}><WorkspaceText text="Send booking link" /></summary>{form}</details>;
}
