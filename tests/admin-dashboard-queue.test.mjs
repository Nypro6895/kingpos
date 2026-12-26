import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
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
  const earlier = { ...rows[0], version: "2026-12-01T00:00:00.000100Z" };
  const updated = { ...earlier, version: "2026-12-01T00:00:00.000101Z" };
  assert.ok(!model.dashboardSelectionKeys([earlier]).includes(model.dashboardSelectionKey(updated)));
});

test("Central due follow-ups include both record types and earlier days, excluding undated and tomorrow across DST", () => {
  const record = (target_type, target_id, due_at) => ({ target_type, target_id, due_at, created_at: "2026-02-01T00:00:00Z" });
  const records = [
    record("user", "abc", "2026-03-09T04:59:59Z"), record("location", "abc", "2026-03-07T16:00:00Z"),
    record("user", "tomorrow", "2026-03-09T05:00:00Z"), record("location", "missing", null),
  ];
  const filtered = view => followups.filterAdminFollowups(records, view, now);
  assert.deepEqual(filtered("due").map(row => row.target_type), ["location", "user"]);
  assert.deepEqual(filtered("today").map(row => row.target_id), ["abc"]);
  assert.equal(filtered("due").length, filtered("overdue").length + filtered("today").length);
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

// Model React.cache's argument identity and per-render lifetime without running a web server.
const renders = new AsyncLocalStorage();
function renderCache(fn) {
  return (...args) => {
    const store = renders.getStore();
    if (!store) return fn(...args);
    if (!store.has(fn)) store.set(fn, []);
    const entries = store.get(fn);
    const found = entries.find(entry => entry.args.length === args.length && entry.args.every((arg, i) => Object.is(arg, args[i])));
    if (found) return found.value;
    const value = fn(...args);
    entries.push({ args, value });
    return value;
  };
}
const render = fn => renders.run(new Map(), fn);
const emptyPage = { page_size: 100, total: 0, items: [], page: 1 };

test("only explicit zeroes from a concurrent authorized navigation read can suppress expensive history reads", async () => {
  const calls = [];
  let summary;
  const api = workspace([P.dashboardRead, P.locationsRead, P.usersRead], {
    react: { cache: renderCache },
    "./rpc": { callPlatformAdminRpc: async name => {
      calls.push(name);
      if (name === "get_platform_admin_work_queues") {
        if (summary instanceof Error) throw summary;
        return summary;
      }
      if (name === "get_salon_verification_requests") return [
        { salon_id: "s", id: "old", attempt: 1, status: "waiting" },
        { salon_id: "s", id: "latest", attempt: 2, status: "approved" },
      ];
      return [{ id: "claim", status: "waiting", salon_name: "Salon" }];
    } },
    "./users": { searchPlatformAdminUsers: async () => { calls.push("users"); return emptyPage; } },
  });
  const both = () => render(() => Promise.all([api.loadAdminNavigationCounts(), api.loadAdminDashboardWorkspace()]));
  summary = { claims: 0, verification: 0, pending_deletion: 0 };
  const [counts, queues] = await both();
  assert.equal(counts["/admin/claims"], 0);
  assert.deepEqual(queues.map(source => [source.kind, source.items.length, source.error]),
    [["claims", 0, null], ["verification", 0, null], ["pending_deletion", 0, null]]);
  assert.deepEqual(calls.splice(0), ["get_platform_admin_work_queues"]);
  for (summary of [{ claims: 1, verification: 1, pending_deletion: 1 }, {}, { claims: null }, new Error("offline")]) {
    const [, sources] = await both();
    assert.deepEqual(calls.splice(0).sort(), ["get_business_claim_requests", "get_platform_admin_work_queues", "get_salon_verification_requests", "users"]);
    assert.equal(sources.find(source => source.kind === "claims").items.length, 1);
    assert.equal(sources.find(source => source.kind === "verification").items.length, 0, "latest attempt is still authoritative");
  }
  await render(() => api.loadAdminDashboardWorkspace());
  assert.deepEqual(calls.sort(), ["get_business_claim_requests", "get_salon_verification_requests", "users"]);
});

test("the dashboard shares inbox and exact moderation/recovery counts with navigation without sharing actors across renders", async () => {
  const reads = [];
  let clientReads = 0;
  const client = { from(table) {
    const request = { table };
    reads.push(request);
    return {
      count: 2,
      select(columns, options) { Object.assign(request, { columns, ...options }); return this; },
      in(key, values) { request[key] = values; return this; },
      neq() { return this; }, eq() { return this; }, order() { return this; },
      range(start, end) {
        request.range = [start, end];
        const safety = table === "post_safety_cases", count = safety ? 500 : 501;
        const data = Array.from({ length: count }, (_, i) => ({
          id: String(i), reason: "reason", source_type: "post", request_type: "recovery", status: safety ? "pending" : "open",
        })).slice(start, end + 1);
        return { count: request.count === "exact" ? count : null, data };
      },
    };
  } };
  const api = workspace([], {
    react: { cache: renderCache },
    "./auth": { getCurrentPlatformAdminContext: async () => renders.getStore().get("actor") },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => { clientReads++; return client; } },
    "./rpc": { callPlatformAdminRpc: async name => {
      assert.equal(name, "dashboard_open_support_inbox");
      reads.push({ table: "inbox", status: "open" });
      return { items: [], counts: { new: 0, in_progress: 0 } };
    } },
    "./inbox": { listSupportInbox: async params => {
      reads.push({ table: "inbox", ...params });
      return { ...emptyPage, counts: { new: 0, in_progress: 0 } };
    } },
    "./reports": { searchPlatformAdminReports: async () => emptyPage },
  });
  const run = (permissions, fn) => render(() => {
    renders.getStore().set("actor", { userId: String(permissions.length), permissions });
    return fn();
  });
  const permissions = [P.dashboardRead, P.reportsRead, P.recoveryRead, P.inboxRead];
  const [[sources, counts], [restrictedSources, restrictedCounts]] = await Promise.all([
    run(permissions, () => Promise.all([api.loadAdminDashboardWorkspace(), api.loadAdminNavigationCounts()])),
    run([P.dashboardRead], () => Promise.all([api.loadAdminDashboardWorkspace(), api.loadAdminNavigationCounts()])),
  ]);
  assert.deepEqual(restrictedSources, []);
  assert.deepEqual(restrictedCounts, {});
  assert.equal(clientReads, 2, "the two renders never share client state");
  assert.equal(counts["/admin/post-safety"], 500);
  assert.equal(counts["/admin/recovery"], 501);
  assert.equal(counts["/admin/inbox"], 0);
  assert.equal(sources.find(source => source.kind === "recovery").items.length, 501);
  assert.equal(sources.find(source => source.kind === "post_safety").items.length, 500);
  assert.deepEqual(reads.filter(row => row.table === "inbox").map(row => row.status), ["open"]);
  assert.deepEqual(reads.filter(row => row.table === "post_safety_cases").map(row => row.range), [[0, 499]]);
  assert.deepEqual(reads.filter(row => row.table === "account_recovery_requests").map(row => row.range), [[0, 499], [500, 999]]);
  reads.length = 0;
  await run(permissions, () => api.loadAdminNavigationCounts());
  assert.ok(reads.filter(row => row.table !== "inbox").every(row => row.head && !row.range));
  assert.deepEqual(reads.filter(row => row.table === "inbox"), [{ table: "inbox", pageSize: "1" }]);
  reads.length = 0;
  await run(permissions, () => api.loadAdminDashboardWorkspace());
  assert.ok(reads.every(row => !row.head && !row.count), "standalone page requests no aggregate");
});

test("a failed shared read keeps a working badge but never disguises missing rows as an empty queue", async () => {
  const api = workspace([P.dashboardRead, P.recoveryRead, P.inboxRead], {
    react: { cache: renderCache },
    "./rpc": { callPlatformAdminRpc: async () => { throw Error("inbox history unavailable"); } },
    "./inbox": { listSupportInbox: async params => {
      if (params.status) throw Error("inbox history unavailable");
      return { ...emptyPage, counts: { new: 4, in_progress: 2 } };
    } },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({
      from: () => ({ select: (_, options) => options.head ? { in: () => ({ count: 5 }) } :
        { in() { return this; }, order() { return this; }, range() { return { error: true }; } } }),
    }) },
  });
  const [counts, sources] = await render(() => Promise.all([api.loadAdminNavigationCounts(), api.loadAdminDashboardWorkspace()]));
  assert.deepEqual(counts, { "/admin/inbox": 6, "/admin/recovery": 5 });
  assert.ok(sources.every(source => source.error));
  assert.deepEqual(queue(sources).byKind, {});
});

