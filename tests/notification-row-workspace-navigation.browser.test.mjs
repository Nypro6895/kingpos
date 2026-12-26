import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const salon = id(1), ownerNotice = id(2), staffNotice = id(3);
const source = `import React from'react';import{createRoot}from'react-dom/client';
import{NotificationFeedList}from'./app/notifications/notification-list';
import{installAppLocalLinkNavigation}from'./lib/app-local-link-navigation';
window.rowFixture={nextClicks:[],nativeClicks:[],viewed:[],context:{scope:'verified-staff',viewerId:'${id(4)}',authenticated:true,workspaceId:'staff:${salon}'}};
const item=(id,title,workspace)=>({id:'app:'+id,source:'app',notificationType:'booking_change',kindLabel:'Appointment',title,body:'Current appointment',meta:'Just now',createdAt:'2026-12-16T00:00:00Z',unread:true,status:'unread',action:{type:'open-app',notificationId:id,href:'/untrusted-display-hint',workspaceId:workspace,label:'Review booking'}});
if(new URL(location.href).searchParams.has('native'))installAppLocalLinkNavigation({navigate:path=>{throw Error('Notification resolver is not a registered local page: '+path)},isLocalRoute:()=>false,openOnline:path=>rowFixture.nativeClicks.push(path)});
createRoot(document.getElementById('root')).render(<details open data-dismissible-popover><summary>Notifications</summary><NotificationFeedList items={[item('${ownerNotice}','Owner appointment','manage:${salon}'),item('${staffNotice}','Own Staff appointment','staff:${salon}')]}/></details>);`;
const mocks = {
  'next/link': `import React from'react';export default function Link({href,prefetch,children,onClick,...props}){return<a {...props} href={href} data-next-link='true' data-prefetch={String(prefetch)} onClick={event=>{onClick?.(event);if(!event.defaultPrevented){event.preventDefault();window.rowFixture.nextClicks.push(href);}}}>{children}</a>;}`,
  '@/components/experience-scope': `export const useExperienceScope=()=>({context:window.rowFixture.context,validate:async()=>true});`,
  '@/components/workspace-language': `import React from'react';export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceLocale=()=>'en-US';export const useWorkspaceTranslation=()=>text=>text;`,
  '@/lib/notification-client': `export const NOTIFICATIONS_VIEWED='fixture-viewed';export const NOTIFICATIONS_REFRESH='fixture-refresh';export const queueViewedNotification=id=>window.rowFixture.viewed.push(id);export const readFeedItems=items=>items;`,
  '@/app/notifications/actions': `export const runNotificationBookingAction=async()=>{throw Error('No mutations in row navigation');};`,
  '@/app/staff/actions': `export const acceptStaffInviteByRequestFormAction=()=>{};export const declineStaffInviteByRequestFormAction=()=>{};export const cancelStaffSalonApplicationFormAction=()=>{};`,
};
const bundle = await build({ stdin: { contents: source, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', outdir: 'fixture', jsx: 'automatic', plugins: [{ name: 'row-navigation-boundaries', setup(api) {
  api.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
  api.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'tsx', resolveDir: process.cwd() }));
} }] });
async function withPage(native, run) {
  const documents = [], js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.url.startsWith('/notifications/open/')) { documents.push(request.url); response.end('<!doctype html><p>Fresh server authorization boundary</p>'); return; }
    response.end('<!doctype html><div id="root"></div><script>' + js + '</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, channel: 'msedge' });
  try {
    const page = await browser.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/staff/my-work' + (native ? '?native=1' : ''));
    await page.getByRole('link', { name: /Owner appointment/ }).waitFor();
    await run({ page, documents }); assert.deepEqual(errors, []);
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
test('a different-workspace row uses a real document navigation through the exact ID resolver', { timeout: 30000 }, async () => withPage(false, async ({ page, documents }) => {
  const owner = page.getByRole('link', { name: /Owner appointment/ }), staff = page.getByRole('link', { name: /Own Staff appointment/ });
  assert.equal(await owner.getAttribute('data-next-link'), null); assert.equal(await staff.getAttribute('data-next-link'), 'true');
  assert.equal(await owner.getAttribute('class'), await staff.getAttribute('class')); assert.equal(await owner.getAttribute('href'), '/notifications/open/' + ownerNotice);
  await owner.click(); await page.getByText('Fresh server authorization boundary').waitFor();
  assert.deepEqual(documents, ['/notifications/open/' + ownerNotice]);
}));
test('a same-workspace row keeps Next navigation without prefetch, acknowledgement or a document request', { timeout: 30000 }, async () => withPage(false, async ({ page, documents }) => {
  const staff = page.getByRole('link', { name: /Own Staff appointment/ });
  assert.equal(await staff.getAttribute('data-prefetch'), 'false'); await staff.click();
  assert.deepEqual(await page.evaluate(() => rowFixture.nextClicks), ['/notifications/open/' + staffNotice]); assert.deepEqual(documents, []);
  assert.equal(await page.locator('details').getAttribute('open'), null); assert.deepEqual(await page.evaluate(() => rowFixture.viewed), []);
}));
test('the installed native link handler hands the cross-workspace anchor to the existing hosted task once', { timeout: 30000 }, async () => withPage(true, async ({ page, documents }) => {
  await page.getByRole('link', { name: /Owner appointment/ }).click();
  assert.deepEqual(await page.evaluate(() => rowFixture.nativeClicks), ['/notifications/open/' + ownerNotice]);
  assert.deepEqual(await page.evaluate(() => rowFixture.nextClicks), []); assert.deepEqual(documents, []);
  assert.equal(await page.locator('details').getAttribute('open'), null); assert.deepEqual(await page.evaluate(() => rowFixture.viewed), []);
}));
