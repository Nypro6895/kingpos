import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";
import { build } from "esbuild";

const require = createRequire(import.meta.url), id = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = id(1), other = id(2), event = id(10), wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function bundled(entry, dependencies = {}) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: "node", format: "cjs", plugins: [{ name: "io-fixtures", setup(api) {
    api.onResolve({ filter: /.*/ }, args => Object.hasOwn(dependencies, args.path) ? { path: args.path, namespace: "fixture" } : undefined);
    api.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: dependencies[args.path], loader: "ts" }));
  } }] });
  return result.outputFiles[0].text;
}
function evaluate(code, context = {}) { const module = { exports: {} }; vm.runInNewContext(code, { module, exports: module.exports, require, URL, URLSearchParams, Headers, Request, Response, AbortController, DOMException, Event, CustomEvent, EventTarget, setTimeout, clearTimeout, queueMicrotask, console, ...context }); return module.exports; }
const stateApi = evaluate(await bundled("lib/notification-read-state.ts"));
const queueApi = evaluate(await bundled("lib/notification-viewed-queue.ts"));
const item = (unread = true) => ({ id: "app:" + event, unread, status: unread ? "unread" : "read" });

test("read marker rejects invalid/duplicate IDs and cleanup preserves the authorized page, focus and fragment", () => {
  const url = new URL(`https://reylumi.com/bookings?date=2026-12-07&focusBookingId=${id(30)}&notificationReadId=${event}#history`);
  assert.equal(stateApi.notificationReadMarker(url), event);
  assert.equal(stateApi.withoutNotificationReadMarker(url, event), `/bookings?date=2026-12-07&focusBookingId=${id(30)}#history`);
  assert.equal(stateApi.withoutNotificationReadMarker(url, id(99)), null);
  url.searchParams.append("notificationReadId", event); assert.equal(stateApi.notificationReadMarker(url), null);
  assert.equal(stateApi.notificationReadId("https://foreign.invalid"), null);
});
test("only acknowledged reads survive role/filter resets; another person and logout clear them", () => {
  const s = stateApi.createNotificationReadState(); s.activate(actor, "personal"); s.pending(event); s.failed([event]);
  assert.equal(s.apply([item()], actor)[0].unread, true, "Failure never invents a read");
  s.acknowledge([event]); s.activate(actor, "owner:new-membership-revision");
  assert.equal(s.apply([item()], actor)[0].unread, false); assert.equal(s.apply([item()], other)[0].unread, true);
  s.reset(); assert.equal(s.apply([item()], actor)[0].unread, false);
  s.activate(other, "staff"); assert.equal(s.apply([item()], other)[0].unread, true);
  s.acknowledge([event]); s.reset(true); assert.equal(s.status(event), undefined); assert.equal(s.identity().viewerId, null);
});
test("account count accepts the same person's new role and rejects foreign/malformed metadata", () => {
  const s = stateApi.createNotificationReadState(); s.activate(actor, "verified-scope");
  assert.equal(s.acceptCount(0, actor + ":owner"), true); assert.equal(s.acceptCount(4, other + ":owner"), false);
  for (const value of [-1, NaN, 1.5, Infinity]) assert.equal(s.acceptCount(value, actor + ":staff"), false);
});
test("a hung read acknowledgement times out, retains IDs, retries, and ignores a late timed-out result", async () => {
  let calls = 0, late; const accepted = [], failures = [];
  const q = queueApi.createNotificationViewedQueue({ delay: 1, timeoutMs: 10, retryDelays: [1], available: () => true,
    send: ids => ++calls === 1 ? new Promise(resolve => { late = resolve; }) : Promise.resolve({ ids, unreadCount: 0, scopeKey: actor + ":personal" }),
    acknowledge: x => accepted.push(x), failed: ids => failures.push(ids),
  });
  q.enqueue(event); await wait(45); assert.equal(calls, 2); assert.equal(failures.length, 1); assert.equal(accepted.length, 1);
  late({ ids: [id(99)] }); await wait(1); assert.equal(accepted.length, 1); q.reset();
});
test("rejected IDs are not optimistic reads and are not automatically replayed", async () => {
  const rejected = [], accepted = []; let calls = 0;
  const q = queueApi.createNotificationViewedQueue({ delay: 1, available: () => true, send: async () => { calls++; return { ids: [id(99)] }; }, acknowledge: x => accepted.push(x.ids), rejected: ids => rejected.push(ids) });
  q.enqueue(event); await wait(15); assert.equal(calls, 1); assert.equal(accepted[0].length, 0); assert.equal(rejected[0][0], event); q.reset();
});