test("exact review totals survive short service ranges and missing aggregates fall back to independent counts", async () => {
  for (const available of [true, false]) {
    const starts = [];
    let head = 0;
    const size = available ? 3 : 501;
    const all = Array.from({ length: size }, (_, i) => ({ id: "id" + i, request_type: "account", status: "open" }));
    const api = workspace([P.dashboardRead, P.recoveryRead], {
      react: { cache: renderCache },
      "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({
        from: () => ({ select: (_, options) => {
          if (options.head) { head++; return { in: () => ({ count: size }) }; }
          return {
            in() { return this; }, order() { return this; },
            range(start, end) {
              starts.push(start);
              return { data: all.slice(start, available ? start + 2 : end + 1), count: available ? size : null };
            },
          };
        } }),
      }) },
    });
    const [counts, sources] = await render(() => Promise.all([api.loadAdminNavigationCounts(), api.loadAdminDashboardWorkspace()]));
    assert.equal(counts["/admin/recovery"], size);
    assert.equal(head, available ? 0 : 1);
    assert.deepEqual(starts, available ? [0, 2] : [0, 500]);
    assert.deepEqual(sources[0].items.map(row => row.id), all.map(row => row.id));
  }
});

test("selection filters, ordering and pagination preserve full source counts and deterministic ties", () => {
  const rows = Array.from({ length: 13 }, (_, i) => item("recovery", "r" + String(i).padStart(2, "0"), {
    priority: i === 11 ? "urgent" : "normal", assignedUserId: i === 11 ? "me" : null,
    createdAt: i === 12 ? "" : new Date(now - Math.floor(i / 2) * 86400000).toISOString(),
  }));
  const sources = [source("recovery", ...rows), source("cases", item("cases", "extra"))];
  const filtered = queue(sources, { kind: "recovery", page: "99", sort: "newest" });
  assert.deepEqual(filtered.items.map(row => row.id), ["r10", "r11", "r12"]);
  assert.equal(filtered.page, 2);
  assert.deepEqual(filtered.counts, { all: 13, mine: 1, urgent: 1, overdue: 8 });
  assert.equal(filtered.byKind.cases, 1);
  assert.equal(queue(sources, { kind: "recovery" }).items[0].id, "r11");
  assert.equal(queue(sources, { kind: "recovery", sort: "oldest" }).items[0].id, "r12");
});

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
