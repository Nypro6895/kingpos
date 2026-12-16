import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const require = createRequire(import.meta.url);
const native113 = "a65b13e22a5394c0a2d3a10b101faaa3082227f0";
const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const state = globalThis.notificationOpenHostedFixture = {
  calls: [], actor: uuid(1), record: null, markResult: true, unavailable: false,
  nativeResult: null, hostedPaths: [], localPaths: [], nativeCommands: [],
};
const fixtureBytes = readFileSync(new URL('./fixtures/notification-native113-navigation.json', import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), 'a75ffdb18d205ec6eb3cee7369595f1ea549696b4a4fc1d6886135e1ffe01e6b', 'Pin the original build113 source fixture');
const nativeFixture = JSON.parse(fixtureBytes);
assert.equal(nativeFixture.actualSourceCommit, native113);
for (const piece of Object.values(nativeFixture.pieces)) assert.equal(createHash('sha256').update(piece.text).digest('hex'), piece.fragmentSHA256);
const nativeCommand = nativeFixture.pieces['command-client'].text;
const nativeWorkspace = nativeFixture.pieces['workspace-navigation'].text;
const registryFunction = nativeFixture.pieces['page-admission-function'].text;
const nativeNavigate = nativeFixture.pieces['navigate-block'].text;

const modules = {
  'server-only': '',
  '@/lib/workspace-selection': `export const selectWorkspaceContext=async(context,url)=>({ok:true,destination:new URL(url.searchParams.get('destination'),url)});`,
  "@/lib/app-notifications": `const s=globalThis.notificationOpenHostedFixture;
    export const getCurrentAppNotification=async id=>{s.calls.push({op:'read-authorized',id});return !s.unavailable&&s.record?.id===id&&s.record.recipient_user_id===s.actor?s.record:null};
    export const markAppNotificationRead=async id=>{s.calls.push({op:'mark-read',id});return s.markResult};
    export const markAppNotificationsRead=async()=>{throw Error('Blanket read is outside this fixture')};`,
  "@/lib/current-context": `export const getManageWorkspaceId=id=>'manage:'+id;export const getStaffWorkspaceId=id=>'staff:'+id;
    export const getCurrentBusinessContext=async()=>({user:{id:globalThis.notificationOpenHostedFixture.actor}});
    export const setNormalizedWorkspaceContext=async()=>{throw Error('Opening a notice must not mutate workspace in the action')};`,
  "@/lib/workspace-pending": `export const getAppNotificationScopeForContext=()=>{throw Error('Outside this fixture')};`,
  "@/lib/supabase/server": `export const createAuthenticatedSupabaseServerClient=async()=>{throw Error('No booking writes in navigation fixture')};`,
  "next/cache": `export const revalidatePath=path=>globalThis.notificationOpenHostedFixture.calls.push({op:'revalidate',path});`,
  "next/navigation": `export const redirect=path=>{throw Object.assign(Error('NEXT_REDIRECT'),{location:path})};`,
  "next/headers": `export const headers=async()=>new Headers();`,
  "next/server": `export const NextResponse={redirect:url=>({status:307,location:url.pathname+url.search+url.hash})};`,
  "@/app/staff/appointments/actions": `export const confirmStaffBookingWithReviewAction=()=>{throw Error('No booking writes in navigation fixture')};`,
  "@/app/bookings/actions": `export const saveOwnerWorkspaceBookingAction=()=>{throw Error('No booking writes in navigation fixture')};`,
  "./app-local-host": `export const appLocalPath=value=>{const u=new URL(value,'https://reylumi.com');if(!value.startsWith('/')||value.startsWith('//')||u.origin!=='https://reylumi.com')throw Error('Invalid path');return u.pathname+u.search+u.hash};
    export const getAppLocalHost=()=>({isNative:true,command:async(name,args)=>{const s=globalThis.notificationOpenHostedFixture;s.nativeCommands.push({name,args});return s.nativeResult},openOnline:async path=>{globalThis.notificationOpenHostedFixture.hostedPaths.push(path)}});`,
  "./app-local-command-codec": `export const encodeAppLocalValue=async value=>value;`,
  "./app-local-upload-client": `export const handlesAppLocalFileCommand=async()=>({handled:false});`,
  "fixture:native113-command": nativeCommand,
  "./app-local-command-client": nativeCommand,
  "./app-local-shell-workspace-navigation": nativeWorkspace,
  "fixture:native113-registry": `const urlFor=path=>new URL(path,'https://reylumi.com');const getAppLocalHelpGuide=()=>null;const pages=new Map(['staff.work','owner.today'].map(id=>[id,{id}]));\n${registryFunction}`,
  "fixture:native113-navigate": `import{getAppLocalPage}from'fixture:native113-registry';import{getAppLocalHost,appLocalPath}from'./app-local-host';
    const useCallback=f=>f,appLocalRouteAlias=()=>null,isPublic=()=>false,ownerPaths=new Set(),current={current:'/notifications'},admitted={current:{}},request={current:null},handoffPath={current:null};
    const usable=()=>false,transition=path=>globalThis.notificationOpenHostedFixture.localPaths.push(path),verify=()=>{},authorityFamily=()=>'',recoveryAttempts={current:new Set()};
    ${nativeNavigate}\nexport{navigate};`,
};

