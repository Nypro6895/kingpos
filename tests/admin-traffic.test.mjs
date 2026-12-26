import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transformSync } from "esbuild";

function load(file, dependencies = {}, env = {}) {
  const module = { exports: {} };
  const { code } = transformSync(readFileSync(file, "utf8"), { loader: "ts", format: "cjs" });
  new Function("module", "require", "process", code)(module, name => {
    assert.ok(Object.hasOwn(dependencies, name), name);
    return dependencies[name];
  }, { env });
  return module.exports;
}

const permissions = load("types/platform-admin.ts");
const P = permissions.PLATFORM_ADMIN_PERMISSIONS;
const model = load("lib/admin-traffic.ts", { "@/types/platform-admin": permissions });
const owner = { roleSlug: "platform_owner", permissions: [P.access, P.dashboardRead] };

test("app, installed web app and browser totals account for every channel exactly once", () => {
  const channels = Object.keys(model.trafficSources).map(label => ({ label, count: 2 }));
  assert.deepEqual(model.trafficSourceTotals({ channels }), { apps: 6, browsers: 14, installedWeb: 2 });
});

function endpoint(actor = owner, result = {}, online = false, enabled = true) {
  const calls = [];
  const { GET } = load(online ? "app/api/admin/traffic/online/route.ts" : "app/api/admin/traffic/route.ts", {
    "@/types/platform-admin": permissions,
    "@/lib/admin-traffic": model,
    "@/lib/platform-admin/auth": { getVerifiedPlatformAdminContext: async () => actor },
    "@/lib/supabase/server": { createAuthenticatedSupabaseServerClient: async () => ({
      rpc(name, args) {
        calls.push([name, args]);
        return { abortSignal: async () => result };
      },
    }) },
  }, { REYLUMI_TRAFFIC_ENABLED: enabled ? "1" : "0" });
  return { calls, get: (query = "") => GET(new Request("https://example.invalid/api/admin/traffic" + query)) };
}

test("traffic requires the active owner context and both Admin permissions on each request", async () => {
  for (const actor of [null, { ...owner, permissions: [P.access] }, { ...owner, permissions: [P.dashboardRead] },
    ...["support_agent", "operations_admin", "auditor", "moderator"].map(roleSlug => ({ ...owner, roleSlug }))]) {
    const api = endpoint(actor);
    const response = await api.get();
    assert.equal(response.status, 403);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    assert.equal(api.calls.length, 0);
  }
});

test("bounded traffic query reaches the owner RPC using the signed-in client", async () => {
  const data = { period: "week", offset: 1, buckets: [] };
  const api = endpoint(owner, { data });
  for (const query of ["?period=__proto__", "?period=toString", "?period=year", "?offset=-1", "?offset=401", "?offset=1e2"]) {
    assert.equal((await api.get(query)).status, 400);
  }
  const response = await api.get("?period=week&offset=1");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /private, no-store/);
  assert.deepEqual((await response.json()).report, data);
  assert.deepEqual(api.calls, [["read_platform_traffic", { p_period: "week", p_offset: 1 }]]);
});

test("missing, denied, stale or failed reports never become fabricated zero counts", async () => {
  for (const [result, status] of [[{}, 503], [{ data: { period: "day", offset: 0, buckets: [] } }, 503],
    [{ error: { code: "42501", message: "private" } }, 403], [{ error: { code: "22023" } }, 400],
    [{ error: { code: "42883", message: "private" } }, 503]]) {
    const response = await endpoint(owner, result).get();
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private|members|guests/);
  }
});

const directoryOwner = { ...owner, permissions: [...owner.permissions, P.usersRead] };
const row = { id: "10000000-0000-4000-8000-000000000001", name: "Member", channel: "ios",
  location: "Madison, WI, US", seenAt: "2026-12-26T04:59:30Z" };
const directory = { asOf: "2026-12-26T05:00:00Z", total: 1, items: [row] };

test("online names require an owner, Users and Dashboard read rights and enabled collection", async () => {
  for (const actor of [null, owner, { ...owner, permissions: [P.access, P.usersRead] },
    { ...owner, permissions: [P.usersRead, P.dashboardRead] }, { ...directoryOwner, roleSlug: "operations_admin" },
    { ...directoryOwner, roleSlug: "support_agent" }, directoryOwner]) {
    const api = endpoint(actor, { data: directory }, true, actor !== directoryOwner);
    const response = await api.get();
    assert.equal(response.status, 403);
    assert.equal(api.calls.length, 0);
    assert.doesNotMatch(await response.text(), /Madison|Member/);
  }
});

test("online roster rejects history and arbitrary member selectors, restricts offsets and strips private fields", async () => {
  const api = endpoint(directoryOwner, { data: { ...directory, total: 51, secret: "private",
    items: [{ ...row, email: "private", auth_user_id: "private", session_key: "private" }] } }, true);
  for (const query of ["?period=day", "?user=1", "?offset=0&offset=50", "?offset=1", "?offset=-50", "?offset=1000050"]) {
    assert.equal((await api.get(query)).status, 400);
  }
  const response = await api.get("?offset=50");
  assert.equal(response.status, 200);
  assert.deepEqual(api.calls, [["read_platform_traffic_online", { p_offset: 50 }]]);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { ...directory, total: 51 });
});

test("invalid or expired rows and permission loss never disclose names", async () => {
  for (const item of [{ ...row, seenAt: "2026-12-26T04:55:00Z" }, { ...row, id: "/other" }, { ...row, channel: "constructor" }]) {
    const response = await endpoint(directoryOwner, { data: { ...directory, items: [item] } }, true).get();
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /Madison/);
  }
  const result = await endpoint(directoryOwner, { error: { code: "42501" }, data: directory }, true).get();
  assert.equal(result.status, 403);
  assert.doesNotMatch(await result.text(), /Madison/);
});

test("Chicago labels distinguish fall-back hours and earlier missing buckets from measured zeros", () => {
  const first = "2026-11-01T06:00:00Z", next = "2026-11-01T07:00:00Z";
  assert.notEqual(model.trafficLabel("hour", first), model.trafficLabel("hour", next));
  const report = { coverageStart: next, start: first, end: "2026-11-01T08:00:00Z", asOf: "2026-11-01T07:22:00Z",
    period: "hour", buckets: [{ start: first }, { start: next }] };
  assert.equal(model.measuredBucket(report, 0), false);
  assert.equal(model.measuredBucket(report, 1), true);
  assert.equal(model.measuredBucket({ ...report, coverageStart: null }, 1), false);
  assert.match(model.trafficRange(report), /1:22/);
  assert.match(model.trafficLabel("month", "2026-12-01T05:00:00Z"), /Nov/);
});
