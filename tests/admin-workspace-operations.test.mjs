import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import ts from "typescript";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";

const admin = "app/(app)/admin/";
function load(file, dependencies = {}) {
  const output = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("exports", "require", output)(exports, name => name === "react/jsx-runtime" ? jsxRuntime : dependencies[name] ?? {});
  return exports;
}

test("audit uses Chicago calendar days, including both DST transitions", async () => {
  const audit = load("lib/platform-admin/audit.ts", {
    "@/lib/ticket-day-bounds": load("lib/ticket-day-bounds.ts"),
    "@/lib/platform-admin/validation": { parseAdminSearchParams: () => ({}) },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: (_rpc, args) => args },
  });
  for (const [day, hour, hours] of [["2026-03-08", "06", 23], ["2026-11-01", "05", 25], ["2026-12-21", "06", 24]]) {
    const range = await audit.searchPlatformAdminAuditLogs({ from: day, to: day });
    assert.equal(range.p_from, day + "T" + hour + ":00:00.000Z");
    assert.equal(Date.parse(range.p_to) - Date.parse(range.p_from), hours * 3600000);
  }
  await assert.rejects(audit.searchPlatformAdminAuditLogs({ from: "2026-02-30" }), /Invalid audit date/);
});

test("support detail routes restore list state and never accept an external return path", () => {
  const { supportQueueHref } = load(admin + "reports/queue-navigation.ts");
  const query = { page: "2", pageSize: "50", q: "A&B", status: "new", priority: "high", assigned: "me", next: "https://example.test", compose: "1" };
  for (const queue of ["inbox","reports"]) {
    const detail = new URL(supportQueueHref(queue, query, "item"), "https://fixture.test");
    assert.equal(detail.pathname, "/admin/" + queue + "/item");
    assert.equal(detail.searchParams.get("q"), query.q);
    assert.equal(detail.searchParams.has("assigned"), queue === "reports");
    assert(!detail.searchParams.has("next") && !detail.searchParams.has("compose"));
    assert.equal(supportQueueHref(queue, Object.fromEntries(detail.searchParams)), "/admin/" + queue + detail.search);
  }
});

test("dashboard claim requests use the claim decision action and reject stale or unrelated requests", async () => {
  const id = "b3a84326-4e12-4c79-b933-b4bbbec83dd3";
  const types = load("types/platform-admin.ts");
  const permissions = types.PLATFORM_ADMIN_PERMISSIONS;
  const decisions = [];
  let status = "waiting";
  const actions = load(admin + "dashboard/actions.ts", {
    "next/cache": { revalidatePath() {} },
    "@/types/platform-admin": types,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async p => {
      assert.equal(p, permissions.locationsUpdateStatus);
      return { permissions: [p] };
    } },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: async name => {
      assert.match(name, /^get_(business_claim|salon_verification)_requests$/);
      return [{ id, status }];
    } },
    "@/lib/platform-admin/validation": load("lib/platform-admin/validation.ts", { "@/types/platform-admin": types }),
    "@/app/claim/actions": { reviewBusinessClaimAction: async form => { decisions.push(Object.fromEntries(form)); return { error: null }; } },
  });
  const form = new FormData();
  Object.entries({ kind:"claims", request_id:id, decision:"needs_info", reason:"Provide a lease", internal_note:"Internal only" })
    .forEach(([key,value]) => form.set(key,value));
  assert.equal((await actions.reviewDashboardRequestAction(form)).ok, true);
  assert.deepEqual(decisions, [Object.fromEntries(form)]);
  form.set("kind","verification");
  assert.equal((await actions.reviewDashboardRequestAction(form)).ok, false);
  form.set("kind","claims"); status = "approved";
  assert.equal((await actions.reviewDashboardRequestAction(form)).ok, false);
  assert.equal(decisions.length, 1);
});