async function load(entry, fixture = false) {
  const result = await build({
    ...(fixture ? { stdin: { contents: `export * from '${entry}';`, resolveDir: process.cwd(), loader: "ts" } } : { entryPoints: [entry] }),
    bundle: true, write: false, platform: "node", format: "cjs",
    plugins: [{ name: "io-boundaries-and-actual-113-source", setup(api) {
      api.onResolve({ filter: /.*/ }, args => Object.hasOwn(modules, args.path) ? { path: args.path, namespace: "fixture" } : undefined);
      api.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: modules[args.path], loader: "ts", resolveDir: process.cwd() }));
    } }],
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", result.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const action = await load("app/notifications/actions.ts");
const openRoute = await load("app/(app)/notifications/open/[notificationId]/route.ts");
const bridge = await load("fixture:native113-command", true);
const registry = await load("fixture:native113-registry", true);
const navigation = await load("fixture:native113-navigate", true);

function reset(kind = "staff", read = false) {
  state.calls.length = 0; state.actor = uuid(1); state.unavailable = false; state.markResult = !read;
  state.record = { id: uuid(10), recipient_user_id: uuid(1), recipient_kind: kind, notification_type: "financial_input_updated", salon_id: uuid(20), read_at: read ? "2026-12-08T18:00:00Z" : null, href: "/staff/my-work?inputEvent=" + uuid(30) + "&eventDate=2026-12-08#input-history" };
  state.nativeCommands.length = 0; state.hostedPaths.length = 0; state.localPaths.length = 0;
}
function form(id = uuid(10)) {
  const value = new FormData(); value.set("notification_id", id);
  value.set("href", "https://untrusted.invalid/admin"); value.set("workspace_id", "manage:" + uuid(99));
  return value;
}
async function actionRedirect(input) {
  try { await action.openAppNotificationAction(input); assert.fail("Expected redirect"); }
  catch (error) { if (typeof error.location !== "string") throw error; return error.location; }
}

