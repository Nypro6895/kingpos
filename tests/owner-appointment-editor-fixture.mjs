import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {buildSync} from 'esbuild';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const editorRelative = 'app/bookings/owner-appointment-editor.tsx';
const actionRelative = 'app/bookings/actions.ts';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-12-09T12:00:00.000Z';
export const fixtureIds = Object.freeze({ salon: id(1), otherSalon: id(2), gel: id(11), pedi: id(12), full: id(13), art: id(14), linh: id(21), tracy: id(22), inactive: id(23), expired: id(24), unrelated: id(25), mai: id(31), anna: id(32) });
export const fixtureScenarios = ['success', 'conflict', 'conflict-once', 'network', 'delay', 'availability-error', 'availability-empty', 'availability-delay', 'payment-required'];

/** Exact BookingWorkspaceOptions/BookingSettings fields; every record is synthetic. */
export function ownerEditorFixtureData({ date = '2026-12-11', timezone = 'America/Chicago', legacy = false, loaded = true } = {}) {
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  const service = (key, name, price, minutes, extra = {}) => ({ id: fixtureIds[key], salon_id: fixtureIds.salon, name, category: 'Nails', base_price: price, duration_minutes: minutes, description: null, is_active: true, online_booking_enabled: true, created_at: stamp, updated_at: stamp, ...extra });
  const staff = (key, name, extra = {}) => ({ id: fixtureIds[key], salon_id: fixtureIds.salon, account_user_id: null, user_id: null, display_name: name, first_name: name, last_name: null, phone: null, email: null, address_line1: null, address_line2: null, city: null, job_title: 'Nail technician', postal_code: null, pos_enabled: true, public_profile_photo_path: null, public_bio: null, public_profile_visible: true, owner_public_enabled: true, staff_public_consent_status: 'granted', online_booking_enabled: true, profile_display_order: 0, salon_profile_content_posting_enabled: false, specialties: [], state: null, is_active: true, created_at: stamp, updated_at: stamp, ...extra });
  let serial = 100;
  const assignment = (member, serviceKey, extra = {}) => ({ id: id(serial++), salon_id: fixtureIds.salon, staff_id: fixtureIds[member], service_id: fixtureIds[serviceKey], is_active: true, online_bookable: true, custom_duration_minutes: null, custom_price: null, effective_start_date: null, effective_end_date: null, created_at: stamp, updated_at: stamp, ...extra });
  const options = {
    addOnLinks:[{id:id(600),parent_service_id:fixtureIds.gel,add_on_service_id:fixtureIds.art,is_active:true,display_order:0}],
    customers: [
      { id: fixtureIds.mai, name: 'Mai Nguyen', phone: '4145550182', email: 'mai@example.test' },
      { id: fixtureIds.anna, name: 'Anna Le', phone: '4145550138', email: null },
    ],
    services: [service('gel', 'Gel manicure', 40, 45), service('pedi', 'Classic pedicure', 35, 30), service('full', 'Acrylic full set', 55, 60), service('art', 'Simple nail art', 10, 15, { booking_parent_service_id: fixtureIds.gel, booking_add_on_group: 'many' })],
    staff: [staff('linh', 'Linh'), staff('tracy', 'Tracy'), staff('inactive', 'Inactive professional', { is_active: false }), staff('expired', 'Expired assignment'), staff('unrelated', 'Other salon', { salon_id: fixtureIds.otherSalon })],
    assignments: [
      ...['gel', 'pedi', 'full', 'art'].map(key => assignment('linh', key)),
      assignment('tracy', 'gel'), assignment('tracy', 'pedi'),
      assignment('inactive', 'gel'), assignment('expired', 'gel', { effective_end_date: '2026-12-10' }),
      assignment('unrelated', 'gel', { salon_id: fixtureIds.otherSalon }),
    ],
    availabilityRules: Array.from({ length: 7 }, (_, day) => ({ id: id(200 + day), salon_id: fixtureIds.salon, staff_id: null, rule_type: 'working', day_of_week: day, starts_at_local: '09:00:00', ends_at_local: '18:00:00', timezone_iana: timezone, effective_start_date: null, effective_end_date: null, is_active: true, created_at: stamp, updated_at: stamp })),
    timeBlocks: [],
  };
  const settings = {
    id: id(300), salon_id: fixtureIds.salon, booking_enabled: true, online_booking_visible: true,
    confirmation_mode: 'request_confirmation', minimum_lead_time_minutes: 0, maximum_advance_window_days: 90,
    slot_interval_minutes: 15, default_cleanup_buffer_minutes: 5, same_day_booking_enabled: true,
    cancellation_window_minutes: 120, late_cancellation_policy: {}, no_show_policy: {},
    any_professional_enabled: true, split_staff_appointment_enabled: true, guest_booking_enabled: true,
    timezone_iana: timezone, ticket_creation_mode: 'manual', payment_required_enabled: false,
    deposit_required_enabled: false, deposit_policy: {}, auto_assign_enabled: true,
    reminder_enabled: false, confirmation_email_enabled: false, confirmation_sms_enabled: false,
    created_at: stamp, updated_at: stamp,
  };
  const prefill = legacy
    ? { customerUserId: id(401), serviceId: fixtureIds.gel, staffId: fixtureIds.tracy, startLocal: `${date}T14:00`, source: 'legacy_request', sourceReferenceId: id(402), sourceReferenceType: 'salon_profile_booking_request', internalNotes: 'Synthetic request note' }
    : { calendarDate: date };
  return { loadedDates: loaded ? [date] : [], bookings: [], options, prefill, settings, timezone, calendarDate: date };
}