const { PLATFORM_ADMIN_PERMISSIONS: permissions } = load("types/platform-admin.ts");
const passthrough = ({ children }) => children ?? null;
const ui = {
  hasAdminPermission: (actor, key) => actor.permissions.includes(key),
  AdminSection: passthrough, AdminPageHeader: passthrough, Pagination: passthrough, SearchForm: passthrough,
  StatusBadge: ({ value }) => value, EmptyState: ({ title }) => title, formatAdminDateTime: value => value,
  SelectInput: ({ label }) => label, TextInput: passthrough, SubmitButton: passthrough, TextArea: passthrough,
};
const pageDeps = {
  "next/link": { default: passthrough },
  "@/components/experience-page": { withExperiencePage: page => page },
  "@/lib/platform-admin/permissions": { PLATFORM_ADMIN_PERMISSIONS: permissions },
  "../_components/admin-ui": ui, "@/app/(app)/admin/_components/admin-ui": ui,
};

test("create-only support agents have no assignment control or assignee lookup", async () => {
  const actor = { permissions: [permissions.reportsRead, permissions.reportsCreate] };
  let lookups = 0;
  const page = load(admin + "reports/page.tsx", {
    ...pageDeps,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async () => actor },
    "@/lib/platform-admin/reports": { searchPlatformAdminReports: async () => ({ items: [], total: 0 }) },
    "@/app/(app)/admin/_components/optional-section": { loadOptionalAdminSection: async fn => ({ data: await fn() }) },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: async () => { lookups++; return []; } },
    "@/app/(app)/admin/_components/action-form": { AdminActionForm: passthrough },
    "../_components/case-subject-picker": { CaseSubjectPicker: passthrough },
    "../_components/entity-picker": { EntityPicker: passthrough },
    "./queue-navigation": load(admin + "reports/queue-navigation.ts"),
  }).default;
  const render = async () => renderToStaticMarkup(await page({ searchParams: Promise.resolve({ compose: "1" }) }));
  assert.doesNotMatch(await render(), /Assign to/);
  assert.equal(lookups, 0);
  actor.permissions.push(permissions.reportsAssign);
  assert.match(await render(), /Assign to/);
  assert.equal(lookups, 1);
});

test("a direct claim or verification link resolves only that request even with a matching salon name", async () => {
  const requests = ["First", "Second"].map((label,index) => ({
    id: label.toLowerCase(), salon_name: "Example", address: label + " address", salon_id: "salon-" + index,
    status: index ? "approved" : "waiting", events: [], attachments: [], created_at: "2026-12-22", attempt: 1,
  }));
  for (const queue of ["claims","verification"]) {
    const page = load(admin + queue + "/page.tsx", {
      ...pageDeps,
      "@/lib/platform-admin/auth": { requirePlatformAdmin: async () => ({ permissions: [permissions.locationsRead] }) },
      "@/components/salon-member-badge": { SalonName: ({name}) => name },
      "@/lib/admin-review-queue": load("lib/admin-review-queue.ts"),
      "@/lib/platform-admin/validation": load("lib/platform-admin/validation.ts"),
      "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({ rpc: async () => ({ data: requests }) }) },
    }).default;
    const render = async id => renderToStaticMarkup(await page({ searchParams: Promise.resolve({ case:id, page:"4", status:"waiting", q:"First" }) }));
    const selected = await render("second");
    assert.match(selected, /Second address/);
    assert.doesNotMatch(selected, /First address/);
    assert.match(await render("absent"), /unavailable/);
  }
});

