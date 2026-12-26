import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, relative } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const baseline = process.env.NOTIFICATION_HISTORY_BASELINE_REF;
if (baseline && !/^[a-f0-9]{40}$/.test(baseline)) throw Error('Use an exact baseline source commit.');
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = id(1), notice = id(2), salon = id(3), booking = id(4);
const next = readFileSync('node_modules/next/dist/client/components/app-router.js', 'utf8');
const copy = next.match(/function copyNextJsInternalHistoryState\(data\) \{[\s\S]*?\n\}/)?.[0];
const push = next.match(/window\.history\.pushState = function pushState\(data, _unused, url\) \{[\s\S]*?\n        \};/)?.[0];
const replace = next.match(/window\.history\.replaceState = function replaceState\(data, _unused, url\) \{[\s\S]*?\n        \};/)?.[0];
assert.ok(copy && push && replace, 'Use the installed Next history implementation, not a mock of its bypass.');
// Only Next restore delivery to hook subscribers is adapted. The exact installed
// __NA/_N decision, metadata copying and all notification code run in Chromium.
const historyRuntime = `
window.fixtureRouterHref=location.href;
history.replaceState({__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:true}},'',location.href);
const originalPushState=history.pushState.bind(history),originalReplaceState=history.replaceState.bind(history);
${copy}
const applyUrlFromHistoryPushReplace=url=>{window.fixtureRouterHref=new URL(url??location.href,location.href).href;window.dispatchEvent(new Event('fixture-native-history'));};
${push}
${replace}
`;
const fixture = `
import React from'react';import{createRoot}from'react-dom/client';
import{usePathname,useRouter,useSearchParams}from'next/navigation';
import{NotificationPreview}from'./app/notifications/notification-preview';
import{NotificationReadReceipt}from'./components/notification-read-receipt';
import{notificationReadState}from'./lib/notification-read-sync';
window.f={posts:[],reads:[],mode:new URL(location.href).searchParams.get('scenario'),scope:'verified-scope'};
window.notificationReadState=notificationReadState;
window.fixtureContext={context:{scope:f.scope,viewerId:'${actor}',workspaceId:'manage:${salon}',authenticated:true},validate:async()=>true,validationRevision:1};
window.fetch=async(input,options={})=>{
 const url=new URL(String(input),location.href);
 if(url.pathname==='/api/notifications/preview'){f.reads.push(url.href);return Response.json({presentation:'popup',authorizationScope:f.scope,scopeKey:'${actor}:manage:${salon}',destination:{href:'/bookings?date=2026-12-16&focusBookingId=${booking}',workspaceId:'manage:${salon}'},item:{id:'app:${notice}',source:'app',notificationType:'booking_change',title:'Synthetic appointment',body:'Full Set',meta:'Now',action:{type:'open-app',notificationId:'${notice}',href:'/bookings?date=2026-12-16&focusBookingId=${booking}',workspaceId:'manage:${salon}',label:'Review booking'}}});}
 if(url.pathname==='/api/notifications'&&options.method==='POST'){const ids=JSON.parse(options.body).ids;f.posts.push(ids);if(f.mode==='logout')return new Promise(()=>{});return Response.json({ids,unreadCount:0,scopeKey:'${actor}:manage:${salon}'});}
 if(url.pathname==='/api/notifications')return Response.json({items:[],unreadCount:0,scopeKey:'${actor}:manage:${salon}'});
 throw Error('External I/O forbidden: '+url.pathname);
};
function RowNavigation(){const path=usePathname(),params=useSearchParams(),router=useRouter();window.openFixtureBooking=()=>{const next=new URLSearchParams(params);next.set('bookingId','${booking}');router.replace(path+'?'+next+'#calendar');};return<output hidden data-hook-query>{params.toString()}</output>;}
function App(){return<><RowNavigation/><input aria-label='Unrelated draft' defaultValue='Keep this draft'/><NotificationReadReceipt viewerId='${actor}'/><NotificationPreview viewerId='${actor}'/></>;}
createRoot(document.getElementById('root')).render(<App/>);
`;
const mocks = {
  'next/navigation': `import{useSyncExternalStore}from'react';const subscribe=fn=>{window.addEventListener('fixture-native-history',fn);return()=>window.removeEventListener('fixture-native-history',fn);};const current=()=>useSyncExternalStore(subscribe,()=>window.fixtureRouterHref);export const usePathname=()=>new URL(current()).pathname;export const useSearchParams=()=>new URL(current()).searchParams;export const useRouter=()=>({replace:path=>history.replaceState(null,'',path),refresh:()=>{}});`,
  'next/link': `import React from'react';export default function Link({prefetch,children,...props}){return<a {...props}>{children}</a>;}`,
  '@/components/experience-scope': `export const useExperienceScope=()=>window.fixtureContext;`,
  '@/components/workspace-language': `import React from'react';export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceLocale=()=>'en-US';export const useWorkspaceTranslation=()=>text=>text;`,
  '@/components/overlay-dismissal': `export const useNativeDialogNavigation=()=>{};`,
  '@/lib/native-notifications': `export const getNativeNotificationStatus=async()=>({supported:false});`,
  '@/app/service-relay/notification-relay-summary': `export const NotificationRelaySummary=()=>null;`,
  './notification-list': `export const BookingNotificationActions=()=>null;`,
};
const changed = new Set(['app/notifications/notification-preview.tsx', 'components/notification-read-receipt.tsx', 'lib/notification-read-sync.ts']);
const bundle = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', outdir: 'fixture', jsx: 'automatic', plugins: [{ name: 'notification-native-history-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'tsx', resolveDir: process.cwd() }));
  api.onLoad({ filter: /\.[tj]sx?$/, namespace: 'file' }, a => {
    const path = relative(process.cwd(), a.path).replaceAll('\\', '/');
    if (!baseline || !changed.has(path)) return;
    return { contents: execFileSync('git', ['show', baseline + ':' + path], { encoding: 'utf8', maxBuffer: 2_000_000 }), loader: path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: dirname(a.path) };
  });
} }] });

