'use client';
import {useState,useTransition} from 'react';
import {useRouter} from "next/navigation";
import {reviewBusinessClaimAction,businessClaimAttachmentAction} from '@/app/claim/actions';
export function ClaimReviewControls({ requestId, canApprove, salon, applicant, waitingForReply }: {
  requestId: string; canApprove: boolean | null; salon: string; applicant: string; waitingForReply: boolean;
}) {
  const [error,setError] = useState<string|null>(null);
  const [pending,startTransition] = useTransition();
  const [checking,recheck] = useTransition();
  const [dirty,setDirty] = useState(false);
  const router = useRouter();
  return <form className="mt-3 grid gap-2" data-admin-draft={dirty || pending} onChange={() => setDirty(true)} onSubmit={event => {
    event.preventDefault();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (pending || checking || !(button instanceof HTMLButtonElement)) return;
    if (button.value === "approved" && canApprove !== true) return;
    const form = new FormData(event.currentTarget, button);
    const reason = String(form.get("reason") ?? "").trim();
    if (reason.length < 3) { setError("Enter a clear explanation for the applicant."); return; }
    const decision = button.value === "approved" ? "Approve ownership" : button.value === "needs_info" ? "Request more information" : "Reject ownership";
    if (!window.confirm(`${decision} for ${salon}? ${applicant} will see the following explanation.\n\n${reason}`)) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await reviewBusinessClaimAction(form);
        if (result.error) { setError(result.error); return; }
        setDirty(false);
        router.refresh();
      } catch { setError("The result is unconfirmed. Refresh before retrying."); }
    });
  }}>
 {waitingForReply && <p className="text-xs text-zinc-600">Information already requested. Continue in the applicant conversation.</p>}
 {canApprove===null?<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
   <p role="status" className="text-sm text-amber-900">Ownership could not be verified. Approval is disabled.</p>
   <button type="button" className="dashboard-button" disabled={pending || checking} onClick={() => recheck(() => router.refresh())}>
     {checking ? "Checking ownership…" : "Retry ownership check"}
   </button>
 </div>:!canApprove?<p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Existing management requires an owner invitation or the recovery workflow. A claim cannot replace the owner.</p>:null}
 <fieldset className="contents" disabled={pending || checking}>
 <input type="hidden" name="request_id" value={requestId}/><label className="text-sm">Explanation for the applicant<textarea name="reason" required minLength={3} maxLength={1000} rows={3} className="mt-1 block w-full rounded-lg border border-zinc-300 p-2"/></label>
 <p className="text-xs text-zinc-500">Explain the decision, or list exactly which documents or details are needed. This message is visible to the applicant.</p>
 <label className="text-sm">Internal note (optional)<textarea name="internal_note" maxLength={2000} rows={2} className="mt-1 block w-full rounded-lg border border-zinc-300 p-2"/></label>
 <div className="flex flex-wrap gap-2"><button name="decision" value="approved" disabled={pending || !canApprove} className="dashboard-button dashboard-button-primary disabled:opacity-50">Approve claim</button>{!waitingForReply && <button name="decision" value="needs_info" disabled={pending} className="dashboard-button">Request information</button>}<button name="decision" value="rejected" disabled={pending} className="dashboard-button dashboard-button-danger">Reject</button></div>
 </fieldset>
 {pending && <p role="status" className="text-sm">Saving decision…</p>}
 {error?<p role="alert" className="text-sm text-red-700">{error}</p>:null}</form>;
}
export function ClaimAttachment({requestId,path,name}:{requestId:string;path:string;name:string}) {
 const [error,setError]=useState<string|null>(null);const [pending,startTransition]=useTransition();
 return <span><button type="button" className="min-h-11 text-sm underline" disabled={pending} onClick={()=>{setError(null);const target=window.open('about:blank','_blank');if(target)target.opener=null;startTransition(async()=>{try{const url=await businessClaimAttachmentAction(requestId,path);if(target)target.location.href=url;else setError('Allow popups to open the attachment.');}catch{target?.close();setError('Document unavailable.');}});}}>{pending?'Opening…':name}</button>{error?<span role="alert" className="ml-2 text-xs text-red-700">{error}</span>:null}</span>;
}