test("support and review forms preserve drafts, require preview or confirmation, and keep notes private", async () => {
  const boundaries = {
    "next/navigation": "export const useRouter = () => ({ refresh() { window.refreshes++; } });",
    "./actions": "export const sendSupportReplyAction = window.submitForm, addSupportNoteAction = window.submitForm;",
    "@/app/claim/actions": "export const reviewBusinessClaimAction = window.submitForm, businessClaimAttachmentAction = () => {};",
    "@/app/settings/salon-verification-actions": "export const reviewSalonVerificationAction = window.submitForm;",
  };
  const bundle = await build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { SupportComposer } from "./app/(app)/admin/inbox/support-composer";
      import { InboxRefresh } from "./app/(app)/admin/inbox/inbox-refresh";
      import { ClaimReviewControls } from "./app/(app)/admin/claims/review-controls";
      import { VerificationReviewForm } from "./app/(app)/admin/verification/review-form";
      const root = createRoot(document.getElementById("fixture"));
      window.renderForms = (ready, blocked = false) => root.render(<>
        <InboxRefresh/>
        <SupportComposer key={String(ready) + blocked} threadId="thread" recipient="guest@example.test" from="help@example.test" canManage canReply emailReady={ready} blocked={blocked}/>
        <ClaimReviewControls requestId="claim" canApprove salon="Sample salon" applicant="Example" waitingForReply={false}/>
        <VerificationReviewForm requestId="verification" salon="Sample salon" status="waiting"/>
      </>);
      window.renderForms(true);
    ` },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "isolated-operation-transport", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(boundaries, args.path) ? { path: args.path, namespace: "fixture" } : null);
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: boundaries[args.path] }));
    } }],
  });
  const executablePath = [process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", chromium.executablePath()].find(p => p && existsSync(p));
  assert(executablePath, "Installed Chromium browser required");
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().url() === "https://fixture.test/" ? route.fulfill({
      contentType:"text/html", body:'<!doctype html><div id="fixture"></div>',
    }) : route.abort());
    await page.goto("https://fixture.test/");
    await page.evaluate(() => {
      window.saved = []; window.refreshes = 0;
      window.setInterval = handler => { window.tick = handler; return 1; };
      window.submitForm = async form => { window.saved.push(Object.fromEntries(form)); return { ok:true, error:null, message:"Saved" }; };
    });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const action = page.locator("select");
    const text = page.locator("textarea").first();
    const button = name => page.getByRole("button", { name, exact:true });
    assert.equal(await action.inputValue(), "email_reply");
    await text.fill("Customer reply");
    assert(await button("Send email reply").isDisabled());
    await action.selectOption("note");
    assert.equal(await text.inputValue(), "");
    await text.fill("Private notes");
    await action.selectOption("manual_reply");
    assert.equal(await text.inputValue(), "");
    await action.selectOption("email_reply");
    assert.equal(await text.inputValue(), "Customer reply");
    await page.evaluate(() => { document.activeElement.blur(); window.tick(); });
    assert.equal(await page.evaluate(() => window.refreshes), 0);
    await button("Preview reply").click();
    assert.equal(await page.getByText("Private notes").count(), 0);
    await button("Send email reply").click();
    await page.waitForFunction(() => window.saved.length === 1);
    assert.equal(await page.evaluate(() => window.saved[0].body), "Customer reply");
    await action.selectOption("note");
    assert.equal(await text.inputValue(), "Private notes");
    await button("Save internal note").click();
    await page.waitForFunction(() => window.saved.length === 2);
    assert.equal(await page.evaluate(() => window.saved[1].kind), "note");
    await page.evaluate(() => window.renderForms(false));
    await page.waitForFunction(() => document.querySelector('option[value="email_reply"]').disabled);
    assert.equal(await action.inputValue(), "note");
    await page.getByLabel("Explanation for the applicant").fill("Send a lease");
    await page.getByLabel("Internal note (optional)").fill("Do not disclose");
    const prompts = [];
    page.on("dialog", async dialog => {
      prompts.push(dialog.message());
      if (prompts.length === 1) await dialog.dismiss(); else await dialog.accept();
    });
    await button("Request information").click();
    assert.equal(await page.evaluate(() => window.saved.length), 2);
    assert(!prompts[0].includes("Do not disclose"));
    await button("Request information").click();
    await page.waitForFunction(() => window.saved.length === 3);
    assert.equal(await page.evaluate(() => window.saved[2].decision), "needs_info");
    await button("Block verification requests").click();
    assert.equal(prompts.length, 2);
    await page.getByLabel("Explanation visible to the applicant").fill("Incomplete evidence");
    await button("Block verification requests").click();
    await page.waitForFunction(() => window.saved.length === 4);
    assert.equal(await page.evaluate(() => window.saved[3].decision), "blocked");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test("desktop and mobile navigation keep the same permitted destinations and account controls", () => {
  const menus = [];
  const { AdminShell } = load(admin + "_components/admin-ui.tsx", {
    ...pageDeps,
    react: { useId: () => "brand" },
    "./admin-navigation": { AdminNavigation: ({ items, children }) => {
      menus.push(items.map(item => item.href));
      return children ?? null;
    } },
    "./admin-topbar": { AdminTopbar: passthrough },
    "../dashboard/dashboard-icons": { DashboardIcon: () => null },
    "@/app/account/logout-button": { LogoutButton: passthrough },
  });
  const render = context => {
    menus.length = 0;
    const html = renderToStaticMarkup(AdminShell({ context: { ...context, roleName: "Test role" } }));
    assert.equal(menus.length, 2);
    assert.deepEqual(menus[0], menus[1]);
    assert.equal(html.match(/Sign out/g)?.length, 2);
    return menus[0];
  };
  const full = render({ roleSlug: "platform_owner", permissions: Object.values(permissions) });
  assert.equal(full[0], "/admin");
  assert.equal(new Set(full).size, 20);
  assert.equal(full[1], "/admin/traffic");
  assert.deepEqual(render({ roleSlug: "operations_admin", permissions: [permissions.access, permissions.dashboardRead] }), ["/admin"]);
  assert.ok(!render({ roleSlug: "platform_owner", permissions: [permissions.access] }).includes("/admin/traffic"));
  const reviewer = render({ roleSlug: "reviewer", permissions: [permissions.access, permissions.locationsRead] });
  assert.deepEqual(reviewer, ["/admin/locations", "/admin/attention", "/admin/claims", "/admin/verification"]);
  assert.deepEqual(render({ roleSlug:"support", permissions:[permissions.access, permissions.inboxRead] }), ["/admin/inbox"]);
});

test("global search distinguishes namesakes without adding contact details or querying forbidden sources", async () => {
  const actor = { permissions: [permissions.access, permissions.usersRead] };
  let businessReads = 0;
  const ids = ["a1234567-1111-4111-8111-111111111111", "b1234567-1111-4111-8111-111111111111"];
  const { GET } = load(admin + "dashboard/search/route.ts", {
    "next/server": { NextResponse: { json: (data, options) => ({ ...data, options }) } },
    "@/types/platform-admin": { PLATFORM_ADMIN_PERMISSIONS: permissions },
    "@/lib/platform-admin/auth": { getCurrentPlatformAdminContext: async () => actor },
    "@/lib/platform-admin/users": { searchPlatformAdminUsers: async () => ({ items: ids.map(id => ({
      id, display_name: "Alex", status: "suspended", email: "private@example.invalid",
    })) }) },
    "@/lib/platform-admin/business-workspace": { getBusinessWorkspace: async () => { businessReads++; throw Error("unavailable"); } },
  });
  const run = () => GET({ nextUrl: new URL("https://fixture.test/admin/dashboard/search?q=Alex") });
  const result = await run();
  assert.equal(result.options.headers["Cache-Control"], "private, no-store");
  assert.equal(result.groups.length, 1);
  assert.equal(businessReads, 0);
  assert.deepEqual(result.groups[0].items.map(item => item.detail), ["suspended · a1234567", "suspended · b1234567"]);
  assert.doesNotMatch(JSON.stringify(result.groups), /private@/);
  actor.permissions.push(permissions.locationsRead);
  const partial = await run();
  assert.equal(partial.groups[0].items.length, 2);
  assert.equal(partial.groups[1].unavailable, true);
  actor.permissions.length = 0;
  assert.equal((await run()).options.status, 403);
});

test("dashboard activity rechecks each permission before lookup, limits fields and never caches a response", async () => {
  let reads = 0;
  let fail = false;
  const actor = { permissions: [] };
  const { GET } = load(admin + "dashboard/activity/route.ts", {
    "next/server": { NextResponse: { json: (body, options) => ({ body, options }) } },
    "@/types/platform-admin": { PLATFORM_ADMIN_PERMISSIONS: permissions },
    "@/lib/platform-admin/auth": { getCurrentPlatformAdminContext: async () => actor },
    "@/lib/platform-admin/audit": { searchPlatformAdminAuditLogs: async input => {
      assert.deepEqual(input, { pageSize: "8" });
      reads++;
      if (fail) throw new Error("internal query error");
      return { items: Array.from({ length: 10 }, (_, id) => ({
        id, action: "update_status", reason: "verified", before_data: { active: false }, after_data: { active: true },
        metadata: "internal", request_id: "internal", actor_user_id: "actor",
        actor: { id: "actor", display_name: "Reviewer", extra: "internal" },
      })) };
    } },
  });
  const required = [permissions.access, permissions.dashboardRead, permissions.auditRead];
  async function run(status) {
    const response = await GET();
    assert.equal(response.options.status ?? 200, status);
    assert.equal(response.options.headers["Cache-Control"], "private, no-store");
    assert.doesNotMatch(JSON.stringify(response.body), /internal/);
    return response.body;
  }
  for (const missing of required) {
    actor.permissions = required.filter(value => value !== missing);
    await run(403);
  }
  assert.equal(reads, 0);
  actor.permissions = [...required];
  const { items } = await run(200);
  assert.equal(items.length, 8);
  assert.deepEqual(items[0].actor, { id: null, display_name: "Reviewer" });
  assert.equal(items[0].after_data.active, true);
  actor.permissions.push(permissions.usersRead);
  assert.equal((await run(200)).items[0].actor.id, "actor");
  fail = true;
  await run(503);
  assert.equal(reads, 3);
});

test("support lookup checks each permission, separates namesakes and never returns message or contact contents", async () => {
  const required = [permissions.access, permissions.inboxRead, permissions.inboxManage, permissions.recoveryManage, permissions.usersReadSensitive];
  const actor = { permissions: [] };
  let reads = 0;
  const rows = ["a1111111","b2222222"].map(id => ({
    id: id + "-1234-4567-8234-123456789012", customer_name: "Same name", status: "new",
    customer_email: "private@example.invalid", message: "Private request", preview: "Private preview",
  }));
  const { GET } = load(admin + "lookup/route.ts", {
    "next/server": { NextResponse: { json: (data, options) => ({ ...data, options }) } },
    "@/lib/platform-admin/permissions": { PLATFORM_ADMIN_PERMISSIONS: permissions },
    "@/lib/platform-admin/auth": { getCurrentPlatformAdminContext: async () => actor },
    "@/lib/platform-admin/inbox": {
      listSupportInbox: async ({ q, pageSize }) => { reads++; assert.equal(q, "Same"); assert.equal(pageSize, "10"); return { items: rows }; },
      getSupportThread: async id => { reads++; assert.equal(id, rows[1].id); return { thread: rows[1], messages: ["Private"] }; },
    },
  });
  const run = q => GET({ nextUrl: new URL("https://fixture.test/admin/lookup?kind=support&q=" + q) });
  for (const missing of required) {
    actor.permissions = required.filter(p => p !== missing);
    assert.equal((await run("Same")).options.status, 403);
  }
  assert.equal(reads, 0);
  actor.permissions = required;
  assert.deepEqual((await run("a")).items, []);
  assert.equal(reads, 0);
  const result = await run("Same");
  assert.equal(result.items.length, 2);
  assert.notEqual(result.items[0].label, result.items[1].label);
  assert.deepEqual((await run(rows[1].id)).items, [result.items[1]]);
  assert.equal(result.options.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(Object.keys(result.items[0]).sort(), ["id", "label"]);
  assert.doesNotMatch(JSON.stringify(result.items), /private|preview|customer_email/i);
  assert.equal(reads, 2);
});

test("verification can order by the submission date shown to reviewers without changing the claims default", () => {
  const { filterAdminReviewQueue } = load("lib/admin-review-queue.ts");
  const rows = [
    { id: "resubmitted", created_at: "2026-01-01", submitted_at: "2026-02-03" },
    { id: "first", created_at: "2026-02-02", submitted_at: null },
  ];
  const options = { page: 1, pageSize: 10 };
  assert.equal(filterAdminReviewQueue(rows, options, () => "").items[0].id,"resubmitted");
  assert.equal(filterAdminReviewQueue(rows, options, () => "", r => r.submitted_at || r.created_at).items[0].id,"first");
});