const routeState = globalThis.notificationReadRouteFixture = { record: null, calls: [], mark: false, throwMark: false, authenticated: true, unavailable: false };
const routeDeps = {
  'server-only': '',
  '@/lib/current-context': `export const getCurrentBusinessContext=async()=>({user:{id:'${actor}'}});`,
  '@/lib/workspace-selection': `export const selectWorkspaceContext=async(context,url)=>({ok:true,destination:new URL(url.searchParams.get('destination'),url)});`,
  "@/lib/app-notifications": `const s=globalThis.notificationReadRouteFixture;export const getCurrentAppNotification=async id=>{s.calls.push(['read',id]);return s.record?.id===id?s.record:null};export const markAppNotificationRead=async id=>{s.calls.push(['mark',id]);if(s.throwMark)throw Error('transient');return s.mark};`,
  "@/lib/notification-feed-items": `export const resolveAppNotificationDestination=n=>({href:n.href,workspaceId:n.workspaceId});`,
  "next/headers": `export const headers=async()=>new Headers();`,
  "next/server": `export const NextResponse={redirect:url=>({location:url.pathname+url.search+url.hash})};`,
};
const openRoute = evaluate(await bundled("app/(app)/notifications/open/[notificationId]/route.ts", routeDeps), { notificationReadRouteFixture: routeState });
for (const mark of [false, true, "throw"]) test(`authorized open keeps its page usable and carries exact retry receipt when initial mark=${mark}`, async () => {
  routeState.calls = []; routeState.mark = mark === true; routeState.throwMark = mark === "throw";
  routeState.record = { id: event, recipient_user_id: actor, href: `/bookings?date=2026-12-07&focusBookingId=${id(30)}#slot`, workspaceId: "owner:" + id(20) };
  const response = await openRoute.GET(new Request("https://reylumi.com/notifications/open/" + event), { params: Promise.resolve({ notificationId: event }) });
  const destination = new URL(response.location, "https://reylumi.com");
  assert.equal(destination.pathname, "/bookings"); assert.equal(destination.searchParams.get("notificationReadId"), event);
  assert.equal(destination.searchParams.get("focusBookingId"), id(30)); assert.equal(destination.searchParams.get("date"), "2026-12-07"); assert.equal(destination.hash, "#slot");
  assert.equal(routeState.calls.filter(x => x[0] === "mark").length, 1);
});
test("prefetch cannot acknowledge or smuggle an old read marker into its landing", async () => {
  routeState.calls = []; routeState.record = { id: event, recipient_user_id: actor, href: "/more?notificationReadId=" + id(99), workspaceId: null };
  const response = await openRoute.GET(new Request("https://reylumi.com/notifications/open/" + event, { headers: { purpose: "prefetch" } }), { params: Promise.resolve({ notificationId: event }) });
  assert.equal(response.location, "/more"); assert.equal(routeState.calls.some(x => x[0] === "mark"), false);
});
test("missing/foreign event and unsafe destination never receive a retry marker or read mutation", async () => {
  for (const record of [null, { id: event, recipient_user_id: actor, href: "https://untrusted.invalid", workspaceId: null }]) {
    routeState.record = record; routeState.calls = [];
    const response = await openRoute.GET(new Request("https://reylumi.com/notifications/open/" + event), { params: Promise.resolve({ notificationId: event }) });
    assert.equal(response.location, "/notifications?error=unavailable"); assert.equal(routeState.calls.some(x => x[0] === "mark"), false);
  }
});

