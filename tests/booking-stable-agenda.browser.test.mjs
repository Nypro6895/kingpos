import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { ownerEditorFixtureData, fixtureIds } from './owner-appointment-editor-fixture.mjs';

const browserPath = process.env.TEST_BROWSER_PATH ?? [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
const output = 'artifacts/book-stable-agenda/browser';
const sizes = [
  ...[[320, 568], [360, 640], [375, 667], [390, 844], [414, 896], [430, 932],
    [768, 1024], [820, 1180], [1024, 1366]].flatMap(([w, h]) => [[w, h], [h, w]]),
  ...[1280, 1366, 1440, 1920].map(width => [width, 960]), [900, 600], [900, 650],
];

// Exercise the production read selection, cache, agenda, row menu and inline editor together.
// Only the native transport, external navigation, permissions context and server calls are synthetic.
const date = '2099-12-11';
const { timezone, settings, options } = ownerEditorFixtureData({ date });
const bookings = ['Avery Chen', 'Li', 'Maria Nguyen', 'LongCustomerNameWithoutSpaces'].map((name, i) => ({
  id: '00000000-0000-4000-8000-00000000090' + i, salon_id: fixtureIds.salon,
  customer: { ...options.customers[i % 2], name }, updated_at: '2099-12-10T12:00:00Z',
  start_at: date + 'T' + (15 + i) + ':00:00Z', end_at: date + 'T' + (16 + i) + (i === 2 ? ':15:00Z' : ':00:00Z'),
  normalizedStatus: 'confirmed', status: 'confirmed', confirmation_status: 'confirmed', payment_status: 'not_required',
  assignedStaffNames: i === 2 ? ['Linh', 'Tracy'] : ['Linh'],
  serviceNames: i === 2 ? ['Gel manicure', 'Classic pedicure'] : ['Acrylic full set'],
  durationMinutes: i === 2 ? 75 : 60, subtotal: i === 2 ? 75 : 55,
  lines: (i === 2 ? [options.services[0], options.services[1]] : [options.services[2]]).map((service, index) => ({
    id: 'line-' + i + '-' + index, service_id: service.id, service_name_snapshot: service.name,
    assigned_staff_id: options.staff[index].id, assignedStaffName: options.staff[index].display_name,
    line_total: service.base_price, line_status: 'active', line_type: 'service', quantity: 1, display_order: index,
  })),
  posTicket: null, pos_ticket_id: null, deposit_paid_cents: 0,
}));

const entry = `
  import {createRoot} from 'react-dom/client';
  import {OwnerBookingRead} from './app/bookings/owner-booking-read';
  import {BookingWorkspaceClient} from './app/bookings/booking-workspace-client';
  import {useAppLocalResource} from './lib/app-local-resource';
  const {bookings,timezone,settings,options,date}=${JSON.stringify({ bookings, timezone, settings, options, date })};
  const scope='v3:'+'a'.repeat(64), query=location.search.slice(1), salonId=settings.salon_id;
  const filters={date,dateRange:'day',view:'list',tab:'calendar',query:'',status:null};
  const range={label:'Fri, Dec 11',days:[{date,label:'Fri'}],startIso:date+'T06:00:00Z',endIso:'2099-12-12T06:00:00Z'};
  const common={salonId,timezone,filters,range};
  const full={view:'bookings',props:{...common,bookings,options,settings,warnings:[],requests:[],setupPermissions:{},
    accountName:'Owner',salonName:'Fixture',canViewBookings:true,canManageBookings:true}};
  const glance={view:'booking-glance',props:{...common,hasMore:false,rows:bookings.map(b=>({
    id:b.id,startAt:b.start_at,endAt:b.end_at,staffNames:b.assignedStaffNames,serviceNames:b.serviceNames,customerName:b.customer.name,status:b.status,
  }))}};
  const h=window.h={scope,bookings,pending:{},reads:[],writes:0};
  window.__reylumiAppLocalContext={generation:'generation-0000000001',scopeEpoch:1,nonce:'fixture'};
  h.host={isNative:true,cache:async()=>null,read(name,args,{signal}){
    if(name!=='owner.bookings')throw Error('Unexpected read: '+name);
    const key=new URLSearchParams(args.query).get('resource')==='glance'?'glance':'full';
    if(h.pending[key])throw Error('Duplicate pending '+key);
    h.reads.push(key);
    return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>{delete h.pending[key];reject(new DOMException('cancelled','AbortError'));},{once:true});
      h.pending[key]=()=>{delete h.pending[key];window.elapsed+=100;
        resolve({schemaVersion:1,status:200,scope,updatedAt:Date.now(),etag:'reply-'+Date.now(),offline:false,
          data:structuredClone(key==='glance'?glance:full)});
      };
    });
  }};
  function App(){
    const resource=useAppLocalResource(scope,'owner.bookings',{query},{refreshAfterMs:5000,priority:20});
    h.refresh=()=>{window.elapsed+=6500;void resource.refresh();};
    h.refreshing=resource.refreshing;
    return <OwnerBookingRead scope={scope} salonId={salonId} query={query} active resource={resource}>
      {feedback=><BookingWorkspaceClient {...resource.data.props} calendarRead={feedback}/>}
    </OwnerBookingRead>;
  }
  createRoot(document.getElementById('root')).render(<App/>);
`;

const unexpected = 'function blocked(){window.h.writes++;throw Error("Unexpected server action");}';
const actions = unexpected + [
  'runBookingStatusAction', 'saveBookingEditAction', 'saveOwnerWorkspaceBookingAction', 'createBookingPosTicketAction',
  'readOwnerAppointmentPaymentLinkAction', 'createQuickSetupStaffAction', 'createOwnerAppointmentAction', 'reassignOwnerBookingAction',
  'rescheduleOwnerBookingAction', 'replaceOwnerBookingServicesAction', 'requestBookingLinkAction', 'createServiceAction',
  'loadHistoryEvidenceAction', 'setHistoryLinkAction', 'readBookingMonthCounts', 'readOwnerAppointmentAvailabilityAction',
].map(name => 'export const ' + name + '=blocked;').join('');
const mocks = {
  'next/navigation': 'export const usePathname=()=>"/bookings",useSearchParams=()=>new URLSearchParams(location.search),useRouter=()=>({});',
  'next/link': 'export default function Link({href,children}){return <a href={href}>{children}</a>}',
  '@/components/workspace-language': 'export const WorkspaceText=({text})=>text,useWorkspaceTranslation=()=>text=>text;',
  '@/components/experience-scope': 'export const useExperienceScope=()=>({context:{scope:window.h.scope,viewerId:"synthetic-owner"}});',
  './app-local-host': 'export const getAppLocalHost=()=>window.h.host;',
  '@/lib/app-local-host': 'export const getAppLocalHost=()=>window.h.host;',
  './experience-persistent-cache': `export const getExperienceOfflineGrant=()=>null,isExperienceSnapshotAuthorized=()=>false,
    readExperienceSnapshot=async()=>null,writeExperienceSnapshot=async()=>{},removeExperienceSnapshot=async()=>{},redactStaffContactSnapshots=async()=>{};`,
  '@/lib/booking-edit-client': unexpected + `
    export const loadBookingEditStaffCandidates=blocked,previewBookingEdit=blocked;
    export async function loadBookingEditContext(id,{scope}){
      const b=window.h.bookings.find(row=>row.id===id);
      return {scopeKey:scope,editable:false,editMode:'notes',notesEditable:true,services:[],staff:[],assignments:[],addOnLinks:[],
        lines:b.lines.map(line=>({key:line.id,name:line.service_name_snapshot,lineTotal:line.line_total})),
        booking:{id,expectedUpdatedAt:b.updated_at,startAt:b.start_at,endAt:b.end_at,timeZone:'America/Chicago'}};
    }`,
  '@/app/bookings/actions': actions, './actions': actions, '@/app/services/actions': actions, './history-link-actions': actions,
};

async function bundle() {
  const built = await build({
    stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, jsx: 'automatic',
    bundle: true, write: false, outdir: 'fixture', define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'external-boundaries', setup(builder) {
      builder.onResolve({ filter: /.*/ }, a => Object.hasOwn(mocks, a.path) ? { path: a.path, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, a => ({ contents: mocks[a.path], loader: 'tsx', resolveDir: process.cwd() }));
    } }],
  });
  const global = await postcss([tailwind()]).process(readFileSync('app/globals.css', 'utf8'), { from: 'app/globals.css' });
  return {
    js: built.outputFiles.find(f => f.path.endsWith('.js')).text,
    css: global.css + '\n' + built.outputFiles.filter(f => f.path.endsWith('.css')).map(f => f.text).join('\n'),
  };
}

