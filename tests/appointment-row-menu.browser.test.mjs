import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const executable = process.env.TEST_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const stamp = '2026-12-15T15:00:00Z', nextStamp = '2026-12-15T15:01:00Z';
const booking = { id: '00000000-0000-4000-8000-000000000101', salon_id: '00000000-0000-4000-8000-000000000001', updated_at: stamp, start_at: '2026-12-15T15:00:00Z', end_at: '2026-12-15T16:00:00Z', normalizedStatus: 'pending', confirmation_status: 'requested', payment_status: 'not_required', customer: { name: 'Emma Wilson' }, serviceNames: ['Gel manicure'], assignedStaffNames: ['Linh'], lines: [], posTicket: null, pos_ticket_id: null, deposit_paid_cents: 0 };

async function harness() {
  const built = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';import{AppointmentRowMenu}from'./app/bookings/appointment-row-menu';
    window.fixture={scope:'owner:salon',now:Date.parse('2026-12-15T17:00:00Z'),mode:'ok',calls:[],details:0,edits:0,refreshes:0,commits:[]};
    function App(){const[props,setProps]=useState({booking:${JSON.stringify(booking)},canManage:true});window.patch=patch=>setProps(current=>({...current,...patch,booking:patch.booking?{...current.booking,...patch.booking}:current.booking}));return <main><AppointmentRowMenu {...props} timezone='America/Chicago' onDetails={()=>fixture.details++} onQuickEdit={()=>fixture.edits++} onCommitted={(command,result)=>fixture.commits.push({command,result})}/></main>};createRoot(document.getElementById('root')).render(<App/>);
  ` }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', plugins: [{ name: 'external-boundaries', setup(builder) {
    builder.onResolve({ filter: /(?:^next\/navigation$|workspace-language$|experience-scope$|overlay-dismissal$|use-dialog-viewport$|use-booking-clock$|booking-edit-client$|^\.\/actions$)/ }, args => ({ path: args.path, namespace: 'qa' }));
    builder.onLoad({ filter: /.*/, namespace: 'qa' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
      path === 'next/navigation' ? `export const useRouter=()=>({refresh(){fixture.refreshes++}});export const usePathname=()=>'/bookings';export const useSearchParams=()=>new URLSearchParams();` :
      path.endsWith('workspace-language') ? `import React from'react';export const WorkspaceText=({text})=><span>{text}</span>;export const useWorkspaceTranslation=()=>text=>text;` :
      path.endsWith('experience-scope') ? `export const useExperienceScope=()=>({context:{scope:fixture.scope,viewerId:'owner'}});` :
      path.endsWith('overlay-dismissal') ? `export const useOverlayPortalHost=()=>document.body;export const useTransientOverlay=()=>{};` :
      path.endsWith('use-dialog-viewport') ? `export const useDialogViewport=()=>{};` :
      path.endsWith('use-booking-clock') ? `export const useBookingClock=()=>fixture.now;` :
      path.endsWith('booking-edit-client') ? `export const loadBookingEditContext=async()=>{throw Error('Editor is not opened by this mutation fixture')};export const loadBookingEditStaffCandidates=loadBookingEditContext;export const previewBookingEdit=loadBookingEditContext;` :
      `export async function runBookingStatusAction(input){fixture.calls.push(structuredClone(input));const mode=fixture.mode;if(mode==='hold')await new Promise(resolve=>window.release=resolve);if(mode==='network')throw Error('fixture network');if(mode==='conflict')return{ok:false,code:'conflict',message:'This appointment changed on another screen.'};if(mode==='history'&&!input.acknowledgeNoShow)return{ok:false,code:'no_show_review_required',message:'Review history',noShowHistory:[{id:'history',startAt:'2026-12-01T16:00:00Z',timezone:'America/Chicago',services:['Pedicure'],note:'Prior no-show'}]};return{ok:true,bookingId:input.bookingId,message:'Appointment changes saved.'};}export const saveBookingEditAction=async()=>({ok:false});export const saveOwnerWorkspaceBookingAction=saveBookingEditAction;`
    }));
  } }] });
  const script = built.outputFiles.find(file => file.path.endsWith('.js')).text, css = built.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((request, response) => { response.setHeader('Content-Type', request.url === '/bundle.js' ? 'text/javascript' : 'text/html'); response.end(request.url === '/bundle.js' ? script : `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;font:14px Arial,sans-serif}*{box-sizing:border-box}${css}</style><div id="root"></div><script src="/bundle.js"></script>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: executable, headless: true });
  const errors = [];
  async function page() { const view = await browser.newPage({ viewport: { width: 390, height: 844 } }); view.on('pageerror', error => errors.push(error.message)); await view.goto(`http://127.0.0.1:${server.address().port}`); await view.getByRole('button', { name: 'Appointment actions for Emma Wilson', exact: true }).waitFor(); return view; }
  return { page, errors, async close() { await browser.close(); await new Promise(resolve => server.close(resolve)); } };
}
const open = page => page.getByRole('button', { name: 'Appointment actions for Emma Wilson', exact: true }).click();
const patch = (page, value) => page.evaluate(value => window.patch(value), value);

