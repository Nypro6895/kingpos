"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewSalonVerificationAction } from "@/app/settings/salon-verification-actions";

export function VerificationReviewForm({requestId, status, salon}: {requestId: string; status: string; salon: string}) {
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const router = useRouter();
  return <form className="mt-3 grid gap-2" data-admin-draft={dirty || busy} onChange={() => setDirty(true)} onSubmit={event => {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (busy || !(button instanceof HTMLButtonElement)) return;
    const form = new FormData(event.currentTarget, button);
    const reason = String(form.get("reason") ?? "").trim();
    if (["rejected", "blocked"].includes(button.value) && reason.length < 3) {
      setError("Enter a reason of at least 3 characters to reject or block requests.");
      return;
    }
    const decision = button.value === "approved" ? "Approve verification" : button.value === "rejected" ? "Reject verification"
      : button.value === "blocked" ? "Block future verification requests" : "Allow verification requests again";
    if (!window.confirm(`${decision} for ${salon}?${reason ? "\n\nVisible to the applicant\n" + reason : ""}`)) return;
    setError("");
    startTransition(async () => {
      try {
        const result = await reviewSalonVerificationAction(form);
        if (result.error) { setError(result.error); return; }
        setDirty(false);
        router.refresh();
      } catch { setError("The result is unconfirmed. Refresh before retrying."); }
    });
  }}>
    <input type="hidden" name="request_id" value={requestId}/>
    <label className="grid gap-1 text-sm">Explanation visible to the applicant
      <textarea disabled={busy} name="reason" maxLength={1000} rows={2} placeholder="Required to reject or block requests" className="w-full rounded-lg border border-zinc-300 p-2"/>
    </label>
    <div className="flex flex-wrap gap-2">
      {status === "waiting" && <>
        <button disabled={busy} name="decision" value="approved" className="dashboard-button dashboard-button-primary">Approve</button>
        <button disabled={busy} name="decision" value="rejected" className="dashboard-button">Reject</button>
      </>}
      {status === "blocked" ? <button disabled={busy} name="decision" value="unblock" className="dashboard-button">Allow applications again</button>
        : <button disabled={busy} name="decision" value="blocked" className="dashboard-button dashboard-button-danger">Block verification requests</button>}
    </div>
    {busy && <p role="status" className="text-sm text-zinc-500">Saving decision…</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </form>;
}