function safeJson(value) { return JSON.stringify(value).replace(/</g, '\\u003c'); }

/** Builds the actual worktree component and CSS; only its external create action is replaced. */
export async function buildOwnerEditorFixture({ sourceRoot = projectRoot } = {}) {
  assert.ok(existsSync(path.join(sourceRoot, editorRelative)), 'Owner editor must exist before starting its fixture');
  const source = `
    import React,{useEffect,useRef,useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {createPortal} from 'react-dom';
    import {OwnerAppointmentEditor} from './${editorRelative}';
    import {useDialogViewport} from './components/use-dialog-viewport';
    import './app/bookings/booking-workspace.css';
    const props=window.__ownerEditorFixtureData;
    const session=new URLSearchParams(location.search).get('session')||'default';
    function event(kind){fetch('/__fixture/event?session='+encodeURIComponent(session),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind})}).catch(()=>{});}
    function FixtureModalFrame({children,onClose}){
      const[host,setHost]=useState(null);const layer=useRef(null);const panel=useRef(null);
      useEffect(()=>{const node=document.createElement('div');node.dataset.bookingModalHost='true';document.body.appendChild(node);setHost(node);return()=>node.remove();},[]);
      useDialogViewport(layer,Boolean(host));
      const focusable=()=>Array.from(panel.current?.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')??[]).filter(node=>!node.disabled&&node.tabIndex>=0&&node.getClientRects().length);
      useEffect(()=>{if(!host)return;const opener=document.activeElement;const previous=document.body.style.overflow;document.body.style.overflow='hidden';focusable()[0]?.focus({preventScroll:true});return()=>{document.body.style.overflow=previous;if(opener?.isConnected)opener.focus({preventScroll:true});};},[host]);
      function keydown(e){if(e.defaultPrevented||e.target.closest('dialog[open]'))return;if(e.key==='Escape'){onClose();return;}if(e.key!=='Tab')return;const items=focusable();const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}
      return host?createPortal(<div ref={layer} aria-label='New appointment' aria-modal='true' className='booking-modal-layer' data-booking-surface='owner' role='dialog' onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}} onKeyDown={keydown}><div className='booking-modal-panel max-w-5xl' ref={panel}>{children}</div></div>,host):null;
    }
    function App(){const[open,setOpen]=useState(true);const[created,setCreated]=useState(false);const pending=useRef(false);
      function close(){if(pending.current)return;event('closed');setOpen(false);}
      return <><section className='fixture-workspace'><h1>King Nails · Owner Book</h1><p>Selected calendar date: {props.calendarDate}</p><button type='button' onClick={()=>{setCreated(false);setOpen(true);}}>New appointment</button>{created?<p role='status'>Synthetic appointment created.</p>:null}</section>
      {open?<FixtureModalFrame onClose={close}><OwnerAppointmentEditor {...props} onCreated={()=>{event('created');setCreated(true);}} onClose={close} onPendingChange={value=>{pending.current=value;}}/></FixtureModalFrame>:null}</>;}
    createRoot(document.getElementById('owner-editor-root')).render(<App/>);
  `;
  const built = await build({ absWorkingDir: sourceRoot, stdin: { contents: source, sourcefile: 'owner-editor-fixture-entry.tsx', loader: 'tsx', resolveDir: sourceRoot }, bundle: true, write: false, outdir: 'fixture-output', format: 'iife', jsx: 'automatic', metafile: true,
    define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{ name: 'owner-editor-external-action-boundary', setup(builder) {
      builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'owner-navigation-fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'owner-navigation-fixture' }, () => ({ loader: 'js', contents: `
        export const usePathname=()=>'/bookings';
        export const useSearchParams=()=>new URLSearchParams(location.search);
        export const useParams=()=>({});
        export const useSelectedLayoutSegment=()=>null;
        export const useSelectedLayoutSegments=()=>[];
        export const useRouter=()=>({refresh(){},prefetch(){},push(){throw Error('Unexpected fixture navigation');},replace(){throw Error('Unexpected fixture navigation');},back(){throw Error('Unexpected fixture navigation');}});
      ` }));
      builder.onResolve({ filter: /^next(?:\/|$)/ }, args => { throw new Error('Unexpected Next runtime entered fixture: ' + args.path); });
      builder.onResolve({ filter: /actions(?:\.tsx?)?$/ }, args => {
        const normalized = args.path.replaceAll('\\', '/');
        const importer = args.importer.replaceAll('\\', '/');
        if (normalized === '@/app/bookings/actions' || (normalized === './actions' && importer.endsWith('/' + editorRelative))) return { path: 'owner-create', namespace: 'owner-fixture' };
      });
      builder.onLoad({ filter: /.*/, namespace: 'owner-fixture' }, () => ({ loader: 'js', contents: `
        export async function readOwnerAppointmentAvailabilityAction(input){
          const session=new URLSearchParams(location.search).get('session')||'default';
          const response=await fetch('/__fixture/availability?session='+encodeURIComponent(session),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
          const value=await response.json();if(!response.ok)throw new Error('Synthetic network failure');return value;
        }
        export async function createOwnerAppointmentAction(input){
          const session=new URLSearchParams(location.search).get('session')||'default';
          const response=await fetch('/__fixture/create-owner?session='+encodeURIComponent(session),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
          const value=await response.json();if(!response.ok)throw new Error(value.message||'Synthetic network failure.');return value;
        }
      ` }));
      builder.onLoad({ filter: /\.tsx?$/ }, args => {
        const contents = readFileSync(args.path, 'utf8');
        if (/^\s*['"]use server['"]/.test(contents)) throw new Error('Unexpected server action reached fixture: ' + args.path);
      });
      builder.onResolve({ filter: /^server-only$/ }, () => { throw new Error('Server-only code cannot enter the owner editor fixture'); });
    } }] });
  const inputs = Object.keys(built.metafile.inputs).map(file => file.replaceAll('\\', '/'));
  assert.ok(inputs.some(file => file === editorRelative), 'Bundle must contain actual owner editor');
  assert.ok(inputs.includes('app/bookings/booking-workspace.css'), 'Fixture must use the actual owner ModalFrame stylesheet');
  assert.ok(inputs.some(file => file.startsWith('owner-fixture:')), 'Create action must use fixture boundary');
  assert.ok(!inputs.some(file => file === actionRelative || /supabase\/.*(?:server|service)/.test(file)), 'Real server and database code must not enter the fixture');
  assert.ok(!inputs.some(file => /(?:^|\/)node_modules\/next\//.test(file)), 'Next runtime modules must not enter the isolated browser fixture');
  const globalCss = await postcss([tailwind()]).process(readFileSync(path.join(sourceRoot, 'app/globals.css'), 'utf8'), { from: path.join(sourceRoot, 'app/globals.css') });
  const js = built.outputFiles.find(file => file.path.endsWith('.js'))?.text;
  assert.ok(js, 'Actual editor bundle was generated');
  const css = globalCss.css + '\n' + built.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  return { js, css, provenance: { sourceRoot: path.resolve(sourceRoot), editor: editorRelative, editorSha256: createHash('sha256').update(readFileSync(path.join(sourceRoot, editorRelative))).digest('hex'), bundleSha256: createHash('sha256').update(js).digest('hex'), cssSha256: createHash('sha256').update(css).digest('hex'), synthetic: true, actionBoundary: 'local-only createOwnerAppointmentAction', inputs } };
}

function makeSession() { return { scenario: 'success', requests: [], events: [], pending: [], availabilityRequests:[] }; }
export function createOwnerFixtureController() {
  const sessions = new Map();
  function session(key = 'default') { if (!sessions.has(key)) sessions.set(key, makeSession()); return sessions.get(key); }
  function control(key, scenario) { assert.ok(fixtureScenarios.includes(scenario), 'Unknown fixture scenario'); session(key).scenario = scenario; }
  function snapshot(key) { const s = session(key); return { synthetic: true, scenario: s.scenario, requests: s.requests, events: s.events, pending: s.pending.length }; }
  function release(key) { const s = session(key); const pending = s.pending.splice(0); for (const resolve of pending) resolve(); return pending.length; }
  async function create(key, input) {
    const s = session(key); const request = { index: s.requests.length + 1, input, scenario: s.scenario, receivedAt: new Date().toISOString() }; s.requests.push(request);
    if (request.scenario === 'delay') await new Promise(resolve => s.pending.push(resolve));
    if (request.scenario === 'network') return { status: 503, body: { ok: false, message: 'Synthetic connection interrupted. Please try again.' } };
    if (request.scenario === 'conflict' || (request.scenario === 'conflict-once' && request.index === 1)) return { status: 200, body: { ok: false, code: 'availability_conflict', field: 'startLocal', message: 'This time was just booked. Choose another time or professional.' } };
    if (request.scenario === 'payment-required') return {status:200,body:{ok:true,paymentRequired:true,bookingId:id(550),checkoutUrl:'https://example.test/booking-payment/synthetic',message:'Appointment held while the customer completes payment.'}};
    return { status: 200, body: { ok: true, bookingId: id(500 + request.index), message: 'Appointment created.' } };
  }
  function releaseAll() { for (const key of sessions.keys()) release(key); }
  return { session, control, snapshot, release, releaseAll, create };
}

const timeBundle=buildSync({entryPoints:['lib/portable-booking-time.ts'],bundle:true,write:false,platform:'node',format:'cjs'});
const timeModule={exports:{}};new Function('module','exports',timeBundle.outputFiles[0].text)(timeModule,timeModule.exports);
function availableFixture(input){
 const slots=[];
 for(let minute=9*60;minute<=17*60;minute+=15){
  const startLocal=input.date+'T'+String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
  const startAt=timeModule.exports.portableBookingTime(startLocal,'America/Chicago');let cursor=Date.parse(startAt);
  const data=ownerEditorFixtureData();
  const lines=input.lines.map(line=>{const service=data.options.services.find(row=>row.id===line.serviceId);const start=new Date(cursor).toISOString();cursor+=((service?.duration_minutes??30)+5)*60000;return{serviceId:line.serviceId,staffId:line.staffId||fixtureIds.linh,startAt:start,endAt:new Date(cursor).toISOString()};});
  if(cursor<=Date.parse(timeModule.exports.portableBookingTime(input.date+'T18:00','America/Chicago')))slots.push({startLocal,startAt,endAt:new Date(cursor).toISOString(),lines});
 }
 return {ok:true,data:{timezone:'America/Chicago',checkedAt:new Date().toISOString(),slots}};
}

async function readJson(request) {
  let value = '';
  for await (const chunk of request) { value += chunk; if (value.length > 65536) throw new Error('Fixture request too large'); }
  return JSON.parse(value || '{}');
}
function reply(response, status, value, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-reylumi-fixture': 'owner-editor-synthetic' });
  response.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
}

function controlPanelHtml(key, scenario) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Owner editor · local QA controls</title><style>body{font:16px/1.5 system-ui;max-width:680px;margin:24px;padding:0 12px}label{display:grid;gap:8px;margin:20px 0}button,select{font:inherit;padding:10px 14px}output{display:block;margin-top:16px}</style></head><body><h1>Synthetic owner editor QA</h1><p>Controls affect only this local sample session.</p><label>Save result<select id="scenario">${fixtureScenarios.map(value => `<option value="${value}"${value === scenario ? ' selected' : ''}>${value}</option>`).join('')}</select></label><button id="release" type="button">Release held save</button><output id="result" role="status"></output><script>const key=${safeJson(key)};document.getElementById('scenario').addEventListener('change',async event=>{await fetch('/__fixture/control?session='+encodeURIComponent(key),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:event.target.value})});document.getElementById('result').textContent='Scenario changed to '+event.target.value;});document.getElementById('release').addEventListener('click',async()=>{const response=await fetch('/__fixture/release?session='+encodeURIComponent(key),{method:'POST'});const value=await response.json();document.getElementById('result').textContent='Released '+value.released+' local save';});</script></body></html>`;
}

export async function startOwnerEditorFixture({ sourceRoot = projectRoot, port = 0, compile = true } = {}) {
  const controller = createOwnerFixtureController();
  let bundle = compile ? await buildOwnerEditorFixture({ sourceRoot }) : null;
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1'); const key = url.searchParams.get('session') || 'default';
      if (url.pathname === '/__fixture/submissions') return reply(response, 200, controller.snapshot(key));
      if (url.pathname === '/__fixture/status') return reply(response, 200, { ...bundle?.provenance, synthetic: true, session: key, state: controller.snapshot(key), compile });
      if (url.pathname === '/__fixture/control-panel') return reply(response, 200, controlPanelHtml(key, controller.snapshot(key).scenario), 'text/html; charset=utf-8');
      if (url.pathname === '/__fixture/control' && request.method === 'POST') { const input = await readJson(request); controller.control(key, input.scenario); return reply(response, 200, controller.snapshot(key)); }
      if (url.pathname === '/__fixture/release' && request.method === 'POST') return reply(response, 200, { released: controller.release(key) });
      if (url.pathname === '/__fixture/event' && request.method === 'POST') { const input = await readJson(request); controller.session(key).events.push({ kind: input.kind }); return reply(response, 200, { ok: true }); }
      if (url.pathname === '/__fixture/create-owner' && request.method === 'POST') { const result = await controller.create(key, await readJson(request)); return reply(response, result.status, result.body); }
        if (url.pathname === '/__fixture/availability' && request.method === 'POST') {
          const input=await readJson(request),session=controller.session(key),scenario=session.scenario;session.availabilityRequests.push(input);
          if(scenario==='availability-delay')await new Promise(resolve=>session.pending.push(resolve));
          if(scenario==='availability-error')return reply(response,200,{ok:false,message:'Synthetic availability disconnected. Try again.'});
          const result=availableFixture(input);if(scenario==='availability-empty')result.data.slots=[];return reply(response,200,result);
        }
      if (url.pathname === '/fixture.js' && bundle) return reply(response, 200, bundle.js, 'application/javascript; charset=utf-8');
      if (url.pathname === '/fixture.css' && bundle) return reply(response, 200, bundle.css, 'text/css; charset=utf-8');
      if (url.pathname !== '/') return reply(response, 404, { error: 'Not a local fixture endpoint' });
      if (!compile) return reply(response, 503, { error: 'Controller-only fixture: no product UI' });
      bundle = await buildOwnerEditorFixture({ sourceRoot });
      const scenario = url.searchParams.get('scenario') || 'success'; controller.control(key, scenario);
      const data = ownerEditorFixtureData({ date: url.searchParams.get('date') || '2026-12-11', timezone: url.searchParams.get('timezone') || 'America/Chicago', legacy: url.searchParams.get('legacy') === '1', loaded: url.searchParams.get('loaded') !== '0' });
      response.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'");
      return reply(response, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Owner appointment · synthetic source QA</title><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#f3f4f5}.fixture-toolbar{padding:10px 16px;font:13px/1.5 system-ui;background:#163b3e;color:#fff;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.fixture-toolbar select,.fixture-toolbar button{font:inherit;padding:6px;color:#17252a;background:#fff;border:1px solid #b6cacd;border-radius:6px}.fixture-workspace{padding:24px;font:15px/1.5 system-ui}.fixture-workspace h1{font-size:21px}.fixture-workspace button{padding:10px 16px;border:1px solid #aaa;border-radius:8px;background:#fff}</style></head><body data-synthetic-source="${editorRelative}"><header class="fixture-toolbar"><strong>SYNTHETIC QA · LOCAL WRITES ONLY</strong><label>Save result <select id="fixture-scenario">${fixtureScenarios.map(value => `<option value="${value}"${value === scenario ? ' selected' : ''}>${value}</option>`).join('')}</select></label><button id="fixture-release" type="button">Release held save</button><output id="fixture-control-status"></output></header><main id="owner-editor-root"></main><script>window.__ownerEditorFixtureData=${safeJson(data)};window.__ownerEditorFixtureProvenance=${safeJson(bundle.provenance)};const fixtureSession=${safeJson(key)};document.getElementById('fixture-scenario').addEventListener('change',async event=>{await fetch('/__fixture/control?session='+encodeURIComponent(fixtureSession),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:event.target.value})});document.getElementById('fixture-control-status').textContent='Scenario changed';});document.getElementById('fixture-release').addEventListener('click',async()=>{const response=await fetch('/__fixture/release?session='+encodeURIComponent(fixtureSession),{method:'POST'});const result=await response.json();document.getElementById('fixture-control-status').textContent='Released '+result.released+' local save';});</script><script src="/fixture.js"></script></body></html>`, 'text/html; charset=utf-8');
    } catch (error) { reply(response, 500, { error: error.message, synthetic: true }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, controller, provenance: bundle?.provenance, async close() { controller.releaseAll(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } };
}

if (process.argv.includes('--serve') && process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const portFlag = process.argv.find(value => value.startsWith('--port='));
  const fixture = await startOwnerEditorFixture({ port: portFlag ? Number(portFlag.split('=')[1]) : 0 });
  console.log(JSON.stringify({ url: fixture.origin + '/?session=owner-simple-cua', status: fixture.origin + '/__fixture/status?session=owner-simple-cua', synthetic: true, source: projectRoot, editorSha256: fixture.provenance.editorSha256 }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => fixture.close().then(() => process.exit(0)));
}
