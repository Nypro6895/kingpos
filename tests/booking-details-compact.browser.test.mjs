import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { ownerEditorFixtureData, fixtureIds as ids } from './owner-appointment-editor-fixture.mjs';

const executable = process.env.TEST_BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const fixture = ownerEditorFixtureData({ date: '2099-12-11' });
const customer = { ...fixture.options.customers[0], name: 'Synthetic compact customer', phone: '4145876300', email: null };
fixture.options.customers[0] = customer;
const booking = {
  id: '00000000-0000-4000-8000-000000000901', salon_id: ids.salon, customer_id: customer.id, customer,
  updated_at: '2099-12-10T14:00:00Z', start_at: '2099-12-11T15:00:00Z', end_at: '2099-12-11T16:15:00Z',
  normalizedStatus: 'confirmed', status: 'confirmed', confirmation_status: 'confirmed', payment_status: 'not_required',
  durationMinutes: 75, subtotal: 75, serviceNames: ['Gel manicure', 'Classic pedicure'], assignedStaffNames: ['Linh', 'Tracy'],
  posTicket: null, pos_ticket_id: null, deposit_paid_cents: 0,
  events: [{ id: 'event-created', event_type: 'appointment_created', created_at: '2099-12-10T14:00:00Z' }],
  lines: [
    { id: 'line-main', service_id: ids.gel, service_name_snapshot: 'Gel manicure', assignedStaffName: 'Linh', assigned_staff_id: ids.linh, line_total: 40, line_status: 'active', line_type: 'service', quantity: 1, display_order: 0, parent_booking_line_id: null },
    { id: 'line-second', service_id: ids.pedi, service_name_snapshot: 'Classic pedicure', assignedStaffName: 'Tracy', assigned_staff_id: ids.tracy, line_total: 35, line_status: 'active', line_type: 'service', quantity: 1, display_order: 1, parent_booking_line_id: null },
  ],
};

