import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transformSync } from "esbuild";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

function load(path, dependencies = {}) {
  const { code } = transformSync(readFileSync(path, "utf8"), {
    loader: path.endsWith(".tsx") ? "tsx" : "ts", jsx: "automatic", format: "cjs", target: "node20",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(name => {
    assert.ok(name in dependencies, `Unexpected runtime dependency: ${name}`);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}

const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;
const model = load("lib/admin-dashboard-model.ts", { "@/types/platform-admin": types });
const followups = load("lib/admin-followup-model.ts");
const now = Date.parse("2026-03-08T16:00:00Z");
const item = (kind, id, props = {}) => ({
  id, kind, reference: id, title: "Same name", preview: "Same text", status: "new",
  createdAt: new Date(now - 48 * 3600000).toISOString(), priority: "normal", href: "/" + id,
  assignedUserId: null, assignee: null, ...props,
});
const source = (kind, ...items) => ({ kind, items, error: null });
function queue(sources, params = {}) {
  return model.filterDashboardQueue(sources, model.parseDashboardFilters(params), "me", now);
}

test("combined queue counts linked work once, preserves separate scopes and explicit report references", () => {
  const sources = [
    source("inbox", item("inbox", "i", { priority: "high", assignedUserId: "other", assignee: "Joe" })),
    source("claims", item("claims", "c", { linkedReportId: "r2" })),
    source("post_safety", item("post_safety", "s", { linkedReportId: "r3" })),
    source("cases",
      item("cases", "r1", { assignedUserId: "me", linkedRequest: { kind: "inbox", id: "i" } }),
      item("cases", "r2", { priority: "urgent" }),
      item("cases", "r3"),
      item("cases", "unrelated")),
  ];
  const all = queue(sources);
  assert.equal(all.total, 4);
  assert.equal(all.counts.urgent, 2);
  assert.equal(all.counts.mine, 1);
  assert.equal(all.items[0].id, "c");
  assert.equal(all.byKind.cases, 4);
  assert.deepEqual(queue(sources, { view: "mine" }).items.map(row => row.id), ["i"]);
  assert.equal(queue(sources, { q: "r1" }).items[0].assignee, "Joe");
  assert.equal(queue(sources, { q: "r1" }).items[0].linkedCase.href, "/r1");
  assert.equal(queue(sources, { kind: "cases" }).total, 4);
  assert.equal(queue(sources, { kind: "claims" }).total, 1);
  assert.equal(queue(sources, { kind: "inbox", q: "absent" }).byKind.cases, 4);
});

test("same names and previews never imply a link, and a partial outage keeps remaining work actionable", () => {
  const report = item("cases", "r", { linkedRequest: { kind: "inbox", id: "a" } });
  assert.equal(queue([source("cases", report), source("inbox", item("inbox", "b"))]).total, 2);
  const partial = queue([source("cases", report), { kind: "inbox", items: [], error: "unavailable" }]);
  assert.equal(partial.items[0].id, "r");
  assert.equal(partial.byKind.inbox, undefined);
  const claims = queue([source("claims", item("claims", "a", { linkedReportId: "missing" }))]);
  assert.equal(claims.items[0].linkedCase, undefined);
  assert.equal(queue([source("cases", report, report)]).byKind.cases, 1);
});

test("48-hour age includes the exact boundary but excludes grace periods and invalid timestamps", () => {
  const sources = [
    source("inbox", item("inbox", "48h"), item("inbox", "new", { createdAt: new Date(now - 48 * 3600000 + 1).toISOString() })),
    source("pending_deletion", item("pending_deletion", "scheduled")),
    source("recovery", item("recovery", "unknown", { createdAt: "" })),
  ];
  assert.deepEqual(queue(sources, { view: "overdue" }).items.map(row => row.id), ["48h"]);
  assert.equal(queue(sources).total, 4);
});

test("selection contains only the 25 actions that can actually be submitted", () => {
  const rows = Array.from({ length: 50 }, (_, index) => item("cases", String(index)));
  assert.deepEqual(model.dashboardSelectionKeys(rows), rows.slice(0, 25).map(row => "cases:" + row.id));
  assert.deepEqual(model.dashboardSelectionKeys([]), []);
});

test("Central due follow-ups include both record types and earlier days, excluding undated and tomorrow across DST", () => {
  const record = (target_type, target_id, due_at) => ({ target_type, target_id, due_at, created_at: "2026-02-01T00:00:00Z" });
  const records = [
    record("user", "abc", "2026-03-09T04:59:59Z"), record("location", "abc", "2026-03-07T16:00:00Z"),
    record("user", "tomorrow", "2026-03-09T05:00:00Z"), record("location", "missing", null),
  ];
  const filtered = view => followups.filterAdminFollowups(records, view, now);
  assert.deepEqual(filtered("due").map(row => row.target_type), ["location", "user"]);
  assert.equal(filtered("all").length, 4);
  assert.equal(filtered("overdue").length, 1);
  assert.equal(filtered("undated")[0].target_id, "missing");
  assert.equal(followups.followupSchedule("2026-11-02T05:59:59Z", Date.parse("2026-11-01T06:00:00Z")), "today");
});

function workspace(permissions, overrides = {}) {
  return load("lib/platform-admin/dashboard-workspace.ts", {
    "server-only": {}, react: { cache: fn => fn }, "@/types/platform-admin": types,
    "@/lib/admin-report-presentation": { reportTitle: row => row.id, reportCustomerMessage: () => "Preview" },
    "@/lib/admin-dashboard-model": model,
    "./auth": { getCurrentPlatformAdminContext: async () => ({ permissions, userId: "me" }) },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({}) },
    "./inbox": {}, "./reports": {}, "./users": {}, "./rpc": {}, ...overrides,
  });
}

test("server links target exact review records and suppress related report IDs without reports access", async () => {
  const api = workspace([P.locationsRead], {
    "./rpc": { callPlatformAdminRpc: async name => [{
      id: name.includes("claim") ? "claim-ID" : "verification-ID", status: "waiting", salon_name: "Duplicate",
      support_report_id: "private-case", salon_id: "salon", attempt: 2,
    }] },
  });
  const sources = await api.loadAdminDashboardWorkspace();
  assert.deepEqual(sources.map(row => row.kind), ["claims", "verification"]);
  assert.equal(sources[0].items[0].href, "/admin/claims?case=claim-ID&status=all");
  assert.equal(sources[1].items[0].href, "/admin/verification?case=verification-ID&status=all");
  assert.equal(JSON.stringify(sources).includes("private-case"), false);
});

test("report-only roles never receive linked inbox or claim identifiers", async () => {
  const api = workspace([P.reportsRead], {
    "./reports": { searchPlatformAdminReports: async ({ status }) => ({
      total: 1, page: 1, page_size: 100, items: [{
        id: status, status, report_number: status, priority: "normal",
        preview: { inbox_thread_id: "private-thread", review: { kind: "claim", id: "private-claim" } },
      }],
    }) },
  });
  const sources = await api.loadAdminDashboardWorkspace();
  const rows = sources.find(source => source.kind === "cases").items;
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.linkedRequest === null));
});

test("navigation uses the same open report scope as the dedicated queue and does not fall back to moderation totals", async () => {
  const calls = [];
  const client = { from(table) {
    return {
      select() { return this; }, in(key, values) { calls.push([table, key, values]); return this; },
      eq() { return this; }, neq(key, value) { calls.push([table, key, value]); return this; },
      count: table === "platform_reports" ? 3 : 4,
    };
  } };
  const api = workspace([P.dashboardRead, P.reportsRead], {
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => client },
    "./rpc": { callPlatformAdminRpc: async () => ({ cases: 7 }) },
  });
  const counts = await api.loadAdminNavigationCounts();
  assert.equal(counts["/admin/reports"], 3);
  assert.equal(counts["/admin/post-safety"], 4);
  assert.deepEqual(calls, [
    ["platform_reports", "status", ["new", "under_review", "action_required"]],
    ["platform_reports", "category", "post_content"], ["platform_reports", "source", "user_post_report"],
    ["platform_reports", "source", "automatic_post_scan"],
  ]);
});

