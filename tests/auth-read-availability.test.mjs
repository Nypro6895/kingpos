import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const scopes = { getReadAbortSignal: () => undefined, getReadRequestTiming: () => undefined, memoizeReadValidation: (_key, _authority, read) => read() };
const rejection = load("lib/supabase/auth-rejection.ts", { "@supabase/supabase-js": require("@supabase/supabase-js") });
const trace = { measureAppLocalCommandBackend: (_kind, read) => read(), observeAppLocalCommandBackendStatus() {} };
const authDependencies = { "@/lib/app-local-command-trace": trace, "@/lib/read-context-scope": scopes, "./auth-rejection": rejection };

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, Request, Response, Headers, URL, AbortController, AbortSignal, DOMException, Uint8Array, setTimeout, clearTimeout, fetch, console: { error() {}, log() {} }, process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://test.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test" } }, require: name => {
    assert.ok(name in dependencies, name); return dependencies[name];
  }, ...globals });
  return exports;
}
const reads = load("lib/bounded-get.ts");
const auth = load("lib/supabase/auth-rest.ts", { "@/lib/bounded-get": reads, ...authDependencies });

function fixture({ authError, profileError, sessionError, profileRead, sessionRead, tombstoneError, profileMissing = false } = {}) {
  let inserts = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: authError ? null : { id: "auth-one" } }, error: authError ?? null }) },
    from: table => {
      const query = { select: () => query, eq: () => query, insert: () => { inserts++; return query; }, maybeSingle: async () => profileRead ? profileRead() : ({ data: table === "users" ? profileMissing ? null : { id: "user-one", status: "active" } : { revoked_at: null }, error: table === "users" ? profileError ?? null : sessionError ?? null }) };
      return query;
    },
    rpc: async name => name === "reylumi_account_session_state"
      ? sessionRead ? sessionRead() : ({ data: { allowed: true, session_id: "session-one" }, error: sessionError ?? null })
      : ({ data: false, error: tombstoneError ?? null }),
  };
  const server = load("lib/supabase/server.ts", {
    "@/lib/abuse-context": { safetyRequestHeaders: async () => ({}) },
    "@supabase/supabase-js": { createClient: () => client },
    "@/lib/account-security-shared": { ACCOUNT_LOGIN_SESSION_COOKIE: "login", isAccountLoginSessionId: () => true },
    "@/lib/users/account-status": { isDeniedKingUserStatus: () => false },
    "next/headers": { headers: async () => ({ get: () => "Bearer test" }), cookies: async () => ({ get: () => ({ value: "session-one" }) }) },
    "./session-policy": {}, "./auth-rest": auth,
    "@/lib/users/user-select": { USER_SELECT: "*" },
    "@/lib/read-context-scope": scopes, "./auth-rejection": rejection, "node:crypto": require("node:crypto"),
  });
  const user = load("lib/users/current-user.ts", {
    react: { cache: fn => fn }, "@/lib/supabase/server": server, "@/lib/supabase/auth-rest": auth,
    "@/lib/supabase/auth-rejection": rejection,
    "@/lib/users/account-status": { isDeniedKingUserStatus: () => false },
    "./user-select": { USER_SELECT: "*" },
  });
  return { server, user, inserts: () => inserts };
}

test("strict session reads and current user throw503 for temporary auth outages instead of returning guest", async () => {
  for (const error of [{ status: 503 }, { status: 429 }, { message: "fetch failed" }]) {
    const f = fixture({ authError: error });
    await assert.rejects(f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), auth.AuthAvailabilityError);
    await assert.rejects(f.server.getSupabaseAuthUser(), auth.AuthAvailabilityError);
    await assert.rejects(f.user.getCurrentKingUser(), auth.AuthAvailabilityError);
  }
});

test("confirmed auth rejection remains signed out and never retries or creates a fallback account", async () => {
  for (const status of [401, 403]) {
    const f = fixture({ authError: { status } });
    assert.equal(await f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), null);
    assert.equal(await f.server.getSupabaseAuthUser(), null);
    assert.equal(await f.user.getCurrentKingUser(), null);
    assert.equal(f.inserts(), 0);
  }
});

test("critical account and session status failures remain unavailable; no profile write is attempted", async () => {
  for (const failure of [{ profileError: { code: "", message: "TypeError: fetch failed" } }, { sessionError: { code: "08006", message: "Connection unavailable" } }]) {
    const f = fixture(failure);
    await assert.rejects(f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), auth.AuthAvailabilityError);
    if (failure.profileError) await assert.rejects(f.user.getCurrentKingUser(), auth.AuthAvailabilityError);
    assert.equal(f.inserts(), 0);
  }
});

test("fully verified reads still return the authenticated client and matching user", async () => {
  const f = fixture();
  assert.ok(await f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }));
  assert.equal((await f.user.getCurrentKingUser()).id, "user-one");
});

