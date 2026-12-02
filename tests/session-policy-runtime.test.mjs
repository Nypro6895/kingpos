import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHmac, timingSafeEqual } from "node:crypto";
import vm from "node:vm";
import test from "node:test";

const require = createRequire(import.meta.url), ts = require("typescript");
function load(file, dependencies, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, Buffer, process: { env: { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://test.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test" } },
    setTimeout: () => ({ unref() {} }), AbortSignal, fetch, ...globals,
    require: name => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } });
  return exports;
}
const sign = value => createHmac("sha256", "test-key").update(value).digest("hex");
const policy = load("lib/supabase/session-policy.ts", { "@/lib/abuse-signals": {
  abuseHash: sign, abuseSigningKey: () => "test-key", verifySignedValue: (value, signature) => /^[a-f0-9]{64}$/.test(signature) && timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(value), "hex")),
} });
const now = 1_800_000_000_000;
const token = (exp = now / 1000 + 3600, id = "session-1") => `header.${Buffer.from(JSON.stringify({ exp, session_id: id })).toString("base64url")}.signature`;

test("Remember is persistent; opt-out remains browser-session-only on every device", () => {
  assert.equal(policy.sessionCookieOptions(true).maxAge, 90 * 86400);
  assert.equal(policy.sessionCookieOptions(false).maxAge, undefined);
  assert.equal(policy.sessionCookieOptions(true).httpOnly, true);
  assert.equal(policy.sessionCookieOptions(true).secure, true);
  const writes = new Map();
  policy.writeLoginPolicy({ set: (name, value, options) => writes.set(name, { value, options }), delete: name => writes.delete(name) }, token(), false);
  assert.equal(writes.get(policy.REMEMBER_LOGIN_COOKIE).value, "0");
  assert.equal(writes.get(policy.REMEMBER_LOGIN_COOKIE).options.maxAge, undefined);
});

test("refresh is required before expiry, after reopening without an access cookie, and for malformed tokens", () => {
  assert.equal(policy.tokenNeedsRefresh(token(), now), false);
  assert.equal(policy.tokenNeedsRefresh(token(now / 1000 + 30), now), true);
  assert.equal(policy.tokenNeedsRefresh(undefined, now), true);
  assert.equal(policy.tokenNeedsRefresh("broken", now), true);
});

test("admin idle expiry does not follow Remember or token refresh", () => {
  const cookie = policy.newAdminSession(token(), now);
  assert.ok(policy.readAdminSession(cookie, token(), now + policy.ADMIN_IDLE_MS - 1));
  assert.equal(policy.readAdminSession(cookie, token(), now + policy.ADMIN_IDLE_MS), null);
  assert.equal(policy.readAdminSession(cookie, token(now / 1000 + 7200), now + policy.ADMIN_IDLE_MS), null);
  assert.equal(policy.touchAdminSession(cookie, token(), now + policy.ADMIN_IDLE_MS), null);
});

test("real activity extends idle time, but never extends the 12-hour admin maximum", () => {
  let cookie = policy.newAdminSession(token(), now);
  for (let elapsed = 20 * 60_000; elapsed < policy.ADMIN_MAX_MS; elapsed += 20 * 60_000) {
    cookie = policy.touchAdminSession(cookie, token(), now + elapsed);
    assert.ok(cookie);
  }
  assert.equal(policy.readAdminSession(cookie, token(), now + policy.ADMIN_MAX_MS), null);
});

test("admin cookies cannot be forged, transferred to another login, or assigned future activity", () => {
  const cookie = policy.newAdminSession(token(), now);
  assert.equal(policy.readAdminSession(cookie.replace("session-1", "session-2"), token(undefined, "session-2"), now), null);
  assert.equal(policy.readAdminSession(cookie, token(undefined, "other-login"), now), null);
  assert.equal(policy.readAdminSession(policy.newAdminSession(token(), now + 1), token(), now), null);
});

