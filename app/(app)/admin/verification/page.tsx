
import { SalonName } from "@/components/salon-member-badge";
import { withExperiencePage } from "@/components/experience-page";
import Link from "next/link";
import { AdminPageHeader, EmptyState, Pagination, StatusBadge, formatAdminDateTime } from "../_components/admin-ui";
import { ReviewQueueFilters } from "../_components/review-queue-filters";
import { filterAdminReviewQueue } from "@/lib/admin-review-queue";
import { parseAdminSearchParams } from "@/lib/platform-admin/validation";
import {requirePlatformAdmin} from '@/lib/platform-admin/auth';
import {PLATFORM_ADMIN_PERMISSIONS} from '@/lib/platform-admin/permissions';
import {createAuthenticatedSupabaseServerClient} from '@/lib/supabase/server';
import type {SalonVerificationRequest} from '@/lib/salon-identity';
import {VerificationReviewForm} from './review-form';
import {VerificationAttachmentButton} from './attachment-button';
async function VerificationPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const context=await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.locationsRead);
 const client=await createAuthenticatedSupabaseServerClient();
 const params=await searchParams; const read=(key:string)=>typeof params[key]==="string"?params[key] as string:undefined; const parsed=parseAdminSearchParams(params); const caseId=read("case"); const status=caseId ? "all" : read("status")??"waiting";
 if(!client)throw new Error("Admin data service is unavailable.");
 const {data,error}=await client!.rpc('get_salon_verification_requests',{});
 if(error) throw new Error('Could not load verification requests.');
 const allRequests=(data??[]) as SalonVerificationRequest[];
 const queue=filterAdminReviewQueue(caseId ? allRequests.filter(row=>row.id===caseId) : allRequests, {
   ...parsed, page:caseId ? 1 : parsed.page, q:caseId ? undefined : read("q"),
   status:status==="all"?undefined:status, sort:read("sort"),
 },row=>`${row.salon_name} ${row.address}`, row=>row.submitted_at || row.created_at); const requests=queue.items;
 const latest=new Map<string,string>();for(const row of allRequests)if(!latest.has(row.salon_id))latest.set(row.salon_id,row.id);
 const canReview=context.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.locationsUpdateStatus);
 return <><AdminPageHeader eyebrow="Review & support" title="Business verification">Review business identity and verification badges. Ownership claims are a separate process.</AdminPageHeader>{caseId ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm"><Link href="/admin/verification?status=all" className="dashboard-link">← All verification applications</Link><span className="text-zinc-500">Request #{caseId.slice(0,8).toUpperCase()}</span></div> : <><nav className="admin-queue-summary" aria-label="Review status">{["waiting","approved","rejected","blocked","all"].map(value => { const search = new URLSearchParams(); search.set("status",value); if(read("q")) search.set("q",read("q")!); if(read("sort")) search.set("sort",read("sort")!); return <Link key={value} href={`?${search.toString()}`} aria-current={status===value ? "page" : undefined}>{value==="all" ? "All requests" : value==="waiting" ? "Waiting for review" : value.charAt(0).toUpperCase()+value.slice(1)}<strong>{value==="all" ? allRequests.length : allRequests.filter(request=>request.status===value).length}</strong></Link>; })}</nav><ReviewQueueFilters q={read("q")} status={status} sort={read("sort")} verification/></>}<div className="admin-review-list mt-4 grid gap-3">{requests.length===0?<EmptyState title={caseId ? "Verification application unavailable" : "No applications match these filters"}>{caseId ? "Open all verification applications to find another request." : "Change the status or reset filters to see other applications."}</EmptyState>:requests.map(row=><article key={row.id} className="admin-review-card [overflow-wrap:anywhere] rounded-lg border border-zinc-200 bg-white p-4"><div className="flex flex-wrap justify-between gap-2"><Link href={`/admin/locations/${row.salon_id}`} className="font-semibold text-orange-700"><SalonName name={row.salon_name} salonId={row.salon_id}/></Link><span className="text-xs capitalize"><StatusBadge value={row.status}/> · Application {row.attempt}{row.attempt>1?` · Reapplied ${row.attempt-1} time(s)`:''}</span></div><p className="mt-2 text-sm">{row.address}</p>{context.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)?<p className="text-sm">{row.phone}</p>:null}<div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-zinc-500">
 <span>{row.submitted_at ? "Submitted" : "Created"} {formatAdminDateTime(row.submitted_at || row.created_at)}</span>
 <details className="min-w-0"><summary className="flex min-h-11 cursor-pointer items-center gap-2">Business #{row.salon_id.slice(0,8).toUpperCase()}</summary>
 <code className="select-all [overflow-wrap:anywhere]">{row.salon_id}</code></details>
 </div>{row.review_reason?<p className="mt-2 text-sm">Decision reason: {row.review_reason}</p>:null}{row.decisions?.length?<details className="mt-2 text-xs text-zinc-500"><summary className="flex min-h-11 cursor-pointer items-center gap-2">Decision history</summary>{row.decisions.map((d,i)=><p key={i}>{d.decision} · {formatAdminDateTime(d.created_at)} · {d.reason}</p>)}</details>:null}<div className="mt-2 flex flex-wrap gap-3">{row.attachments.map(file=><VerificationAttachmentButton key={file.path} requestId={row.id} path={file.path} name={file.name}/>)}</div>{canReview && latest.get(row.salon_id)===row.id && ['waiting','rejected','blocked'].includes(row.status)?<details className="admin-review-actions"><summary className="flex min-h-11 items-center gap-2">Review application</summary><VerificationReviewForm key={row.status} requestId={row.id} salon={row.salon_name} status={row.status}/></details>:null}</article>)}</div>{!caseId && <Pagination basePath="/admin/verification" page={queue.page} pageSize={queue.page_size} total={queue.total} query={{q:read("q"),status,sort:read("sort")}}/>}</>;
}

export default withExperiencePage(VerificationPage, { admin: true });