const paint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function fixture(t, browser, assets, query = '') {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-US' });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/*', route => route.request().isNavigationRequest() ?
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>' }) : route.abort());
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  await page.addInitScript(() => {
    const now = Date.now;
    window.elapsed = 0;
    Date.now = () => now() + window.elapsed;
  });
  await page.goto('http://127.0.0.1/bookings' + query);
  await page.addStyleTag({ content: assets.css });
  await page.addScriptTag({ content: assets.js });
  t.after(async () => {
    try {
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => window.h.writes), 0);
    } finally { await page.close(); }
  });
  await page.waitForFunction(() => window.h?.pending.full && Boolean(window.h.pending.glance));
  return page;
}

async function deliver(page, key) {
  await page.evaluate(key => window.h.pending[key](), key);
  await paint(page);
}

async function inspect(page, phase) {
  const readings = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await paint(page);
    const state = await page.evaluate(() => {
      const columns = document.querySelectorAll('.owner-agenda-columns');
      const rows = [...document.querySelectorAll('.owner-agenda-row')];
      const positions = node => [...node.children].slice(0, 4).map(child => child.getBoundingClientRect().x);
      const labels = [...columns[0].children].slice(0, 4).map(c => c.innerText);
      const x = positions(columns[0]);
      const controls = [...document.querySelectorAll('.owner-agenda-row button, button.owner-schedule-new, .owner-agenda-view-control button, .owner-schedule-tabs > button, .owner-schedule-header summary')].filter(el => el.getClientRects().length);
      const count = document.querySelector('.owner-schedule-date > div:last-child > span:not(.owner-schedule-new)')?.getBoundingClientRect();
      return {
        headers: columns.length, labels, x, y: columns[0].getBoundingClientRect().top,
        count: count ? [count.x, count.y] : null,
        fits: document.documentElement.scrollWidth <= innerWidth && [...columns, ...rows].every(el => {
          const box = el.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
        }),
        rows: rows.map(row => ({ x: positions(row), y: row.getBoundingClientRect().top, height: row.getBoundingClientRect().height })),
        controlsFit: controls.every(el => {
          const box = el.getBoundingClientRect();
          return box.height >= 44 && box.width >= 44 && box.right <= innerWidth;
        }),
      };
    });
    const label = phase + ' ' + width + 'x' + height;
    assert.equal(state.headers, 1, label);
    assert.deepEqual(state.labels, ['Time', 'Staff', 'Services', 'Customer'], label);
    assert.equal(state.fits, true, label + ' fits the viewport');
    if (phase !== 'cold') {
      assert.equal(state.rows.length, bookings.length, label);
      for (const row of state.rows) assert.deepEqual(row.x, state.x, label + ' row matches its headings');
    }
    assert.ok(state.controlsFit, label + ' appointment actions have 44px targets');
    if (width === 390 || width === 320) await page.screenshot({ path: output + '/' + phase + '-' + width + '.png', fullPage: true });
    readings.push({ width, height, ...state });
  }
  return readings;
}