function refreshFixture({ remember = "1", failed = false, status = 503, authorization = false, pathname = "/settings", assurance = "allowed" } = {}, globals = {}) {
  let calls = 0;
  let assuranceReads = 0;
  const requestCookies = new Map([["sb-refresh-token", "refresh-old"], ["sb-access-token", token(0)], ["login-id", "login-1"]]);
  if (remember !== undefined) requestCookies.set(policy.REMEMBER_LOGIN_COOKIE, remember);
  const request = { cookies: { get: name => requestCookies.has(name) ? { value: requestCookies.get(name) } : undefined, set: (name, value) => requestCookies.set(name, value) },
    headers: new Headers(authorization ? { authorization: "Bearer external" } : {}), nextUrl: { pathname } };
  const module = load("lib/supabase/refresh-session.ts", {
    "@supabase/supabase-js": { createClient: () => ({ auth: { refreshSession: async () => {
      calls++; await new Promise(resolve => setImmediate(resolve));
      return failed ? { data: {}, error: { status, ...(status === 400 ? { code: "refresh_token_not_found" } : {}) } } : { data: { session: { access_token: token(), refresh_token: "refresh-new" } }, error: null };
    } } }) },
    "@/lib/account-security-shared": { ACCOUNT_LOGIN_SESSION_COOKIE: "login-id" },
    "./session-policy": policy, "node:crypto": require("node:crypto"),
    "./auth-rejection": { isConfirmedAuthRejection: error => error?.code === "refresh_token_not_found" },
    "./mfa-assurance": { readMfaAssurance: async () => { assuranceReads++; return typeof assurance === "function" ? assurance() : assurance; } },
    "./mfa-session": load("lib/supabase/mfa-session.ts", { "@/lib/account-security-shared": { ACCOUNT_LOGIN_SESSION_COOKIE: "login-id" }, "./session-policy": policy }),
  }, globals);
  return { request, run: (input = request) => module.refreshRequestSession(input), calls: () => calls, assuranceReads: () => assuranceReads, cookies: requestCookies };
}

function oldRefreshRequest(remember = "1") {
  const values = new Map([["sb-refresh-token", "refresh-old"], ["sb-access-token", token(0)], [policy.REMEMBER_LOGIN_COOKIE, remember]]);
  return { cookies: { get: name => values.has(name) ? { value: values.get(name) } : undefined, set: (name, value) => values.set(name, value) },
    headers: new Headers(), nextUrl: { pathname: "/settings" } };
}
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
async function waitForAssurance(fixture) {
  for (let turn = 0; turn < 10 && fixture.assuranceReads() === 0; turn++) await nextTurn();
  assert.equal(fixture.assuranceReads(), 1, "first refresh reached the controlled assurance gate");
}
async function flushRefreshTurns() { for (let turn = 0; turn < 5; turn++) await nextTurn(); }
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("refresh coalescing survives its retention timer while fresh MFA assurance is still pending", async () => {
  const hold = deferred(), timers = [];
  const f = refreshFixture({ remember: "0", assurance: () => hold.promise }, { setTimeout: callback => { timers.push(callback); return { unref() {} }; } });
  const first = f.run();
  await waitForAssurance(f);
  timers[0]();
  const second = f.run(oldRefreshRequest("0"));
  await flushRefreshTurns();
  const rotationsBeforeAssurance = f.calls();
  assert.equal(f.cookies.get("sb-refresh-token"), "refresh-old", "no promotion before assurance settles");
  hold.resolve("required");
  const results = await Promise.all([first, second]);
  assert.equal(rotationsBeforeAssurance, 1, "timer expiry must not split an in-flight rotation/MFA decision");
  assert.equal(f.assuranceReads(), 1);
  for (const result of results) {
    assert.equal(result.unavailable, false);
    assert.equal(result.updates.find(value => value.name === "sb-access-token").value, "");
    assert.equal(result.updates.find(value => value.name === "sb-pending-mfa-remember").value, "0");
  }
});

test("completed refresh results still expire at the original retention timer", async () => {
  const timers = [];
  const f = refreshFixture({}, { setTimeout: callback => { timers.push(callback); return { unref() {} }; } });
  await f.run();
  await f.run(oldRefreshRequest());
  assert.equal(f.calls(), 1, "completed result remains shared only in the existing retention window");
  timers[0]();
  await nextTurn();
  await f.run(oldRefreshRequest());
  assert.equal(f.calls(), 2, "the fix must not extend completed-success retention");
});

test("an expired in-flight refresh rejection is shared then evicted without cookie promotion", async () => {
  const hold = deferred(), timers = [];
  const f = refreshFixture({ assurance: () => hold.promise }, { setTimeout: callback => { timers.push(callback); return { unref() {} }; } });
  const first = f.run();
  await waitForAssurance(f);
  timers[0]();
  const second = f.run(oldRefreshRequest());
  await flushRefreshTurns();
  const rotationsBeforeFailure = f.calls();
  hold.reject(Error("Synthetic unavailable assurance"));
  const results = await Promise.all([first, second]);
  assert.equal(rotationsBeforeFailure, 1);
  for (const result of results) { assert.equal(result.unavailable, true); assert.equal(result.updates.length, 0); }
  await nextTurn();
  assert.equal((await f.run(oldRefreshRequest())).unavailable, true);
  assert.equal(f.calls(), 2, "a later explicit request starts a new attempt after rejected work settles");
  assert.equal(f.cookies.get("sb-refresh-token"), "refresh-old");
});

