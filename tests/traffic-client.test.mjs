import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = file => readFileSync(file, "utf8");
const compile = file => ts.transpileModule(source(file), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const runtime = compile("lib/traffic-client.ts");
const identityRuntime = compile("lib/traffic-identity.ts");
const lifecycleRuntime = compile("components/experience-cache-lifecycle.tsx");
const key = "reylumi:traffic-session:v1";
const listener = () => {
  const handlers = new Map();
  return {
    addEventListener: (name, fn) => handlers.set(name, fn),
    removeEventListener: (name, fn) => { if (handlers.get(name) === fn) handlers.delete(name); },
    fire: (name, trusted = true) => handlers.get(name)?.({ isTrusted: trusted }),
    size: () => handlers.size,
  };
};

function tab({ storage = new Map(), path = "/explore", standalone = false, hidden = false, failure = false } = {}) {
  let now = 1_800_000_000_000, id = 0;
  const timers = new Map(), traffic = [], exports = {}, identity = {};
  vm.runInNewContext(identityRuntime, { exports: identity, queueMicrotask });
  const window = {
    ...listener(), location: { pathname: path }, matchMedia: () => ({ matches: standalone }),
    setTimeout(fn, delay) { timers.set(++id, { fn, due: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
  };
  window.top = window;
  const document = { ...listener(), visibilityState: hidden ? "hidden" : "visible" };
  const navigator = { onLine: true, locks: { request: async (key, fn) => fn() } };
  vm.runInNewContext(runtime, {
    require: name => { assert.equal(name, "./traffic-identity"); return identity; },
    exports, window, document, navigator, crypto: { randomUUID }, AbortSignal, Date: { now: () => now },
    localStorage: {
      getItem: name => storage.get(name) ?? null, setItem: (name, value) => storage.set(name, value),
      removeItem: name => storage.delete(name),
    },
    fetch: async (url, options) => {
      traffic.push({ url, options, body: JSON.parse(options.body), now });
      if (failure) throw new Error("Intentional connection failure");
    },
  });
  function advance(ms) {
    const end = now + ms;
    while (true) {
      const next = [...timers].filter(([, row]) => row.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].due; next[1].fn();
    }
    now = end;
  }
  return { start: exports.startTrafficSession, eligible: exports.isTrafficPage, identity, window, document, navigator, traffic, storage, advance };
}

test("signals are delayed, origin-only and do not include URLs, identity, location or input", () => {
  for (const display of ["browser", "pwa", "windows"]) {
    const t = tab({ path: "/booking/manage/sensitive", standalone: display === "pwa" });
    if (display === "windows") t.window.kingposDesktop = {};
    const stop = t.start();
    t.advance(1_999); assert.equal(t.traffic.length, 0);
    t.advance(1);
    const [{ url, body, options }] = t.traffic;
    assert.equal(url, "/api/traffic");
    assert.deepEqual(body, { session: body.session, display });
    assert.match(body.session, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    assert.equal(options.method, "POST"); assert.equal(options.mode, "same-origin");
    assert.equal(options.credentials, "same-origin"); assert.equal(options.redirect, "error");
    assert.equal(options.referrerPolicy, "origin"); assert.equal(options.headers["Content-Type"], "application/json");
    assert.deepEqual(Object.keys(JSON.parse(t.storage.get(key))).sort(), ["activity", "sent", "session"]);
    stop(); assert.equal(t.window.size() + t.document.size(), 0);
  }
});

test("other tabs share a session and throttle, an idle tab never keeps it online, 30 minutes rotates it", () => {
  const a = tab(), b = tab({ storage: a.storage });
  const advance = ms => { a.advance(ms); b.advance(ms); };
  a.start(); b.start(); advance(2_000);
  assert.equal(a.traffic.length + b.traffic.length, 1);
  const initial = a.traffic[0].body.session;
  advance(10_000); b.window.fire("pointerdown"); b.window.fire("wheel"); advance(79_999);
  assert.equal(b.traffic.length, 0); advance(1);
  assert.equal(b.traffic.length, 1); assert.equal(b.traffic[0].body.session, initial);
  advance(6 * 60_000); b.window.fire("click", false); advance(2_000);
  assert.equal(b.traffic.length, 1);
  advance(24 * 60_000); assert.equal(a.storage.has(key), false);
  b.window.fire("keydown"); advance(2_000);
  assert.notEqual(b.traffic[1].body.session, initial);
});

test("only a changed server viewer bypasses the throttle, including across reloads; no ID enters the beacon or its storage", async () => {
  const storage = new Map(), sessionStorage = new Map();
  const memberA = randomUUID(), memberB = randomUUID();
  let elapsed = 0;
  async function load(viewerId, workspace, expected, total = expected) {
    const t = tab({ storage });
    t.advance(elapsed); elapsed += 4_000;
    t.window.sessionStorage = { getItem: key => sessionStorage.get(key), setItem: (key, data) => sessionStorage.set(key, data) };
    const exports = {};
    vm.runInNewContext(lifecycleRuntime, {
      window: t.window, exports, require: name => ({
        react: { useRef: value => ({ current: value }), useEffect: effect => effect() },
        "@/lib/reset-experience-cache": { resetExperienceCaches() {} },
        "@/lib/experience-cache-events": { subscribeExperienceResets() {} },
        "@/lib/traffic-identity": t.identity,
      })[name],
    });
    exports.ExperienceCacheLifecycle({ viewerId, workspace });
    const stop = t.start();
    await Promise.resolve();
    assert.equal(t.traffic.length, expected, "only real viewer changes are immediate");
    t.advance(3_000); stop();
    assert.equal(t.traffic.length, total);
    for (const id of [memberA, memberB]) {
      assert.ok(!JSON.stringify(t.traffic).includes(id)); assert.ok(!storage.get(key).includes(id));
    }
  }
  await load(null, "first", 0, 1);
  const session = JSON.parse(storage.get(key)).session;
  await load(memberA, "home", 1);
  await load(memberA, "home", 0);
  await load(memberA, "salon", 0);
  await load(memberB, "salon", 1);
  await load(null, "personal", 1);
  assert.equal(JSON.parse(storage.get(key)).session, session);
});

test("identity transitions respect privacy, offline state and inactive or excluded screens", async () => {
  const t = tab();
  t.start(); t.advance(2_000);
  t.navigator.globalPrivacyControl = true;
  t.identity.notifyTrafficIdentityChange(); await Promise.resolve(); t.navigator.globalPrivacyControl = false;
  t.navigator.onLine = false;
  t.identity.notifyTrafficIdentityChange(); await Promise.resolve(); t.navigator.onLine = true;
  t.window.location.pathname = "/admin/traffic";
  t.identity.notifyTrafficIdentityChange(); await Promise.resolve(); t.window.location.pathname = "/explore";
  t.document.visibilityState = "hidden";
  t.identity.notifyTrafficIdentityChange(); await Promise.resolve(); assert.equal(t.traffic.length, 1);
  t.document.visibilityState = "visible"; t.document.fire("visibilitychange"); assert.equal(t.traffic.length, 2);
  t.window.fire("pageshow"); t.advance(4_000); assert.equal(t.traffic.length, 2);
});

test("respect DNT, GPC, blocked storage, hidden frames, companion views and excluded routes", () => {
  for (const exclude of [
    t => t.navigator.globalPrivacyControl = true, t => t.navigator.doNotTrack = "1",
    t => t.window.doNotTrack = "yes", t => t.window.top = {}, t => t.window.kingposDisplay = {},
    t => t.window.__reylumiHostedTask = true, t => t.document.visibilityState = "hidden",
    t => t.navigator.onLine = false, t => t.storage.get = () => { throw new Error("Access denied"); },
  ]) {
    const t = tab(); exclude(t); t.start(); t.window.fire("pointerdown"); t.advance(6 * 60_000);
    assert.equal(t.traffic.length, 0); assert.equal(t.storage.size, 0);
  }
  for (const path of ["/admin", "/admin/traffic", "/%61dmin/", "/pos/customer-display", "/pos/customer-display/setup"]) {
    const t = tab({ path }); assert.equal(t.eligible(path), false); t.start(); t.advance(5_000);
    assert.equal(t.traffic.length + t.storage.size, 0);
  }
  const t = tab(); t.start(); t.window.location.pathname = "/admin/users"; t.advance(3_000);
  assert.equal(t.traffic.length, 0);
});

test("tab suspension, offline periods, opt-out changes and cleanup prevent delayed beacons", () => {
  const t = tab({ failure: true }); delete t.navigator.locks;
  const stop = t.start();
  t.document.visibilityState = "hidden"; t.document.fire("visibilitychange"); t.advance(4_000);
  t.document.visibilityState = "visible"; t.document.fire("visibilitychange"); t.window.fire("pagehide");
  t.advance(4_000); assert.equal(t.traffic.length, 0);
  t.window.fire("pageshow"); t.navigator.onLine = false; t.advance(3_000); assert.equal(t.traffic.length, 0);
  t.navigator.onLine = true; t.window.fire("online"); t.advance(2_000);
  assert.equal(t.traffic.length, 1);
  t.window.fire("pointerdown"); t.navigator.globalPrivacyControl = true; t.advance(120_000);
  assert.equal(t.traffic.length, 1); t.navigator.globalPrivacyControl = false;
  t.window.fire("click"); stop(); t.advance(120_000); assert.equal(t.traffic.length, 1);
});

test("app-local uses the native transport and a random session even when the custom scheme has no Web Locks", () => {
  const t = tab(), sent = [];
  t.navigator.locks = { request() { throw new Error("Opaque origin"); } };
  const stop = t.start({ uuid: randomUUID, send: async session => sent.push(session) });
  t.window.fire("reylumi:background"); t.advance(10_000); assert.equal(sent.length, 0);
  t.window.fire("reylumi:foreground"); t.advance(2_000);
  t.advance(100_000); t.window.fire("reylumi:app-local-return-visible"); t.advance(2_000);
  assert.equal(sent.length, 2); assert.equal(sent[1], sent[0]); assert.equal(t.traffic.length, 0); stop();
});

test("a native refusal before readiness gets one bounded retry with the same visit, including an early ready event", async () => {
  for (const early of [false, true]) {
    const t = tab(), sent = [];
    t.start({ uuid: randomUUID, send: async session => { sent.push(session); return { ok: false }; } });
    t.advance(2_000);
    if (!early) await Promise.resolve();
    t.window.fire("reylumi:app-local-ready"); await Promise.resolve();
    t.window.fire("reylumi:app-local-ready"); t.window.fire("reylumi:foreground"); t.advance(3_000);
    assert.equal(sent.length, 2); assert.equal(sent[0], sent[1]);
  }
});

test("a verified native transition during a hosted task waits for visibility, then retries after the cover clears", async () => {
  const t = tab(), sent = [];
  t.start({ uuid: randomUUID, send: async session => { sent.push(session); return { ok: sent.length !== 2 }; } });
  t.advance(2_000); await Promise.resolve(); t.window.fire("reylumi:background");
  t.identity.notifyTrafficIdentityChange(); await Promise.resolve(); assert.equal(sent.length, 1);
  t.window.fire("reylumi:app-local-return-visible"); await Promise.resolve(); assert.equal(sent.length, 2);
  t.window.fire("reylumi:app-local-ready"); t.advance(5_000);
  assert.equal(sent.length, 3); assert.equal(new Set(sent).size, 1);
});

test("native retries never outlive a visit, an offline transition, a failure, an opt-out or unmount", async () => {
  for (const mode of ["expired", "offline", "failed", "opted-out", "stopped", "foreground"]) {
    const t = tab(), sent = [];
    const stop = t.start({ uuid: randomUUID, send: async session => {
      sent.push(session);
      if (mode === "failed") throw new Error("No connection");
      return { ok: false };
    } });
    t.advance(2_000); await Promise.resolve();
    if (mode === "expired") t.advance(300_000);
    if (mode === "offline") { t.navigator.onLine = false; t.window.fire("offline"); t.navigator.onLine = true; t.window.fire("online"); }
    if (mode === "opted-out") t.navigator.doNotTrack = "1";
    if (mode === "stopped") stop();
    if (mode === "foreground") t.window.fire("reylumi:foreground");
    t.window.fire("reylumi:app-local-ready"); t.window.fire("reylumi:app-local-ready");
    assert.equal(sent.length, mode === "foreground" ? 2 : 1, mode);
  }
});

test("web collection is gated independently of the native app", () => {
  assert.ok(source("app/layout.tsx").includes('process.env.REYLUMI_TRAFFIC_ENABLED === "1" && <Suspense fallback={null}><TrafficBeacon'));
  assert.doesNotMatch(source("app/api/app-local/context/route.ts"), /trafficEnabled/);
});
