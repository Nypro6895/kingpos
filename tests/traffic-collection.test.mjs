import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require("next/server");
const code = new Map();
const origin = "https://fixture.invalid";
const actor = "813cd782-102a-4887-bce1-545991fe1e04";
const sample = { session: actor, display: "browser" };
const login = { cookie: "sb-access-token=fixture-session" };
const edge = {
  "x-vercel-ip-country": "us", "x-vercel-ip-country-region": "il",
  "x-vercel-ip-city": "Elk+Grove%20Village", "x-vercel-ip-latitude": "42.0", "x-vercel-ip-longitude": "-88.0",
  "x-vercel-forwarded-for": "192.0.2.10", "x-forwarded-for": "192.0.2.11",
};

// Exercise real framework cookies, origin/body guards, account-session logic,
// proxy and both route entry points without contacting any outside service.
function fixture(options = {}) {
  const env = {
    REYLUMI_TRAFFIC_ENABLED: "1", NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-fixture",
    SUPABASE_SERVICE_ROLE_KEY: "traffic-fixture", ...options.env,
  };
  const state = { writes: [], identities: [], validations: 0, refreshes: 0 };
  let incoming;
  let time = 1_000_000;
  const overrides = {
    "server-only": {},
    "next/server": { NextRequest, NextResponse },
    "next/headers": { headers: async () => incoming.headers, cookies: async () => incoming.cookies },
    "@/lib/supabase/refresh-session": { refreshRequestSession: async () => {
      state.refreshes++;
      return { unavailable: false, updates: [] };
    } },
    "./auth-rest": { assertAuthAvailable: () => { throw Error("private auth detail"); } },
    "@supabase/supabase-js": { createClient(url, key, config) {
      assert.equal(url, origin);
      assert.equal(config.auth.autoRefreshToken, false);
      assert.equal(config.auth.persistSession, false);
      if (key === env.SUPABASE_SERVICE_ROLE_KEY) return { rpc: (name, fields) => ({
        abortSignal: async signal => {
          assert.ok(signal);
          assert.equal(name, "record_platform_traffic_online");
          state.writes.push({ ...fields });
          return { error: options.dbError ? { message: "private db detail" } : null };
        },
      }) };
      assert.equal(key, env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
      return {
        auth: { getUser: async token => {
          state.identities.push(token);
          if (options.authError) throw Error("private auth failure");
          return { data: { user: { id: actor } }, error: null };
        } },
        rpc(name) {
          assert.equal(name, "reylumi_account_session_state");
          assert.equal(config.global.headers.Authorization, "Bearer fixture-session");
          state.validations++;
          return { data: { session_id: randomUUID(), allowed: !options.revoked }, error: null };
        },
      };
    } },
  };
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    const exports = {};
    modules.set(file, exports);
    if (!code.has(file)) code.set(file, ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText);
    vm.runInNewContext(code.get(file), {
      exports, Headers, Response, Uint8Array, TextDecoder, URL, Buffer, AbortSignal, process: { env },
      Date: { now: () => time }, setTimeout, clearTimeout,
      require(name) {
        if (Object.hasOwn(overrides, name)) return overrides[name];
        if (name.startsWith("node:")) return require(name);
        if (name.startsWith("@/")) return load(name.slice(2) + ".ts");
        if (name.startsWith(".")) return load(path.join(path.dirname(file), name + ".ts"));
        throw Error("Unexpected dependency: " + name);
      },
    }, { filename: file });
    return exports;
  }
  function request(headers, body, url = "/api/traffic") {
    const all = new Headers({ origin, "content-type": "application/json", "user-agent": "Chrome/133 Safari/537", ...headers });
    if (headers?.origin === null) all.delete("origin");
    return new NextRequest(origin + url, { method: "POST", headers: all, body: typeof body === "string" ? body : JSON.stringify(body) });
  }
  return {
    state, advance: ms => { time += ms; },
    proxy: (url, headers) => load("proxy.ts").proxy(request(headers, sample, url)),
    async send(headers = {}, body = sample, url = "/api/traffic") {
      incoming = request(headers, body, url);
      const response = await load("app" + url + "/route.ts").POST(incoming);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(await response.text(), "");
      return { status: response.status, consumed: incoming.bodyUsed };
    },
  };
}

test("only the verified user is bound for online presence, with no IP, GPS or raw browser string", async () => {
  const f = fixture({ env: { VERCEL: "1" } });
  assert.equal((await f.send(edge)).status, 204);
  assert.equal(f.state.identities.length, 0);
  assert.equal((await f.send({ ...edge, ...login })).status, 204);
  assert.deepEqual(f.state.identities, ["fixture-session"]);
  assert.equal(f.state.validations, 1);
  const digest = kind => createHmac("sha256", "traffic-fixture").update("reylumi:traffic:v1:" + kind + ":" + actor).digest("hex");
  const expected = { p_channel: "chrome", p_city: "Elk Grove Village", p_region: "IL", p_country: "US", p_session: digest("session") };
  assert.notEqual(digest("session"), digest("member"));
  assert.deepEqual(f.state.writes, [{ ...expected, p_member: null, p_auth_user_id: null },
    { ...expected, p_member: digest("member"), p_auth_user_id: actor }]);
});

test("web transport rejects foreign or missing origins before reading, including forged app markers", async () => {
  const f = fixture();
  for (const url of ["/api/traffic"]) {
    for (const headers of [{ origin: null }, { origin: "null" }, { origin: "https://elsewhere.invalid" }, { "sec-fetch-site": "cross-site" }]) {
      assert.deepEqual(await f.send({ ...login, ...headers, "user-agent": "ReylumiIOS/1.0" }, sample, url), { status: 403, consumed: false });
    }
  }
  assert.equal(f.state.identities.length + f.state.writes.length, 0);
});

