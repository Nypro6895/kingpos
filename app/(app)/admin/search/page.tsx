import { withExperiencePage } from "@/components/experience-page";
import Link from "next/link";
import { matchingAdminTools } from "@/lib/admin-tool-search";
import { adminSearchTools, AdminPageHeader, AdminSection, EmptyState, SearchForm } from "../_components/admin-ui";
import { loadOptionalAdminSection, SectionError } from "../_components/optional-section";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { searchPlatformAdminUsers } from "@/lib/platform-admin/users";
import { getBusinessWorkspace } from "@/lib/platform-admin/business-workspace";
import { searchPlatformAdminReports } from "@/lib/platform-admin/reports";
import { listSupportInbox } from "@/lib/platform-admin/inbox";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/lib/platform-admin/permissions";

async function AdminSearchPage({ searchParams }: { searchParams:Promise<Record<string,string|string[]|undefined>> }) {
  const context=await requirePlatformAdmin();
  const params=await searchParams;
  const q=typeof params.q==="string" ? params.q.trim() : "";
  const can=(permission:(typeof P)[keyof typeof P])=>context.permissions.includes(permission);
  const [users,locations,cases,inbox]=q.length>=2 && q.length<=100 ? await Promise.all([
    can(P.usersRead) ? loadOptionalAdminSection(()=>searchPlatformAdminUsers({q,pageSize:"10"})) : null,
    can(P.locationsRead) ? loadOptionalAdminSection(()=>getBusinessWorkspace({q, status:""})) : null,
    can(P.reportsRead) ? loadOptionalAdminSection(()=>searchPlatformAdminReports({q,pageSize:"10"})) : null,
    can(P.inboxRead) ? loadOptionalAdminSection(()=>listSupportInbox({q,pageSize:"10"})) : null,
  ]) : [null,null,null,null];
  const tools = matchingAdminTools(adminSearchTools(context), q);
  const sections=[{title:"Users",kind:"users",result:users,items:users?.data?.items.map(item=>({id:item.id,label:item.display_name || "Unnamed user",detail:`${item.status.replaceAll("_"," ")} · ${item.id.slice(0,8)}`}))},
    {title:"Businesses",kind:"locations",result:locations,items:locations?.data?.items.slice(0,10).map(item=>({id:item.id,label:item.name,detail:`${item.status.replaceAll("_"," ")} · ${item.id.slice(0,8)}`}))},
    {title:"Support cases",kind:"reports",result:cases,items:cases?.data?.items.map(item=>({id:item.id,label:`${item.report_number} · ${item.summary}`,detail:item.status.replaceAll("_"," ")}))},
    {title:"Support inbox",kind:"inbox",result:inbox,items:inbox?.data?.items.map(item=>({id:item.id,label:item.customer_name,detail:item.preview}))}];
  return <><AdminPageHeader eyebrow="Platform" title="Search">Find admin tools, users, businesses and support requests within your access.</AdminPageHeader><SearchForm defaultQuery={q} placeholder="Search by name, reference or keyword"/>{q.length<2 ? <div className="mt-6"><EmptyState title="Enter at least two characters"/></div> : q.length>100 ? <div className="mt-6"><EmptyState title="Use 100 characters or fewer"/></div> : <>
    {tools.length > 0 && <AdminSection title="Go to">
      <div className="flex flex-wrap gap-2">{tools.map(tool => <Link prefetch={false} key={tool.id} href={tool.href} className="dashboard-button">{tool.label}</Link>)}</div>
    </AdminSection>}
    {!tools.length && !sections.some(section => section.result) && <EmptyState title="No matching tools available to your role" />}
    {sections.filter(section=>section.result).map(section=><AdminSection key={section.kind} title={section.title} action={<Link href={`/admin/${section.kind}?q=${encodeURIComponent(q)}${section.kind==="users"||section.kind==="locations"?"&status=":""}`} className="admin-touch-link dashboard-link">View all →</Link>}>{section.result?.error ? <SectionError message={section.result.error}/> : section.items?.length ? <div className="divide-y border-t border-zinc-200 bg-white">{section.items.map(item=><Link key={item.id} href={`/admin/${section.kind}/${item.id}`} className="admin-search-record flex flex-col gap-1 py-3 [overflow-wrap:anywhere] hover:bg-zinc-50 sm:flex-row sm:items-center sm:justify-between sm:gap-3"><span className="text-sm font-semibold">{item.label}</span><span className="text-xs text-zinc-500">{item.detail} →</span></Link>)}</div> : <EmptyState title="No matching records"/>}</AdminSection>)}
  </>}</>;
}

export default withExperiencePage(AdminSearchPage, { admin: true });
