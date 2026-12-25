import { withExperiencePage } from "@/components/experience-page";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { listAdminAttention, type AttentionRecord } from "@/lib/platform-admin/attention";
import { collectAdminPages } from "@/lib/platform-admin/dashboard-workspace";
import { filterAdminFollowups, followupSchedule, type FollowupView } from "@/lib/admin-followup-model";
import { AdminPageHeader, EmptyState, Pagination } from "../_components/admin-ui";
import { AccountRowActions } from "../dashboard/account-row-actions";
import { loadOptionalAdminSection, SectionError } from "../_components/optional-section";

type Kind = AttentionRecord["target_type"];
const labels = { user: "Users", location: "Businesses", all: "All records" };
const views = { all: "All dates", today: "Today remaining", due: "Due today or earlier", overdue: "Overdue", undated: "No date" } as const;
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Chicago" });

async function loadFollowups(kind: Kind) {
  // The existing RPC returns 25 rows per kind in creation order. Combine before filtering by due date.
  return collectAdminPages(async page => ({ ...(await listAdminAttention(page, kind)), page, page_size: 25 }));
}

async function AttentionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const actor = await requirePlatformAdmin();
  const kind = params.kind === "location" || params.kind === "user" ? params.kind : "all";
  const view: FollowupView = params.view === "today" || params.view === "due" || params.view === "overdue" || params.view === "undated" ? params.view : "all";
  const assignee = params.assignee === "mine" || params.assignee === "unassigned" ? params.assignee : "all";
  const pageSize = [10, 25, 50, 100].includes(Number(params.pageSize)) ? Number(params.pageSize) : 25;
  const allowed = (["user", "location"] as const).filter(value => actor.permissions.includes(value === "user" ? P.usersRead : P.locationsRead));
  const requested = allowed.filter(value => kind === "all" || kind === value);
  if (!requested.length) notFound();

  const results = await Promise.all(requested.map(async value => ({
    kind: value, ...await loadOptionalAdminSection(() => loadFollowups(value)),
  })));
  const now = new Date().getTime();
  const records = filterAdminFollowups(results.flatMap(result => result.data ?? []), view, now,
    { assignee, userId: actor.userId });
  const page = Math.max(1, Math.min(Number.parseInt(String(params.page), 10) || 1, Math.ceil(records.length / pageSize)));
  const href = (nextKind: Kind | "all", nextView: FollowupView, owner: "all" | "mine" | "unassigned" = assignee) =>
    `/admin/attention?kind=${nextKind}&view=${nextView}&pageSize=${pageSize}&assignee=${owner}`;
  return <div className="admin-dashboard">
    <AdminPageHeader eyebrow="Support" title="Attention list">Follow-ups in order of due date. Times are Central.</AdminPageHeader>
    <nav className="admin-queue-summary" aria-label="Follow-up assignee">
      {([["all", "Everyone"], ["mine", "Assigned to me"], ["unassigned", "Unassigned"]] as const).map(([value, label]) =>
        <Link key={value} href={href(kind, view, value)} aria-current={assignee === value ? "page" : undefined}>{label}</Link>)}
    </nav>
    <details className="admin-followup-filters" key={kind + view}>
      <summary className="cursor-pointer py-3 text-sm font-medium text-[var(--admin-link)]">
        Filters · {labels[kind]} · {views[view]}
      </summary>
      {allowed.length > 1 && <nav className="admin-tabs" aria-label="Attention records">
        {(["all", ...allowed] as const).map(value => <Link key={value} href={href(value, view)} aria-current={kind === value ? "page" : undefined}>{labels[value]}</Link>)}
      </nav>}
      <nav className="admin-queue-summary" aria-label="Follow-up dates">
        {(Object.keys(views) as FollowupView[]).map(value => <Link key={value} href={href(kind, value)} aria-current={view === value ? "page" : undefined}>{views[value]}</Link>)}
      </nav>
    </details>
    {results.map(result => result.error && <SectionError key={result.kind} message={`${labels[result.kind]} could not load. Retry to see all matching follow-ups.`} />)}
    {records.length ? <>
      <ul className="admin-review-list mt-4 grid">
        {records.slice((page - 1) * pageSize, page * pageSize).map(record => {
          const user = record.target_type === "user";
          const overdue = followupSchedule(record.due_at, now) === "overdue";
          const canEdit = actor.permissions.includes(user ? P.usersUpdate : P.locationsUpdateStatus) && actor.permissions.includes(P.dashboardRead);
          return <li key={`${record.target_type}:${record.target_id}`} className="admin-review-card flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white p-4">
            <div className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
              <Link className="admin-touch-link dashboard-link" href={`/admin/${user ? "users" : "locations"}/${record.target_id}`}><strong>{record.name}</strong></Link>
              <small> · {user ? "User" : "Business"} · {record.status?.replaceAll("_", " ") || "Status unavailable"}{record.contact && ` · ${record.contact}`}</small>
              <p className="dashboard-attention-reason">{record.reason}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {record.due_at ? <time className={overdue ? "dashboard-overdue" : ""} dateTime={record.due_at}>{overdue ? "Overdue" : "Due"} · {date.format(new Date(record.due_at))} CT</time> : <span>No date set</span>}
                <span>{record.assigned_user_id === actor.userId ? "Assigned to you" : record.assigned_user_id ? "Assigned to another admin" : "Unassigned"}</span>
              </div>
              <small>Marked by {record.marked_by || "Admin"} · {date.format(new Date(record.created_at))} CT</small>
            </div>
            <div className="dashboard-button-row">
              {canEdit && <Link className="dashboard-button" href={`/admin?record=${record.target_type}:${record.target_id}&panel=followup`}>Edit follow-up</Link>}
              <AccountRowActions id={record.target_id} name={record.name} kind={record.target_type} status={record.status} marked permissions={actor.permissions} />
            </div>
          </li>;
        })}
      </ul>
      <Pagination basePath="/admin/attention" page={page} pageSize={pageSize} total={records.length} query={{ kind, view, assignee }} />
    </> : !results.some(result => result.error) && <EmptyState title="No matching follow-ups">
      {assignee !== "all" ? <Link className="dashboard-link" href={href(kind, view, "all")}>Show everyone →</Link> : view === "all" ? "Mark a user or business for follow-up from its profile." : <Link className="dashboard-link" href={href(kind, "all")}>Show all dates →</Link>}
    </EmptyState>}
  </div>;
}

export default withExperiencePage(AttentionPage, { admin: true });
