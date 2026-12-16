import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const bookingId = '00000000-0000-4000-8000-000000000101';
const firstLineId = '00000000-0000-4000-8000-000000000201';
const neneLineId = '00000000-0000-4000-8000-000000000202';
const otherId = '00000000-0000-4000-8000-000000000999';
const artifacts = 'artifacts/booking-notification-calendar-focus/ui';

test('real Owner agenda and Staff schedule preserve browse/actions while notification focus targets an authorized line', { timeout: 120000 }, async t => {
  // Actual row/view and their real CSS are bundled. Only neighboring controls,
  // translation/overlay providers, navigation and server actions are isolated.
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{OwnerAgendaRow}from'./app/bookings/owner-agenda-row';
    import{StaffScheduleView}from'./app/staff/appointments/staff-schedule-view';
    import'./app/bookings/booking-workspace.css';
    import'./app/staff/appointments/staff-appointments.css';
    window.calls=[];window.details=[];window.scrolls=[];window.refreshes=0;
    const scroll=Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView=function(options){window.scrolls.push({booking:this.dataset.bookingId,lines:this.dataset.bookingLineIds?.split(' '),options});scroll.call(this,options)};
    const booking={id:'${bookingId}',updated_at:'2026-12-09T17:00:00Z',start_at:'2026-12-09T17:00:00Z',end_at:'2026-12-09T17:45:00Z',normalizedStatus:'pending',confirmation_status:'requested',customer:{id:'fixture-customer',name:'David Example',phone:'4145550100',email:'david@example.test'},assignedStaffNames:['Nene'],serviceNames:['Luxury Pedicure'],durationMinutes:45,subtotal:50,noShowCount:0,public_notes:'Please use blue polish.',internal_notes:'Synthetic private note',posTicket:null};
    const line={bookingId:'${bookingId}',id:'${firstLineId}',customerName:'David Example',customerPhone:null,customerContactVisible:false,startAt:'2026-12-09T17:00:00Z',endAt:'2026-12-09T17:15:00Z',serviceName:'Polish Change',price:15,status:'confirmed',confirmationStatus:'confirmed',lineStatus:'scheduled',noShowCount:0,noShowEligible:false,noShowReason:null,publicNotes:null,serviceNote:null,inspiration:null,ticketId:null};
    const lines=[line,{...line,id:'${neneLineId}',serviceName:'Luxury Pedicure · Nene',startAt:'2026-12-09T17:15:00Z',endAt:'2026-12-09T18:00:00Z',price:50}];window.originalLines=lines;
    const data={appointments:lines,upcomingCount:2,assignedServices:[],availabilityRules:[],bookingEnabled:true,bookingReadiness:null,canViewTickets:false,days:[{date:'2026-12-09',label:'Wed, Dec 9'}],nextAppointmentDays:{appointments:[],hasMore:false},rangeStart:'2026-12-09',rangeEnd:'2026-12-09',selectedAppointment:null,salonBookingStatus:{onlineBookingOpen:true},staff:{id:'fixture-nene',displayName:'Nene',jobTitle:null,onlineBookingEnabled:true},timeBlocks:[],timezone:'America/Chicago',view:'list'};
    const initial={mode:new URLSearchParams(location.search).get('mode')||'staff',booking,canManage:true,data,params:{date:'2026-12-09',view:'list'},scope:'person-one:salon-one',salonId:'salon-one'};
    function Fixture(){const[state,setState]=useState(initial);window.changeFixture=patch=>setState(current=>({...current,...patch,booking:patch.booking?{...current.booking,...patch.booking}:current.booking,data:patch.data?{...current.data,...patch.data}:current.data,params:patch.params??current.params}));return state.mode==='owner'?<main data-booking-surface='owner'><OwnerAgendaRow key={state.booking.normalizedStatus+state.canManage+state.booking.start_at+state.booking.posTicket?.id} booking={state.booking} timezone='America/Chicago' canManage={state.canManage} onOpen={value=>window.details.push(value.id)}/></main>:<StaffScheduleView data={state.data} params={state.params} salonId={state.salonId} scope={state.scope}/>;}
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: { 'process.env': '{}' }, plugins: [{ name: 'external-boundaries', setup(builder) {
    builder.onResolve({ filter: /(?:^next\/(?:navigation|link)$|(?:workspace-language|workspace-link|overlay-dismissal|experience-scope)$|components\/booking-ui\/(?:use-booking-clock|no-show-confirmation|staff-booking-link)$|app\/staff\/appointments\/(?:staff-schedule-interactions|staff-schedule-calendar|staff-confirm-booking-button|staff-no-show-button|staff-create-appointment|staff-booking-settings-client)$|^\.\/actions$)/ }, args => ({ path: args.path, namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
      path === 'next/navigation' ? `export const useRouter=()=>({refresh(){window.refreshes++}});export const usePathname=()=>'/bookings';export const useSearchParams=()=>new URLSearchParams();` :
      path === 'next/link' ? `import React from'react';export default function Link({children,...props}){return<a {...props}>{children}</a>}` :
      path.endsWith('workspace-link') ? `import React from'react';export const WorkspaceLink=({children,...props})=><a {...props}>{children}</a>;` :
      path.endsWith('workspace-language') ? `import React from'react';export const useWorkspaceTranslation=()=>value=>value;export const WorkspaceText=({text})=><span>{text}</span>;export const WorkspaceElement=({as:Tag='div',children,...props})=><Tag {...props}>{children}</Tag>;` :
      path.endsWith('experience-scope') ? `export const useExperienceScope=()=>({context:{scope:'person-one:salon-one',viewerId:'fixture-viewer'}});` :
      path.endsWith('overlay-dismissal') ? `export const useOverlayPortalHost=()=>document.body;export const useTransientOverlay=()=>{};` :
      path.endsWith('use-booking-clock') ? `export const useBookingClock=()=>Date.parse('2026-12-09T18:30:00Z');` :
      path.endsWith('no-show-confirmation') ? `export async function confirmNoShowHistory(){return true}` :
      path.endsWith('staff-schedule-interactions') ? `import React from'react';export const StaffScheduleInteractions=({children})=><>{children}</>;export const StaffAppointmentStatus=({children})=><>{children}</>;` :
      path.endsWith('staff-schedule-calendar') ? `export const StaffScheduleCalendar=()=>null;` :
      path.endsWith('staff-confirm-booking-button') ? `import React from'react';export const StaffConfirmBookingButton=()=> <button onClick={()=>window.calls.push({type:'staff-confirm'})}>Confirm</button>;` :
      path.endsWith('staff-no-show-button') ? `import React from'react';export const StaffNoShowButton=({eligible})=>eligible?<button onClick={()=>window.calls.push({type:'staff-no-show'})}>No-show</button>:null;` :
      path.endsWith('staff-create-appointment') ? `export const StaffCreateAppointment=()=>null;` :
      path.endsWith('staff-booking-settings-client') ? `export const StaffBookingSettings=()=>null;` :
      path.endsWith('staff-booking-link') ? `export const StaffBookingLink=()=>null;` :
      `export async function runBookingStatusAction(input){window.calls.push({type:'status',input});return{ok:true,message:'Appointment confirmed.'}};export async function createBookingPosTicketAction(input){window.calls.push({type:'ticket',input});return{ok:true,ticketId:'fixture-ticket',message:'Ticket created.'}};export const saveBookingEditAction=async()=>{throw Error('Unexpected edit save')};export const saveOwnerWorkspaceBookingAction=saveBookingEditAction;export const readOwnerAppointmentPaymentLinkAction=async()=>{throw Error('Unexpected payment read')};`
    }));
  } }] });
  const script = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif}button,a{-webkit-tap-highlight-color:transparent}${css}</style></head><body><div id="root"></div><script>${script}</script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_BROWSER_PATH, channel: process.env.TEST_BROWSER_PATH ? undefined : 'chrome' });
  const errors = [], external = [], results = [];
  mkdirSync(artifacts, { recursive: true });
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function page(mode = 'staff', width = 390, height = 844) {
    const result = await browser.newPage({ viewport: { width, height } });
    result.setDefaultTimeout(6000);
    result.on('pageerror', error => errors.push(error.message));
    await result.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : (external.push(route.request().url()), route.abort()));
    await result.goto(`${origin}/?mode=${mode}`);
    await result.locator(mode === 'owner' ? '.owner-agenda-row' : '.staff-visit').first().waitFor();
    await settle(result); return result;
  }
  async function settle(view) { await view.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))); }
  async function change(view, patch) { await view.evaluate(value => window.changeFixture(value), patch); await settle(view); }
  async function focus(view, line = neneLineId, extra = {}) { await change(view, { params: { date: '2026-12-09', view: 'list', focusBookingId: bookingId, focusLineId: line }, ...extra }); }
  async function snapshot(view) { return view.evaluate(() => ({ scrolls: window.scrolls, highlighted: [...document.querySelectorAll('[data-notification-focus="true"]')].map(row => ({booking:row.dataset.bookingId,lines:row.dataset.bookingLineIds?.split(' ')})), open: document.querySelectorAll('details[open]').length, dialogs: document.querySelectorAll('dialog,[role="dialog"]').length, calls: window.calls, details: window.details })); }
  async function check(name, run) { await t.test(name, async () => { await run(); results.push(name); }); }
  try {
    await check('Owner row retains five columns and compact content while ellipsis Details expands locally without mutation', async () => {
      for (const width of [390, 1200]) {
        const view = await page('owner', width);
        const summary = view.locator('.owner-agenda-row');
        assert.match(await summary.innerText(), /11:00 AM[\s\S]*Nene[\s\S]*Luxury Pedicure[\s\S]*45 min · \$50.00[\s\S]*David Example/);
        const geometry = await summary.evaluate(row => ({ columns: getComputedStyle(row).gridTemplateColumns.split(' ').length, width: row.getBoundingClientRect().width, positions: [...row.children].map(child => { const r = child.getBoundingClientRect(); return { x: r.x, right: r.right, height: r.height }; }), overflow: document.documentElement.scrollWidth > innerWidth }));
        assert.equal(geometry.columns, 5); assert.equal(geometry.overflow, false);
        assert.ok(geometry.positions.every((position, index, all) => index === 0 || position.x >= all[index - 1].right - 1));
        assert.ok(geometry.positions[4].height >= 44);
        assert.equal(await view.locator('[data-booking-inline-details]').count(), 0, 'Closed rows do not mount appointment details or their related controls');
        assert.equal(await view.getByRole('button', { name: /Edit/i }).count(), 0);
        const button = view.getByRole('button', { name: 'Appointment actions for David Example', exact: true });
        assert.equal(await view.locator('.owner-agenda-edit').count(), 0, 'The old detail-navigation chevron is replaced by the menu');
        await button.click();
        assert.deepEqual(await view.evaluate(() => ({ details: window.details, calls: window.calls, open: document.querySelector('details').open })), { details: [], calls: [], open: false });
        await view.getByRole('button', { name: 'Details', exact: true }).click();
        await view.locator('[data-booking-inline-details]').waitFor();
        assert.deepEqual(await view.evaluate(() => ({ details: window.details, calls: window.calls, open: document.querySelector('details').open })), { details: [], calls: [], open: true });
        await view.screenshot({ path: `${artifacts}/owner-${width}.png`, fullPage: true }); await view.close();
      }
    });
    await check('Owner status/action gates remain intact for pending, confirmed, future, ticketed, terminal and read-only rows', async () => {
      const cases = [
        { booking: { normalizedStatus: 'pending' }, canManage: true, actions: ['Details', 'Quick edit', 'Confirm', 'Cancel appointment', 'No-show', 'No-show with reason'], ticketActions: [] },
        { booking: { normalizedStatus: 'confirmed', confirmation_status: 'confirmed' }, canManage: true, actions: ['Details', 'Quick edit', 'Cancel appointment', 'No-show', 'No-show with reason'], ticketActions: ['Create ticket'] },
        { booking: { normalizedStatus: 'confirmed', start_at: '2026-12-10T19:00:00Z', confirmation_status: 'confirmed' }, canManage: true, actions: ['Details', 'Quick edit', 'Cancel appointment'], ticketActions: [] },
        { booking: { normalizedStatus: 'completed', posTicket: { id: 'fixture-ticket' } }, canManage: true, actions: ['Details'], ticketActions: [], ticket: true, label: 'Completed' },
        { booking: { normalizedStatus: 'cancelled' }, canManage: true, actions: ['Details'], ticketActions: [], label: 'Cancelled' },
        { booking: { normalizedStatus: 'pending' }, canManage: false, actions: ['Details'], ticketActions: [] },
      ];
      for (const scenario of cases) {
        const view = await page('owner'); await change(view, scenario); await view.getByRole('button', { name: 'Appointment actions for David Example', exact: true }).click();
        assert.deepEqual((await view.locator('[data-compact-filter-panel] button').allTextContents()).slice(1), scenario.actions);
        await view.getByRole('button', { name: 'Details', exact: true }).click();
        await view.locator('[data-booking-inline-details]').waitFor();
        assert.deepEqual(await view.locator('.owner-agenda-actions button').allTextContents(), scenario.ticketActions);
        assert.equal(await view.getByRole('link', { name: 'POS ticket', exact: true }).count(), scenario.ticket ? 1 : 0);
        if (scenario.label) assert.match(await view.locator('.owner-agenda-customer').innerText(), new RegExp(scenario.label));
        assert.equal(await view.evaluate(() => window.calls.length), 0); await view.close();
      }
      const view = await page('owner'); await view.getByRole('button', { name: 'Appointment actions for David Example', exact: true }).click(); await view.getByRole('button', { name: 'Confirm', exact: true }).click();
      await view.getByRole('status').waitFor();
      assert.deepEqual(await view.evaluate(() => window.calls), [{ type: 'status', input: { bookingId, expectedUpdatedAt: '2026-12-09T17:00:00Z', command: 'confirm', reason: '' } }]); await view.close();
    });
    const selectedVisit = [{booking:bookingId,lines:[firstLineId,neneLineId]}];
    await check('Staff notification highlights the compact visit containing the exact second Nene line, without opening Detail/Edit', async () => {
      const view = await page(); await focus(view);
      const state = await snapshot(view);
      assert.deepEqual(state.highlighted, selectedVisit);
      assert.deepEqual(state.scrolls, [{ booking: bookingId, lines:[firstLineId,neneLineId], options: { block: 'center', behavior: 'auto' } }]);
      assert.equal(state.open, 0); assert.equal(state.dialogs, 0); assert.deepEqual(state.calls, []); assert.deepEqual(state.details, []);
      assert.equal(await view.locator('input,textarea,select').count(), 0);
      const target = view.locator(`[data-booking-id="${bookingId}"][data-booking-line-ids~="${neneLineId}"]`);
      assert.match(await target.innerText(), /Luxury Pedicure · Nene/);
      assert.equal(await target.evaluate(row => getComputedStyle(row).outlineStyle), 'solid');
      await view.screenshot({ path: `${artifacts}/staff-nene-exact-line.png`, fullPage: true }); await view.close();
    });
    await check('Live data refresh and identical notification params do not steal Staff scroll', async () => {
      const view = await page(); await focus(view);
      await view.evaluate(() => window.changeFixture({ data: { appointments: window.originalLines.map(line => ({ ...line, publicNotes: 'Live refresh' })) } })); await settle(view); await focus(view);
      assert.equal((await snapshot(view)).scrolls.length, 1); assert.deepEqual((await snapshot(view)).highlighted, selectedVisit); await view.close();
    });
    await check('Status and confirmation remounts reapply the exact Staff visit marker without another scroll', async () => {
      const view = await page(); await focus(view);
      const selector = `[data-booking-id="${bookingId}"][data-booking-line-ids~="${neneLineId}"]`;
      let previous = await view.locator(selector).elementHandle();
      await view.evaluate(lineId => window.changeFixture({ data: { appointments: window.originalLines.map(line => line.id === lineId ? { ...line, status: 'in_service' } : line) } }), neneLineId);
      await settle(view);
      assert.equal(await previous.evaluate(row => row.isConnected), false, 'the grouped interaction subtree was replaced by the live status update');
      assert.deepEqual((await snapshot(view)).highlighted, selectedVisit);
      assert.equal((await snapshot(view)).scrolls.length, 1, 'status refresh keeps the existing scroll position');
      previous = await view.locator(selector).elementHandle();
      await view.evaluate(lineId => window.changeFixture({ data: { appointments: window.originalLines.map(line => line.id === lineId ? { ...line, status: 'in_service', confirmationStatus: 'requested' } : line) } }), neneLineId);
      await settle(view);
      assert.equal(await previous.evaluate(row => row.isConnected), false, 'the grouped interaction subtree was replaced by the confirmation update');
      const state = await snapshot(view);
      assert.deepEqual(state.highlighted, selectedVisit); assert.equal(state.scrolls.length, 1); assert.equal(state.open, 0); assert.equal(state.dialogs, 0); assert.deepEqual(state.calls, []);
      await view.close();
    });
    await check('Focus identity includes person scope, salon, date and line', async () => {
      const view = await page(); await focus(view);
      await change(view, { scope: 'person-two:salon-one' });
      await change(view, { salonId: 'salon-two' });
      await change(view, { params: { date: '2026-12-10', view: 'list', focusBookingId: bookingId, focusLineId: neneLineId } });
      await focus(view, firstLineId);
      const state = await snapshot(view); assert.equal(state.scrolls.length, 5); assert.deepEqual(state.highlighted, selectedVisit); assert.equal(state.open, 0); assert.deepEqual(state.calls, []); await view.close();
    });
    await check('Notification arriving before authorized rows retries after data arrives exactly once', async () => {
      const view = await page(); await change(view, { data: { appointments: [] } }); await focus(view);
      assert.deepEqual((await snapshot(view)).scrolls, []);
      await view.evaluate(() => window.changeFixture({ data: { appointments: window.originalLines } })); await settle(view);
      assert.equal((await snapshot(view)).scrolls.length, 1); assert.deepEqual((await snapshot(view)).highlighted, selectedVisit); await view.close();
    });
    await check('Foreign booking/line, malformed IDs and missing authenticated scope never focus a fresh schedule', async () => {
      for (const patch of [
        { params: { date: '2026-12-09', focusBookingId: otherId, focusLineId: neneLineId } },
        { params: { date: '2026-12-09', focusBookingId: bookingId, focusLineId: otherId } },
        { params: { date: '2026-12-09', focusBookingId: 'bad"],details', focusLineId: neneLineId } },
        { params: { date: '2026-12-09', focusBookingId: bookingId, focusLineId: 'not-a-uuid' } },
        { scope: '', params: { date: '2026-12-09', focusBookingId: bookingId, focusLineId: neneLineId } },
      ]) {
        const view = await page(); await change(view, patch); const state = await snapshot(view);
        assert.deepEqual(state.highlighted, []); assert.deepEqual(state.scrolls, []); assert.equal(state.open, 0); assert.equal(state.dialogs, 0); assert.deepEqual(state.calls, []); await view.close();
      }
    });
    await check('Replacing valid focus with foreign or malformed focus clears the old marker without scrolling', async () => {
      for (const patch of [
        { params: { date: '2026-12-09', focusBookingId: otherId, focusLineId: neneLineId } },
        { params: { date: '2026-12-09', focusBookingId: bookingId, focusLineId: 'invalid' } },
        { scope: '' },
      ]) {
        const view = await page(); await focus(view); await change(view, patch); const state = await snapshot(view);
        assert.deepEqual(state.highlighted, []); assert.equal(state.scrolls.length, 1); assert.equal(state.open, 0); await view.close();
      }
    });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    const sourceHashes = Object.fromEntries(['app/bookings/owner-agenda-row.tsx', 'app/bookings/booking-workspace.css', 'app/staff/appointments/staff-schedule-view.tsx', 'app/staff/appointments/staff-appointments.css', 'app/staff/appointments/staff-booking-visit.tsx', 'app/staff/appointments/staff-booking-visit.css'].map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')]));
    writeFileSync(`${artifacts}/verification.json`, JSON.stringify({ checkedAt: new Date().toISOString(), environment: 'Local Chromium, synthetic authorized read model; no network/provider/device acceptance', tests: results, screenshots: ['owner-390.png', 'owner-1200.png', 'staff-nene-exact-line.png'], browserErrors: errors, externalRequests: external, sourceHashes, testSha256: createHash('sha256').update(readFileSync(import.meta.filename)).digest('hex') }, null, 2));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
});