test("disabled, DNT, GPC, known crawlers, prefetch and prerender signals perform no work", async () => {
  const off = fixture({ env: { REYLUMI_TRAFFIC_ENABLED: undefined } });
  assert.deepEqual(await off.send(login), { status: 204, consumed: false });
  const f = fixture();
  for (const headers of [{ dnt: "1" }, { "sec-gpc": "1" }, { "user-agent": "Googlebot/2.0" },
    { "user-agent": "HeadlessChrome/133" }, { purpose: "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { "next-router-prefetch": "1" }]) {
    assert.deepEqual(await f.send({ ...login, ...headers }), { status: 204, consumed: false });
  }
  assert.equal(f.state.identities.length + f.state.writes.length, 0);
});

test("validation denies forged users, extra fields, wrong session type or version and oversized streams", async () => {
  const f = fixture();
  for (const body of [null, "{", [], {}, { ...sample, member: actor }, { ...sample, p_auth_user_id: actor }, { ...sample, ip: "192.0.2.1" },
    { ...sample, session: [actor] }, { ...sample, session: actor.replace("-4", "-1") }, { ...sample, display: "ios" }]) {
    assert.equal((await f.send(login, body)).status, 400);
  }
  assert.equal((await f.send({ ...login, "content-length": "1" }, "x".repeat(257))).status, 413);
  assert.equal((await f.send({ ...login, "content-type": "text/plain" })).status, 415);
  assert.equal(f.state.identities.length + f.state.writes.length, 0);
});

test("expired or revoked sessions, MFA and authentication outages never become guests", async () => {
  for (const [options, headers] of [
    [{ revoked: true }, login], [{ authError: true }, login], [{}, { cookie: "sb-refresh-token=fixture" }],
    [{}, { cookie: "sb-pending-mfa-access-token=pending" }], [{}, { authorization: "not-a-token" }],
  ]) {
    const f = fixture(options);
    const result = await f.send(headers);
    assert.equal(result.status, options.authError ? 503 : 204);
    assert.equal(f.state.writes.length, 0);
  }
  assert.equal((await fixture({ dbError: true }).send()).status, 503);
});

test("only validated edge geography is retained, including non-ASCII names", async () => {
  const local = fixture();
  await local.send(edge);
  assert.equal(local.state.writes[0].p_city, null);
  assert.equal(local.state.writes[0].p_region, null);
  assert.equal(local.state.writes[0].p_country, null);
  const f = fixture({ env: { VERCEL: "1" } });
  for (const city of ["%ZZ", "192.0.2.10", "2001%3Adb8%3A%3A1", "a%40example.com", "Test%0D%0Ainjection", "x".repeat(81), "Qu%C3%A9bec"]) {
    await f.send({ ...edge, "x-vercel-ip-city": city, "x-vercel-ip-country-region": "bad-value" }, { ...sample, session: randomUUID() });
    assert.equal(f.state.writes.at(-1).p_city, city === "Qu%C3%A9bec" ? "Québec" : null);
    assert.equal(f.state.writes.at(-1).p_region, null);
  }
});

test("app and installed signals take precedence over browser compatibility tokens", async () => {
  const f = fixture();
  for (const [expected, agent, display = "browser"] of [
    ["ios", "ReylumiIOS/1.0"], ["ios", "Safari/605.1 ReylumiIOS/1.0"], ["android", "Chrome/140 ReylumiAndroid/1.0"],
    ["windows", "Chrome/140 Electron/32", "windows"], ["pwa", "Safari/605", "pwa"],
    ["edge", "Chrome/100 Edg/100"], ["edge", "EdgiOS/100 Safari/100"], ["firefox", "FxiOS/127 Safari/605"],
    ["safari", "Version/17 Safari/605"], ["chrome", "CriOS/133 Safari/605"], ["firefox", "Firefox/133"],
    ["samsung", "SamsungBrowser/25 Chrome/134"], ["opera", "Chrome/142 OPR/72"], ["other", "Unknown/1"],
  ]) {
    const url = "/api/traffic";
    assert.equal((await f.send({ "user-agent": agent }, { session: randomUUID(), display }, url)).status, 204);
    assert.equal(f.state.writes.at(-1).p_channel, expected);
  }
});

test("a burst is bounded before authentication, then admitted in the next window", async () => {
  const f = fixture();
  for (let i = 0; i < 12; i++) await f.send(login);
  assert.equal(f.state.identities.length, 4);
  assert.equal(f.state.writes.length, 4);
  f.advance(60_000);
  await f.send(login);
  assert.equal(f.state.writes.length, 5);
});

test("proxy on exact traffic paths issues no cookies and strips forged internal headers, without changing neighbor routes", async () => {
  const f = fixture();
  const spoof = { "x-reylumi-auth-unavailable": "1", "x-reylumi-safety": "spoof", "x-reylumi-safety-signature": "spoof", "x-reylumi-trace-proxy-refresh-ms": "1" };
  for (const path of ["/api/traffic"]) {
    const response = await f.proxy(path, { ...login, ...spoof });
    assert.equal(response.headers.get("set-cookie"), null);
    for (const key of Object.keys(spoof)) assert.equal(response.headers.get("x-middleware-request-" + key), null);
    assert.equal(response.headers.get("x-middleware-request-cookie"), login.cookie);
  }
  assert.equal(f.state.refreshes, 0);
  const regular = await f.proxy("/api/traffic-other", login);
  assert.equal(f.state.refreshes, 1);
  assert.match(regular.headers.get("set-cookie"), /reylumi-device=/);
});
