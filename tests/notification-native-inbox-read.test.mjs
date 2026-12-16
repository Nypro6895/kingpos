import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url), id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const viewer = id(1), scope = 'verified-native-staff', digest = id(90);
const state = globalThis.nativeInboxReadFixture = {};
const unused = 'export const GET=async()=>{throw Error("Unexpected endpoint")};export const POST=GET;export const DELETE=GET;';
const mocks = {
  'server-only': '',
  'next/headers': 'export const headers=async()=>new Headers(globalThis.nativeInboxReadFixture.unavailable?{"x-reylumi-auth-unavailable":"1"}:{});',
  './request-business-context': 'export const getRequestBusinessContext=async()=>{const s=globalThis.nativeInboxReadFixture;s.authority++;return{user:s.signedIn?{id:s.viewer}:null,currentWorkspace:{id:"staff-workspace"}}};',
  './experience-context': 'export const getExperienceContext=()=>({scope:globalThis.nativeInboxReadFixture.scope});',
  '@/lib/current-context': `export const getCurrentBusinessContext=async()=>{const s=globalThis.nativeInboxReadFixture;s.legacyContext++;return{user:s.signedIn?{id:s.viewer}:null,currentWorkspace:{id:"staff-workspace"}}};export const getManageWorkspaceId=id=>'manage:'+id;export const getStaffWorkspaceId=id=>'staff:'+id;`,
  '@/lib/supabase/server': `export async function createAuthenticatedSupabaseServerClient(){const s=globalThis.nativeInboxReadFixture;s.clients++;if(s.clientError)throw Error('Unavailable');if(!s.signedIn)return null;return{rpc:async(name,args)=>{s.rpc.push({name,args});if(s.hold)await s.hold;if(s.rpcError)return{error:{message:'Unavailable'}};if(name==='current_public_user_id')return{data:s.rpcViewer};if(name==='notification_digest_feed')return{data:{items:s.rows.slice(0,1)}};if(name==='notification_feed')return{data:{items:s.rows.slice(0,args.p_limit),unreadCount:9}};throw Error('Unexpected RPC '+name);}}}export const getSupabaseConfig=()=>null;`,
  './supabase/server': 'export const getSupabaseAuthUser=async()=>null;',
  '@/lib/workspace-pending': 'export const getAppNotificationScopeForContext=()=>({recipientKind:"staff",salonId:"salon",accountId:"account"});',
  './workspace-pending': 'export const getWorkspacePendingSummary=async()=>{throw Error("Unexpected summary");};',
  '@/lib/salon-profile': 'export const getSalonProfileMediaUrl=path=>path;',
  '@/lib/beauty-media': 'export const getBeautyMediaPublicUrl=()=>null;',
  '@/app/qr/actions': 'export const loadPersonalQr=async()=>{throw Error("Unexpected QR");};',
  './account-social': 'export const getAccountSavedPosts=async()=>[];',
  './customer-reviews': 'export const getMyReviewsData=async()=>null;',
  './beauty': 'export const getSelfBeautyProfilePage=async()=>null;',
  './post-comments': 'export const getPostCommentViewer=async()=>null;',
  './customer-bookings': 'export const getCustomerBookingDetail=async()=>null;export const listCustomerBookings=async()=>null;',
  './post-booking-account': 'export const postBookingSelection=()=>true;',
  '@/app/api/notifications/preview/route': unused,
  '@/app/api/notifications/preferences/route': unused,
  '@/app/api/notifications/devices/route': unused,
};
const result = await build({ stdin: { contents: `export{readAppLocalPersonalResource}from'./lib/app-local-personal-resources-server';export{GET as notificationGET}from'./app/api/notifications/route';export{createNotificationReadState}from'./lib/notification-read-state';`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'native-inbox-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'ts' }));
} }] });
const module = { exports: {} }; new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { readAppLocalPersonalResource: read, notificationGET, createNotificationReadState } = module.exports;
function reset() { Object.assign(state, { signedIn: true, unavailable: false, clientError: false, rpcError: false, viewer, rpcViewer: viewer, scope, authority: 0, legacyContext: 0, clients: 0, rpc: [], hold: null,
  rows: Array.from({ length: 3 }, (_, index) => ({ id: id(index + 10), recipient_user_id: viewer, recipient_kind: 'customer', notification_type: 'admin_message', title: `Notice ${index}`, body: null, appointment_summary: null, created_at: '2000-01-01T12:00:00Z', read_at: index ? '2000-01-02T12:00:00Z' : null, href: '/notifications', salon_id: null, account_id: null, event_key: null, thumbnail_url: null })) }); }
