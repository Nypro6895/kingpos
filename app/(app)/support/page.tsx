import { withExperiencePage } from "@/components/experience-page";
import { WorkspaceText } from "@/components/workspace-language";
import {cookies} from "next/headers";
import {getGuestSupport} from "@/lib/guest-support";
import {supportStatus} from "@/lib/support-case-labels";
import Link from "next/link";
import {supportRpc,type SupportCaseItem} from "@/lib/support-cases";
import {SupportRequestForm,SupportRequestDate} from "@/app/support/support-ui";
import {PublicSupportLanding} from "@/components/public-support-landing";
import type {VisitIdentityReport} from "@/lib/visit-identity-report";
async function SupportPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const params=await searchParams;const raw=typeof params.from==="string"?params.from:"";
 const source=raw.startsWith("/")&&!raw.startsWith("//")?raw.split("?")[0].slice(0,500):"";
 const cases=await supportRpc<SupportCaseItem[]>("list_my_support_cases");
  if(cases===null){
   // Signed-in support never renders the cookie-owned guest list. Do not read
   // (or sign evidence for) those unrelated threads on every authenticated visit.
   const guestRequests=await Promise.all((await cookies()).getAll().filter(c=>c.name.startsWith("support-case-")).slice(0,10).map(async cookie=>{const id=cookie.name.slice("support-case-".length);try{return {threadId:id,case:await getGuestSupport(id)};}catch{return null;}}));
   return <PublicSupportLanding>{guestRequests.filter(Boolean).map(r=>r?<Link key={r.threadId} href={`/support/guest/${r.threadId}`} className="block border-b border-zinc-200 py-4 text-sm">{r.case.summary} · <WorkspaceText text={supportStatus[r.case.status]} /></Link>:null)}</PublicSupportLanding>;
  }
 const reportId=typeof params.visitReport==="string"?params.visitReport:"";
 let visitReport:{id:string;salonName:string;status:VisitIdentityReport["status"];recordKind:string}|undefined;
 let reportError="";
 if(reportId){
  try{
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reportId))throw Error("unavailable");
   const linked=await supportRpc<Record<string,string>>("get_visit_identity_report_support_context",{p_report:reportId});
   if(!linked)throw Error("unavailable");
   visitReport={id:linked.visit_identity_report_id,salonName:linked.salon_name,status:linked.visit_identity_status as VisitIdentityReport["status"],recordKind:linked.visit_identity_record_kind};
  }catch{reportError="The linked visit report is unavailable. You can still contact support.";}
 }
 return <main className="mx-auto max-w-5xl px-4 py-6 sm:px-8"><header className="mb-6"><h1 className="text-xl font-semibold"><WorkspaceText text="Support" /></h1><p className="mt-1 text-sm text-zinc-500"><WorkspaceText text="Report an issue and continue conversations with our team." /></p></header><div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"><section><h2 className="mb-4 font-semibold"><WorkspaceText text="Send a request" /></h2>{reportError?<p className="mb-3 text-sm" role="alert">{reportError}</p>:null}<SupportRequestForm source={source} visitReport={visitReport} category={visitReport?"account":source.includes("payroll")||source.includes("reports")?"data_calculation":source.includes("booking")?"booking":source.includes("ticket")||source.includes("pos")?"ticket":"app_issue"}/></section><section><h2 className="mb-4 font-semibold"><WorkspaceText text="My requests" /></h2><div className="divide-y divide-zinc-200">{cases.length?[...cases].sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at)).map(c=><Link key={c.id} href={`/support/${c.id}`} className="block py-4 hover:bg-zinc-50"><span className="block break-words text-sm font-semibold">{c.summary}</span><span className="text-xs text-zinc-500">{c.reference} · <WorkspaceText text={supportStatus[c.status]||c.status} /></span><SupportRequestDate value={c.updated_at} /></Link>):<p className="text-sm text-zinc-500"><WorkspaceText text="Your requests and replies will appear here." /></p>}</div></section></div></main>;
}

export default withExperiencePage(SupportPage);
