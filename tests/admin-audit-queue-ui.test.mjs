import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const admin = "app/(app)/admin/";
const id = "45000000-1234-4534-9325-000000000001";
const children = ({ children }) => children;
const link = ({ href, children }) => React.createElement("a", { href }, children);

function load(file, dependencies = {}) {
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const imports = { "react/jsx-runtime": jsx, react: React, "next/link": { default: link }, ...dependencies };
  new Function("exports", "require", output)(exports, name => imports[name] ?? {});
  return exports;
}

const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;
const model = load("lib/admin-dashboard-model.ts", { "@/types/platform-admin": types });
const { DashboardWorkspace } = load(admin + "dashboard/dashboard-workspace.tsx", {
  "@/types/platform-admin": types, "@/lib/admin-dashboard-model": model,
  "next/navigation": { useRouter: () => ({}) },
  "@/components/navigation-form": { NavigationForm: children, NavigationSubmitButton: children },
  "./dashboard-action-form": { DashboardActionForm: children },
});

function queueRow(kind, permissions) {
  const filters = model.parseDashboardFilters({});
  const items = [{ kind, id, title: "Sample", href: "/admin", status: "waiting", priority: "normal", createdAt: "2026-12-20T15:00:00Z" }];
  const sources = [{ kind, items, error: null }];
  const queue = model.filterDashboardQueue(sources, filters, id);
  return renderToStaticMarkup(React.createElement(DashboardWorkspace, {
    queue, sources, filters, loadedAt: "2026-12-20T16:00:00Z", userId: id,
    permissions: [P.dashboardRead, model.DASHBOARD_QUEUE_PERMISSIONS[kind], ...permissions],
  }));
}

test("read-only queues offer View without implying a workflow action or assignment", () => {
  for (const kind of model.DASHBOARD_QUEUE_KINDS) {
    const row = queueRow(kind, []);
    assert.match(row, />View<\/button>/);
    assert.doesNotMatch(row, />(Reply|Manage|Take|Review)<\/button>/);
  }
  for (const [kind, permission, label] of [
    ["inbox", P.inboxReply, "Reply"], ["inbox", P.inboxManage, "Manage"],
    ["verification", P.locationsUpdateStatus, "Review"], ["claims", P.locationsUpdateStatus, "Review"],
    ["post_safety", P.reportsUpdate, "Review"], ["cases", P.reportsAssign, "Review"],
    ["cases", P.reportsResolve, "Review"], ["cases", P.reportsUpdate, "Review"],
    ["recovery", P.recoveryManage, "Manage"], ["pending_deletion", P.usersDelete, "Manage"],
  ]) assert.ok(queueRow(kind, [permission]).includes(`>${label}</button>`), kind + " · " + permission);
  assert.match(queueRow("inbox", [P.inboxManage, P.inboxReply]), />Reply<\/button>/);
  assert.match(queueRow("inbox", [P.inboxManage]), />Take<\/button>/);
  assert.doesNotMatch(queueRow("post_safety", [P.reportsAssign]), />Review<\/button>/);
});

test("claim details distinguish a request for information from unverified ownership", () => {
  const { DashboardDetailPanel } = load(admin + "dashboard/dashboard-detail.tsx", {
    "@/types/platform-admin": types, "@/components/salon-member-badge": { SalonName: ({ name }) => name },
    "./dashboard-action-form": { DashboardActionForm: children },
  });
  function claim(status, canApprove, reportId = null) {
    return renderToStaticMarkup(React.createElement(DashboardDetailPanel, {
      item: { href: "/admin/claims?case=" + id, reference: "123" },
      data: { kind: "claims", notes: [], permissions: [P.locationsRead, P.locationsUpdateStatus], canApprove,
        request: { status, id, salon_id: id, salon_name: "Sample", support_report_id: reportId } },
    }));
  }
  const stale = claim("needs_info", false);
  assert.match(stale, /Information already requested/);
  assert.doesNotMatch(stale, /Existing management|Approve application|no longer awaiting a decision|applicant conversation/);
  assert.match(claim("needs_info", false, id), /applicant conversation/);
  const blocked = claim("waiting", false);
  assert.match(blocked, /Approval is unavailable/);
  assert.doesNotMatch(blocked, /Existing management|Approve application/);
  assert.match(claim("waiting", true), /Approve application/);
  assert.match(claim("approved", false), /no longer awaiting a decision/);
});

async function audit({ permissions = [], params = {}, items = [] } = {}) {
  let args, pagination;
  const { default: Page } = load(admin + "audit/page.tsx", {
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async required => {
      assert.equal(required, P.auditRead);
      return { permissions: [P.auditRead, ...permissions] };
    } },
    "@/lib/admin-audit-changes": load("lib/admin-audit-changes.ts"),
    "@/lib/platform-admin/audit": { searchPlatformAdminAuditLogs: async input => {
      args = input;
      return { items, page: 3, page_size: 50, total: 140 };
    } },
    "@/lib/platform-admin/permissions": types, "@/lib/admin-dashboard-model": model,
    "@/components/experience-page": { withExperiencePage: page => page },
    "../_components/entity-picker": { EntityPicker: () => null },
    "@/app/(app)/admin/_components/admin-ui": {
      AdminPageHeader: children, AdminTable: children, SearchForm: children, EmptyState: () => null,
      TextInput: () => null, StatusBadge: () => null, formatAdminDateTime: () => "Date",
      Pagination: ({ query }) => { pagination = query; return null; },
    },
  });
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
  return { html, args, pagination };
}

