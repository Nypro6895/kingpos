import Link from "next/link";
import { followupSchedule } from "@/lib/admin-followup-model";
import { getDashboardFollowups, getDeliveryHealth } from "@/lib/platform-admin/attention";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import { loadOptionalAdminSection, SectionError } from "../_components/optional-section";
import { DashboardQuickActions } from "./dashboard-secondary";

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago",
});

export async function DashboardOperations({ userId, loadedAt, permissions }: { userId: string; loadedAt: string; permissions: string[] }) {
  const canFollow = permissions.includes(P.usersRead) || permissions.includes(P.locationsRead);
  const canSeeDelivery = permissions.includes(P.inboxRead) || permissions.includes(P.notificationsRead);
  const [followups, health] = await Promise.all([
    canFollow ? loadOptionalAdminSection(getDashboardFollowups) : null,
    canSeeDelivery ? loadOptionalAdminSection(getDeliveryHealth) : null,
  ]);
  const now = Date.parse(loadedAt);
  // The dashboard RPC pads its three-row preview with undated marks. Those belong in All follow-ups.
  const due = followups?.data?.items.filter(item => item.due_at) ?? [];
  return <>
    {followups && <section className="dashboard-followups" aria-labelledby="dashboard-followup-title">
      <div className="dashboard-section-heading">
        <h2 id="dashboard-followup-title">Follow-ups due</h2>
        <Link className="dashboard-link" href="/admin/attention?view=due">View all due →</Link>
      </div>
      {followups.error ? <SectionError message={followups.error} /> : <>
        <p className="dashboard-list-description">
          <Link className="dashboard-link" href="/admin/attention?view=overdue">{followups.data?.overdue ?? 0} overdue</Link>
          {" · "}<Link className="dashboard-link" href="/admin/attention?view=today">{Math.max(0, (followups.data?.due_today ?? 0) - (followups.data?.overdue ?? 0))} still due today</Link>
          {" · "}<Link className="dashboard-link" href="/admin/attention">{followups.data?.total ?? 0} total follow-ups</Link>
        </p>
        {due.length ? <div className="dashboard-table-scroll"><table className="dashboard-audit-table">
          <thead><tr><th>Record / reason</th><th>Assigned to</th><th>Due</th><th>Action</th></tr></thead>
          <tbody>{due.map(item => {
            const href = `/admin/${item.target_type === "user" ? "users" : "locations"}/${item.target_id}`;
            const overdue = followupSchedule(item.due_at, now) === "overdue";
            return <tr key={`${item.target_type}:${item.target_id}`}>
              <td><Link className="dashboard-link" href={href}>{item.name}</Link><small className="dashboard-followup-reason">{item.reason}</small></td>
              <td>{item.assigned_user_id === userId ? "You" : item.assignee || "Unassigned"}</td>
              <td>{item.due_at && <time dateTime={item.due_at} className={overdue ? "dashboard-overdue" : ""}>{overdue && <span className="sr-only">Overdue </span>}{shortDate.format(new Date(item.due_at))} CT</time>}</td>
              <td><Link className="dashboard-button" href={`${href}?followup=1`}>Review</Link></td>
            </tr>;
          })}</tbody>
        </table></div> : <p className="dashboard-muted">No follow-ups due today or earlier.</p>}
      </>}
    </section>}
    <div className="dashboard-bottom-strip">
      {health && <section className="dashboard-service-status" aria-label="Delivery status">
        <strong>Service status</strong>
        {health.error ? <SectionError message={health.error} /> : <>
          {health.data?.email_failed !== undefined && <Link className={`dashboard-link ${health.data.email_failed || health.data.email_uncertain ? "dashboard-overdue" : ""}`} href="/admin/inbox">Email, all time · {health.data.email_failed} failed · {health.data.email_uncertain ?? 0} uncertain →</Link>}
          {health.data?.notifications_delivered_today !== undefined && <Link className="dashboard-link" href="/admin/notifications">Notifications today · {health.data.notifications_delivered_today} delivered · {health.data.notifications_suppressed_today ?? 0} suppressed →</Link>}
          <span className="dashboard-muted">Recipient preferences are respected.</span>
        </>}
      </section>}
      <DashboardQuickActions permissions={permissions} />
    </div>
  </>;
}