const named = (args = {}, options = {}) => read('http.notifications.feed', args, { scope, ...options });
const body = response => JSON.parse(response.data.body);
const direct = args => notificationGET(new Request('https://reylumi.com/api/notifications?' + new URLSearchParams(args)));

test('native named feed selects actor-v1 without adding arguments or a second business-context read', async () => {
  reset(); const args = { filter: 'unread', limit: '2', before: '2000-01-03T12:00:00Z', id: id(99) };
  const response = await named(args), actual = body(response);
  assert.equal(response.schemaVersion, 1); assert.equal(response.status, 200); assert.equal(response.scope, scope); assert.equal(response.data.status, 200);
  assert.equal(state.authority, 1); assert.equal(state.legacyContext, 0); assert.equal(state.clients, 1);
  assert.equal(actual.scopeKey, `${viewer}:inbox`);
  assert.deepEqual(state.rpc.find(call => call.name === 'notification_feed').args, { p_kind: 'customer', p_salon: null, p_account: null, p_unread: true, p_before: args.before, p_before_id: args.id, p_limit: 3 });
  const expected = await (await direct(args)).json(); assert.equal(state.legacyContext, 1);
  assert.deepEqual(actual.items, expected.items); assert.deepEqual(actual.cursor, expected.cursor); assert.equal(actual.unreadCount, expected.unreadCount);
  assert.equal(expected.scopeKey, `${viewer}:staff-workspace`);
  const counts = createNotificationReadState(); counts.activate(viewer, scope);
  assert.equal(counts.acceptCount(actual.unreadCount, actual.scopeKey), true); assert.equal(counts.count(viewer).count, 9);
});
test('digest remains on the original verified context/RPC path with the exact legacy response', async () => {
  reset(); const actual = await named({ digest, filter: 'all', limit: '2' });
  assert.equal(state.authority, 1); assert.equal(state.legacyContext, 1); assert.equal(state.rpc.some(call => call.name === 'current_public_user_id'), false);
  assert.deepEqual(state.rpc, [{ name: 'notification_digest_feed', args: { p_id: digest } }]);
  assert.deepEqual(body(actual), await (await direct({ digest, filter: 'all', limit: '2' })).json());
  reset(); assert.equal((await named({ digest: 'bad' })).data.status, 400); assert.equal(state.rpc.length, 0);
  reset(); await named({ digest: '' }); assert.equal(state.legacyContext, 1); assert.equal(state.rpc.some(call => call.name === 'current_public_user_id'), false);
});
test('the existing named authority rejects missing identity, wrong scope and outage before feed/client work', async () => {
  for (const [patch, status] of [[{ signedIn: false }, 401], [{ scope: 'other-scope' }, 409], [{ unavailable: true }, 503]]) {
    reset(); Object.assign(state, patch); await assert.rejects(named(), error => error.status === status); assert.equal(state.clients, 0); assert.deepEqual(state.rpc, []);
  }
  reset(); await assert.rejects(named({ viewerId: id(2) }), error => error.status === 400); assert.equal(state.authority, 0);
});
test('fresh actor identity and feed errors retain fail-closed inner statuses without borrowing old context', async () => {
  for (const [patch, status] of [[{ rpcViewer: null }, 401], [{ rpcViewer: 'malformed' }, 503], [{ rpcError: true }, 503], [{ clientError: true }, 503]]) {
    reset(); Object.assign(state, patch); const response = await named(); assert.equal(response.data.status, status); assert.equal(state.legacyContext, 0); assert.equal(body(response).items, undefined);
  }
});
test('feed pagination validation and cancellation still fence reads; conditional envelope rechecks actor/feed first', async () => {
  for (const args of [{ limit: '0' }, { limit: '51' }, { before: 'bad', id: id(99) }]) {
    reset(); assert.equal((await named(args)).data.status, 400); assert.equal(state.clients, 0);
  }
  reset(); const first = await named({ limit: '2' }); const before = state.rpc.length;
  const repeated = await named({ limit: '2' }, { etag: first.etag }); assert.equal(repeated.status, 304); assert.equal(repeated.data, undefined); assert.equal(state.rpc.length, before + 2);
  reset(); const controller = new AbortController(); controller.abort(); await assert.rejects(named({}, { signal: controller.signal })); assert.equal(state.clients, 0);
  reset(); let release; state.hold = new Promise(resolve => { release = resolve; }); const active = new AbortController(), pending = named({}, { signal: active.signal });
  while (!state.rpc.length) await new Promise(resolve => setImmediate(resolve)); active.abort(); release(); await assert.rejects(pending);
});