test("the audit target stays visible even with no results, and clearing it preserves only the other filters", async () => {
  const other = { action: "thread.update", q: "A&B + C", targetType: "support_inbox", actorId: id, from: "2026-12-01", to: "2026-12-22" };
  const { html, args, pagination } = await audit({ params: { ...other, targetId: [id, "ignored"], page: "3", pageSize: "50", next: "//outside.invalid" } });
  assert.deepEqual(pagination, { ...other, targetId: id });
  assert.deepEqual(args, { ...pagination, page: "3", pageSize: "50" });
  assert.ok(html.includes("Target ID</strong> · " + id));
  assert.ok(html.includes('name="targetId"'));
  const url = new URL(html.match(/href="([^"]+)">Clear target ID/)[1].replaceAll("&amp;", "&"), "https://example.invalid");
  assert.equal(url.pathname, "/admin/audit");
  assert.deepEqual(Object.fromEntries(url.searchParams), { ...other, pageSize: "50" });
  assert.doesNotMatch((await audit()).html, /Clear target ID/);
});

test("audit uses the same five permission-checked target links as the dashboard and renders snapshots as text", async () => {
  const targets = [
    ["platform_admin_user", P.usersRead, "users"], ["platform_admin_location", P.locationsRead, "locations"],
    ["platform_admin_business", P.businessesRead, "businesses"], ["platform_admin_report", P.reportsRead, "reports"],
    ["support_inbox", P.inboxRead, "inbox"],
  ];
  const items = [...targets, ["unknown"]].map(([target_type], i) => ({
    id: String(i), target_type, target_id: id, action: "update", before_data: null,
    after_data: { note: "<script>unsafe()</script>" },
  }));
  const denied = await audit({ items });
  assert.doesNotMatch(denied.html, /Open record|<script>/);
  assert.match(denied.html, /No data recorded/);
  assert.match(denied.html, /&lt;script&gt;unsafe\(\)&lt;\/script&gt;/);
  for (const [, permission, route] of targets) {
    const { html } = await audit({ permissions: [permission], items });
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]), [`/admin/${route}/${id}`]);
  }
});

test("audit summarizes changed fields only and preserves the full escaped record", async () => {
  const { adminAuditChanges } = load("lib/admin-audit-changes.ts");
  const before = { role: "old", archived: null, stable: [{ a: 2, b: 1 }] };
  const after = { role: "new", added: false, stable: [{ b: 1, a: 2 }] };
  assert.deepEqual(adminAuditChanges(before, after).map(x => x.key), ["role", "archived", "added"]);
  assert.equal(adminAuditChanges(before, null), null);
  const { html } = await audit({ items: [{ id, action: "edit", before_data: before, after_data: after }] });
  assert.match(html, /<dt[^>]*>role<\/dt>/);
  assert.doesNotMatch(html, /<dt[^>]*>stable<\/dt>/);
  assert.match(html, /Full recorded data/);
  assert.match(html, /stable/);
});

test("plugin directory avoids unrelated system reads, keeps owner checks and loads deposit policy only for its editor", async () => {
  const calls = [];
  let owner = true;
  const record = (name, result = null) => async () => { calls.push(name); return result; };
  const { MarketSystemWorkspace } = load(admin + "market/system-workspace.tsx", {
    "next/navigation": { notFound: () => { throw Error("denied"); } },
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async permission => {
      assert.equal(permission, P.teamManage);
      return { roleSlug: owner ? "platform_owner" : "support_agent" };
    } },
    "@/lib/platform-admin/permissions": types,
    "@/lib/market-payments": { marketPaymentSettings: record("deposits", {}), marketServiceClient: () => ({
      from: name => { calls.push(name); return { select() { return this; }, order() { return this; }, limit: async () => ({ data: [] }) }; },
    }) },
    "@/lib/platform-payment": { paymentConfig: record("payment") },
    "@/lib/twilio-settings": { getTwilioSettings: record("sms") },
    "@/lib/support-email": { getSupportEmailConfig: record("email") },
    "@/lib/market-card-rules": { CARD_PLUGINS: [], cardMoney: () => "USD" },
    "@/lib/market-tax": { loadMarketTaxAdminState: record("tax", { settings: {}, provider: {} }) },
    "./billing-data": { loadMarketBillingAdminState: record("catalog", {
      catalog: [{ plugin_id: "booking-deposit", name: "Booking deposit", version: 1 }],
      settings: { tax_bps: 0, fee_bps: 0, fixed_fee_cents: 0 }, orders: [], ledger: [], refunds: [], receipts: [],
    }) },
  });
  await MarketSystemWorkspace({ section: "plugins" });
  assert.deepEqual(calls.splice(0), ["catalog"]);
  await MarketSystemWorkspace({ section: "plugins", pluginId: "booking-deposit" });
  assert.deepEqual(calls.splice(0), ["catalog", "deposits", "tax"]);
  await MarketSystemWorkspace({ section: "system" });
  assert.deepEqual(calls.splice(0), ["catalog", "payment", "sms", "email", "market_card_purchases", "market_card_events",
    "market_card_invoices", "market_system_audit", "tax"]);
  owner = false;
  await assert.rejects(MarketSystemWorkspace({ section: "plugins" }), /denied/);
  assert.deepEqual(calls, []);
});