test("Attention renders late-page due records, limits source reads by role, and never treats an outage as clear", async () => {
  const reads = [];
  const permissions = [P.locationsRead];
  const Page = load("app/(app)/admin/attention/page.tsx", {
    "react/jsx-runtime": jsx,
    "next/link": "a",
    "next/navigation": { notFound() { throw Error("not found"); } },
    "@/components/experience-page": { withExperiencePage: fn => fn },
    "@/types/platform-admin": types,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async () => ({ permissions, userId: "me" }) },
    "@/lib/platform-admin/attention": { listAdminAttention: async (page, kind) => {
      reads.push([kind, page]);
      if (kind === "user") throw Error("private database error");
      const rows = Array.from({ length: 26 }, (_, index) => ({
        target_type: kind, target_id: "record-" + index, created_at: "2020-01-01T00:00:00Z",
        due_at: index === 25 ? "2020-01-02T00:00:00Z" : null, status: "active", name: "Record " + index,
      }));
      return { items: rows.slice(25 * (page - 1), 25 * page), total: 26 };
    } },
    "@/lib/admin-followup-model": followups,
    "@/lib/platform-admin/dashboard-workspace": workspace(permissions),
    "../_components/admin-ui": { AdminPageHeader: () => null, EmptyState: ({ title }) => title, Pagination: ({ total }) => "Total " + total },
    "../dashboard/account-row-actions": { AccountRowActions: () => null },
    "../_components/optional-section": {
      loadOptionalAdminSection: async fn => { try { return { data: await fn(), error: null }; } catch (error) { return { data: null, error: error.message }; } },
      SectionError: ({ message }) => message,
    },
  }).default;
  const render = async params => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
  const permitted = await render({ view: "due" });
  assert.deepEqual(reads, [["location", 1], ["location", 2]]);
  assert.match(permitted, /Record 25/);
  assert.match(permitted, /Total 1/);
  assert.doesNotMatch(permitted, /Edit follow-up|Record 24/);
  await assert.rejects(render({ kind: "user" }), /not found/);
  permissions.push(P.usersRead);
  const partial = await render({ view: "due" });
  assert.match(partial, /Users could not load/);
  assert.match(partial, /Record 25/);
  assert.doesNotMatch(partial, /private database error/);
  const failed = await render({ kind: "user" });
  assert.doesNotMatch(failed, /No matching follow-ups/);
});
