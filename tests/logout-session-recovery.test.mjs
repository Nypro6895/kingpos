import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const installation = "10000000-0000-4000-8000-000000000001";
const token = id => "fixture." + Buffer.from(JSON.stringify({ session_id: id })).toString("base64url") + ".signature";
const currentAccess = token("20000000-0000-4000-8000-000000000001");
function fixture({ clientError, missingClient = false, detachError, refreshError, signOutError, revokedSession = false, remoteThrows = false, native = true, originAllowed = true, refreshedAccess = currentAccess, missingTokens = false } = {}) {
  const deleted = [], calls = [], scopedTokens = [];
  const cookieNames = ["sb-access-token", "sb-refresh-token", "sb-remember", "sb-project-auth-token.0", "account-session", "workspace"];
  const client = { rpc: async (name, args) => { calls.push({ name, args }); return { error: detachError ?? null }; } };
  const server = {
    getAccessTokenFromRequest: async () => currentAccess,
    getSupabaseSessionTokensFromRequest: async () => missingTokens ? null : { accessToken: currentAccess, refreshToken: "synthetic-refresh" },
    createUserScopedSupabaseServerClient: access => { scopedTokens.push(access); if (clientError) throw clientError; return missingClient ? null : client; },
    createSupabaseServerClient: () => ({ auth: {
      refreshSession: async args => { calls.push({ name: "refresh", args }); if (remoteThrows) throw Error("Synthetic outage"); return { data: { session: refreshError || revokedSession ? null : { access_token: refreshedAccess } }, error: refreshError ?? null }; },
      signOut: async args => { calls.push({ name: "signOut", args }); return { error: signOutError ?? null }; },
    } }),
    clearSupabaseSessionCookieWriter: (writer, names) => { for (const name of names.filter(name => name.startsWith("sb-"))) writer.delete(name); },
  };
  const dependencies = {
    "@/lib/request-origin": { isSameOriginMutation: () => originAllowed },
    "@/lib/account-security-shared": { ACCOUNT_LOGIN_SESSION_COOKIE: "account-session" },
    "@/lib/account-security": { recordCurrentAccountSessionLogout: async () => { calls.push({ name: "revoke-account-session" }); if (remoteThrows) throw Error("Synthetic outage"); } },
    "@/lib/supabase/server": server,
    "@/lib/current-context": { clearWorkspaceContextCookies: writer => writer.delete("workspace") },
    "next/server": { NextResponse: { json: (body, init) => { const response = Response.json(body, init); response.cookies = { delete: name => deleted.push(name) }; return response; } } },
    "next/headers": {
      cookies: async () => ({ get: name => ({ value: name === "sb-refresh-token" ? "synthetic-refresh" : "synthetic-cookie" }), getAll: () => cookieNames.map(name => ({ name, value: "synthetic-cookie" })) }),
      headers: async () => new Headers(native ? { "x-reylumi-notification-installation": installation } : {}),
    },
  };
  const exports = {};
  const code = ts.transpileModule(readFileSync("app/(app)/api/auth/logout/route.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, Response, Request, Headers, Buffer, require: name => { assert.ok(Object.hasOwn(dependencies, name), "Unexpected offline fixture import: " + name); return dependencies[name]; } });
  return { deleted, calls, scopedTokens, post: () => exports.POST(new Request("https://fixture.invalid/api/auth/logout", { method: "POST" })) };
}
function assertCleared(f) {
  assert.deepEqual(f.deleted, ["sb-access-token", "sb-refresh-token", "sb-remember", "sb-project-auth-token.0", "account-session", "workspace"]);
}

test("native logout detaches its installation before clearing every local session/workspace cookie", async () => {
  const f = fixture(), response = await f.post();
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store"); assertCleared(f);
  assert.deepEqual(f.scopedTokens, [currentAccess]);
  assert.equal(f.calls[0].name, "notification_remove_device");
  assert.equal(f.calls[0].args.p_installation, installation);
  assert.equal(f.calls.at(-1).args.scope, "local", "Never revoke another device's provider session");
});

test("denied app session can sign out by revoking the same provider session", async () => {
  const f = fixture({ detachError: { code: "PT401" } });
  assert.equal((await f.post()).status, 200); assertCleared(f);
});

test("failed device detach falls back to confirmed provider revocation instead of trapping logout", async () => {
  const f = fixture({ detachError: { code: "08006" } });
  assert.equal((await f.post()).status, 200); assertCleared(f);
  assert.equal(f.calls.filter(call => call.name === "signOut").length, 1);
});

test("unknown native binding stays protected if neither detach nor provider revocation is confirmed", async () => {
  for (const options of [
    { clientError: Error("Backend unavailable"), remoteThrows: true },
    { missingClient: true, remoteThrows: true },
    { detachError: { code: "42501", status: 403 }, signOutError: { status: 503 } },
    { detachError: { code: "PGRST303" }, remoteThrows: true },
    { detachError: { code: "PT401" }, remoteThrows: true },
    { detachError: { code: "08006" }, refreshError: { status: 503 } },
    { detachError: { code: "08006" }, revokedSession: true },
    { detachError: { code: "08006" }, missingTokens: true },
  ]) {
    const f = fixture(options), response = await f.post();
    assert.equal(response.status, 503); assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(f.deleted, [], "No acknowledgement that would leave an active old-account notification binding behind");
    assert.equal(f.calls.filter(call => call.name === "revoke-account-session").length, 1);
  }
});

test("mismatched or malformed refreshed sessions are never revoked or used to acknowledge old device cleanup", async () => {
  for (const refreshedAccess of [token("30000000-0000-4000-8000-000000000001"), "malformed"]) {
    const f = fixture({ detachError: { code: "08006" }, refreshedAccess });
    assert.equal((await f.post()).status, 503); assert.deepEqual(f.deleted, []);
    assert.equal(f.calls.some(call => call.name === "signOut"), false);
  }
});

test("successful device detach permits local logout during a provider outage", async () => {
  const f = fixture({ remoteThrows: true });
  assert.equal((await f.post()).status, 200); assertCleared(f);
});

test("ordinary web logout remains available during an auth service outage", async () => {
  const f = fixture({ native: false, remoteThrows: true });
  assert.equal((await f.post()).status, 200); assertCleared(f);
  assert.equal(f.scopedTokens.length, 0);
});

test("cross-origin logout cannot detach a device, revoke a session or erase cookies", async () => {
  const f = fixture({ originAllowed: false });
  assert.equal((await f.post()).status, 403); assert.deepEqual(f.calls, []); assert.deepEqual(f.deleted, []);
});