async function harness() {
  const entry = `
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{OwnerAgendaRow}from'./app/bookings/owner-agenda-row';import{OwnerBookAgain}from'./app/bookings/owner-book-again';
    import{AppointmentRelatedPanel}from'./app/bookings/appointment-related-panel';import{OwnerAppointmentHistory}from'./app/bookings/owner-appointment-history';
    import{HistoryLinkControl}from'./app/activity/history-link-control';import{ResendBookingLink}from'./components/booking-ui/resend-booking-link';
    import{OverlayDismissal}from'./components/overlay-dismissal';import'./app/bookings/booking-workspace.css';
    window.fixture={scope:'owner:synthetic-salon',now:Date.parse('2099-12-10T15:00:00Z'),historyReads:[],mutations:[],sendCalls:[],sendMode:'lost',refreshes:0,networkCalls:0,repeats:[]};
    window.fetch=async()=>{fixture.networkCalls++;throw Error('Unexpected network request in synthetic fixture');};
    const initial=${JSON.stringify(booking)},options=${JSON.stringify(fixture.options)};
    function App(){const[state,setState]=useState({booking:initial,canManage:true});window.patch=value=>setState(current=>({...current,...value,booking:value.booking?{...current.booking,...value.booking}:current.booking}));const row=state.booking;
      const primary=state.canManage?<OwnerBookAgain compact booking={row} options={options} date='2099-12-11' onRepeat={value=>fixture.repeats.push(value)}/>:undefined;
      const secondary=<>{state.canManage?<><HistoryLinkControl menu owner bookingId={row.id} timezone='America/Chicago'/>{row.customer?.email||row.customer?.phone?<AppointmentRelatedPanel label='Send booking link'><ResendBookingLink key={JSON.stringify([row.id,row.customer?.email,row.customer?.phone])} expanded bookingId={row.id} email={row.customer?.email} phone={row.customer?.phone}/></AppointmentRelatedPanel>:null}</>:null}<OwnerAppointmentHistory booking={row} timezone='America/Chicago'/></>;
      return<><main data-booking-surface='owner'><OverlayDismissal/><div className='owner-agenda-columns' aria-hidden='true'><span>Time</span><span>Staff</span><span>Services</span><span>Customer</span><span/></div><OwnerAgendaRow booking={row} timezone='America/Chicago' canManage={state.canManage} relatedActions={primary} relatedMenuActions={secondary}/></main><aside data-shared-history-fixture><HistoryLinkControl bookingId='shared-customer-booking' evidence={{appointmentAt:'2099-12-11T15:00:00Z',candidates:[{id:'shared-visit',kind:'visit',at:'2099-12-11T15:00:00Z',label:'Synthetic same-day visit'}]}} timezone='America/Chicago'/></aside></>;
    }createRoot(document.getElementById('root')).render(<App/>);
  `;
  const built = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, outdir: 'fixture', jsx: 'automatic', define: { 'process.env': '{}' }, plugins: [{ name: 'synthetic-service-boundaries', setup(builder) {
    builder.onResolve({ filter: /(?:^next\/navigation$|workspace-language$|experience-scope$|use-booking-clock$|booking-edit-client$|history-link-actions$|^\.\/actions$|^@\/app\/bookings\/actions$)/ }, args => ({ path: args.path, namespace: 'qa' }));
    builder.onLoad({ filter: /.*/, namespace: 'qa' }, ({ path }) => ({ loader: 'tsx', resolveDir: process.cwd(), contents:
      path === 'next/navigation' ? `export const useRouter=()=>({refresh(){fixture.refreshes++}});export const usePathname=()=>'/bookings';export const useSearchParams=()=>new URLSearchParams();` :
      path.endsWith('workspace-language') ? `export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;` :
      path.endsWith('experience-scope') ? `export const useExperienceScope=()=>({context:{scope:fixture.scope,viewerId:'synthetic-owner'}});` :
      path.endsWith('use-booking-clock') ? `export const useBookingClock=()=>fixture.now;` :
      path.endsWith('history-link-actions') ? `export async function loadHistoryEvidenceAction(id){fixture.historyReads.push(id);return{evidence:{appointmentAt:'2099-12-11T15:00:00Z',appointmentServices:['Gel manicure'],estimate:75,candidates:[]}}}export async function setHistoryLinkAction(input){fixture.mutations.push(input);throw Error('Merge must require an explicit action');}` :
      path.endsWith('booking-edit-client') ? `export const loadBookingEditContext=async()=>{throw Error('Quick edit is outside this fixture')};export const loadBookingEditStaffCandidates=loadBookingEditContext;export const previewBookingEdit=loadBookingEditContext;` :
      `export async function requestBookingLinkAction(input){fixture.sendCalls.push(structuredClone(input));if(fixture.sendMode==='lost')throw Error('Synthetic lost response');if(fixture.sendMode==='hold')await new Promise(resolve=>window.releaseSend=resolve);return{ok:true,message:'Synthetic link request accepted.'};}export async function runBookingStatusAction(input){fixture.mutations.push(input);throw Error('Unexpected appointment mutation')}export const createBookingPosTicketAction=runBookingStatusAction;export const saveBookingEditAction=runBookingStatusAction;export const saveOwnerWorkspaceBookingAction=runBookingStatusAction;export const readOwnerAppointmentPaymentLinkAction=runBookingStatusAction;`
    }));
  } }] });
  const globalCss = await postcss([tailwind()]).process(readFileSync('app/globals.css', 'utf8'), { from: 'app/globals.css' });
  const script = built.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = globalCss.css + '\n' + built.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', request.url === '/bundle.js' ? 'text/javascript' : request.url === '/bundle.css' ? 'text/css' : 'text/html');
    response.end(request.url === '/bundle.js' ? script : request.url === '/bundle.css' ? css : '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><style>:root{--text-primary:#241b1f;--text-secondary:#72686d;--font-app-sans:Arial}body{margin:0;font-family:Arial,sans-serif}main{min-width:0}</style><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ executablePath: executable, headless: true });
  const errors = [];
  async function page() {
    const view = await browser.newPage({ viewport: { width: 393, height: 844 }, hasTouch: true });
    view.on('pageerror', error => errors.push(error.message));
    view.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await view.goto(`http://127.0.0.1:${server.address().port}`);
    await view.getByRole('button', { name: 'Appointment actions for Synthetic compact customer', exact: true }).waitFor();
    return view;
  }
  return { page, errors, async close() { await browser.close(); await new Promise(resolve => server.close(resolve)); } };
}