test('row menu keeps details local and mutations versioned, acknowledged, scoped and recoverable', { skip: !existsSync(executable), timeout: 90000 }, async t => {
  const h = await harness();
  try {
    await t.test('read-only and terminal appointments retain Details without mutation actions or extra reads', async () => {
      for (const value of [{ canManage: false }, { booking: { normalizedStatus: 'completed' } }, { booking: { posTicket: { id: 'ticket' } } }]) {
        const p = await h.page(); await patch(p, value); await open(p);
        for (const label of ['Quick edit', 'Confirm', 'Cancel appointment', 'No-show']) assert.equal(await p.getByRole('button', { name: label, exact: true }).count(), 0);
        await p.getByRole('button', { name: 'Details', exact: true }).click();
        assert.deepEqual(await p.evaluate(() => ({ details: fixture.details, calls: fixture.calls, refreshes: fixture.refreshes })), { details: 1, calls: [], refreshes: 0 }); await p.close();
      }
    });
    await t.test('quick edit is an explicit local callback; future no-show and pending-payment confirmation are unavailable', async () => {
      const p = await h.page(); await open(p); await p.getByRole('button', { name: 'Quick edit', exact: true }).click(); assert.equal(await p.evaluate(() => fixture.edits), 1);
      await patch(p, { booking: { start_at: '2026-12-16T15:00:00Z', payment_status: 'pending' } }); await open(p);
      assert.equal(await p.getByRole('button', { name: 'No-show', exact: true }).count(), 0); assert.equal(await p.getByRole('button', { name: 'Confirm', exact: true }).count(), 0); assert.deepEqual(await p.evaluate(() => fixture.calls), []); await p.close();
    });
    await t.test('double taps submit once; no optimistic success; subsequent mutations wait for a newer authoritative version', async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'hold'); await open(p); await p.getByRole('button', { name: 'Confirm', exact: true }).click();
      await p.waitForFunction(() => fixture.calls.length === 1); assert.equal(await p.evaluate(() => fixture.commits.length), 0);
      await open(p); assert.equal(await p.getByRole('button', { name: 'Confirm', exact: true }).isDisabled(), true);
      await p.evaluate(() => window.release()); await p.getByRole('status').filter({ hasText: 'Appointment changes saved.' }).waitFor();
      assert.equal(await p.evaluate(() => fixture.calls.length), 1); assert.equal(await p.getByRole('button', { name: 'Confirm', exact: true }).isDisabled(), true);
      await patch(p, { booking: { normalizedStatus: 'confirmed', confirmation_status: 'confirmed', updated_at: nextStamp } });
      assert.equal(await p.getByRole('button', { name: 'Cancel appointment', exact: true }).isEnabled(), true); await p.close();
    });
    for (const label of ['Cancel appointment', 'No-show']) await t.test(`${label} preserves reason across conflict and requires review before retrying the new version`, async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'conflict'); await open(p); await p.getByRole('button', { name: label, exact: true }).click();
      const dialog = p.getByRole('dialog'); const note = dialog.getByRole('textbox', { name: 'Reason or note (optional)' }); await note.fill('Keep this reason'); await dialog.getByRole('button', { name: label, exact: true }).click();
      await dialog.getByText('This appointment changed on another screen.', { exact: true }).waitFor(); assert.equal(await note.inputValue(), 'Keep this reason'); assert.equal(await dialog.getByRole('button', { name: label, exact: true }).isDisabled(), true);
      await patch(p, { booking: { updated_at: nextStamp, serviceNames: ['Updated manicure'] } }); await dialog.getByText('Updated manicure', { exact: true }).waitFor(); await dialog.getByRole('button', { name: 'Review latest', exact: true }).click();
      await p.evaluate(() => fixture.mode = 'ok'); await dialog.getByRole('button', { name: label, exact: true }).click(); await dialog.waitFor({ state: 'detached' });
      const calls = await p.evaluate(() => fixture.calls); assert.equal(calls.length, 2); assert.equal(calls[1].expectedUpdatedAt, nextStamp); assert.equal(calls[1].reason, 'Keep this reason'); await p.close();
    });
    await t.test('a direct confirmation conflict offers the same latest-version review instead of repeating the stale request', async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'conflict'); await open(p); await p.getByRole('button', { name: 'Confirm', exact: true }).click();
      const dialog = p.getByRole('dialog'); await dialog.getByRole('button', { name: 'Review latest', exact: true }).waitFor(); assert.equal(await dialog.getByRole('button', { name: 'Confirm', exact: true }).isDisabled(), true);
      await patch(p, { booking: { updated_at: nextStamp } }); await dialog.getByRole('button', { name: 'Review latest', exact: true }).click(); await p.evaluate(() => fixture.mode = 'ok'); await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
      await dialog.waitFor({ state: 'detached' }); assert.equal(await p.evaluate(() => fixture.calls.at(-1).expectedUpdatedAt), nextStamp); await p.close();
    });
    await t.test('excused no-show requires a nonblank reason and network errors retain it for retry', async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'network'); await open(p); await p.getByRole('button', { name: 'No-show with reason', exact: true }).click();
      const dialog = p.getByRole('dialog'), button = dialog.getByRole('button', { name: 'No-show with reason', exact: true }), note = dialog.getByRole('textbox', { name: 'Reason (required)' });
      assert.equal(await button.isDisabled(), true); await note.fill('Client called ahead'); await button.click(); await dialog.getByRole('alert').waitFor(); assert.equal(await note.inputValue(), 'Client called ahead');
      await p.evaluate(() => fixture.mode = 'ok'); await button.click(); await dialog.waitFor({ state: 'detached' }); assert.equal(await p.evaluate(() => fixture.calls.at(-1).command), 'mark_no_show_excused'); await p.close();
    });
    await t.test('no-show history requires acknowledgment and a scope reset aborts the follow-up confirmation', async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'history'); await open(p); await p.getByRole('button', { name: 'Confirm', exact: true }).click(); await p.getByRole('heading', { name: 'Previous no-shows', exact: true }).waitFor();
      await p.evaluate(() => { fixture.scope = 'other-owner:salon'; window.dispatchEvent(new Event('reylumi:experience-reset')); window.patch({ canManage: false }); });
      await p.getByRole('heading', { name: 'Previous no-shows', exact: true }).waitFor({ state: 'detached' }); assert.equal(await p.evaluate(() => fixture.calls.length), 1); assert.equal(await p.evaluate(() => fixture.commits.length), 0); await p.close();
      const approved = await h.page(); await approved.evaluate(() => fixture.mode = 'history'); await open(approved); await approved.getByRole('button', { name: 'Confirm', exact: true }).click(); await approved.getByRole('button', { name: 'Confirm anyway', exact: true }).click();
      await approved.waitForFunction(() => fixture.commits.length === 1); const calls = await approved.evaluate(() => fixture.calls); assert.equal(calls.length, 2); assert.equal(calls[1].acknowledgeNoShow, true); assert.equal(calls[1].expectedUpdatedAt, stamp); await approved.close();
    });
    await t.test('a late server acknowledgment cannot refresh or paint success into a different account', async () => {
      const p = await h.page(); await p.evaluate(() => fixture.mode = 'hold'); await open(p); await p.getByRole('button', { name: 'Confirm', exact: true }).click(); await p.waitForFunction(() => fixture.calls.length === 1);
      await p.evaluate(() => { fixture.scope = 'other:salon'; window.patch({ canManage: false }); });
      // Deliver the old response after React has committed the new account's permissions.
      await p.locator('[data-appointment-row-menu] [data-compact-filter-panel] button').filter({ hasText: /^Confirm$/ }).waitFor({ state: 'detached' });
      await p.evaluate(() => window.release()); await p.waitForTimeout(30);
      assert.deepEqual(await p.evaluate(() => ({ commits: fixture.commits.length, refreshes: fixture.refreshes })), { commits: 0, refreshes: 0 }); assert.equal(await p.getByRole('status').filter({ hasText: 'Appointment changes saved.' }).count(), 0); await p.close();
    });
    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});