const apiDeps = {
  "@/lib/current-context": `const s=globalThis.notificationReadRouteFixture;export const getCurrentBusinessContext=async()=>{s.calls.push(['context']);return{user:s.authenticated?{id:'${actor}'}:null,currentWorkspace:{id:'staff-role'}}};`,
  "@/lib/workspace-pending": `export const getAppNotificationScopeForContext=()=>({});`,
  "@/lib/notification-center": `const s=globalThis.notificationReadRouteFixture;export const loadNotificationPage=async()=>{s.calls.push(['feed']);return{items:[],unreadCount:3,cursor:null}};export const readAccountNotificationPage=loadNotificationPage;export const loadNotificationDigest=async()=>{s.calls.push(['digest']);return{items:[],unreadCount:1,cursor:null}};`,
  "@/lib/supabase/server": `export const createAuthenticatedSupabaseServerClient=async()=>{throw Error('GET must not mutate reads')};`,
  "next/headers": `export const headers=async()=>new Headers(globalThis.notificationReadRouteFixture.unavailable?{'x-reylumi-auth-unavailable':'1'}:{});`,
};
const feedRoute = evaluate(await bundled("app/api/notifications/route.ts", apiDeps), { notificationReadRouteFixture: routeState });
test("ordinary and digest GET expose only the verified actor's additive scope metadata without marking anything read", async () => {
  routeState.authenticated = true; routeState.unavailable = false;
  for (const query of ["?limit=1", "?digest=" + id(50)]) {
    routeState.calls = []; const response = await feedRoute.GET(new Request("https://reylumi.com/api/notifications" + query));
    assert.equal(response.status, 200); assert.equal((await response.json()).scopeKey, actor + ":staff-role");
    assert.equal(routeState.calls.some(x => x[0] === "mark"), false);
  }
});
test("missing and unavailable GET identity fail closed without emitting a false actor scope", async () => {
  routeState.authenticated = false; routeState.unavailable = false;
  let response = await feedRoute.GET(new Request("https://reylumi.com/api/notifications?limit=1")); assert.equal(response.status, 401); assert.equal((await response.json()).scopeKey, undefined);
  routeState.authenticated = true; routeState.unavailable = true; routeState.calls = [];
  response = await feedRoute.GET(new Request("https://reylumi.com/api/notifications?limit=1")); assert.equal(response.status, 503); assert.equal(routeState.calls.length, 0); routeState.unavailable = false;
});

