import { withExperiencePage } from "@/components/experience-page";
import { RecoveryBackOfficePanel } from "@/app/settings/recovery-back-office/recovery-back-office-panel";
import {
  AdminPageHeader, EmptyState, Pagination, StatusBadge, formatAdminDateTime,
  AdminSection,
  SecondaryLink,
} from "@/app/(app)/admin/_components/admin-ui";
import { loginHrefForReturnPath } from "@/lib/auth-routing";
import Link from "next/link";
import { SectionError } from "../_components/optional-section";
import { loadAdminRecoveryQueue, loadRecoveryBackOfficeOverview, currentUserCanManageRecoveryBackOffice, type RecoveryQueueView } from "@/lib/account-security-backoffice";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";
import { notFound, redirect } from "next/navigation";
import { callPlatformAdminRpc } from "@/lib/platform-admin/rpc";

async function AdminRecoveryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin=await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.recoveryRead, {
    loginNextPath: "/admin/recovery",
  });

  const params = await searchParams;
  const requestId = typeof params.case === "string" ? params.case : undefined;
  if (requestId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) notFound();
  const view: RecoveryQueueView = params.view === "risk" || params.view === "urgent" || params.view === "all" ? params.view : "pending";
  const pageSize = [10, 25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25;
  const page = typeof params.page === "string" && /^[1-9]\d{0,6}$/.test(params.page) ? Number(params.page) : 1;
  const href = (nextView: RecoveryQueueView, nextPage = 1) =>
    `/admin/recovery?view=${nextView}&pageSize=${pageSize}&page=${nextPage}`;
  const overview = requestId ? await loadRecoveryBackOfficeOverview(requestId) : await loadAdminRecoveryQueue(view, page, pageSize);
  if (overview && "outOfRange" in overview && overview.outOfRange) redirect(href(view));
  const canManage = requestId && overview?.authorized ? await currentUserCanManageRecoveryBackOffice() : false;
  const orphanReviews=!requestId && admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.recoveryManage)&&admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)
    ? await callPlatformAdminRpc<Array<{id:string;since:string}>>("admin_phone_orphan_reviews").catch(()=>null) : [];

  if (!overview) {
    redirect(loginHrefForReturnPath("/admin/recovery"));
  }

  if (!overview.authorized) {
    return (
      <div className="settings-style settings-style-page"><>
        <AdminPageHeader eyebrow="Recovery" title="Recovery Back Office">
          Account recovery queue and emergency account security review.
        </AdminPageHeader>
        <AdminSection title="Access Restricted">
          <div className="rounded-lg border border-zinc-200 bg-white p-4 text-sm leading-6 text-zinc-600">
            {overview.reason}
          </div>
        </AdminSection>
      </></div>
    );
  }

  return (
    <div className="settings-style settings-style-page"><>
      <AdminPageHeader
        actions={
          requestId ? <SecondaryLink href={href(view, page)}>← Back to requests</SecondaryLink> : undefined
        }
        eyebrow="Recovery"
        title={requestId ? "Recovery request" : "Account recovery"}
      >
        {requestId ? "Review the account and its activity before making a decision." : "Pending includes open, reviewing and needs info. Urgent and high-risk filters apply to pending requests."}
      </AdminPageHeader>
      <div className="admin-recovery mt-4 [overflow-wrap:anywhere]">
        {"queue" in overview ? <>
          <nav className="admin-queue-summary" aria-label="Recovery requests">
            {([["pending", "Pending"], ["urgent", "Urgent"], ["risk", "High risk"], ["all", "All requests"]] as const).map(([value, label]) =>
              <Link href={href(value)} aria-current={view === value ? "page" : undefined} key={value}>{label}</Link>)}
          </nav>
          {!overview.queue ? <SectionError message="Recovery requests could not load." /> : <>
            {overview.queue.warning && <SectionError message="Some names could not load. Check the request ID before you continue." />}
            {overview.queue.rows.length ? <ul className="divide-y divide-zinc-200">
              {overview.queue.rows.map(row => <li key={row.id}>
                <Link prefetch={false} className="flex flex-wrap items-center gap-3 py-3 text-sm hover:bg-zinc-50" href={href(view, page) + "&case=" + row.id}>
                  <div className="min-w-0 flex-1 basis-52">
                    <strong className="line-clamp-2">{row.name || "Account " + row.user_id.slice(0, 8)}</strong>
                    <p className="text-xs text-zinc-600">#{row.id.slice(0, 8)} · {row.request_type.replaceAll("_", " ")} · {formatAdminDateTime(row.created_at)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={row.status.replaceAll("_", " ")} />
                    <span className={row.priority === "urgent" ? "font-semibold text-red-700" : undefined}>Priority · {row.priority || "normal"}</span>
                    <span>Risk · {row.risk_level || "unknown"}</span>
                  </div>
                  <span className="dashboard-link ml-auto">View →</span>
                </Link>
              </li>)}
            </ul> : <EmptyState title="No matching requests">{view !== "all" && <Link className="dashboard-link" href={href("all")}>View all requests →</Link>}</EmptyState>}
            {overview.queue.count > 0 && <Pagination key={pageSize} basePath="/admin/recovery" page={page} pageSize={pageSize} total={overview.queue.count} query={{ view }} />}
          </>}
        </> : overview.cases.length ? <RecoveryBackOfficePanel key={requestId} overview={overview}
          adminAccess={{ canManage, canViewUser: admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersRead) }} />
          : overview.loadWarning ? <SectionError message={overview.loadWarning}/> : <EmptyState title="Recovery request not found" />}
      </div>
      {!requestId && admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.recoveryManage)&&admin.permissions.includes(PLATFORM_ADMIN_PERMISSIONS.usersReadSensitive)&&<AdminSection title="Phone protections requiring manual identification">
        <p className="text-sm leading-6">An erased or unidentified owner cannot be replaced by a new holder of the number. These protections remain active. Identify the original owner through the existing support case workflow before any separately reviewed action. This queue exposes no phone number or former account identity.</p>
        {orphanReviews===null?<p role="status" className="mt-3 text-sm">Manual phone review queue is unavailable. Retry after the admin data service is updated.</p>:orphanReviews.length?<ul className="mt-3 grid gap-2 text-sm">{orphanReviews.map(review=><li key={review.id} className="break-words rounded-lg border border-zinc-200 p-3">Review {review.id} · Flagged {new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeZone:"America/Chicago"}).format(new Date(review.since))}</li>)}</ul>:<p className="mt-3 text-sm text-zinc-600">No unidentified phone protections are awaiting review.</p>}
      </AdminSection>}
    </></div>
  );
}

export default withExperiencePage(AdminRecoveryPage, { admin: true });
