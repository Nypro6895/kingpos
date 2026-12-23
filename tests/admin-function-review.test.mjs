import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { transformSync } from "esbuild";

function load(file, deps = {}) {
  const { code } = transformSync(readFileSync(file, "utf8"), { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(name => {
    assert.ok(Object.hasOwn(deps, name), name);
    return deps[name];
  }, module, module.exports);
  return module.exports;
}

const permissions = load("types/platform-admin.ts");
const P = permissions.PLATFORM_ADMIN_PERMISSIONS;

test("tool search uses only permitted destinations and prioritizes the tool name", () => {
  const { matchingAdminTools } = load("lib/admin-tool-search.ts");
  const tools = [{ label: "Payment events", detail: "System" }, { label: "System", detail: "Administration" }];
  assert.deepEqual(matchingAdminTools(tools, "  SysTEM "), [tools[1], tools[0]]);
  assert.deepEqual(matchingAdminTools(tools, "system    event"), [tools[0]]);
  assert.deepEqual(matchingAdminTools(tools.slice(1), "payment"), []);
  assert.deepEqual(matchingAdminTools(tools, "s"), []);
});

test("follow-up ownership is applied after deduplication and before date sorting and pagination", () => {
  const { filterAdminFollowups } = load("lib/admin-followup-model.ts");
  const mark = (id, assignee, due = null) => ({
    target_type: "user", target_id: id, assigned_user_id: assignee, due_at: due, created_at: "2026-01-01",
  });
  const input = [mark("a", "me"), mark("b", "me", "2026-01-02"), mark("c", null), mark("a", "other")];
  const result = (view, assignee) => filterAdminFollowups(input, view, Date.parse("2026-01-03"), { assignee, userId: "me" }).map(row => row.target_id);
  assert.deepEqual(result("all", "mine"), ["b"]);
  assert.deepEqual(result("all", "unassigned"), ["c"]);
  assert.deepEqual(result("overdue", "mine"), ["b"]);
  assert.deepEqual(result("overdue", "unassigned"), []);
  assert.equal(result("all", "all").length, 3);
});

function recovery(allowed = true) {
  const records = Array.from({ length: 106 }, (_, i) => ({
    id: String(i), user_id: "user", status: i < 51 ? "resolved" : "open",
    risk_level: i === 103 ? "critical" : "low", priority: i === 104 ? "urgent" : "normal",
  }));
  const queried = [], selected = [], order = [];
  const client = {
    rpc: async () => ({ data: false }),
    from(table) {
      queried.push(table);
      let items = table === "users" ? [{ id: "user", display_name: "Taylor" }] : records;
      const query = {
        select(columns) { selected.push(columns); return query; },
        in(key, values) { items = items.filter(r => values.includes(r[key])); return query; },
        eq(key, value) { items = items.filter(r => r[key] === value); return query; },
        order(key) { order.push(key); return query; },
        range(first, last) { return { returns: async () => ({ data: items.slice(first, last + 1), count: items.length, error: null }) }; },
        returns: async () => ({ data: items, error: null }),
      };
      return query;
    },
  };
  const { loadAdminRecoveryQueue } = load("lib/account-security-backoffice.ts", {
    "server-only": {}, "@/lib/account-security": { isLoginSecuritySchemaMissing: () => false },
    "@/lib/platform-admin/auth": { getCurrentPlatformAdminContext: async () => ({ permissions: allowed ? [P.recoveryRead] : [] }) },
    "@/lib/platform-admin/permissions": permissions,
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => client },
    "@/lib/users/current-user": { getCurrentKingUser: async () => ({ id: "admin" }) },
  });
  return { loadAdminRecoveryQueue, queried, selected, order };
}

test("recovery filters the complete queue and loads only summary fields for the selected page", async () => {
  const { loadAdminRecoveryQueue: run, queried, selected, order } = recovery();
  const { queue } = await run("pending", 3, 25);
  assert.equal(queue.count, 55);
  assert.equal(queue.rows.length, 5);
  assert.equal(queue.rows[0].name, "Taylor");
  assert.deepEqual(queried, ["account_recovery_requests", "users"]);
  assert.deepEqual(order, ["created_at", "id"]);
  assert.doesNotMatch(selected.join(), /email|phone|details|note|activity|preferences|sessions/);
  assert.equal((await run("urgent", 1, 25)).queue.rows[0].id, "104");
  assert.equal((await run("risk", 1, 25)).queue.rows[0].id, "103");
  assert.equal((await run("all", 1, 25)).queue.count, 106);
  assert.equal((await run("pending", 4, 25)).outOfRange, true);
});

test("recovery access failure blocks all queue reads", async () => {
  const { loadAdminRecoveryQueue, queried } = recovery(false);
  assert.equal((await loadAdminRecoveryQueue("all", 1, 25)).authorized, false);
  assert.deepEqual(queried, []);
});

test("missing or blank advertising limits never become an implicit zero", async () => {
  const writes = [];
  const { saveAdvertisingLimitsAction } = load("app/(app)/admin/advertising/actions.ts", {
    "@/lib/campaign-image-storage": {}, "@/lib/platform-admin/auth": { requirePlatformAdmin: async p => assert.equal(p, P.advertisingManage) },
    "@/lib/platform-admin/permissions": permissions, "@/lib/explore-advertising-rules": {}, "next/cache": { revalidatePath: () => {} },
    "@/lib/explore-advertising": { advertisingClient: () => ({ from: () => ({ upsert: async record => { writes.push(record); return { error: null }; } }) }) },
  });
  const form = new FormData();
  form.set("sessionMinutes", "30"); form.set("minPopupGapSeconds", "8"); form.set("maxPopups", "0");
  assert.equal((await saveAdvertisingLimitsAction(form)).ok, false);
  form.set("maxTotal", " ");
  assert.equal((await saveAdvertisingLimitsAction(form)).ok, false);
  assert.equal(writes.length, 0);
  form.set("maxTotal", "0");
  assert.equal((await saveAdvertisingLimitsAction(form)).ok, true);
  assert.equal(writes.length, 1);
});
