import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
async function compile(entry, mocks = {}) {
  return (await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'notification-ack-boundaries', setup(api) {
    api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
    api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'tsx', resolveDir: process.cwd() }));
  } }] })).outputFiles[0].text;
}
const classifierModule = { exports: {} };
new Function('module', 'exports', 'require', await compile('lib/experience-mutations.ts'))(classifierModule, classifierModule.exports, require);
const { classifyExperienceResponse } = classifierModule.exports;
const hint = new Headers({ 'x-reylumi-experience-change': 'notification-read' });
test('only an exact notification POST response hint narrows invalidation; caller hints and actions cannot opt out', () => {
  assert.equal(classifyExperienceResponse('/api/notifications', 'POST', new Headers(), hint), 'notification-read');
  assert.equal(classifyExperienceResponse('/api/notifications', 'POST', hint, new Headers()), 'data');
  for (const path of ['/api/notifications/preferences', '/api/notifications/', '/api/bookings'])
    assert.equal(classifyExperienceResponse(path, 'POST', new Headers(), hint), 'data');
  assert.equal(classifyExperienceResponse('/api/notifications', 'PATCH', new Headers(), hint), 'data');
  assert.equal(classifyExperienceResponse('/api/notifications', 'POST', new Headers({ 'Next-Action': 'action' }), new Headers({ 'x-reylumi-experience-change': 'notification-read', 'x-action-revalidated': '1' })), 'data');
  for (const change of ['scope', 'data']) assert.equal(classifyExperienceResponse('/api/notifications', 'POST', new Headers(), new Headers({ 'x-reylumi-experience-change': change })), change);
  assert.equal(classifyExperienceResponse('/api/notifications', 'POST', new Headers(), new Headers()), 'data', 'Old/no-hint clients retain the conservative fallback.');
});

const monitorSource = await compile('components/session-expiry-prompt.tsx', {
  'react': `export const useEffect=callback=>globalThis.ackMonitor.effects.push(callback);export const useLayoutEffect=()=>{};export const useRef=current=>({current});export const useState=value=>[value,next=>globalThis.ackMonitor.states.push(next)];`,
  'react-dom': 'export const createPortal=()=>null;',
  'react/jsx-runtime': 'export const jsx=()=>null;export const jsxs=jsx;',
  '@/components/workspace-language': 'export const WorkspaceText=()=>null;',
  '@/components/experience-scope': 'export const useExperienceScope=()=>({context:{scope:"verified-staff-scope"}});',
  '@/lib/reset-experience-cache': 'export const resetExperienceCaches=value=>globalThis.ackMonitor.resets.push(value);',
  '@/lib/experience-resource-cache': 'export const invalidateExperienceResources=value=>globalThis.ackMonitor.invalidations.push(value);',
  '@/app/login/login-form': 'export const LoginForm=()=>null;',
});
async function monitor() {
  const f = { effects: [], states: [], resets: [], invalidations: [], events: [], sessions: 0, authenticated: true, response: null };
  const window = new EventTarget(), document = new EventTarget(); window.location = new URL('https://fixture.invalid/staff/appointments');
  window.setInterval = () => 1; window.clearInterval = () => {}; document.visibilityState = 'visible';
  window.fetch = async input => {
    if (String(input).startsWith('/api/auth/session')) { f.sessions++; if (f.sessionGate) await f.sessionGate; return Response.json({ authenticated: f.authenticated }); }
    return f.response;
  };
  const dispatch = window.dispatchEvent.bind(window); window.dispatchEvent = event => { f.events.push(event.type); return dispatch(event); };
  const module = { exports: {} };
  vm.runInNewContext(monitorSource, { module, exports: module.exports, require, ackMonitor: f, window, document, navigator: { onLine: true }, URL, Request, Response, Headers, CustomEvent, console });
  module.exports.SessionExpiryPrompt({ authenticated: true }); const cleanups = f.effects.map(effect => effect());
  await new Promise(resolve => setImmediate(resolve));
  return { f, fetch: (...args) => window.fetch(...args), close: () => cleanups.forEach(cleanup => cleanup?.()) };
}
test('actual mounted fetch monitor invalidates only notification resources on a read ACK without role refresh events', async () => {
  const m = await monitor(); try {
    m.f.response = Response.json({ ids: [] }, { headers: hint }); await m.fetch('/api/notifications', { method: 'POST' });
    assert.deepEqual(JSON.parse(JSON.stringify(m.f.invalidations)), [{ scope: 'verified-staff-scope', tags: ['notification-center'] }]);
    assert.deepEqual(m.f.events, []); assert.equal(m.f.sessions, 1); assert.deepEqual(m.f.resets, []);
    for (const [path, headers, event] of [['/api/notifications/preferences', hint, 'reylumi:experience-mutation'], ['/api/notifications', new Headers(), 'reylumi:experience-mutation'], ['/api/bookings', new Headers({ 'x-reylumi-experience-change': 'scope' }), 'reylumi:experience-scope-changed']]) {
      m.f.response = Response.json({}, { headers }); await m.fetch(path, { method: 'POST' }); assert.equal(m.f.events.at(-1), event);
    }
  } finally { m.close(); }
});
test('notification-read hint cannot suppress 401 session expiry checks or action revalidation', async () => {
  const m = await monitor(); try {
    m.f.authenticated = false; m.f.response = Response.json({}, { status: 401, headers: hint }); await m.fetch('/api/notifications', { method: 'POST' });
    assert.equal(m.f.sessions, 2); assert.equal(m.f.resets.length, 1); assert.equal(m.f.resets[0].reason, 'expired'); assert.deepEqual(m.f.invalidations, []);
  } finally { m.close(); }
  const action = await monitor(); try {
    action.f.response = Response.json({}, { headers: { 'x-reylumi-experience-change': 'notification-read', 'x-action-revalidated': '1' } });
    await action.fetch('/api/notifications', { method: 'POST', headers: { 'Next-Action': 'existing-action' } });
    assert.equal(action.f.events.at(-1), 'reylumi:experience-mutation'); assert.equal(action.f.sessions, 2);
  } finally { action.close(); }
});