test('Owner Book retains a single agenda throughout progressive reads', { skip: !browserPath, timeout: 90000 }, async t => {
  const assets = await bundle();
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  try {
    await t.test('cold, read-only and interactive rows use the same grid at phone, tablet and desktop sizes', async t => {
      const page = await fixture(t, browser, assets);
      await mkdir(output, { recursive: true });
      await page.locator('.owner-agenda-columns').waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(), /No appointments|\b0 booked\b/);
      const cold = await inspect(page, 'cold');
      await deliver(page, 'glance');
      const preview = page.locator('[data-booking-glance]');
      await preview.waitFor();
      assert.equal(await page.getByRole('button', { name: /New$/ }).count(), 0);
      assert.equal(await page.locator('.owner-schedule-date h1').innerText(), 'Today, Fri, Dec 11');
      assert.equal(await preview.locator('button, input, a, summary, [role=button], [tabindex="0"]').count(), 0);
      assert.doesNotMatch(await preview.innerText(), /\$|\b\d+ min\b|No appointments/);
      const first = preview.locator('.owner-agenda-row').first();
      for (const [selector, value] of [['time', '9:00 AM'], ['.owner-agenda-staff', 'Linh'], ['.owner-agenda-service', 'Acrylic full set'], ['.owner-agenda-customer', 'Avery Chen']]) {
        assert.equal((await first.locator(selector).innerText()).trim(), value);
      }
      const glance = await inspect(page, 'glance');
      await deliver(page, 'full');
      await page.getByRole('button', { name: 'Appointment actions for Avery Chen' }).waitFor();
      assert.equal(await preview.count(), 0);
      assert.match(await page.locator('.owner-agenda-service').first().innerText(), /60 min · \$55\.00/);
      assert.match(await page.locator('.owner-schedule-date').innerText(), /4 booked/);
      const full = await inspect(page, 'full');
      await writeFile(output + '/measurements.json', JSON.stringify({ source: process.cwd(), synthetic: true, cold, glance, full }, null, 2));
      for (const [i, ready] of full.entries()) {
        const label = ready.width + 'x' + ready.height;
        for (const stage of [cold[i], glance[i]]) {
          assert.deepEqual(stage.x, ready.x, label + ' heading alignment');
          assert.ok(Math.abs(stage.y - ready.y) <= 1, label + ' heading vertical position');
        }
        assert.ok(ready.count);
        assert.deepEqual(glance[i].count, ready.count, label + ' enabling New keeps the booked count in place');
        assert.deepEqual(glance[i].rows, ready.rows, label + ' filling in prices and duration preserves row positions');
      }
    });

    await t.test('a late preview cannot take over the full list or close an expanded appointment', async t => {
      const page = await fixture(t, browser, assets, '?date=' + date);
      await deliver(page, 'full');
      await page.locator('summary.owner-agenda-row').first().click();
      const expanded = page.locator('[data-booking-inline-details]');
      await expanded.waitFor();
      await expanded.evaluate(node => { window.expanded = node; });
      await deliver(page, 'glance');
      assert.equal(await page.locator('[data-booking-glance]').count(), 0);
      assert.ok(await expanded.evaluate(node => node === window.expanded && node.closest('details').open));
    });

    await t.test('the same-day background refresh keeps the active Quick edit note and its DOM', async t => {
      const page = await fixture(t, browser, assets);
      await deliver(page, 'glance');
      await deliver(page, 'full');
      await page.getByRole('button', { name: 'Appointment actions for Avery Chen' }).click();
      await page.getByRole('button', { name: 'Quick edit', exact: true }).click();
      await page.getByRole('button', { name: /^Notes/ }).click();
      const note = page.getByLabel('Internal note');
      await note.fill('Unsaved appointment note');
      await note.evaluate(node => { window.draft = node; window.h.refresh(); });
      await page.waitForFunction(() => window.h.refreshing && Boolean(window.h.pending.full));
      await paint(page);
      if (await page.evaluate(() => Boolean(window.h.pending.glance))) await deliver(page, 'glance');
      assert.equal(await page.locator('[data-booking-glance]').count(), 0);
      assert.equal(await note.inputValue(), 'Unsaved appointment note');
      await deliver(page, 'full');
      await page.waitForFunction(() => !window.h.refreshing);
      assert.ok(await note.evaluate(node => node === window.draft));
      assert.equal(await note.inputValue(), 'Unsaved appointment note');
    });
  } finally { await browser.close(); }
});
