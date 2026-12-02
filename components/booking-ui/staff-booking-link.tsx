"use client";

import { useId, useState } from "react";
import { QrCodeTile } from "@/components/qr-code-tile";
import { WorkspaceText, useWorkspaceTranslation } from "@/components/workspace-language";
import { staffBookingLink } from "@/lib/staff-booking-link";
import styles from "./staff-booking-link.module.css";

export function StaffBookingLink({ salonId, staffId, staffName, status, personal = false }: {
  salonId: string;
  staffId: string;
  staffName: string;
  status?: string;
  personal?: boolean;
}) {
  const __vt = useWorkspaceTranslation();
  const panelId = useId();
  const [showQr, setShowQr] = useState(false);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const url = staffBookingLink(salonId, staffId);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setManualCopy(false);
      setCopied(true);
      setMessage("");
    } catch {
      setCopied(false);
      setManualCopy(true);
      setMessage("Select and copy the link below.");
    }
  }

  return <section className={`${styles.root} ${personal ? "" : styles.settings}`} aria-label={__vt(personal ? "My booking link" : "Staff booking link")}>
    <div className={styles.row}>
      <div className={styles.identity}>
        <strong><WorkspaceText text={personal ? "My booking link" : "Booking link"} /></strong>
        {status ? <small><WorkspaceText text={status} /></small> : null}
      </div>
      <button className={styles.copy} type="button" onClick={() => void copyLink()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {copied ? <path d="m5 13 4 4L19 7" /> : <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4" /></>}
        </svg>
        <span className={styles.copyLabels}>
          <span className={copied ? styles.hiddenLabel : undefined} aria-hidden={copied}><WorkspaceText text="Copy link" /></span>
          <span className={!copied ? styles.hiddenLabel : undefined} aria-hidden={!copied}><WorkspaceText text="Copied" /></span>
        </span>
      </button>
    </div>
    <div className={styles.actions}>
      <button type="button" aria-controls={panelId} aria-expanded={showQr} onClick={() => setShowQr(value => !value)}><WorkspaceText text="QR code" /></button>
      <span aria-hidden="true">·</span>
      <a href={url} target="_blank" rel="noreferrer"><WorkspaceText text="View page" /></a>
    </div>
    <span className="sr-only" role="status">{copied ? <WorkspaceText text="Link copied." /> : null}</span>
    {message ? <p className={styles.message} role="status"><WorkspaceText text={message} /></p> : null}
    {manualCopy ? <input className={styles.url} aria-label={__vt("Booking link")} value={url} readOnly onFocus={event => event.currentTarget.select()} /> : null}
    {showQr ? <div className={styles.qr} id={panelId}>
      <QrCodeTile valueToEncode={url} ariaLabel={`Book with ${staffName}`} fallbackMessage="Copy the booking link instead." className={styles.code} />
      <span><WorkspaceText text="Book with" /> {staffName}</span>
    </div> : null}
  </section>;
}
