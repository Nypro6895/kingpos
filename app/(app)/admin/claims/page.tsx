
import { SalonName } from "@/components/salon-member-badge";
import { withExperiencePage } from "@/components/experience-page";
import { AdminPageHeader, EmptyState, Pagination, StatusBadge, formatAdminDateTime } from "../_components/admin-ui";
import { ReviewQueueFilters } from "../_components/review-queue-filters";
import { filterAdminReviewQueue } from "@/lib/admin-review-queue";
import { parseAdminSearchParams } from "@/lib/platform-admin/validation";
import Link from 'next/link';
import {AdminConversationButton} from "../_components/admin-conversation-button";
import {requirePlatformAdmin} from '@/lib/platform-admin/auth';
import {PLATFORM_ADMIN_PERMISSIONS} from '@/lib/platform-admin/permissions';
import {createAuthenticatedSupabaseServerClient} from '@/lib/supabase/server';
import type {BusinessClaimRequest} from '@/lib/business-claims';
import {ClaimReviewControls,ClaimAttachment} from './review-controls';
async function BusinessClaimsAdminPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const context=await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.locationsRead);
 const client=await createAuthenticatedSupabaseServerClient();
 const params=await searchParams; const read=(key:string)=>typeof params[key]==="string"?params[key] as string:undefined; const parsed=parseAdminSearchParams(params); const caseId=read("case"); const status=caseId ? "all" : read("status")??"waiting";
 if(!client)throw new Error("Admin data service is unavailable.");
 const {data,error}=await client!.rpc('get_business_claim_requests',{});
 if(error)throw new Error('Could not load ownership requests.');
 const allRequests=(data??[]) as BusinessClaimRequest[];
 const queue=filterAdminReviewQueue(caseId ? allRequests.filter(row=>row.id===caseId) : allRequests, {
   ...parsed, page:caseId ? 1 : parsed.page, q:caseId ? undefined : read("q"),
   status:status==="all"?undefined:status, sort:read("sort"),
 },row=>`${row.salon_name} ${row.address} ${row.applicant_name ?? ""}`); const requests=queue.items;
 const canReview=context.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.locationsUpdateStatus);
 const ids=canReview ? [...new Set(requests.filter(row=>["waiting","needs_info"].includes(row.status)).map(r=>r.salon_id))] : [];
 const states=new Map<string,boolean>();
 await Promise.all(ids.map(async id => {
   try {
     const {data:listing,error}=await client.rpc('get_public_salon_directory_listing',{target_salon_id:id});
     if(error || listing?.length!==1) return;
     const state=listing[0]?.claim_state;
     if(state==="claimed" || state==="unclaimed") states.set(id,state==="unclaimed");
   } catch {
     // Keep only this salon's approval locked when its ownership check fails.
   }
 }));
 return <><AdminPageHeader eyebrow="Review & support" title="Ownership claims">Confirm the right to manage a salon. Approval does not grant a verification badge.</AdminPageHeader>{caseId ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"><Link href="/admin/claims?status=all" className="dashboard-link">← All ownership claims</Link><span className="text-zinc-500">Request #{caseId.slice(0,8).toUpperCase()}</span></div> : <><nav className="admin-queue-summary" aria-label="Review status">{["waiting","needs_info","approved","rejected","all"].map(value => { const search = new URLSearchParams(); search.set("status",value); if(read("q")) search.set("q",read("q")!); if(read("sort")) search.set("sort",read("sort")!); return <Link key={value} href={`?${search.toString()}`} aria-current={status===value ? "page" : undefined}>{value==="all" ? "All requests" : value==="waiting" ? "Waiting for review" : value==="needs_info"?"More information needed":value.charAt(0).toUpperCase()+value.slice(1)}<strong>{value==="all" ? allRequests.length : allRequests.filter(request=>request.status===value).length}</strong></Link>; })}</nav><ReviewQueueFilters q={read("q")} status={status} sort={read("sort")}/></>}<div className="admin-review-list mt-4 grid gap-3">
 {requests.length===0?<EmptyState title={caseId ? "Ownership request unavailable" : "No ownership requests match these filters"}>{caseId ? "Open all ownership claims to find another request." : "Change the status or reset filters to see other requests."}</EmptyState>:requests.map(row=><article key={row.id} className="admin-review-card [overflow-wrap:anywhere] rounded-lg border border-zinc-200 bg-white p-4">
 <div className="flex flex-wrap justify-between gap-2"><Link className="font-semibold underline" href={`/admin/locations/${row.salon_id}`}><SalonName name={row.salon_name} salonId={row.salon_id}/></Link><StatusBadge value={row.status}/></div>
 <p className="mt-2 text-sm">{row.address}</p><p className="mt-1 text-xs text-zinc-500">Submitted {formatAdminDateTime(row.created_at)}</p><p className="text-sm">Applicant: {context.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersRead) ? <Link href={`/admin/users/${row.applicant_user_id}`} className="text-orange-700">{row.applicant_name || "Reylumi user"}</Link> : row.applicant_name || "Reylumi user"}{context.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)?` · ${row.applicant_email ?? ""}`:""}</p><p className="text-sm">{row.phone_verified_at?'Phone confirmed':'Phone not confirmed'} · {row.channel}</p>
 {row.support_reason?<p className="mt-2 whitespace-pre-wrap text-sm">{row.support_reason}</p>:null}
 <div className="mt-2 flex flex-wrap gap-3">{row.attachments.map(file=><ClaimAttachment key={file.path} requestId={row.id} path={file.path} name={file.name}/>)}</div>
 {row.support_report_id?<div className="mt-3"><AdminConversationButton reportId={row.support_report_id}>Open applicant conversation</AdminConversationButton></div>:null}
 {row.review_reason?<p className="mt-2 text-sm">Decision: {row.review_reason}</p>:null}
 <details className="mt-2 text-xs text-zinc-500"><summary className="flex min-h-11 items-center gap-2">Request history</summary>{row.events.map((event,index)=><p key={index}>{formatAdminDateTime(event.created_at)} · {event.event} · {event.reason}</p>)}</details>
 {['waiting','needs_info'].includes(row.status) && canReview?<details className="admin-review-actions"><summary className="flex min-h-11 items-center gap-2">Review ownership claim</summary><ClaimReviewControls key={row.status} requestId={row.id} salon={row.salon_name} applicant={row.applicant_name || "The applicant"} waitingForReply={row.status==="needs_info"} canApprove={states.get(row.salon_id)??null}/></details>:null}
 </article>)}
 </div>{!caseId && <Pagination basePath="/admin/claims" page={queue.page} pageSize={queue.page_size} total={queue.total} query={{q:read("q"),status,sort:read("sort")}}/>}</>;
}

export default withExperiencePage(BusinessClaimsAdminPage, { admin: true });
