"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { NavigationForm, NavigationSubmitButton } from "@/components/navigation-form";
import { Fragment, useEffect, useState } from "react";
import { adminAuditTargetHref, readableAdminAction } from "@/lib/admin-dashboard-model";
import { PLATFORM_ADMIN_PERMISSIONS as P, type PlatformAdminAuditLogItem, type PlatformAdminPermission } from "@/types/platform-admin";
import { NotificationComposer } from "../_components/notification-composer";
import { EntityPicker } from "../_components/entity-picker";
import { routes } from "@/lib/routes";

type RecentActivity = Pick<PlatformAdminAuditLogItem,
  "id" | "created_at" | "actor" | "action" | "reason" | "target_type" | "target_id" | "before_data" | "after_data">;

export function DashboardAudit({ loadedAt, permissions }: { loadedAt: string; permissions: PlatformAdminPermission[] }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return <details className="dashboard-recent-audit" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="dashboard-link">Recent admin activity</summary>
    {open && <section aria-label="Recent admin activity">
      <Link className="dashboard-link" href="/admin/audit">View audit log →</Link>
      <ActivityPreview key={loadedAt + ":" + attempt} permissions={permissions} retry={() => setAttempt(value => value + 1)} />
    </section>}
  </details>;
}

function ActivityPreview({ permissions, retry }: { permissions: PlatformAdminPermission[]; retry: () => void }) {
  const [items, setItems] = useState<RecentActivity[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/admin/dashboard/activity", { cache: "no-store", signal: controller.signal });
        if (response.status === 403) {
          if (!controller.signal.aborted) setError("Your account cannot view this activity.");
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!Array.isArray(data.items)) throw new Error();
        if (!controller.signal.aborted) setItems(data.items);
      } catch {
        if (!controller.signal.aborted) setError("Recent activity could not load.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);
  const [expanded, setExpanded] = useState<string | null>(null);
  if (error) return <div className="dashboard-notice is-error" role="alert">{error} <button className="dashboard-button" type="button" onClick={retry}>Retry</button></div>;
  if (!items) return <p role="status" className="dashboard-muted">Loading recent activity…</p>;
  if (!items.length) return <p className="dashboard-muted">No activity recorded yet.</p>;
  return <div className="dashboard-table-scroll"><table className="dashboard-audit-table"><caption className="sr-only">Recent admin activity with expandable changes</caption><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th><span className="sr-only">Details</span></th></tr></thead><tbody>{items.map(item => {
    const href = adminAuditTargetHref(item.target_type, item.target_id, permissions);
    const open = expanded === item.id;
    return <Fragment key={item.id}><tr><td><time dateTime={item.created_at}>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(item.created_at))} CT</time></td><td>{item.actor?.id && permissions.includes(P.usersRead) ? <Link href={`/admin/users/${item.actor.id}`}>{item.actor.display_name || "Admin"}</Link> : item.actor?.display_name || "System"}</td><td>{readableAdminAction(item.action)}</td><td>{href ? <Link href={href} className="dashboard-link">{item.target_type.replace("platform_admin_", "").replaceAll("_", " ")} · {item.target_id?.slice(0, 8)}</Link> : item.target_type.replaceAll("_", " ")}</td><td><button type="button" className="dashboard-icon-button" aria-label={`${open ? "Collapse" : "Expand"} activity ${readableAdminAction(item.action)}`} aria-expanded={open} aria-controls={`audit-${item.id}`} onClick={() => setExpanded(open ? null : item.id)}>{open ? "⌄" : "›"}</button></td></tr>{open && <tr className="dashboard-audit-expanded"><td colSpan={5}><div id={`audit-${item.id}`}><p><strong>Reason:</strong> {item.reason || "No reason recorded."}</p><div className="dashboard-audit-changes"><div><h3>Before</h3><pre>{JSON.stringify(item.before_data ?? {}, null, 2)}</pre></div><div><h3>After</h3><pre>{JSON.stringify(item.after_data ?? {}, null, 2)}</pre></div></div><Link className="dashboard-link" href={`/admin/audit?${new URLSearchParams({ ...(item.target_id ? { targetId: item.target_id } : {}), targetType: item.target_type })}`}>View related activity →</Link></div></td></tr>}</Fragment>;
  })}</tbody></table></div>;
}

export function DashboardQuickActions({ permissions }: { permissions: string[] }) {
  const router = useRouter();
  const can = (permission: string) => permissions.includes(permission);
  const [panel, setPanel] = useState<"user" | "notification" | null>(null);
  const canCreateCase = can(P.reportsCreate) && can(P.reportsRead);
  if (!can(P.usersRead) && !canCreateCase) return null;
  return <section className="dashboard-quick-actions" aria-labelledby="dashboard-quick-title"><div className="dashboard-section-heading"><h2 id="dashboard-quick-title">Quick actions</h2></div>
    {can(P.businessesUpdate) && <Link href={routes.salons.create()} className="dashboard-quick-action"><span><strong>Add business</strong><small>Register a salon in your owner workspace</small></span><span aria-hidden="true">→</span></Link>}
    {can(P.usersRead) && <button type="button" className="dashboard-quick-action" aria-expanded={panel === "user"} aria-controls="dashboard-find-user" onClick={() => setPanel(panel === "user" ? null : "user")}><span>Find user</span><span aria-hidden="true">{panel === "user" ? "−" : "→"}</span></button>}
    {can(P.usersRead) && panel === "user" && <NavigationForm id="dashboard-find-user" action="/admin/users" className="dashboard-quick-panel"><input type="hidden" name="status" value="" /><label>Search user<input name="q" type="search" minLength={2} maxLength={100} required autoFocus placeholder="Name, email, or phone…" /></label><NavigationSubmitButton pendingLabel="Searching…" className="dashboard-button dashboard-button-primary">Find user</NavigationSubmitButton></NavigationForm>}
    {can(P.notificationsSend) && can(P.usersRead) && <button type="button" className="dashboard-quick-action" aria-expanded={panel === "notification"} aria-controls="dashboard-send-notification" onClick={() => setPanel(panel === "notification" ? null : "notification")}><span>Send notification</span><span aria-hidden="true">{panel === "notification" ? "−" : "→"}</span></button>}
    {can(P.notificationsSend) && can(P.usersRead) && panel === "notification" && <div id="dashboard-send-notification" className="dashboard-quick-panel"><NotificationComposer /></div>}
    {canCreateCase && <Link className="dashboard-quick-action" href="/admin/reports?compose=1#create-case"><span>Create support case</span><span aria-hidden="true">→</span></Link>}
    {can(P.businessesRead) && <Link className="dashboard-quick-action" href="/admin/businesses"><span>Manage businesses</span><span aria-hidden="true">→</span></Link>}
    {can(P.usersRead) && <details className="dashboard-quick-panel"><summary className="dashboard-link">Open a specific user</summary><NavigationForm className="dashboard-form" onSubmit={event => { if (!/^[0-9a-f-]{36}$/i.test(String(new FormData(event.currentTarget).get("user_id") || ""))) event.preventDefault(); }} action={form => { const id = String(form.get("user_id") || ""); if (/^[0-9a-f-]{36}$/i.test(id)) router.push(`/admin/users/${id}`); }}><EntityPicker kind="user" name="user_id" label="User" required /><NavigationSubmitButton className="dashboard-button">Open profile</NavigationSubmitButton></NavigationForm></details>}
  </section>;
}
