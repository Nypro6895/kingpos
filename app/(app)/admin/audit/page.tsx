import { withExperiencePage } from "@/components/experience-page";
import {
  AdminPageHeader,
  AdminTable,
  EmptyState,
  Pagination,
  SearchForm,
  StatusBadge,
  TextInput,
  formatAdminDateTime,
} from "@/app/(app)/admin/_components/admin-ui";
import Link from "next/link";
import { EntityPicker } from "../_components/entity-picker";
import { adminAuditChanges } from "@/lib/admin-audit-changes";
import { adminAuditTargetHref } from "@/lib/admin-dashboard-model";
import { searchPlatformAdminAuditLogs } from "@/lib/platform-admin/audit";
import { requirePlatformAdmin } from "@/lib/platform-admin/auth";
import { PLATFORM_ADMIN_PERMISSIONS } from "@/lib/platform-admin/permissions";

type AuditPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function AdminAuditPage({ searchParams }: AuditPageProps) {
  const actor = await requirePlatformAdmin(PLATFORM_ADMIN_PERMISSIONS.auditRead);
  const params = await searchParams;
  const read = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const filters = {
    action: read("action"), q: read("q"), targetType: read("targetType"),
    targetId: read("targetId"), actorId: read("actorId"), from: read("from"), to: read("to"),
  };
  const logs = await searchPlatformAdminAuditLogs({
    ...filters,
    page: params.page,
    pageSize: params.pageSize,
  });
  const withoutTarget = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (key !== "targetId" && value) withoutTarget.set(key, value);
  }
  if (read("pageSize")) withoutTarget.set("pageSize", String(logs.page_size));

  return (
    <>
      <AdminPageHeader eyebrow="Audit" title="Platform Audit Logs">
        Read-only history of admin actions. Dates and times use Central Time (Chicago).
      </AdminPageHeader>

      <SearchForm defaultQuery={filters.q}>
        <TextInput defaultValue={filters.action} label="Action" name="action" />
        <TextInput
          defaultValue={filters.targetType}
          label="Target type"
          name="targetType"
        />
        <EntityPicker kind="user" name="actorId" label="Performed by" defaultValue={filters.actorId} defaultLabel={filters.actorId ? `Admin · ${filters.actorId.slice(0, 8)}` : ""}/>
        <label className="grid gap-1 text-sm font-medium">From (CT)<input name="from" type="date" defaultValue={filters.from} className="border border-zinc-300 px-3 py-2"/></label>
        <label className="grid gap-1 text-sm font-medium">Through (CT)<input name="to" type="date" defaultValue={filters.to} className="border border-zinc-300 px-3 py-2"/></label>
        {filters.targetId && <input name="targetId" type="hidden" value={filters.targetId}/>}
      </SearchForm>
      {filters.targetId && (
        <div className="mt-3 flex w-fit max-w-full flex-wrap items-center gap-x-3 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]"><strong>Target ID</strong> · {filters.targetId}</span>
          <Link className="dashboard-link min-h-11" prefetch={false} href={withoutTarget.size ? `/admin/audit?${withoutTarget}` : "/admin/audit"}>Clear target ID</Link>
        </div>
      )}

      <div className="mt-6">
        {logs.items.length === 0 ? (
          <EmptyState title="No audit logs found" />
        ) : (
          <AdminTable
            columns={
              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-3">Time</div>
                <div className="col-span-3">Action</div>
                <div className="col-span-2">Target</div>
                <div className="col-span-2">Actor</div>
                <div className="col-span-2">Reason</div>
              </div>
            }
          >
            {logs.items.map((log) => {
              const changes = adminAuditChanges(log.before_data, log.after_data);
              const href = adminAuditTargetHref(log.target_type, log.target_id, actor.permissions);
              return (
                <div
                  className="grid grid-cols-1 gap-3 px-4 py-4 [overflow-wrap:anywhere] md:grid-cols-12 md:items-start"
                  key={log.id}
                >
                  <div className="text-sm text-zinc-600 md:col-span-3">
                    {formatAdminDateTime(log.created_at)}
                  </div>
                  <div className="md:col-span-3">
                    <p className="font-bold text-zinc-950">{log.action}</p>
                    <p className="mt-1 break-all text-xs text-zinc-500">{log.id}</p>
                  </div>
                  <div className="md:col-span-2">
                    <StatusBadge value={log.target_type} />
                    <p className="mt-1 break-all text-xs text-zinc-500">
                      {href ? <Link href={href} prefetch={false} className="dashboard-link min-h-11">Open record →</Link> : log.target_id ?? "—"}
                    </p>
                  </div>
                  <div className="text-sm text-zinc-600 md:col-span-2">
                    {log.actor?.display_name ?? "System"}
                  </div>
                  <div className="text-sm text-zinc-600 md:col-span-2">
                    {log.reason ?? "-"}
                  </div>
                  <details className="col-span-full min-w-0 text-sm">
                    <summary className="min-h-11 cursor-pointer py-3 font-medium text-[var(--admin-link)]">
                      View changes<span className="sr-only"> for {log.action} · {log.id}</span>
                    </summary>
                    {changes && (changes.length ? <dl className="divide-y rounded-lg border border-zinc-200 px-3">
                      {changes.map(change => <div key={change.key} className="grid min-w-0 gap-2 py-3 md:grid-cols-2">
                        <dt className="font-semibold md:col-span-2">{change.key}</dt>
                        {(["before", "after"] as const).map(side => <dd key={side} className="min-w-0">
                          <span className="block text-xs text-zinc-600">{side === "before" ? "Before" : "After"}</span>
                          <code className="block max-h-32 overflow-auto whitespace-pre-wrap text-xs">{change[side]}</code>
                        </dd>)}
                      </div>)}
                    </dl> : <p>No field differences in the recorded data.</p>)}
                    <details open={!changes}>
                      <summary className="min-h-11 cursor-pointer py-3 font-medium text-[var(--admin-link)]">Full recorded data</summary>
                    <div className="grid gap-3 md:grid-cols-2">
                      {(["Before", "After"] as const).map((label) => {
                        const data = label === "Before" ? log.before_data : log.after_data;
                        return <div key={label} className="min-w-0">
                          <h3 className="mb-1 font-semibold">{label}</h3>
                          <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded border border-zinc-200 bg-zinc-50 p-3 text-xs [overflow-wrap:anywhere]">
                            {data == null ? "No data recorded" : JSON.stringify(data, null, 2)}
                          </pre>
                        </div>;
                      })}
                    </div>
                    </details>
                  </details>
                </div>
              );
            })}
          </AdminTable>
        )}
        <Pagination
          basePath="/admin/audit"
          page={logs.page}
          pageSize={logs.page_size}
          query={filters}
          total={logs.total}
        />
      </div>
    </>
  );
}

export default withExperiencePage(AdminAuditPage, { admin: true });
