"use client";

import { AdminIcon } from "../_components/admin-icon";
import Link from "next/link";
import { NavigationForm, NavigationSubmitButton } from "@/components/navigation-form";
import { Fragment, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DASHBOARD_ASSIGNMENT_LIMIT, DASHBOARD_QUEUE_LABELS, dashboardQueueHref, dashboardSelectionKey, dashboardSelectionKeys, formatDashboardWaiting, type DashboardQueueFilters, type DashboardQueueItem, type DashboardQueuePage, type DashboardQueueSource } from "@/lib/admin-dashboard-model";
import { PLATFORM_ADMIN_PERMISSIONS as P } from "@/types/platform-admin";
import type { DashboardDetail } from "@/types/admin-dashboard";
import type { AdminActionResult } from "../_components/action-form";
import type { DashboardDetailPanel } from "./dashboard-detail";
import { DashboardActionForm } from "./dashboard-action-form";
import { dashboardBulkAssignAction } from "./actions";
import { focusSupportInput } from "../inbox/support-editing";

function Chevron({ open }: { open: boolean }) { return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" style={{ transform: open ? "rotate(90deg)" : undefined }}><path d="m9 5 7 7-7 7" /></svg>; }
function queueAction(kind: DashboardQueueItem["kind"], permissions: readonly string[]) {
  const can = (permission: string) => permissions.includes(permission);
  switch (kind) {
    case "inbox": return can(P.inboxReply) ? "Reply" : can(P.inboxManage) ? "Manage" : "View";
    case "pending_deletion": return can(P.usersDelete) ? "Manage" : "View";
    case "recovery": return can(P.recoveryManage) ? "Manage" : "View";
    case "claims":
    case "verification": return can(P.locationsUpdateStatus) ? "Review" : "View";
    case "post_safety": return can(P.reportsUpdate) ? "Review" : "View";
    case "cases": return can(P.reportsUpdate) || can(P.reportsAssign) || can(P.reportsResolve) ? "Review" : "View";
  }
}

function QueueRow({ item, loadedAt, userId, actionLabel, selectable, selected, atLimit, onSelect, onComplete }: {
  item: DashboardQueueItem; loadedAt: string; userId: string; selectable: boolean; selected: boolean; atLimit: boolean;
  actionLabel: ReturnType<typeof queueAction>;
  onSelect: () => void; onComplete: (result: AdminActionResult) => void;
}) {
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<{ data: DashboardDetail; Panel: typeof DashboardDetailPanel } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const replyTrigger = useRef<HTMLButtonElement | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (loading || !expanded || !detail || !replyTrigger.current) return;
    const trigger = replyTrigger.current;
    replyTrigger.current = null;
    // A slow response must not pull focus back from another control.
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    const reply = panel.current?.querySelector<HTMLTextAreaElement>("textarea[data-support-input]");
    if (detail.data.kind === "inbox" && reply) {
      if (detail.data.emailReady && detail.data.detail.thread.status !== "spam"
        && !detail.data.detail.messages.some(message => message.kind === "email_reply" && ["sending", "unknown"].includes(message.delivery_status))) {
        focusSupportInput(reply);
      } else {
        reply.form?.scrollIntoView({ block: "center" });
        reply.form?.querySelector("select")?.focus({ preventScroll: true });
      }
    }
  }, [detail, expanded, loading]);
  useEffect(() => {
    if (!expanded) return;
    // A refresh of a different row must not unmount a draft or retry a failed submission.
    if (panel.current?.closest('[data-admin-draft="true"]') || panel.current?.querySelector('[data-admin-draft="true"]')) return;
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError("");
      try {
        // Load the review tools and the private record in parallel, only after a row opens.
        const [response, { DashboardDetailPanel: Panel }] = await Promise.all([
          fetch(`/admin/dashboard/detail?kind=${item.kind}&id=${item.id}`, { signal: controller.signal, cache: "no-store" }),
          import("./dashboard-detail"),
        ]);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Details could not be loaded.");
        if (!controller.signal.aborted) setDetail({ data, Panel });
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Details could not be loaded."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [expanded, item.id, item.kind, loadedAt, attempt]);
  const toggle = () => {
    if (expanded && (dirty || panel.current?.querySelector('[data-admin-draft="true"]')) && !window.confirm("Discard unsaved changes in this request?")) return;
    setDirty(false);
    if (expanded) { setDetail(null); replyTrigger.current = null; }
    setExpanded(!expanded);
  };
  function completeDetail(result: AdminActionResult) {
    if (result.ok) setDirty(false);
    onComplete(result);
  }
  return <Fragment>
    <tr className={`dashboard-queue-row ${expanded ? "is-expanded" : ""}${selected ? " is-selected" : ""}`}>
      <td className="dashboard-row-controls"><div className="dashboard-row-controls-inner"><button type="button" className="dashboard-icon-button" aria-label={`${expanded ? "Collapse" : "Expand"} ${item.title}`} aria-expanded={expanded} aria-controls={detailId} onClick={toggle}><Chevron open={expanded} /></button>{selectable && <input type="checkbox" aria-label={`Select ${item.title}`} disabled={!selected && atLimit} checked={selected} onChange={onSelect} />}</div></td>
      <td className="dashboard-request">
        <Link prefetch={false} className="dashboard-request-link" href={item.href}>
          <span>{item.title}</span><small>{item.reference} · {item.preview}</small>
        </Link>
        {item.linkedCase && <Link prefetch={false} className="dashboard-linked-case" href={item.linkedCase.href}>Case {item.linkedCase.reference} ↗</Link>}
      </td>
      <td><span>{DASHBOARD_QUEUE_LABELS[item.kind]}</span><small>{item.status.replaceAll("_", " ").replace(/^./, letter => letter.toUpperCase())}</small></td>
      <td><span className={`dashboard-priority priority-${item.priority}`}>{item.priority}</span></td>
      <td className={item.kind === "pending_deletion" ? "dashboard-grace-period" : undefined}>{item.kind === "pending_deletion" ? <span title="Open details to see the scheduled deletion date">Grace period</span> : <time dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString("en-US", { timeZone: "America/Chicago" }) + " CT"}>{formatDashboardWaiting(item.createdAt, Date.parse(loadedAt))}</time>}</td>
      <td><span className="sr-only">Assignee · </span>{item.assignedUserId === userId ? "You" : item.assignee || "Unassigned"}
        {item.linkedCase?.assignedUserId && item.linkedCase.assignedUserId !== item.assignedUserId &&
          <small>Case · {item.linkedCase.assignedUserId === userId ? "You" : item.linkedCase.assignee || "Assigned admin"}</small>}
      </td>
      <td className="dashboard-row-action">{selectable && !item.assignedUserId && <DashboardActionForm action={dashboardBulkAssignAction} onComplete={onComplete} className="dashboard-take-form"><input name="selection" type="hidden" value={JSON.stringify([{id:item.id,kind:item.kind,version:item.version}])}/><input name="assignment" type="hidden" value="me"/><input name="reason" type="hidden" value="Taken from dashboard work queue"/><button className="dashboard-button">Take</button></DashboardActionForm>}<button type="button" className="dashboard-link" aria-expanded={expanded} aria-controls={detailId} onClick={event => {
        if (!expanded && actionLabel === "Reply") replyTrigger.current = event.currentTarget;
        toggle();
      }}>{expanded ? "Collapse" : actionLabel}</button></td>
    </tr>
    {expanded && <tr className="dashboard-expanded-row"><td colSpan={7}><div id={detailId} ref={panel} data-admin-draft={dirty} onChangeCapture={event => {
      if (!(event.target as HTMLElement).closest("form[data-admin-draft]")) setDirty(true);
    }} onSubmitCapture={event => {
      const drafts = event.currentTarget.querySelectorAll('form[data-admin-draft="true"]');
      if (Array.from(drafts).some(form => form !== event.target) &&
        !window.confirm("Another form in this request has an unsaved draft. This action may close the request. Continue?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }} className="dashboard-expanded-content" aria-busy={loading}>
      {loading && <p role="status" className="dashboard-muted">Loading current details…</p>}
      {error ? <div role="alert" className="dashboard-notice is-error">{error}<button type="button" className="dashboard-link" onClick={() => setAttempt(attempt + 1)}>Retry</button><Link className="dashboard-link" href={item.href}>Open management page ↗</Link></div> : !loading && detail && <detail.Panel data={detail.data} item={item} viewerId={userId} onComplete={completeDetail} />}
    </div></td></tr>}
  </Fragment>;
}

export function NewestUsersJump() {
  const router = useRouter();
  return <button type="button" className="dashboard-button dashboard-newest-jump" title="Newest users" aria-label="Newest users" onClick={() => {
    const title = document.getElementById("dashboard-new-user");
    const list = title?.closest("details");
    if (!list) {
      router.push("/admin/users?sort=created_desc&status=");
      return;
    }
    list.open = true;
    list.querySelector("summary")?.focus({ preventScroll: true });
    list.scrollIntoView({ block: "center" });
  }}>
    <span className="min-[380px]:hidden"><AdminIcon name="users" /></span>
    <span className="hidden min-[380px]:inline">Newest users</span>
  </button>;
}

export function DashboardRefresh({ loadedAt }: { loadedAt: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return <div className="dashboard-refresh"><time dateTime={loadedAt}>Updated {new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(new Date(loadedAt))} CT</time><button className="dashboard-link" type="button" title="Refresh dashboard" disabled={pending} onClick={() => startTransition(() => router.refresh())}><AdminIcon name="refresh" />{pending ? "Refreshing…" : "Refresh"}</button></div>;
}

export function DashboardWorkspace({ queue, sources, filters, loadedAt, userId, permissions }: {
  queue: DashboardQueuePage; sources: Pick<DashboardQueueSource, "kind" | "error">[]; filters: DashboardQueueFilters; loadedAt: string; userId: string; permissions: string[];
}) {
  const router = useRouter();
  const scope = dashboardQueueHref(filters);
  const [selection, setSelection] = useState<{ scope: string; keys: string[] }>({ scope, keys: [] });
  const [notice, setNotice] = useState<AdminActionResult | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);
  const lastPage = useRef(queue.page);
  useEffect(() => {
    if (queue.page === lastPage.current) return;
    lastPage.current = queue.page;
    const title = section.current?.querySelector<HTMLElement>("#dashboard-queue-title");
    if (title && title.getBoundingClientRect().top < 0) {
      title.focus({ preventScroll: true });
      title.scrollIntoView({ block: "start" });
    }
  }, [queue.page]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (section.current?.querySelector('[data-admin-draft="true"]')) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  function allowNavigation() {
    return !section.current?.querySelector('[data-admin-draft="true"]') ||
      window.confirm("Changing the queue may discard unsaved changes. Continue?");
  }
  function changeQueue(patch: Partial<DashboardQueueFilters>) {
    if (!allowNavigation()) return;
    router.push(dashboardQueueHref({ ...filters, page: queue.page }, { ...patch, page: 1 }), { scroll: false });
  }
  const canSelect = (item: DashboardQueueItem) => item.kind === "inbox" ? permissions.includes(P.inboxManage) : item.kind === "cases" && permissions.includes(P.reportsAssign);
  const eligible = queue.items.filter(canSelect);
  const selected = selection.scope === scope ? selection.keys : [];
  const activeSelection = eligible.filter(item => selected.includes(dashboardSelectionKey(item)));
  const activeKeys = dashboardSelectionKeys(activeSelection);
  const atLimit = activeKeys.length >= DASHBOARD_ASSIGNMENT_LIMIT;
  const allSelected = activeKeys.length > 0 && (activeKeys.length === eligible.length || atLimit);
  const setSelected = (keys: string[]) => setSelection({ scope, keys });
  function toggleItem(item: DashboardQueueItem) {
    const key = dashboardSelectionKey(item);
    if (activeKeys.includes(key)) setSelected(activeKeys.filter(value => value !== key));
    else if (!atLimit) setSelected([...activeKeys, key]);
  }
  useEffect(() => { if (selectAllRef.current) selectAllRef.current.indeterminate = activeKeys.length > 0 && !allSelected; }, [activeKeys.length, allSelected]);
  function complete(result: AdminActionResult) { setNotice(result); if (result.ok) setSelected([]); router.refresh(); }
  const activeFilters = Boolean(filters.q || filters.kind !== "all" || filters.view !== "all" || filters.sort !== "priority");
  const effective = { ...filters, page: queue.page };
  return <section ref={section} className="dashboard-queue-section" aria-labelledby="dashboard-queue-title" onClickCapture={event => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    if (event.target.closest(".dashboard-queue-tabs a, .dashboard-queue-filters a, .dashboard-pagination a") && !allowNavigation()) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}>
    <div className="dashboard-section-heading dashboard-queue-heading"><h2 id="dashboard-queue-title" tabIndex={-1}>Needs attention</h2></div>
    {notice && <div className={`dashboard-notice dashboard-result ${notice.ok ? "is-success" : "is-error"}`} role={notice.ok ? "status" : "alert"}><span>{notice.message}</span><button type="button" className="dashboard-icon-button" aria-label="Dismiss result" onClick={() => setNotice(null)}>×</button></div>}
    {sources.filter(source => source.error).map(source => <div key={source.kind} className="dashboard-notice is-error" role="alert"><strong>{DASHBOARD_QUEUE_LABELS[source.kind]}:</strong> {source.error}</div>)}
    <div className="dashboard-queue-toolbar">
      <nav className="dashboard-queue-tabs" aria-label="Work queue views">
        {([
          { value: "all", label: "All", short: "All" },
          { value: "mine", label: "Mine", short: "Mine" },
          { value: "overdue", label: "Waiting 48h+", short: "48h+" },
          { value: "urgent", label: "High priority", short: "High" },
        ] as const).map(tab => <Link key={tab.value} href={dashboardQueueHref(effective, { view: tab.value, page: 1 })}
          scroll={false} prefetch={false} aria-current={filters.view === tab.value ? "page" : undefined}
          title={tab.label} aria-label={tab.label + " · " + queue.counts[tab.value]}>
          <b className="queue-tab-label">{tab.label}</b><b className="queue-tab-short">{tab.short}</b>
          <span>{queue.counts[tab.value].toLocaleString("en-US")}</span>
        </Link>)}
      </nav>
      <details data-dismissible-popover className="dashboard-search-toggle"><summary className="dashboard-link">Search queue</summary><NavigationForm action="/admin#dashboard-queue-title" className="dashboard-queue-search" onSubmit={event => { if (!allowNavigation()) event.preventDefault(); }}><input type="hidden" name="view" value={filters.view} /><input type="hidden" name="kind" value={filters.kind} /><input type="hidden" name="sort" value={filters.sort} /><input type="hidden" name="pageSize" value={String(filters.pageSize)} /><label className="sr-only" htmlFor="dashboard-queue-search">Search work queue</label><input key={filters.q} id="dashboard-queue-search" type="search" name="q" defaultValue={filters.q} maxLength={100} placeholder="Search queue…" /><NavigationSubmitButton pendingLabel="Searching…" className="dashboard-button" type="submit">Search</NavigationSubmitButton></NavigationForm></details>
    </div>
    <div className="dashboard-queue-filters"><label>Queue<select aria-label="Queue type" value={filters.kind} onChange={event => changeQueue({ kind: event.target.value as DashboardQueueFilters["kind"] })}><option value="all">All types</option>{sources.map(source => <option key={source.kind} value={source.kind}>{DASHBOARD_QUEUE_LABELS[source.kind]}{source.error ? " · unavailable" : ` (${queue.byKind[source.kind] ?? 0})`}</option>)}</select></label><label>Sort<select aria-label="Sort requests" value={filters.sort} onChange={event => changeQueue({ sort: event.target.value as DashboardQueueFilters["sort"] })}><option value="priority">Priority</option><option value="oldest">Oldest</option><option value="newest">Newest</option></select></label>{filters.q && <span className="dashboard-muted">Matching “{filters.q}”</span>}{activeFilters && <Link className="dashboard-link" href="/admin" scroll={false}>Reset filters</Link>}{sources.some(source => source.error) && <span className="dashboard-muted">Available queues shown</span>}</div>
    {activeSelection.length > 0 && <div className="dashboard-bulk-bar"><DashboardActionForm action={dashboardBulkAssignAction} onComplete={complete} confirmMessage={`Update assignment for ${activeSelection.length} selected item(s)?`} className="dashboard-bulk-form"><strong aria-live="polite">{activeSelection.length} selected</strong>
      {!allSelected && <button type="button" className="dashboard-link dashboard-select-page"
        onClick={() => setSelected(dashboardSelectionKeys(eligible))}>{eligible.length > DASHBOARD_ASSIGNMENT_LIMIT ? "Select first 25" : "Select page"}</button>}<input type="hidden" name="selection" value={JSON.stringify(activeSelection.map(item => ({ id: item.id, kind: item.kind, version: item.version })))} /><label><span className="sr-only">Assignment reason</span><input name="reason" required minLength={3} maxLength={1000} placeholder="Assignment reason…" /></label><button className="dashboard-button" name="assignment" value="me">Take unassigned</button><button className="dashboard-button" name="assignment" value="unassign">Unassign</button><button type="button" className="dashboard-link" onClick={() => setSelected([])}>Clear selection</button>{atLimit && <small role="status">25 selected. Clear an item to choose another.</small>}</DashboardActionForm></div>}
    {queue.items.length ? <div className="dashboard-table-scroll"><table className="dashboard-queue-table"><caption className="sr-only">Work awaiting review or follow-up. Expand a request to view details and take action.</caption><thead><tr><th className="dashboard-row-controls"><span className="sr-only">Expand and select</span>{eligible.length > 0 && <input ref={selectAllRef} type="checkbox" aria-label={eligible.length > DASHBOARD_ASSIGNMENT_LIMIT ? "Select the first 25 assignable items on this page" : "Select all assignable items on this page"} title="Select up to 25 assignable requests" checked={allSelected} onChange={event => setSelected(event.target.checked ? dashboardSelectionKeys(eligible) : [])} />}</th><th>Request</th><th>Type / status</th><th>Priority</th><th>Waiting</th><th>Assignee</th><th>Action</th></tr></thead><tbody>{queue.items.map(item => <QueueRow key={`${item.kind}:${item.id}:${permissions.join(",")}`} item={item} loadedAt={loadedAt} userId={userId} actionLabel={queueAction(item.kind, permissions)} selectable={canSelect(item)} selected={selected.includes(dashboardSelectionKey(item))} atLimit={atLimit} onSelect={() => toggleItem(item)} onComplete={complete} />)}</tbody></table></div> : <div className="dashboard-empty"><span aria-hidden="true">✓</span><h3>{activeFilters ? "No requests match these filters" : sources.some(source => source.error) ? "No pending work in the available queues" : "All queues are clear"}</h3><p>{activeFilters ? "Try another queue, view, or search term." : "New requests will appear here when they need your attention."}</p>{activeFilters && <Link href="/admin" className="dashboard-link" scroll={false}>Clear filters →</Link>}</div>}
    {queue.total > 0 && <div className="dashboard-pagination"><p>{queue.total ? `${(queue.page - 1) * queue.pageSize + 1}–${Math.min(queue.page * queue.pageSize, queue.total)} of ${queue.total} requests` : "0 requests"}</p><div><label>Rows per page<select value={filters.pageSize} onChange={event => changeQueue({ pageSize: Number(event.target.value) })}>{[10, 25, 50].map(size => <option key={size}>{size}</option>)}</select></label>{queue.total > queue.pageSize && <><span>Page {queue.page} of {Math.ceil(queue.total / queue.pageSize)}</span>{queue.page > 1 ? <Link className="dashboard-button" href={dashboardQueueHref(effective, { page: queue.page - 1 })} scroll={false}>Previous</Link> : <span className="dashboard-button is-disabled">Previous</span>}{queue.page * queue.pageSize < queue.total ? <Link className="dashboard-button" href={dashboardQueueHref(effective, { page: queue.page + 1 })} scroll={false}>Next</Link> : <span className="dashboard-button is-disabled">Next</span>}</>}</div></div>}
  </section>;
}
