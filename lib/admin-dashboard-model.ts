import { PLATFORM_ADMIN_PERMISSIONS as P, type PlatformAdminPermission } from "@/types/platform-admin";

export const DASHBOARD_QUEUE_KINDS = ["inbox", "claims", "verification", "cases", "post_safety", "pending_deletion", "recovery"] as const;
export type DashboardQueueKind = typeof DASHBOARD_QUEUE_KINDS[number];
export const DASHBOARD_QUEUE_LABELS: Record<DashboardQueueKind, string> = {
  inbox: "Support inbox", claims: "Ownership claims", verification: "Salon verification",
  cases: "Support cases", post_safety: "Post safety", pending_deletion: "Scheduled deletions", recovery: "Account recovery",
};
export const DASHBOARD_QUEUE_PERMISSIONS: Record<DashboardQueueKind, PlatformAdminPermission> = {
  inbox: P.inboxRead, claims: P.locationsRead, verification: P.locationsRead,
  cases: P.reportsRead, post_safety: P.reportsRead, pending_deletion: P.usersRead, recovery: P.recoveryRead,
};
export type DashboardQueueItem = {
  id: string; kind: DashboardQueueKind; title: string; reference: string; preview: string;
  status: string; priority: string; createdAt: string; version?: string; assignedUserId: string | null;
  assignee: string | null; href: string; linkedReportId?: string | null;
  linkedRequest?: { kind: "inbox" | "claims" | "post_safety"; id: string } | null;
  linkedCase?: Pick<DashboardQueueItem, "reference" | "href" | "assignedUserId" | "assignee">;
};
export type DashboardQueueSource = { kind: DashboardQueueKind; items: DashboardQueueItem[]; error: string | null };
export type DashboardQueueFilters = {
  q: string; kind: DashboardQueueKind | "all"; view: "all" | "mine" | "urgent" | "overdue";
  sort: "priority" | "oldest" | "newest"; page: number; pageSize: number;
};
export type DashboardQueuePage = {
  items: DashboardQueueItem[]; total: number; page: number; pageSize: number;
  counts: { all: number; mine: number; urgent: number; overdue: number }; byKind: Partial<Record<DashboardQueueKind, number>>;
};

export const DASHBOARD_ASSIGNMENT_LIMIT = 25;
export function dashboardSelectionKey(item: DashboardQueueItem) {
  // Selection belongs to the revision the reviewer saw, even after a soft refresh.
  return `${item.kind}:${item.id}${item.version ? ":" + item.version : ""}`;
}
export function dashboardSelectionKeys(items: DashboardQueueItem[]) {
  return items.slice(0, DASHBOARD_ASSIGNMENT_LIMIT).map(dashboardSelectionKey);
}

export function isDashboardQueueKind(value: unknown): value is DashboardQueueKind {
  return DASHBOARD_QUEUE_KINDS.includes(value as DashboardQueueKind);
}
export function parseDashboardFilters(params: Record<string, string | string[] | undefined>): DashboardQueueFilters {
  const read = (key: string) => { const value = params[key]; return Array.isArray(value) ? value[0] : value; };
  const positive = (key: string, fallback: number) => { const raw = read(key); return raw && /^\d+$/.test(raw) ? Math.max(1, Math.min(Number(raw), 100000)) : fallback; };
  const kind = read("kind"), view = read("view"), sort = read("sort");
  return {
    q: (read("q") ?? "").trim().slice(0, 100), kind: isDashboardQueueKind(kind) ? kind : "all",
    view: view === "mine" || view === "urgent" || view === "overdue" ? view : "all",
    sort: sort === "oldest" || sort === "newest" ? sort : "priority",
    page: positive("page", 1), pageSize: [10, 25, 50].includes(positive("pageSize", 10)) ? positive("pageSize", 10) : 10,
  };
}
export function dashboardQueueHref(filters: DashboardQueueFilters, patch: Partial<DashboardQueueFilters> = {}) {
  const next = { ...filters, ...patch }, params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.kind !== "all") params.set("kind", next.kind);
  if (next.view !== "all") params.set("view", next.view);
  if (next.sort !== "priority") params.set("sort", next.sort);
  if (next.page > 1) params.set("page", String(next.page));
  if (next.pageSize !== 10) params.set("pageSize", String(next.pageSize));
  return `/admin${params.size ? `?${params}` : ""}`;
}
const priority: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

