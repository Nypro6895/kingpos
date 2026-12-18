"use client";
import { PhoneProof, PhoneSafety, ReleaseRequest } from "@/app/account/phone-safety";


import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendAccountPhoneVerificationOtpAction, verifyAccountPhoneOtpAction } from "@/app/account/actions";
import { StaffLinkCodeDialog } from "@/app/my-place/staff-link-code-dialog";
import { listStaffLinkCodeCandidates } from "@/app/staff/staff-link-code-actions";
import type { StaffLinkCodeCandidate } from "@/types/staff-salon-connection";
import { finishSignupPhoneAction, loadSignupHistoryAction } from "./actions";
import { getSignupStaffLinkOffer } from "./staff-link-code-offer";

const button = "min-h-12 w-full rounded-full bg-brand-orange px-4 text-sm font-bold text-white disabled:opacity-50";
const input = "mt-2 min-h-12 w-full rounded-xl border border-border-subtle px-3 text-base text-text-primary";

export function SignupPhoneForm({ initialPhone, initiallyVerified, nextPath, offerStaffLink }: {
  initialPhone: string; initiallyVerified: boolean; nextPath: string; offerStaffLink: boolean;
}) {
  const router = useRouter();
  const [phone, setPhone] = useState(initialPhone);
  const [code, setCode] = useState("");
  const [sentPhone, setSentPhone] = useState<string | null>(null);
  const [verified, setVerified] = useState(initiallyVerified);
  const [approved, setApproved] = useState("");
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [staffOffer, setStaffOffer] = useState<{ candidate: StaffLinkCodeCandidate; destination: string } | null>(null);
  const [wait, setWait] = useState(0);
  const [busy, start] = useTransition();
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function run(action: () => Promise<void>) {
    setError("");
    start(async () => {
      try { await action(); }
      catch { setError("Please check your connection and try again."); }
    });
  }
  function continueTo(destination: string) {
    router.replace(destination);
    router.refresh();
  }
  async function finish(ids: string[]) {
    const result = await finishSignupPhoneAction({ customerIds: ids, nextPath });
    if (result.error) { setError(result.error); return; }
    const destination = result.redirectTo ?? "/activity";
    const candidate = offerStaffLink ? await getSignupStaffLinkOffer(destination, listStaffLinkCodeCandidates) : null;
    if (candidate) setStaffOffer({ candidate, destination });
    else continueTo(destination);
  }
  async function loadHistory() {
    const result = await loadSignupHistoryAction();
    if (result.error) { setError(result.error); return; }
    await finish([]);
  }
  function send() { run(async () => {
    const result = await sendAccountPhoneVerificationOtpAction({ phone });
    if (result.error) { setConflict(result.code === "phone_conflict"); setError(result.error); return; }
    if (result.status === "already_verified") { setVerified(true); await loadHistory(); return; }
    setSentPhone(result.normalizedPhone ?? phone);
    setWait(result.resendAfterSeconds ?? 60);
    setNotice("Enter the code sent to your phone.");
  }); }
  function verify() { run(async () => {
    const result = await verifyAccountPhoneOtpAction({ phone: sentPhone, code });
    if (result.error) { setError(result.error); return; }
    setVerified(true);
    setNotice("Phone verified. Completing setup…");
    await loadHistory();
  }); }

  if (staffOffer) {
    const { candidate, destination } = staffOffer;
    const finishOffer = () => continueTo(destination);
    return <StaffLinkCodeDialog offer candidate={candidate} onClose={finishOffer} onConnected={finishOffer} />;
  }
  return <div className="mt-6 grid gap-4" aria-busy={busy}>
    {error && !conflict ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
    {verified ? <>
      <p className="text-sm text-text-secondary">Your phone is verified. Your existing visits and rewards stay with your account.</p>
      <button className={button} type="button" disabled={busy} onClick={() => run(loadHistory)}>{busy ? "Connecting…" : "Continue to my history"}</button>
    </> : <>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (!busy && approved === phone && phone.trim()) { if (sentPhone) verify(); else send(); } }}>
        <label className="text-sm font-bold">Phone number
          <input className={input} type="tel" autoComplete="tel" required value={phone} disabled={busy || Boolean(sentPhone)} onChange={event => { setPhone(event.target.value); setApproved(""); setConflict(false); setError(""); setNotice(""); }} />
        </label>
        {sentPhone ? <label className="text-sm font-bold">Verification code
          <input className={input} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required maxLength={6} value={code} disabled={busy} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
        </label> : null}
        {phone.trim() && approved !== phone ? <PhoneProof key={phone} input={{ phone }} onDone={() => { setApproved(phone); setError(""); }} />
          : conflict ? <ReleaseRequest key={phone} phone={phone} />
          : <button className={button} disabled={busy || !phone.trim()} type="submit">{busy ? "Processing…" : sentPhone ? "Verify phone" : "Send verification code"}</button>}
      </form>
      {sentPhone ? <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button className="min-h-11 font-bold text-brand-orange disabled:opacity-50" disabled={busy || wait > 0} type="button" onClick={send}>{wait ? `Resend in ${wait}s` : "Resend code"}</button>
        <button className="min-h-11 font-semibold text-text-secondary" disabled={busy} type="button" onClick={() => { setSentPhone(null); setCode(""); setNotice(""); }}>Change number</button>
      </div> : null}
    </>}
    {!verified ? <>
      {approved && !sentPhone ? <button type="button" className="min-h-11 text-sm font-semibold text-text-secondary" disabled={busy}
        onClick={() => { setApproved(""); setConflict(false); setError(""); }}>Restart verification</button> : null}
      <PhoneSafety />
    </> : null}
    {notice ? <p role="status" className="text-sm text-text-secondary">{notice}</p> : null}
  </div>;
}