test("normal security CI selects pure MFA continuation regressions without enabling provider fixtures", () => {
  const calls = [], processFixture = { execPath: "/synthetic/node", env: { CI: "1" } };
  load("scripts/security-checks.mjs", {
    "node:child_process": { spawnSync: (executable, args, options) => { calls.push({ executable, args, options }); return { status: 0 }; } },
    "node:fs": { existsSync: () => true, readdirSync: () => ["security-fixture.test.mjs", "security-sessions.full-schema.test.mjs"] },
  }, { process: processFixture });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.filter(value => value === "tests/mfa-auth-continuation.test.mjs").length, 1);
  assert.equal(Object.hasOwn(calls[0].options.env, "RUN_ISOLATED_SUPABASE"), false);
  assert.equal(calls[0].args.includes("tests/mfa-access-enforcement.full-schema.test.mjs"), false);
});

test("parallel refreshes rotate once and forward the new token to the current request", async () => {
  const f = refreshFixture();
  const results = await Promise.all([f.run(), f.run()]);
  assert.equal(f.calls(), 1);
  assert.equal(f.assuranceReads(), 1, "concurrent refreshes share the fresh MFA assessment");
  assert.equal(f.cookies.get("sb-refresh-token"), "refresh-new");
  assert.equal(results[0].updates.find(v => v.name === "login-id").value, "login-1");
  assert.equal(results[0].updates[0].options.maxAge, policy.REMEMBER_LOGIN_SECONDS);
});

test("refresh with verified MFA awaiting AAL2 writes pending-only credentials and preserves Remember choice", async () => {
  const f = refreshFixture({ assurance: "required", remember: "0" });
  const result = await f.run();
  assert.equal(result.unavailable, false);
  assert.equal(f.cookies.get("sb-access-token"), "");
  assert.equal(f.cookies.get("sb-refresh-token"), "");
  assert.equal(f.cookies.get("login-id"), "");
  assert.equal(f.cookies.get("sb-pending-mfa-refresh-token"), "refresh-new");
  assert.equal(f.cookies.get("sb-pending-mfa-remember"), "0");
  assert.equal(result.updates.find(v => v.name === "sb-pending-mfa-access-token").options.maxAge, 600);
  assert.equal(result.updates.find(v => v.name === "sb-access-token").options.maxAge, 0);
});

test("unknown refreshed MFA assurance is unavailable with original cookies and no promotion", async () => {
  const f = refreshFixture({ assurance: "unavailable" });
  const result = await f.run();
  assert.equal(result.unavailable, true);
  assert.equal(result.updates.length, 0);
  assert.equal(f.cookies.get("sb-refresh-token"), "refresh-old");
});

test("refresh preserves Remember opt-out instead of silently persisting cookies", async () => {
  const f = refreshFixture({ remember: "0" });
  const result = await f.run();
  for (const update of result.updates) assert.equal(update.options.maxAge, undefined);
  assert.equal(f.cookies.get(policy.REMEMBER_LOGIN_COOKIE), "0");
});

test("transient auth outage preserves cookies; invalid refresh is distinguished from outage", async () => {
  const outage = refreshFixture({ failed: true });
  assert.equal((await outage.run()).unavailable, true);
  assert.equal(outage.cookies.get("sb-refresh-token"), "refresh-old");
  const invalid = refreshFixture({ failed: true, status: 400 });
  assert.equal((await invalid.run()).unavailable, false);
});

test("logout and explicit bearer requests do not refresh cookie credentials", async () => {
  for (const options of [{ pathname: "/api/auth/logout" }, { authorization: true }]) {
    const f = refreshFixture(options);
    assert.equal((await f.run()).updates.length, 0);
    assert.equal(f.calls(), 0);
  }
});

test("security updates preserve Remember and cannot reset the admin timeout", async () => {
  for (const remember of ["0", "1", undefined]) {
    const writes = [], values = new Map([[policy.ADMIN_SESSION_COOKIE, "existing-admin-lease"]]);
    if (remember !== undefined) values.set(policy.REMEMBER_LOGIN_COOKIE, remember);
    const writer = { get: name => values.has(name) ? { value: values.get(name) } : undefined,
      set: (name, value, options) => { values.set(name, value); writes.push({ name, value, options }); }, delete: name => values.delete(name) };
    const server = load("lib/supabase/server.ts", {
      "@/lib/abuse-context": {}, "@supabase/supabase-js": {}, "@/lib/account-security-shared": {},
      "@/lib/users/account-status": {}, "next/headers": { cookies: async () => writer }, "./session-policy": policy,
      "./auth-rest": {},
      "@/lib/users/user-select": {}, "@/lib/read-context-scope": {}, "./auth-rejection": {}, "node:crypto": require("node:crypto"),
    });
    await server.setSupabaseSessionCookies({ access_token: token(), refresh_token: "rotated", expires_in: 3600 });
    assert.equal(values.get(policy.ADMIN_SESSION_COOKIE), "existing-admin-lease");
    for (const update of writes) assert.equal(Boolean(update.options.maxAge), remember === "1");
    server.clearSupabaseSessionCookieWriter(writer);
    for (const name of ["sb-access-token", "sb-refresh-token", policy.REMEMBER_LOGIN_COOKIE, policy.ADMIN_SESSION_COOKIE]) assert.equal(values.has(name), false);
  }
});