async function withBrowser(scenario, run) {
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text, css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const server = createServer((_, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><style>' + css + '</style><div id="root"></div><script>' + historyRuntime + '</script><script>' + js + '</script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  try {
    const page = await browser.newPage(), errors = []; page.setDefaultTimeout(3500); page.on('pageerror', error => errors.push(error.message));
    const marker = scenario === 'popup' ? 'notificationPreview' : 'notificationReadId';
    await page.goto('http://127.0.0.1:' + server.address().port + `/bookings?date=2026-12-16&view=day&focusBookingId=${booking}&${marker}=${notice}&scenario=${scenario}#calendar`);
    await page.waitForFunction(() => window.openFixtureBooking);
    await run(page); assert.deepEqual(errors, []);
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
async function openRow(page) {
  await page.evaluate(() => window.openFixtureBooking());
  const url = new URL(page.url());
  assert.equal(url.searchParams.has('notificationPreview'), false); assert.equal(url.searchParams.has('notificationReadId'), false);
  assert.equal(url.searchParams.get('date'), '2026-12-16'); assert.equal(url.searchParams.get('view'), 'day'); assert.equal(url.searchParams.get('focusBookingId'), booking); assert.equal(url.searchParams.get('bookingId'), booking); assert.equal(url.hash, '#calendar');
  assert.equal(await page.getByLabel('Unrelated draft').inputValue(), 'Keep this draft'); assert.equal(await page.evaluate(() => history.state.__NA), true);
}
test('closing the actual popup updates Next query hooks before opening another booking row', { timeout: 30000 }, async () => withBrowser('popup', async page => {
  await page.getByRole('heading', { name: 'Synthetic appointment', exact: true }).waitFor();
  await page.waitForFunction(notice => notificationReadState.status(notice) === 'confirmed', notice);
  await page.getByRole('button', { name: 'Close notification' }).click();
  await page.waitForFunction(() => !document.querySelector('[data-hook-query]').textContent.includes('notificationPreview'));
  await openRow(page); assert.equal(await page.evaluate(() => f.reads.length), 1);
}));
test('an acknowledged exact receipt cannot reappear in the next booking query', { timeout: 30000 }, async () => withBrowser('receipt', async page => {
  await page.waitForFunction(notice => notificationReadState.status(notice) === 'confirmed', notice);
  await page.waitForFunction(() => !document.querySelector('[data-hook-query]').textContent.includes('notificationReadId'));
  await openRow(page);
}));
test('logout removes only its owned pending receipt from both the address and Next hooks', { timeout: 30000 }, async () => withBrowser('logout', async page => {
  await page.waitForFunction(() => f.posts.length === 1);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('reylumi:experience-reset', { detail: { reason: 'logout' } })));
  await page.waitForFunction(() => !document.querySelector('[data-hook-query]').textContent.includes('notificationReadId'));
  await openRow(page);
}));
