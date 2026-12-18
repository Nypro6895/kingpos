"use client";

import { useState } from "react";
import type { PendingAccountDeletionRecovery } from "@/lib/pending-account-deletion-recovery";

export function AccountDeletionRecoveryPanel({ recovery, unavailable = false, savedReceiptToken = null }: { recovery: PendingAccountDeletionRecovery | null; unavailable?: boolean; savedReceiptToken?: string | null }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function cancelDeletion() {
    if (saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/account-deletion/recovery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }), credentials: "same-origin", cache: "no-store" });
      const data = await response.json() as { cancelled?: boolean };
      if (!response.ok || data.cancelled !== true) throw Error("Your cancellation could not be confirmed. Refresh this page to check the current status before trying again.");
      window.location.replace("/account");
    } catch { setError("Your cancellation could not be confirmed. Refresh this page to check the current status before trying again."); setSaving(false); }
  }
  return <main data-reylumi-shell-ready="true" className="settings-style settings-style-page min-h-screen bg-surface-muted px-4 py-8 sm:px-6">
    <section className="mx-auto grid w-full max-w-xl gap-5 rounded-lg border border-border-subtle bg-white p-5 sm:p-6" aria-labelledby="deletion-recovery-title">
      <header className="grid gap-2"><p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">Personal account</p><h1 id="deletion-recovery-title" className="text-2xl font-semibold text-text-primary">Account deletion</h1></header>
      {recovery ? <>
        <p role="status" className="text-sm leading-6 text-text-primary">Your account deletion is scheduled. You can cancel while the grace period is open and erasure has not started.</p>
        <p className="text-sm text-text-secondary">Scheduled: <time dateTime={recovery.scheduledFor}>{new Date(recovery.scheduledFor).toUTCString()}</time></p>
        <p className="text-sm leading-6 text-text-secondary">This page only manages your own deletion request. Your business and personal workspaces remain unavailable while deletion is pending.</p>
        <a href={`/deletion-status/${recovery.receiptToken}`} className="flex min-h-11 items-center justify-center rounded-md border border-border-subtle px-4 py-2 text-center text-sm font-semibold text-text-primary" rel="noreferrer">View private deletion receipt</a>
        <button type="button" disabled={saving} onClick={() => void cancelDeletion()} className="!min-h-11 rounded-md bg-zinc-950 px-4 py-2 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">{saving ? "Cancelling…" : "Cancel account deletion"}</button>
      </> : <>
        <p role="status" className="text-sm leading-6 text-text-primary">{unavailable ? "Account deletion status is temporarily unavailable. Refresh this page to try again." : savedReceiptToken ? "Your deletion request was saved. Open the private receipt for its current status, or sign in to manage it." : "There is no cancellable deletion request for this session. Sign in again if needed. A due request or erasure that has started cannot be restored here."}</p>
        {savedReceiptToken ? <><p className="text-sm leading-6 text-text-secondary">A private deletion receipt was saved in this browser. It shows the status of that request. Sign in to manage your own account; this link cannot cancel a request.</p><a href={`/deletion-status/${savedReceiptToken}`} className="flex min-h-11 items-center justify-center rounded-md border border-border-subtle px-4 py-2 text-center text-sm font-semibold text-text-primary" rel="noreferrer">View private deletion receipt</a></> : null}
        <a href="/login?next=%2Faccount-deletion%2Frecovery" className="flex min-h-11 items-center justify-center rounded-md bg-zinc-950 px-4 py-2 text-sm font-semibold text-white">Sign in securely</a>
      </>}
      {error ? <p role="alert" className="text-sm leading-6 text-red-700">{error}</p> : null}
      <p className="text-sm leading-6 text-text-secondary">Keep your receipt link private. It shows status and cannot cancel or change your request.</p>
      <a href="/account-recovery?issue=pending-deletion" className="flex min-h-11 items-center text-sm font-semibold text-text-primary underline">Lost access before your deletion deadline? Get support help</a>
      <p className="text-sm leading-6 text-text-secondary">Contact support promptly if you cannot sign in. A support request does not pause deletion, bypass verification or guarantee restoration after erasure starts.</p>
      <a href="/privacy#account-deletion" className="flex min-h-11 items-center text-sm font-semibold text-text-primary underline" rel="noreferrer">Deletion and retention policy</a>
    </section>
  </main>;
}