test("provider session denials without an SDK HTTP status are recognized; outages and permission faults are not", () => {
  for (const code of ["PT401", "PT403"]) {
    assert.equal(rejection.isConfirmedAuthRejection({ code }), true);
    assert.equal(auth.isAuthTemporarilyUnavailable({ code }), false);
  }
  for (const code of ["42501", "08006", "PGRST202", "PT503"]) assert.equal(rejection.isConfirmedAuthRejection({ code }), false);
});

test("a denied profile GET is not an outage even when its sibling session read fails", async () => {
  for (const [code, status] of [["PT401", 401], ["PT403", 403]]) {
    const f = fixture({ profileError: { code }, sessionError: { code: "08006" } });
    await assert.rejects(f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true }), error => error instanceof rejection.AuthRejectionError && error.status === status);
    assert.equal(await f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), null);
    const optional = fixture({ profileError: { code } });
    assert.equal(await optional.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), null);
    assert.equal(optional.inserts(), 0);
  }
});

test("a denied profile GET reaches strict callers before the sibling read finishes", async () => {
  let releaseSession;
  const session = new Promise(resolve => { releaseSession = resolve; });
  const f = fixture({ profileError: { code: "PT401" }, sessionRead: () => session });
  let finished = false;
  const read = f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true });
  const checked = assert.rejects(read, error => error instanceof rejection.AuthRejectionError && error.status === 401).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, true);
  releaseSession({ data: null, error: { code: "08006" } });
  await checked;
});

test("profile revocation after a verified session returns401 and never creates a fallback account", async () => {
  const f = fixture({ profileError: { code: "PT401" } });
  await assert.rejects(f.user.getKingUserForAuthUser({ id: "auth-one" }, "test"), error => error instanceof rejection.AuthRejectionError && error.status === 401);
  assert.equal(f.inserts(), 0);
});

test("a denied tombstone check cannot be treated as a missing profile", async () => {
  const f = fixture({ profileMissing: true, tombstoneError: { code: "PT401" } });
  assert.equal(await f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), null);
  await assert.rejects(f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true }), rejection.AuthRejectionError);
  await assert.rejects(f.user.getKingUserForAuthUser({ id: "auth-one" }, "test"), rejection.AuthRejectionError);
  assert.equal(f.inserts(), 0);
});

test("a conclusive session denial also wins over a failing profile read for optional callers", async () => {
  for (const sessionRead of [() => ({ data: null, error: { code: "PT401" } }), () => ({ data: { allowed: false }, error: null })]) {
    const f = fixture({ profileError: { code: "08006" }, sessionRead });
    assert.equal(await f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true }), null);
    await assert.rejects(f.server.createAuthenticatedSupabaseServerClient({ throwOnUnavailable: true, throwOnRejected: true }), rejection.AuthRejectionError);
  }
});

test("the Supabase deadline wrapper bounds only auth/REST reads and preserves transactional and Storage transport", async () => {
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, init }); return new Response("unchanged transport", { status: 503 }); };
  const wrapper = load("lib/supabase/auth-rest.ts", { "@/lib/bounded-get": reads, ...authDependencies }, { fetch: fetcher });
  const controller = new AbortController();
  for (const [url, method] of [["https://db.test/rest/v1/tickets", "POST"], ["https://db.test/auth/v1/token", "POST"], ["https://db.test/storage/v1/object/export", "GET"]]) {
    const init = { method, signal: controller.signal };
    const before = calls.length;
    await wrapper.supabaseDeadlineFetch(url, init);
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).init, init);
  }
});

test("direct Settings web reads accept a valid slow response within the server budget", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const requests = [];
  const deadline = load("lib/bounded-get.ts", {}, {
    Date,
    fetch: (url, { method, signal }) => {
      requests.push({ url, method });
      return new Promise(resolve => {
        const timer = setTimeout(() => resolve(Response.json({
          schemaVersion: 1, status: 200, scope: "settings-test-scope", data: { kind: "staff-team" },
        })), 12_000);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      });
    },
  });
  const { getAppLocalHost } = load("lib/app-local-host.ts", {
    "./bounded-get": deadline,
    "./app-local-availability": load("lib/app-local-availability.ts"),
    "./experience-persistent-cache": {},
    "./read-request-trace-protocol": {
      newReadRequestId: () => undefined,
      responseReadTrace: () => undefined,
      captureAppLocalReadTrace: value => value,
    },
  }, { URLSearchParams });
  const host = getAppLocalHost();
  const options = { scope: "settings-test-scope" };
  const settings = host.read("settings.direct", { kind: "staff-team", salonId: "salon-a" }, options);
  const unrelated = assert.rejects(host.read("shell.auxiliary", {}, options), { kind: "timeout" });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(12_000);
  assert.equal((await settings).data.kind, "staff-team");
  await unrelated;
  assert.deepEqual(requests.map(({ method }) => method), ["GET", "GET"]);
});
