"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useNativeDialogNavigation } from "@/components/overlay-dismissal";
import { SalonName } from "@/components/salon-member-badge";
import { useOverlayViewport } from "@/components/use-overlay-viewport";
import { WorkspaceText } from "@/components/workspace-language";
import { acceptStaffLinkCode } from "@/app/staff/staff-link-code-actions";
import type { StaffLinkCodeCandidate } from "@/types/staff-salon-connection";
import styles from "./staff-link-code.module.css";

const codeLength = 6;
const codePattern = `[0-9]{${codeLength}}`;

function codeDigits(value: string) {
  return value.normalize("NFKC").replace(/[^0-9]/g, "").slice(0, codeLength);
}

function codeError(reason: string | undefined) {
  switch (reason) {
    case "expired": return "This code has expired. Ask the salon owner for a new one.";
    case "invalid": return "That code didn’t work. Check it and try again.";
    case "locked": return "Too many attempts. Try again later.";
    default: return "Could not check the code. Try again.";
  }
}

export function StaffLinkCodeDialog({ candidate, offer = false, onClose, onConnected }: {
  candidate: StaffLinkCodeCandidate;
  offer?: boolean;
  onClose: () => void;
  onConnected: () => void;
}) {
  const [confirming, setConfirming] = useState(offer);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const helpId = useId();
  const errorId = useId();
  useOverlayViewport(dialogRef, true, "panel", 12);
  useNativeDialogNavigation(dialogRef);

  useEffect(() => {
    const dialog = dialogRef.current;
    const activeElement = document.activeElement;
    if (!dialog) return;
    dialog.showModal();
    titleRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (activeElement instanceof HTMLElement && activeElement.isConnected) activeElement.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (offer && !confirming) fieldRef.current?.focus({ preventScroll: true });
  }, [confirming, offer]);

  function changeCode(value: string) {
    setCode(codeDigits(value));
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || code.length !== codeLength) return;
    submitting.current = true;
    setSending(true);
    setError("");
    try {
      const result = await acceptStaffLinkCode(candidate.staffId, code);
      if (result.ok) {
        onConnected();
        return;
      }
      setError(codeError(result.reason));
    } catch {
      setError(codeError(undefined));
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  return (
    <dialog
      aria-describedby={helpId}
      aria-labelledby={titleId}
      className={styles.dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting.current) onClose();
      }}
      ref={dialogRef}
    >
      <div className={styles.panel}>
        <h2 className={styles.title} id={titleId} ref={titleRef} tabIndex={-1}>
          <WorkspaceText text={confirming ? "Staff profile found" : "Enter staff link code"} />
        </h2>
        <div className={styles.identity}>
          <p className="text-sm font-semibold"><SalonName name={candidate.salonName} salonId={candidate.salonId} /></p>
          <p className={styles.help}>{candidate.staffName}</p>
        </div>
        <p className={styles.help} id={helpId}>
          <WorkspaceText text={confirming
            ? "Is this your staff profile? You can also connect it later in My Place."
            : "Enter the 6-digit code from the salon owner."} />
        </p>
        {confirming ? (
          <div className={styles.actions}>
            <button className={styles.secondary} onClick={onClose} type="button"><WorkspaceText text="Later" /></button>
            <button className={styles.primary} onClick={() => setConfirming(false)} type="button"><WorkspaceText text="Yes, enter code" /></button>
          </div>
        ) : (
          <form aria-busy={sending} className={styles.form} onSubmit={submit}>
            <label className="grid gap-1.5 text-sm font-medium">
              <WorkspaceText text="Staff link code" />
              <input
                aria-describedby={error ? errorId : undefined}
                aria-invalid={Boolean(error)}
                autoComplete="one-time-code"
                className={styles.code}
                inputMode="numeric"
                maxLength={codeLength}
                name="staff-link-code"
                onChange={(event) => changeCode(event.target.value)}
                onPaste={(event) => {
                  event.preventDefault();
                  changeCode(event.clipboardData.getData("text"));
                }}
                pattern={codePattern}
                readOnly={sending}
                ref={fieldRef}
                required
                type="text"
                value={code}
              />
            </label>
            {error ? <p className="text-sm text-red-800" id={errorId} role="alert"><WorkspaceText text={error} /></p> : null}
            <div className={styles.actions}>
              <button className={styles.secondary} disabled={sending} onClick={onClose} type="button"><WorkspaceText text={offer ? "Later" : "Cancel"} /></button>
              <button className={styles.primary} disabled={sending || code.length !== codeLength} type="submit"><WorkspaceText text={sending ? "Connecting…" : "Connect staff profile"} /></button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
