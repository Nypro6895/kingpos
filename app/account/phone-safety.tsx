"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authorizePhoneChangeAction } from "@/app/account/phone-change-actions";
import type { PhoneRequest, PhoneSecurityInput } from "@/types/phone-security";

const actionClass = "min-h-11 min-w-0 rounded-xl border border-border-subtle px-3 py-2 text-sm font-semibold text-text-primary hover:bg-surface-muted disabled:opacity-50";
const labels = {
  change: "Verify account email",
  request: "Request release by SMS",
  release: "Approve and remove my phone",
  dispute: "Dispute this request",
  lost: "Report a lost number",
  cancel: "Withdraw request",
};
const explanations = {
  change: "Check your account email before adding this number.",
  request: "A text code proves access to this number. The existing account must approve removal. No sign-in or visit history is shared.",
  release: "This removes the number from your sign-in. Keep access to your email. The requester will need a new code within 24 hours. No visits, rewards or permissions move.",
  dispute: "This blocks the release and pauses sensitive messages to this number until review.",
  lost: "Pause sensitive messages to your phone. Review two-step verification and sign out lost devices separately.",
  cancel: "The request will close. Withdrawing cannot undo a phone removal that already happened.",
};

export function PhoneProof({ input, onDone }: { input: PhoneSecurityInput; onDone: () => void }) {
  const purpose = input.purpose ?? "change";
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function run(send: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await authorizePhoneChangeAction(send ? input : { ...input, challenge, code });
      if (result.error) { setError(result.error); return; }
      if (result.verified) { onDone(); return; }
      if (!result.challenge) { setError("Start a new verification."); return; }
      setChallenge(result.challenge);
      setCode("");
    } catch { setError("Connection interrupted. Check the request status before retrying."); }
    finally { setBusy(false); }
  }
  const immediate = purpose === "change" || purpose === "request";
  if (!immediate && !confirm) return <button type="button" className={actionClass} onClick={() => setConfirm(true)}>{labels[purpose]}</button>;
  return <div className="grid min-w-0 gap-2 text-sm" aria-busy={busy}>
    <p className="break-words leading-5 text-text-secondary">{explanations[purpose]}</p>
    {challenge ? <label className="grid min-w-0 gap-1 font-semibold">
      {purpose === "request" ? "SMS request code" : "Email code"}
      <input className="min-h-11 w-full min-w-0 rounded-xl border border-border-subtle px-3 text-base"
        autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} disabled={busy}
        onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0,6))} />
    </label> : null}
    <button className={actionClass} type="button" disabled={busy || Boolean(challenge && code.length !== 6)}
      onClick={() => void run(!challenge)}>{busy ? "Please wait…" : challenge ? labels[purpose] : purpose === "request" ? "Send request code" : "Send email code"}</button>
    {challenge ? <button type="button" className={actionClass} disabled={busy} onClick={() => void run(true)}>Resend code</button> : null}
    {!immediate ? <button className={actionClass} type="button" disabled={busy} onClick={() => {
      setConfirm(false); setCode(""); setError(""); setChallenge("");
    }}>Back</button> : null}
    {error ? <p role="alert" className="break-words text-red-700">{error}</p> : null}
  </div>;
}

export function ReleaseRequest({ phone }: { phone: string }) {
  const [requested, setRequested] = useState(false);
  return <div className="grid min-w-0 gap-2">
    {requested ? <p role="status" className="text-sm">Request received. Check Phone safety for updates. If approved, start again with new email and phone codes.</p>
      : <PhoneProof input={{ phone, purpose: "request" }} onDone={() => setRequested(true)} />}
    <a className="flex min-h-11 items-center text-sm font-semibold text-brand-orange" href="/contact-support?topic=account-recovery&issue=phone-dispute">Get help with a number or lost account</a>
  </div>;
}

export function PhoneSafety({ onRemoved }: { onRemoved?: () => void } = {}) {
  const router = useRouter();
  const [requests, setRequests] = useState<PhoneRequest[]>([]);
  const [reportablePhone, setReportablePhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updated, setUpdated] = useState(false);
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const result = await authorizePhoneChangeAction({ command: "list", phone: "" });
      if (result.error || !result.requests) { setError(result.error ?? "Phone status unavailable."); return; }
      setRequests(result.requests);
      setReportablePhone(result.canReportLost ? result.phone ?? null : null);
    } catch { setError("Could not check your phone. Please retry."); }
    finally { setBusy(false); }
  }
  function done() { setUpdated(true); void refresh(); router.refresh(); }
  return <details className="min-w-0 px-3 text-sm text-text-primary" onToggle={event => {
    if (event.currentTarget.open) void refresh();
  }}>
    <summary className="!min-h-11 cursor-pointer py-3 font-semibold">Phone safety &amp; requests</summary>
    <div className="grid min-w-0 gap-3 pb-3" aria-busy={busy}>
      {updated ? <p role="status">Request updated. Check your phone and security settings.</p> : null}
      {busy ? <p role="status">Checking…</p> : error ? <p role="alert">{error}</p> : <>
        {!requests.length ? <p className="text-text-secondary">No pending requests.</p> : null}
        {requests.map(item => <div className="grid min-w-0 gap-2 rounded-xl border border-border-subtle p-3" key={item.id}>
          <p className="font-semibold">•••• {item.suffix}</p>
          {item.state === "disputed" || item.state === "lost" ? <p>Contact paused. Contact support for independent review.</p> : <>
            <p>{item.state === "released" ? item.incoming ? "Number removed. Report any unexpected change immediately." : "Ready for fresh verification. Re-enter the number and verify within 24 hours."
              : item.incoming ? "Someone requested use of this number. Only approve if you intended to give it up." : "Waiting for independent approval. If you lost account access, use account recovery."}</p>
            {item.incoming && item.state === "review" ? <PhoneProof input={{ purpose: "release", phone: "", requestId: item.id }} onDone={() => { onRemoved?.(); done(); }} /> : null}
            <PhoneProof input={{ purpose: item.incoming ? "dispute" : "cancel", phone: "", requestId: item.id }} onDone={done} />
          </>}
        </div>)}
        {reportablePhone ? <div className="grid min-w-0 gap-2">
          <p className="font-semibold">Current phone •••• {reportablePhone.slice(-4)}</p>
          <PhoneProof key={reportablePhone} input={{ phone: reportablePhone, purpose: "lost" }} onDone={done} />
        </div> : null}
      </>}
      <button type="button" className={actionClass} onClick={() => void refresh()} disabled={busy}>Refresh status</button>
      <a className="flex min-h-11 items-center font-semibold text-brand-orange" href="/account-recovery">Recover account access</a>
      <a className="flex min-h-11 items-center font-semibold text-brand-orange" href="/contact-support?topic=account-recovery&issue=phone-dispute">Contact support</a>
    </div>
  </details>;
}
