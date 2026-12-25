import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const admin = "app/(app)/admin/";
const id = "10000000-0000-4000-8000-000000000001";
const requestId = "20000000-0000-4000-8000-000000000002";
const updated = "2026-12-25T15:00:00.000Z";
const recipient = "customer@example.invalid";
const pass = ({ children }) => children;
function load(file, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const imports = {
    "react/jsx-runtime": jsx, react: React,
    "next/link": { default: ({ children, href, target }) => React.createElement("a", { href, target }, children) },
    ...dependencies,
  };
  const result = {};
  new Function("exports", "require", source)(result, key => imports[key] ?? {});
  return result;
}
const types = load("types/platform-admin.ts");
const P = types.PLATFORM_ADMIN_PERMISSIONS;

function supportActions({ messages = [], ready = true, failRead = false } = {}) {
  const calls = [];
  const { sendSupportReplyAction, addSupportNoteAction } = load(admin + "inbox/actions.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/platform-admin/permissions": types,
    "@/lib/platform-admin/auth": { requirePlatformAdmin: async permission => {
      calls.push(permission);
      return { userId: id };
    } },
    "@/lib/support-rules": load("lib/support-rules.ts"),
    "@/lib/platform-admin/validation": { assertUuid: value => value, readRequiredFormString: (form, key) => form.get(key) },
    "@/lib/platform-admin/inbox": { getSupportThread: async () => {
      calls.push("read");
      if (failRead) throw new Error("Conversation unavailable.");
      return { thread: { customer_email: recipient, updated_at: updated }, messages };
    } },
    "@/lib/support-email": {
      getSupportEmailConfig: async () => ({}),
      supportEmailReady: () => ready,
      sendSupportEmail: async () => { calls.push("unexpected email"); throw new Error("No transport in this test"); },
    },
    "@/lib/platform-admin/rpc": { callPlatformAdminRpc: async (name, params) => {
      calls.push([name, params.p_request_id]);
      return { should_send: false, status: "sent" };
    } },
  });
  const form = new FormData();
  for (const [key, value] of Object.entries({
    thread_id: id, request_id: requestId, body: "Example text", expected_recipient: recipient, expected_updated_at: "older",
  })) form.set(key, value);
  return { calls, form, send: () => sendSupportReplyAction(form), record: () => addSupportNoteAction(form) };
}

test("a different recipient, concurrent change or failed refresh stops the reply before the send RPC", async () => {
  const stale = supportActions();
  const result = await stale.send();
  assert.equal(result.ok, false);
  assert.equal(result.changedAt, updated);
  assert.deepEqual(stale.calls, [P.inboxReply, "read"]);
  const moved = supportActions();
  moved.form.set("expected_recipient", "other@example.invalid");
  assert.match((await moved.send()).message, /recipient changed/);
  assert.deepEqual(moved.calls, [P.inboxReply, "read"]);
  const failed = supportActions({ failRead: true });
  assert.equal((await failed.send()).ok, false);
  assert.deepEqual(failed.calls, [P.inboxReply, "read"]);
});

test("reviewed and retried replies retain their request ID and use the existing RPC for deduplication", async () => {
  for (const retry of [false, true]) {
    const action = supportActions({ messages: retry ? [{ id: requestId }] : [] });
    if (!retry) action.form.set("expected_updated_at", updated);
    assert.equal((await action.send()).ok, true);
    assert.deepEqual(action.calls, [P.inboxReply, "read", ["prepare_platform_support_reply", requestId]]);
  }
  const offline = supportActions({ ready: false });
  assert.equal((await offline.send()).ok, false);
  assert.deepEqual(offline.calls, [P.inboxReply]);
});

test("notes and external records require inbox management and never call the email provider", async () => {
  for (const kind of ["manual_reply", "note"]) {
    const action = supportActions();
    action.form.set("kind", kind);
    assert.match((await action.record()).message, /No email was sent/);
    assert.deepEqual(action.calls, [P.inboxManage, ["record_platform_support_note", requestId]]);
  }
});

test("recovery shortcuts stay on the correct request and defer session revocation to its full review", () => {
  const { DashboardDetailPanel } = load(admin + "dashboard/dashboard-detail.tsx", {
    "@/types/platform-admin": types, "./dashboard-action-form": { DashboardActionForm: pass },
  });
  const href = "/admin/recovery?case=" + id;
  function render(permissions) {
    const detail = { id, user_id: requestId, request_type: "lost_access", status: "open", risk_level: "high", priority: "normal" };
    return renderToStaticMarkup(React.createElement(DashboardDetailPanel, {
      data: { kind: "recovery", permissions, events: [], detail }, item: { href, reference: "Test" },
    }));
  }
  const view = render([P.recoveryRead]);
  assert.doesNotMatch(view, /Review account security|Save recovery case/);
  const manage = render([P.recoveryRead, P.recoveryManage]);
  assert.ok(manage.includes('href="' + href + '" target="_blank"'));
  assert.match(manage, /Review account security/);
  assert.doesNotMatch(manage, /Secure account sessions|value="secure"/);
});

test("dashboard links distinguish the remaining Chicago day from overdue follow-ups", async () => {
  const { DashboardOperations } = load(admin + "dashboard/dashboard-operations.tsx", {
    "@/types/platform-admin": types,
    "../_components/optional-section": { loadOptionalAdminSection: async fn => ({ data: await fn() }) },
    "@/lib/platform-admin/attention": { getDashboardFollowups: async () => ({ due_today: 8, overdue: 5, total: 10, items: [] }) },
    "./dashboard-secondary": { DashboardQuickActions: () => null },
  });
  const html = renderToStaticMarkup(await DashboardOperations({ userId: id, permissions: [P.usersRead], loadedAt: updated }));
  assert.match(html, /view=today">3 still due today/);
  assert.match(html, /view=overdue">5 overdue/);
  assert.match(html, /view=due">View all due/);
});