const trigger = page => page.getByRole('button', { name: /Appointment actions for / });
const panel = page => page.locator('[data-compact-filter-panel]:visible');
const details = page => page.locator('[data-booking-inline-details]');
const patch = (page, value) => page.evaluate(value => window.patch(value), value);
async function openDetails(page) {
  await trigger(page).click();
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await details(page).waitFor();
}
async function assertFits(page, label) {
  const result = await page.evaluate(() => ({ body: document.documentElement.scrollWidth <= innerWidth, boxes: [...document.querySelectorAll('[data-booking-inline-details], [data-compact-filter-panel]')].filter(element => element.getClientRects().length).map(element => { const box = element.getBoundingClientRect(); return { left: box.left, right: box.right }; }) }));
  assert.equal(result.body, true, `${label}: page does not overflow`);
  assert.ok(result.boxes.every(box => box.left >= 0 && box.right <= page.viewportSize().width), `${label}: details and popup fit horizontally`);
}

test('compact details retain complete information and safe secondary actions through the existing row menu', { skip: !existsSync(executable), timeout: 120000 }, async t => {
  const h = await harness();
  try {
    await t.test('compact details have phone and repeat, while the three secondary actions live only in the menu', async () => {
      const page = await h.page();
      for (const name of ['Visit history', 'Send booking link', 'Appointment history']) assert.equal(await page.getByRole('button', { name, exact: true }).isVisible(), false);
      await trigger(page).click();
      for (const name of ['Visit history', 'Send booking link', 'Appointment history']) assert.equal(await page.getByRole('button', { name, exact: true }).isVisible(), true);
      assert.deepEqual(await page.evaluate(() => ({ history: fixture.historyReads, send: fixture.sendCalls, mutations: fixture.mutations, network: fixture.networkCalls })), { history: [], send: [], mutations: [], network: 0 });
      await page.getByRole('button', { name: 'Details', exact: true }).click();
      await details(page).waitFor();
      assert.equal(await details(page).getByRole('link', { name: '(414) 587-6300', exact: true }).isVisible(), true);
      assert.equal(await details(page).getByRole('button', { name: 'Book again', exact: true }).isVisible(), true);
      assert.equal(await details(page).getByText('$40.00', { exact: true }).isVisible(), true);
      assert.equal(await details(page).getByText('$35.00', { exact: true }).isVisible(), true);
      assert.match(await details(page).textContent(), /Dec 11, 2099/);
      const detailsHeight = (await details(page).boundingBox()).height;
      const expandedHeight = (await page.locator('.owner-agenda-expanded').boundingBox()).height;
      assert.ok(detailsHeight <= 190, 'Typical two-service details remain compact at 393px');
      await mkdir('artifacts/booking-details-compact', { recursive: true });
      const rowBox = await page.locator('.owner-agenda-item').boundingBox();
      await page.screenshot({ path: 'artifacts/booking-details-compact/fixture-compact-details-393.png', clip: { x: 0, y: 0, width: 393, height: Math.ceil(rowBox.y + rowBox.height + 8) } });
      await writeFile('artifacts/booking-details-compact/fixture-metrics.json', JSON.stringify({ source: process.cwd(), synthetic: true, viewport: { width: 393, height: 844 }, detailsHeight, expandedHeight, services: 2, contact: 'phone-only', screenshot: 'fixture-compact-details-393.png', limits: ['Actual source components and CSS with synthetic service boundaries.', 'This is browser fixture evidence, not authenticated, hosted or physical-device acceptance.'] }, null, 2));
      console.log(`Measured typical two-service phone-only details at 393px: content ${detailsHeight}px, expanded block ${expandedHeight}px`);
      for (const name of ['Visit history', 'Send booking link', 'Appointment history']) assert.equal(await details(page).getByText(name, { exact: true }).count(), 0);
      await details(page).getByRole('button', { name: 'Book again', exact: true }).click();
      const repeated = await page.evaluate(() => fixture.repeats[0]);
      assert.equal(repeated.customerId, ids.mai);
      assert.equal(repeated.lines.length, 2);
      assert.equal('startLocal' in repeated, false);
      assert.equal(await page.evaluate(() => fixture.refreshes), 0);
      await assertFits(page, '393px baseline');
      await page.close();
    });

    await t.test('visit and appointment histories remain distinct and their dialogs survive menu dismissal', async () => {
      const page = await h.page();
      await openDetails(page);
      await trigger(page).click();
      await page.getByRole('button', { name: 'Appointment history', exact: true }).click();
      const history = page.getByRole('dialog');
      await history.getByRole('heading', { name: 'Appointment history', exact: true }).waitFor();
      assert.match(await history.textContent(), /appointment created/);
      assert.equal(await panel(page).count(), 0, 'Opening history closes the row menu');
      assert.deepEqual(await page.evaluate(() => fixture.historyReads), [], 'Appointment events use already loaded data');
      await history.getByRole('button', { name: 'Close Appointment history', exact: true }).click();
      await history.waitFor({ state: 'hidden' });
      assert.equal(await trigger(page).evaluate(element => element === document.activeElement), true);
      await trigger(page).click();
      await page.getByRole('button', { name: 'Visit history', exact: true }).click();
      const visit = page.getByRole('dialog');
      await visit.getByRole('heading', { name: 'Appointment & salon visit', exact: true }).waitFor();
      assert.equal(await panel(page).count(), 0);
      assert.equal(await page.evaluate(() => fixture.historyReads.length), 1);
      await visit.getByText('No unlinked same-day visits.', { exact: true }).waitFor();
      await visit.getByRole('button', { name: 'Close visit history', exact: true }).click();
      await visit.waitFor({ state: 'hidden' });
      assert.equal(await trigger(page).evaluate(element => element === document.activeElement), true);
      assert.deepEqual(await page.evaluate(() => fixture.mutations), []);
      await trigger(page).click();
      await page.getByRole('button', { name: 'Appointment history', exact: true }).click();
      await page.getByRole('dialog').waitFor();
      await page.evaluate(() => { fixture.scope = 'another-owner:another-salon'; window.dispatchEvent(new Event('reylumi:experience-reset')); window.patch({ canManage: false }); });
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.close();
    });

    await t.test('send-link dialog opens without sending and retains request identity through a lost reply', async () => {
      const page = await h.page();
      await patch(page, { booking: { customer: { ...customer, email: 'synthetic.customer+compact@example.invalid' } } });
      await trigger(page).click();
      await page.getByRole('button', { name: 'Send booking link', exact: true }).click();
      const dialog = page.getByRole('dialog');
      const recipient = dialog.getByRole('combobox', { name: 'Send to' });
      await recipient.waitFor();
      assert.equal(await panel(page).count(), 0);
      assert.deepEqual(await page.evaluate(() => fixture.sendCalls), [], 'Opening the panel performs no send');
      await recipient.selectOption('email');
      await dialog.getByRole('button', { name: 'Send link', exact: true }).click();
      await dialog.getByRole('alert').waitFor();
      const firstId = await page.evaluate(() => fixture.sendCalls[0].requestId);
      await dialog.getByRole('button', { name: 'Send link', exact: true }).click();
      await page.waitForFunction(() => fixture.sendCalls.length === 2);
      assert.equal(await page.evaluate(() => fixture.sendCalls[1].requestId), firstId);
      await recipient.selectOption('sms');
      await page.evaluate(() => fixture.sendMode = 'hold');
      await dialog.getByRole('button', { name: 'Send link', exact: true }).click();
      await dialog.getByRole('button', { name: 'Requesting...', exact: true }).waitFor();
      assert.equal(await recipient.isDisabled(), true);
      assert.notEqual(await page.evaluate(() => fixture.sendCalls[2].requestId), firstId);
      await page.evaluate(() => window.releaseSend());
      await dialog.getByText('Synthetic link request accepted.', { exact: true }).waitFor();
      await recipient.selectOption('email');
      await dialog.getByRole('button', { name: 'Close Send booking link', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await trigger(page).evaluate(element => element === document.activeElement), true);
      assert.equal(await details(page).count(), 0, 'Closing the secondary form does not expand the appointment');
      await patch(page, { booking: { customer: { ...customer, email: null } } });
      await trigger(page).click();
      await page.getByRole('button', { name: 'Send booking link', exact: true }).click();
      const revised = page.getByRole('dialog');
      assert.equal(await revised.getByRole('combobox', { name: 'Send to' }).inputValue(), 'sms', 'Saved contact changes reset a now-unavailable channel');
      await page.evaluate(() => fixture.sendMode = 'ok');
      await revised.getByRole('button', { name: 'Send link', exact: true }).click();
      await revised.getByText('Synthetic link request accepted.', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => fixture.sendCalls.at(-1).channel), 'sms');
      await page.close();
    });

    await t.test('long content, no contact, read-only access and a short landscape viewport remain usable', async () => {
      const page = await h.page();
      const longName = 'Synthetic customer with a deliberately long complete display name';
      const longEmail = 'synthetic-very-long-saved-customer-address+appointment-details@example.invalid';
      await patch(page, { booking: { customer: { ...customer, name: longName, email: longEmail }, internal_notes: 'Synthetic owner-only note', lines: booking.lines.map(line => ({ ...line, service_name_snapshot: 'A deliberately long complete service name with add-on context', assignedStaffName: 'A long professional name' })) } });
      await openDetails(page);
      for (const width of [320, 393]) {
        await page.setViewportSize({ width, height: 844 });
        await assertFits(page, `${width}px long content`);
        assert.equal(await details(page).getByRole('link', { name: longEmail, exact: true }).isVisible(), true);
        const services = await details(page).locator('.owner-appointment-lines dt').allTextContents();
        assert.equal(services.length, 2);
        assert.ok(services.every(value => value.includes('A deliberately long complete service name with add-on context')));
      }
      await page.setViewportSize({ width: 844, height: 320 });
      await trigger(page).click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await panel(page).boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 320, `The row popup fits a short landscape screen: ${JSON.stringify(box)}`);
      await page.keyboard.press('Escape');
      await patch(page, { booking: { customer: { ...customer, phone: null, email: null } } });
      await details(page).getByText('No contact information', { exact: true }).waitFor();
      await patch(page, { canManage: false });
      await details(page).getByRole('button', { name: 'Book again', exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await details(page).getByRole('link').count(), 0);
      assert.equal(await details(page).getByRole('button', { name: 'Book again', exact: true }).count(), 0);
      assert.equal(await details(page).getByText('Synthetic owner-only note', { exact: false }).count(), 0);
      await trigger(page).click();
      for (const name of ['Visit history', 'Send booking link', 'Quick edit', 'Cancel appointment']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0);
      assert.deepEqual(await page.evaluate(() => fixture.mutations), []);
      await page.close();
    });
    await t.test('a supplied customer history link remains available after navigation dismissal', async () => {
      const page = await h.page();
      const merge = page.locator('[data-shared-history-fixture]').getByRole('button', { name: 'Same-day visit · Merge', exact: true });
      assert.equal(await merge.isVisible(), true);
      await page.evaluate(() => document.dispatchEvent(new Event('reylumi:overlay-navigation')));
      assert.equal(await merge.isVisible(), true, 'Dismissing an overlay preserves authoritative supplied history evidence');
      assert.deepEqual(await page.evaluate(() => fixture.historyReads), []);
      await page.close();
    });
    assert.deepEqual(h.errors, []);
  } finally { await h.close(); }
});
