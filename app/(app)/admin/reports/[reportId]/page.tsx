import { withExperiencePage } from "@/components/experience-page";
import Link from 'next/link';
import {supportQueueHref} from '../queue-navigation';
import {requirePlatformAdmin} from '@/lib/platform-admin/auth';
import {PLATFORM_ADMIN_PERMISSIONS as P} from '@/types/platform-admin';
import {loadAdminReportContext} from '@/lib/platform-admin/report-context';
import {callPlatformAdminRpc} from '@/lib/platform-admin/rpc';
import { ListingReview } from "../../listing-review/slot";
import {ReportCaseView} from '../report-case-view';

async function AdminReportDetailPage({params,searchParams}:{params:Promise<{reportId:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const actor=await requirePlatformAdmin(P.reportsRead),{reportId}=await params;
 const data=await loadAdminReportContext(reportId);
 const assignees=actor.permissions.includes(P.reportsAssign)?await callPlatformAdminRpc<Array<{id:string;name:string;role:string}>>('get_platform_admin_case_assignees'):[];
 return <><div className="mb-4"><Link className="dashboard-link" href={supportQueueHref("reports",await searchParams)}>← Back to support cases</Link></div><ReportCaseView data={data} permissions={actor.permissions} membershipId={actor.membershipId} roleSlug={actor.roleSlug} assignees={assignees}
   listingReview={<ListingReview source="report" sourceId={reportId} permissions={actor.permissions} fallbackSalonId={data.detail.report.subject_location_id} />}/></>;
}

export default withExperiencePage(AdminReportDetailPage, { admin: true });