const routeState = globalThis.notificationReadHint = { authenticated: true, error: null };
const routeSource = await compile('app/api/notifications/route.ts', {
  '@/lib/request-origin': 'export const isSameOriginMutation=()=>true;',
  '@/lib/current-context': 'export const getCurrentBusinessContext=async()=>({user:globalThis.notificationReadHint.authenticated?{id:"actor"}:null,currentWorkspace:{id:"staff:salon"}});',
  '@/lib/workspace-pending': 'export const getAppNotificationScopeForContext=()=>({recipientKind:"staff",salonId:"salon"});',
  '@/lib/notification-center': 'export const loadNotificationPage=async()=>({items:[],unreadCount:0});export const loadNotificationDigest=async()=>({items:[]});export const readAccountNotificationPage=loadNotificationPage;',
  '@/lib/supabase/server': 'export const createAuthenticatedSupabaseServerClient=async()=>globalThis.notificationReadHint.authenticated?{rpc:async()=>({data:[],error:globalThis.notificationReadHint.error})}:null;',
  'next/headers': 'export const headers=async()=>new Headers();',
});
const routeModule = { exports: {} }; new Function('module', 'exports', 'require', routeSource)(routeModule, routeModule.exports, require);
test('passive POSTs do not trigger workspace refresh, while real writes, explicit changes and actions still do', async () => {
  const m = await monitor();
  try {
    const reads = ['/api/public-booking/availability', '/api/bookings/edit/preview', '/api/bookings/edit/staff-candidates', '/api/location/suggestions', '/api/images/normalize'];
    m.f.response = Response.json({ ok: true });
    for (const url of reads) await m.fetch(url, { method: 'POST' });
    assert.deepEqual(m.f.events, []);
    assert.equal(m.f.invalidations.length, 0);
    for (const url of ['/api/public-booking/confirm', '/api/images/upload', '/api/bookings/edit/save', '/api/location/suggestions/other']) await m.fetch(url,{method:'POST'});
    assert.equal(m.f.events.length, 4);
    for (const url of reads) {
      assert.equal(classifyExperienceResponse(url, 'DELETE', new Headers(), new Headers()), 'data');
      assert.equal(classifyExperienceResponse(url, 'POST', new Headers(), new Headers({'x-reylumi-experience-change':'scope'})), 'scope');
      assert.equal(classifyExperienceResponse(url, 'POST', new Headers({'Next-Action':'a'}), new Headers({'x-action-revalidated':'2'})), 'data');
    }
  } finally { m.close(); }
});

test('ordinary RSC response may render while the live expiry probe runs, and a late denial still resets the session', async () => {
  for (const [url, extra, wait] of [['/staff/appointments',{},false],['/staff/appointments',{'x-action-redirect':'/login'},true],['/staff/appointments',{'x-reylumi-experience-change':'scope'},true],['/admin',{},true],['/settings',{},true]]) {
    const m = await monitor();
    let release;
    try {
      m.f.sessionGate = new Promise(r => {release=r});
      m.f.authenticated = false;
      m.f.response = new Response('RSC', { headers: { 'content-type':'text/x-component; charset=utf-8', ...extra } });
      let delivered = false;
      const action = m.fetch(url,{method:'POST',headers:{'Next-Action':'a'}}).then(()=>{delivered=true;});
      await new Promise(r=>setImmediate(r));
      assert.equal(m.f.sessions,2);
      assert.equal(delivered,!wait);
      release(); await action; await new Promise(r=>setImmediate(r));
      assert.equal(m.f.resets.length,1);
      assert.equal(m.f.resets[0].reason,'expired');
    } finally { release?.(); m.close(); }
  }
});
test('server emits the narrow hint only for successful exact-ID/all read acknowledgements', async () => {
  const post = body => routeModule.exports.POST(new Request('https://fixture.invalid/api/notifications', { method: 'POST', body: JSON.stringify(body) }));
  routeState.authenticated = true; routeState.error = null;
  for (const body of [{ ids: [] }, { all: true }]) assert.equal((await post(body)).headers.get('x-reylumi-experience-change'), 'notification-read');
  assert.equal((await post({ ids: ['bad'] })).headers.get('x-reylumi-experience-change'), null);
  routeState.authenticated = false; const denied = await post({ ids: [] }); assert.equal(denied.status, 401); assert.equal(denied.headers.get('x-reylumi-experience-change'), null);
  routeState.authenticated = true; routeState.error = { message: 'Provider failure' }; const failed = await post({ ids: [] }); assert.equal(failed.status, 503); assert.equal(failed.headers.get('x-reylumi-experience-change'), null);
  routeState.error = null; const get = await routeModule.exports.GET(new Request('https://fixture.invalid/api/notifications')); assert.equal(get.headers.get('x-reylumi-experience-change'), null);
});