function combineDashboardRows(rows: DashboardQueueItem[]) {
  const reports = new Map<string, DashboardQueueItem>();
  const byRequest = new Map<string, DashboardQueueItem>();
  for (const report of rows) {
    if (report.kind !== "cases") continue;
    reports.set(report.id, report);
    if (report.linkedRequest) byRequest.set(`${report.linkedRequest.kind}:${report.linkedRequest.id}`, report);
  }
  if (!reports.size) return rows;
  const linked = new Set<string>();
  const combined = rows.map(row => {
    if (row.kind !== "post_safety" && row.kind !== "claims" && row.kind !== "inbox") return row;
    const report = (row.linkedReportId && reports.get(row.linkedReportId)) || byRequest.get(`${row.kind}:${row.id}`);
    // Only collapse a pair when both authorized, open rows exist. Keep the source request's actions.
    if (!report || linked.has(report.id)) return row;
    linked.add(report.id);
    const { reference, href, assignedUserId, assignee } = report;
    return {
      ...row,
      priority: (priority[row.priority] ?? 2) < (priority[report.priority] ?? 2) ? row.priority : report.priority,
      // Inbox assignment is independent. Its Take and Unassign controls only update the thread.
      assignedUserId: row.kind === "inbox" ? row.assignedUserId : row.assignedUserId ?? assignedUserId,
      assignee: row.kind === "inbox" || row.assignedUserId ? row.assignee : assignee,
      linkedCase: { reference, href, assignedUserId, assignee },
    };
  });
  return combined.filter(row => row.kind !== "cases" || !linked.has(row.id));
}

export function filterDashboardQueue(sources: DashboardQueueSource[], filters: DashboardQueueFilters, userId: string, referenceTime?: number): DashboardQueuePage {
  // A status change between paginated requests can return the same record twice.
  const unique = new Map<string, DashboardQueueItem>();
  const byKind: DashboardQueuePage["byKind"] = {};
  for (const source of sources) {
    if (!source.error) byKind[source.kind] = 0;
    for (const row of source.items) unique.set(`${row.kind}:${row.id}`, row);
  }
  for (const row of unique.values()) if (byKind[row.kind] !== undefined) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
  const needsLinks = filters.kind === "all" || filters.kind === "inbox" || filters.kind === "claims" || filters.kind === "post_safety";
  const all = needsLinks ? combineDashboardRows([...unique.values()]) : unique.values();
  const query = filters.q.toLowerCase();
  const counts = { all: 0, mine: 0, urgent: 0, overdue: 0 };
  const filtered = [];
  for (const row of all) {
    if (filters.kind !== "all" && filters.kind !== row.kind) continue;
    if (query && ![row.title, row.reference, row.preview, DASHBOARD_QUEUE_LABELS[row.kind], row.assignee, row.linkedCase?.reference, row.linkedCase?.assignee].join(" ").toLowerCase().includes(query)) continue;
    const created = Date.parse(row.createdAt);
    const mine = row.assignedUserId === userId || row.linkedCase?.assignedUserId === userId;
    const urgent = row.priority === "high" || row.priority === "urgent";
    // A grace period is scheduled work. updated_at is not an outstanding request's start time.
    const overdue = row.kind !== "pending_deletion" && referenceTime !== undefined && referenceTime - created >= 48 * 60 * 60 * 1000;
    counts.all++;
    if (mine) counts.mine++;
    if (urgent) counts.urgent++;
    if (overdue) counts.overdue++;
    if ((filters.view === "mine" && !mine) || (filters.view === "urgent" && !urgent) || (filters.view === "overdue" && !overdue)) continue;
    filtered.push({ row, time: Number.isFinite(created) ? created : 0, rank: priority[row.priority] ?? 2 });
  }
  filtered.sort((a, b) => (filters.sort === "priority" ? a.rank - b.rank : 0) ||
    (filters.sort === "newest" ? b.time - a.time : a.time - b.time) || `${a.row.kind}:${a.row.id}`.localeCompare(`${b.row.kind}:${b.row.id}`));
  const page = Math.min(filters.page, Math.max(1, Math.ceil(filtered.length / filters.pageSize)));
  return { items: filtered.slice((page - 1) * filters.pageSize, page * filters.pageSize).map(item => item.row), total: filtered.length, page, pageSize: filters.pageSize, counts, byKind };
}
export function formatDashboardWaiting(value: string, now: number) {
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return "—";
  const minutes = Math.max(0, Math.floor((now - date) / 60000));
  return minutes < 1 ? "Just now" : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
export function readableAdminAction(value: string) {
  return value.replace(/^platform_admin[._]/, "").replace(/[._]+/g, " ").replace(/\b\w/, letter => letter.toUpperCase());
}
export function adminAuditTargetHref(targetType: string, targetId: string | null, permissions: readonly PlatformAdminPermission[]) {
  if (!targetId || !/^[0-9a-f-]{36}$/i.test(targetId)) return null;
  const routes: Record<string, [string, PlatformAdminPermission]> = {
    platform_admin_user: ["users", P.usersRead], platform_admin_business: ["businesses", P.businessesRead],
    platform_admin_location: ["locations", P.locationsRead], platform_admin_report: ["reports", P.reportsRead],
    support_inbox: ["inbox", P.inboxRead],
  };
  const route = routes[targetType];
  return route && permissions.includes(route[1]) ? `/admin/${route[0]}/${targetId}` : null;
}
