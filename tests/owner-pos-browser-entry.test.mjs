import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import test from "node:test";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { NextRequest, NextResponse } = require("next/server");

function load(file, overrides = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports, Headers,
    require(name) {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name.startsWith(".")) return load(path.resolve(path.dirname(file), `${name}.ts`), overrides);
      if (name.startsWith("@/")) return load(`${name.slice(2)}.ts`, overrides);
      throw Error(`Unexpected dependency: ${name}`);
    },
  }, { filename: file });
  return exports;
}

const { ownerPosBrowserDestination: destination } = load("lib/owner-pos-entry.ts");
const routes = new Map([
  ["/pos", "/pos/portable"],
  ["/pos/book", "/pos/portable/book"],
  ["/pos/check-in", "/pos/portable/check-in"],
  ["/pos/ticket", "/pos/portable/ticket"],
  ["/pos/report", "/pos/portable/report"],
  ["/pos/more", "/more"],
  ["/pos/ticket/11111111-1111-4111-8111-111111111111", "/pos-tickets/11111111-1111-4111-8111-111111111111"],
]);

test("browser entry and old POS bookmarks resolve to existing pages without a Portable detail dead link", () => {
  for (const [source, target] of routes) {
    for (const method of ["GET", "HEAD"]) assert.equal(destination(source, method, null), target);
  }
});

test("desktop, mobile and iPad browsers use Portable regardless of viewport or ordinary OS user agent", () => {
  for (const agent of [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/144.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile Safari/604.1",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/18.0 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 15) Chrome/144.0.0.0 Mobile Safari/537.36",
    "ReylumiIOS/invalid", "NotReylumiIOS/1.0", "ReylumiIOS/1.0spoof", "",
  ]) assert.equal(destination("/pos", "GET", agent), "/pos/portable");
});

test("native Owner app hosted requests retain every existing POS route", () => {
  for (const agent of ["ReylumiIOS/1.0", "Mozilla/5.0 ReylumiIOS/1.0.1", "Mozilla/5.0 ReylumiAndroid/1.0 ReylumiLocalQA/1.0"]) {
    for (const source of routes.keys()) assert.equal(destination(source, "GET", agent), null);
  }
});

test("mutations and unrelated management, Portable, customer-display and API routes retain their boundaries", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    for (const source of routes.keys()) assert.equal(destination(source, method, null), null);
  }
  for (const source of [
    "/pos/settings", "/pos/customer-display", "/pos/customer-display/setup", "/pos/portable",
    "/pos/portable/book", "/pos/portable/display", "/pos/portable/manifest.webmanifest", "/pos/portable/ticket",
    "/pos/ticket/id/edit", "/pos/book/unknown", "/pos/unknown", "/pos-tickets/id", "/reports", "/bookings",
    "/api/pos/portable/operations", "/api/pos/owner/reports", "/api/app-local/command", "/position",
  ]) assert.equal(destination(source, "GET", null), null, source);
});

function proxyFixture() {
  let refreshes = 0;
  const { proxy } = load("proxy.ts", {
    "next/server": { NextResponse },
    "@/lib/abuse-signals": { abuseSigningKey: () => null },
    "@/lib/supabase/refresh-session": { refreshRequestSession: async () => { refreshes++; return { updates: [], unavailable: false }; } },
    "@/lib/supabase/session-policy": { ADMIN_SESSION_COOKIE: "admin-session" },
    "@/lib/app-local-command-trace-protocol": { stripAppLocalCommandTraceHeaders: () => {} },
  });
  return { proxy, refreshes: () => refreshes };
}

test("actual Next redirect preserves same origin/query, uses temporary nonshared caching and does not mint a session", async () => {
  const fixture = proxyFixture();
  for (const headers of [{}, { RSC: "1", "Next-Router-Prefetch": "1" }]) {
    const response = await fixture.proxy(new NextRequest("https://example.test/pos/book?date=2026-12-10&q=A%26B", { headers }));
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "https://example.test/pos/portable/book?date=2026-12-10&q=A%26B");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("vary"), "User-Agent");
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.equal(fixture.refreshes(), 0, "Portable owns authentication after navigation; do not read Owner data first");
});

test("native requests and Server Actions continue through the existing refresh/header path", async () => {
  const fixture = proxyFixture();
  for (const options of [{ headers: { "User-Agent": "Mozilla/5.0 ReylumiIOS/1.0", "x-reylumi-pos-path": "/pos/portable/display" } }, { method: "POST", headers: { "Next-Action": "existing-action" } }]) {
    const response = await fixture.proxy(new NextRequest("https://example.test/pos", options));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("x-middleware-request-x-reylumi-pos-path"), "/pos");
  }
  assert.equal(fixture.refreshes(), 2);
});
