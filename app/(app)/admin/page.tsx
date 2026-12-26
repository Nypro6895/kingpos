import { withExperiencePage } from "@/components/experience-page";
import { advertisingClient } from "@/lib/explore-advertising";
import { DashboardIcon } from "./dashboard/dashboard-icons";
import Link from "next/link";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { getPlatformAdminDashboard } from "@/lib/platform-admin/dashboard";
import { loadAdminDashboardWorkspace } from "@/lib/platform-admin/dashboard-workspace";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { filterDashboardQueue, parseDashboardFilters } from "@/lib/admin-dashboard-model";
import { loadOptionalAdminSection, SectionError } from "./_components/optional-section";
import { DashboardWorkspace, DashboardRefresh, NewestUsersJump } from "./dashboard/dashboard-workspace";
import { DashboardAudit } from "./dashboard/dashboard-secondary";
import { DashboardNewAccounts } from "./dashboard/dashboard-new-accounts";
import { DashboardSurface } from "./dashboard/dashboard-surface";
import { DashboardOperations } from "./dashboard/dashboard-operations";

// This request must finish the live Admin session and permission checks
// before rendering dashboard data, including after switching accounts.
export const instant = false;

async function AdminPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const actor = await requirePlatformAdmin(P.dashboardRead);
  const params = await searchParams;
  const filters = parseDashboardFilters(params);
  const selected = typeof params.record === "string" ? /^(user|location|business):([0-9a-f-]{36})$/i.exec(params.record) : null;
  const initialSelection = selected ? { kind: selected[1].toLowerCase() as "user" | "location" | "business", id: selected[2], tab: params.panel === "followup" ? "followup" : "overview" } : null;
  const can = (permission: typeof P[keyof typeof P]) => actor.permissions.includes(permission);
  const [overview, sources, adReviews] = await Promise.all([
    can(P.usersRead) || can(P.locationsRead) ? loadOptionalAdminSection(getPlatformAdminDashboard) : null,
    loadAdminDashboardWorkspace(),
    can(P.advertisingReview)?loadOptionalAdminSection(async()=>{const {count,error}=await advertisingClient().from("owner_campaigns").select("id",{count:"exact",head:true}).eq("status","pending_review");if(error)throw error;return count??0;}):null,
  ]);
  const loadedAt = new Date().toISOString();
  const queue = filterDashboardQueue(sources, filters, actor.userId, Date.parse(loadedAt));
  const data = overview?.data;
  const metric = (label: string, value: number | undefined, href: string, allowed: boolean) => {
    if (!allowed) return null;
    return <Link className="admin-summary-link" href={href}>
      <DashboardIcon name={label === "Users" ? "users" : label === "Businesses" ? "business" : "reports"} />
      <span>{label}</span><strong>{value?.toLocaleString("en-US") ?? "—"}</strong>
    </Link>;
  };
  return <DashboardSurface loadedAt={loadedAt} initialSelection={initialSelection}><div className="admin-dashboard admin-home">
    <header className="dashboard-page-heading"><h1>Dashboard</h1><div className="admin-home-actions">
        {can(P.usersRead) && <NewestUsersJump />}
        <DashboardRefresh loadedAt={loadedAt} />
        {can(P.reportsCreate) && can(P.reportsRead) && <Link className="dashboard-button dashboard-button-primary" href="/admin/reports?compose=1#create-case"><DashboardIcon name="plus"/>Create case</Link>}
      </div></header>
    {adReviews?.error?<SectionError message="Campaign reviews could not load. Open Advertising to retry."/>:adReviews?.data?<p role="status"><Link className="dashboard-link" href="/admin/plugins/campaigns">{adReviews.data} owner ads awaiting review →</Link></p>:null}
    <DashboardWorkspace queue={queue} sources={sources.map(({ kind, error }) => ({ kind, error }))} filters={filters} loadedAt={loadedAt} userId={actor.userId} permissions={actor.permissions} />
    <DashboardOperations userId={actor.userId} loadedAt={loadedAt} permissions={actor.permissions}/>
    {overview?.error && <SectionError message={overview.error} />}
    {(can(P.usersRead) || can(P.locationsRead) || can(P.reportsRead)) && <section className="admin-summary" aria-label="Platform overview">
      {metric("Users", data?.users.total, "/admin/users?status=", can(P.usersRead))}
      {metric("Businesses", data?.locations.total, "/admin/locations?status=", can(P.locationsRead))}
      {metric("Open support cases", queue.byKind?.cases, "/admin?kind=cases#dashboard-queue-title", can(P.reportsRead))}
    </section>}
    {(can(P.usersRead) || can(P.locationsRead)) && <DashboardNewAccounts permissions={actor.permissions} />}
    {can(P.auditRead) && <DashboardAudit loadedAt={loadedAt} permissions={actor.permissions} />}
    <p className="dashboard-footer">Admin actions are recorded in their audit or workflow history.</p>
  </div></DashboardSurface>;
}

export default withExperiencePage(AdminPage, { admin: true });
