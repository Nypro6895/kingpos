"use client";
import { WorkspaceText } from "@/components/workspace-language";
import Link from "next/link";
import { accountAccessIssue, ACCOUNT_ACCESS_ISSUES } from "@/lib/account-access-help";

import { useRef, useState } from "react";

export function ContactSupportForm({recovery=false, initialIssue}:{recovery?:boolean; initialIssue?:string}) {
  const [issueId,setIssueId]=useState(accountAccessIssue(initialIssue).id);
  const requestId = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");
  const [acknowledgement,setAcknowledgement]=useState("");
  const [conversationUrl,setConversationUrl]=useState("");
  if (reference) return <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6"><h2 className="text-xl font-semibold text-emerald-900"><WorkspaceText text="Message received" /></h2><p className="mt-3 text-sm text-emerald-800"><WorkspaceText text="Our support team will review your request and contact you at the email you provided. Keep the reference when replying. If a conversation link is shown below, you can use it to continue." /></p>{acknowledgement!=="sent"&&<p className="mt-3 text-sm">Your request is saved. Email confirmation has not been confirmed; keep this reference and contact support@reylumi.com if needed.</p>}{conversationUrl?<Link href={conversationUrl} className="mt-4 inline-block font-semibold text-emerald-900 underline"><WorkspaceText text="Open your support conversation" /></Link>:null}<p className="mt-3 text-sm text-emerald-800"><WorkspaceText text="Reference:" /> <strong>{reference}</strong></p><button type="button" className="mt-5 rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-semibold text-emerald-900" onClick={() => { requestId.current = null; setReference(""); }}><WorkspaceText text="Send another message" /></button></div>;
  return <form className="grid gap-5" onSubmit={async event => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    requestId.current ??= crypto.randomUUID();
    setPending(true); setError("");
    try {
      const response = await fetch("/api/contact-support", { method: "POST", signal: AbortSignal.timeout(30000), headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic:recovery?"account_recovery":undefined, accessIssue:recovery?issueId:undefined,name: form.get("name"), email: form.get("email"), message: form.get("message"), website: form.get("website"), requestId: requestId.current }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Unable to submit your message.");
      setAcknowledgement(result.acknowledgement||"");setReference(result.reference);setConversationUrl(result.conversationUrl||"");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to connect. Your message has not been confirmed; please try again."); }
    finally { setPending(false); }
  }}>
    {recovery&&<p className="text-sm leading-6">Tell us which original account needs help and what happened. Support verifies identity and authority separately from access to this contact email. Do not send passwords, recovery codes or sign-in codes. This request does not sign you in, change ownership or pause account deletion.</p>}<fieldset disabled={pending} className="grid gap-5">
      {recovery ? <label className="grid gap-2 text-sm font-medium">Account access issue<select value={issueId} onChange={event=>setIssueId(accountAccessIssue(event.target.value).id)} className="min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-white px-3 py-3 font-normal">{ACCOUNT_ACCESS_ISSUES.map(issue=><option key={issue.id} value={issue.id}>{issue.label}</option>)}</select><span className="text-sm font-normal leading-6 text-zinc-600">{accountAccessIssue(issueId).guidance}</span></label>:null}
      <label className="grid gap-2 text-sm font-medium"><WorkspaceText text="Your name" /> <span className="sr-only"><WorkspaceText text="(required)" /></span><input name="name" required maxLength={120} autoComplete="name" className="rounded-lg border border-zinc-300 bg-white px-3 py-3 font-normal" /></label>
      <label className="grid gap-2 text-sm font-medium"><WorkspaceText text="Email address" /> <span className="sr-only"><WorkspaceText text="(required)" /></span><input name="email" type="email" required maxLength={254} autoComplete="email" className="rounded-lg border border-zinc-300 bg-white px-3 py-3 font-normal" /><span className="text-xs font-normal text-zinc-500"><WorkspaceText text="Use an email you can access now. It can differ from the email of the account you need to recover." /></span></label>
      <label className="grid gap-2 text-sm font-medium"><WorkspaceText text="How can we help?" /> <span className="sr-only"><WorkspaceText text="(required)" /></span><textarea name="message" required maxLength={recovery?4800:5000} rows={7} className="resize-y rounded-lg border border-zinc-300 bg-white px-3 py-3 font-normal" /><span className="text-xs font-normal text-zinc-500"><WorkspaceText text={recovery ? "Include the original account identifier if known and relevant dates. Do not include passwords, recovery codes or payment card details. Maximum 4,800 characters." : "Please do not include passwords or payment card details. Maximum 5,000 characters."} /></span></label>
      <div style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }} aria-hidden="true"><label><WorkspaceText text="Website" /><input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <button className="rounded-lg bg-orange-600 px-5 py-3 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60" type="submit"><WorkspaceText text={pending ? "Sending…" : "Send to support"} /></button>
    </fieldset>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><WorkspaceText text={error} /></p>}
    <p className="text-xs leading-relaxed text-zinc-500"><WorkspaceText text="All fields are required. Your contact details and message are shared with the Reylumi support team to handle your request." /></p>
  </form>;
}