for (const kind of ["owner_manager", "staff", "customer"]) for (const read of [false, true]) {
  test(`${kind} ${read ? "already read" : "unread"} hands off only the authorized canonical ID without acknowledging unseen content`, async () => {
    reset(kind, read); const location = await actionRedirect(form());
    assert.equal(location, "/notifications/open/" + uuid(10));
    assert.deepEqual(state.calls, [{ op: "read-authorized", id: uuid(10) }]);
    assert.equal(location.includes("untrusted"), false); assert.equal(location.includes(uuid(99)), false);
  });
}
for (const scenario of ["malformed", "unknown", "foreign", "unavailable"]) {
  test(`${scenario} notification cannot mark read or choose a supplied target`, async () => {
    reset(); if (scenario === "foreign") state.actor = uuid(2); if (scenario === "unavailable") state.unavailable = true;
    const input = scenario === "malformed" ? "https://untrusted.invalid" : scenario === "unknown" ? uuid(11) : uuid(10);
    assert.equal(await actionRedirect(form(input)), "/notifications?error=unavailable");
    assert.equal(state.calls.some(x => x.op !== "read-authorized"), false);
    if (scenario === "malformed") assert.deepEqual(state.calls, []);
  });
}
test("GET resolver still owns workspace and exact query/anchor after the action handoff", async () => {
  reset(); const location = await actionRedirect(form()); const response = await openRoute.GET(new Request("https://reylumi.com" + location), { params: Promise.resolve({ notificationId: uuid(10) }) });
  const destination = new URL(response.location, "https://reylumi.com"); assert.equal(destination.pathname, "/staff/my-work");
  assert.equal(destination.searchParams.get("notificationReadId"), state.record.id);
  destination.searchParams.delete("notificationReadId");
  assert.equal(destination.pathname + destination.search + destination.hash, state.record.href);
});
test("recipient access is rechecked at the fresh resolver, never carried in the action redirect", async () => {
  reset(); const location = await actionRedirect(form()); state.calls.length = 0; state.actor = uuid(2);
  const response = await openRoute.GET(new Request("https://reylumi.com" + location), { params: Promise.resolve({ notificationId: uuid(10) }) });
  assert.equal(response.location, "/notifications?error=unavailable"); assert.deepEqual(state.calls, [{ op: "read-authorized", id: uuid(10) }]);
});
test("actual build113 command redirect and navigate branch open hosted ID resolver rather than old local My Work", async () => {
  reset(); const location = await actionRedirect(form()); state.nativeResult = { redirect: location };
  const previous = { window: globalThis.window, history: globalThis.history };
  const events = [];
  globalThis.window = { __reylumiAppLocalContext: { generation: "fixture-generation" }, dispatchEvent: event => { events.push(event); if (event.type === "reylumi:app-local-navigate") navigation.navigate(event.detail.path); } };
  globalThis.history = { pushState: () => assert.fail("Resolver must not render a local route"), replaceState: () => assert.fail("Resolver must not render a local route") };
  try {
    bridge.setAppLocalCommandScope("person:staff"); await bridge.invokeAppLocalCommand("original-notification-open-command", [form()]);
    assert.equal(registry.getAppLocalPage(state.record.href)?.id, "staff.work", "Reproduces why the previous direct redirect chose the old bundled leaf");
    assert.equal(registry.getAppLocalPage(location), null);
    assert.deepEqual(state.hostedPaths, [location]); assert.deepEqual(state.localPaths, []);
    assert.equal(state.nativeCommands.some(x => x.name === "shell.switch-workspace"), false);
    assert.equal(events.filter(x => x.type === "reylumi:app-local-navigate").length, 1);
  } finally { globalThis.window = previous.window; globalThis.history = previous.history; }
});

test("a check-in approval inbox tap on actual build113 navigation opens the HTTPS review without answering it", async () => {
  reset("customer");
  state.record.notification_type="check_in_identity_confirmation";
  state.record.href="/notifications/check-in/"+uuid(40);
  state.record.event_key="check-in-identity:"+uuid(40);
  const location=await actionRedirect(form());state.nativeResult={redirect:location};
  const previous={window:globalThis.window,history:globalThis.history};
  globalThis.window={__reylumiAppLocalContext:{generation:"fixture-generation"},dispatchEvent:event=>{if(event.type==="reylumi:app-local-navigate")navigation.navigate(event.detail.path);}};
  globalThis.history={pushState:()=>assert.fail("Approval must not render locally"),replaceState:()=>assert.fail("Approval must not render locally")};
  try {
    bridge.setAppLocalCommandScope("person:customer");await bridge.invokeAppLocalCommand("original-notification-open-command",[form()]);
    assert.deepEqual(state.hostedPaths,[location]);assert.deepEqual(state.localPaths,[]);assert.equal(registry.getAppLocalPage(state.record.href),null);
    const result=await openRoute.GET(new Request("https://reylumi.com"+location),{params:Promise.resolve({notificationId:uuid(10)})});
    assert.equal(new URL(result.location,"https://reylumi.com").pathname,state.record.href);assert.equal(new URL(result.location,"https://reylumi.com").searchParams.get("notificationReadId"),uuid(10));assert.ok(state.calls.every(call=>["read-authorized","mark-read","revalidate"].includes(call.op)));
  } finally {globalThis.window=previous.window;globalThis.history=previous.history;}
});