const syncCode = await bundled("lib/notification-read-sync.ts", { "@/lib/experience-resource-cache": `export const experienceResourceCache={stats:()=>({suspended:false})};` });
const nativeScript = readFileSync("ios/Reylumi/NativeNotifications.js", "utf8");
function nativeFixture({ countViewer = actor, holdRead = false, hangFirstBody = false, fastDeadline = false } = {}) {
  const window = new EventTarget(), document = new EventTarget(), actions = [], gets = [], counts = []; let resolveIdentity, resolveRead;
  window.top = window; document.visibilityState = "visible";
  window.location = { href: "https://reylumi.com/bookings?notificationReadId=" + event };
  window.history = { state: null, replaceState: (_, __, value) => { window.location.href = new URL(value, window.location.href).href; } };
  window.__reylumiNotificationHost = { version: 1, nonce: "fixture" };
  const device = { installationId: id(40), token: "a".repeat(64), environment: "production", authorization: "authorized" };
  window.webkit = { messageHandlers: { reylumiNotifications: { postMessage: async body => { actions.push(body); return body.action === "status" ? { supported: true, authorization: "authorized", registered: true, device } : { ok: true }; } } } };
  window.fetch = async (input, options = {}) => {
    const url = String(input);
    if (url === "/api/notifications/devices") return options.method === "POST" ? Response.json({ recipientUserId: actor }) : new Promise(resolve => { resolveIdentity = resolve; });
    if (options.method === "POST" && url === "/api/notifications") return holdRead ? new Promise(resolve => { resolveRead = resolve; }) : Response.json({ ids: JSON.parse(options.body).ids, unreadCount: 2, scopeKey: actor + ":owner" });
    if (url === "/api/notifications?limit=1") { gets.push(url); if (hangFirstBody && gets.length === 1) return { ok: true, json: () => new Promise(() => {}) }; return Response.json({ items: [], unreadCount: 2, scopeKey: countViewer + ":staff" }); }
    throw Error("Synthetic fixture forbids other network");
  };
  window.addEventListener("kingpos:notifications-count", e => counts.push(e.detail));
  const fixtureTimer = (callback, milliseconds, ...args) => setTimeout(callback, fastDeadline && milliseconds === 8_000 ? 25 : milliseconds, ...args);
  const module = { exports: {} }, context = vm.createContext({ module, exports: module.exports, require, window, document, location: { protocol: "https:", href: window.location.href, origin: "https://reylumi.com" }, crypto: webcrypto, URL, URLSearchParams, Headers, Request, Response, AbortController, DOMException, Event, CustomEvent, EventTarget, Uint8Array, fetch: (...args) => window.fetch(...args), setTimeout: fixtureTimer, clearTimeout, queueMicrotask, console });
  vm.runInContext(nativeScript, context); vm.runInContext(syncCode, context); const api = module.exports;
  api.activateNotificationReadContext(actor, "verified-personal-scope");
  return { api, window, actions, gets, counts, bind: () => resolveIdentity(Response.json({ recipientUserId: actor })), finishRead: data => resolveRead(Response.json(data)), hasRead: () => Boolean(resolveRead), cleanup: () => window.dispatchEvent(new CustomEvent("reylumi:experience-reset", { detail: { reason: "logout" } })) };
}
test("actual native113 bridge receives fresh count only AFTER supported status binding; another role of the same person works", async () => {
  const f = nativeFixture();
  try {
    f.api.publishNotificationCount(9, actor + ":personal"); assert.equal(f.actions.filter(x => x.action === "setBadge").length, 0, "Reproduces old initial-count race");
    const flight = f.api.replayNativeNotificationCount(); assert.equal(f.gets.length, 0, "No count request before identity binds");
    f.bind(); await flight; await wait(0);
    assert.equal(f.gets.length, 1); assert.equal(f.actions.find(x => x.action === "setBadge").count, 2);
  } finally { f.cleanup(); }
});
test("fresh native badge replay rejects a different account's server scope", async () => {
  const f = nativeFixture({ countViewer: other });
  try { const flight = f.api.replayNativeNotificationCount(); f.bind(); await flight; assert.equal(f.actions.some(x => x.action === "setBadge"), false); }
  finally { f.cleanup(); }
});
test("headers followed by a permanently stalled native count JSON body release the flight and allow the next refresh", async () => {
  const f = nativeFixture({ hangFirstBody: true, fastDeadline: true });
  try {
    const first = f.api.replayNativeNotificationCount(); f.bind(); await first;
    assert.equal(f.actions.some(x => x.action === "setBadge"), false);
    await f.api.replayNativeNotificationCount();
    assert.equal(f.gets.length, 2); assert.equal(f.actions.find(x => x.action === "setBadge").count, 2);
  } finally { f.cleanup(); }
});
test("only a complete uncontested actor receipt can replace a feed refresh", async () => {
  for (const mode of ["complete", "partial", "legacy", "changed", "missingCount"]) {
    const f = nativeFixture({ holdRead: true }), refresh = [];
    try {
      f.window.addEventListener("kingpos:notifications-refresh", e => refresh.push(e.detail));
      f.api.queueViewedNotification(event);
      for (let n = 0; n < 50 && !f.hasRead(); ++n) await wait(10);
      assert.equal(f.hasRead(), true);
      if (mode === "changed") f.api.publishNotificationCount(7, actor + ":inbox");
      f.finishRead({ ids: mode === "partial" ? [] : [event], unreadCount: mode === "missingCount" ? undefined : 1,
        scopeKey: actor + (mode === "legacy" ? ":staff" : ":inbox") });
      await wait(5);
      assert.equal(refresh.length, mode === "complete" ? 0 : 1, mode);
      if (mode === "changed") assert.equal(f.api.notificationReadState.count(actor).count, 7);
      if (mode === "complete") assert.equal(f.api.notificationReadState.count(actor).count, 1);
      if (mode === "partial") assert.notEqual(f.api.notificationReadState.status(event), "confirmed");
    } finally { f.cleanup(); }
  }
});
test("logout/account change cancels pending read and ignores late previous-person ACK and count", async () => {
  const f = nativeFixture({ holdRead: true });
  try {
    f.api.queueViewedNotification(event); await wait(180); assert.equal(f.hasRead(), true);
    f.cleanup(); f.api.activateNotificationReadContext(other, "verified-other-scope");
    f.finishRead({ ids: [event], unreadCount: 0, scopeKey: actor + ":owner" }); await wait(1);
    assert.equal(f.api.notificationReadState.status(event), undefined); assert.equal(f.counts.length, 0);
  } finally { f.cleanup(); }
});
