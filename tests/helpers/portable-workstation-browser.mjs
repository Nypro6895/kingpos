import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { fixtureId } from './portable-workstation-fixture.mjs';
import { portableBenefitsFixture } from './portable-benefits-fixture.mjs';

const require = createRequire(import.meta.url);

/** Execute unchanged production check-in actions and routing; only RPC/dispatch are fixture boundaries. */
function selectedCheckinActions() {
  const source = ts.createSourceFile('app/pos/actions.ts', fs.readFileSync('app/pos/actions.ts', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set(['cleanOptional', 'normalizeRequestedService', 'normalizeRequestedServices', 'getCustomerDisplayServiceCatalog', 'submitCustomerDisplayPhone', 'saveCustomerDisplayRequestedServices']);
  const selected = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text)).map(node => node.getText(source));
  assert.equal(selected.length, names.size);
  return `import {resolveCustomerDisplaySubmission,updateCustomerVisitRequestedServices} from '@/lib/customer-visits';
    import {withCustomerCatalogAddOns} from '@/lib/pos-service-catalog-server';
    const createSupabaseServerClient=()=>globalThis.__portableWorkstationFixture.client();
    const revalidatePath=()=>{},after=()=>{};
    const broadcastWaitingChangeByLiveDraftToken=()=>{},broadcastPosStaffChange=()=>{},broadcastPosLiveDraftSnapshot=()=>{};
    const toLiveDraftView=()=>{throw Error('Unexpected checkout branch in isolated check-in acceptance')};
    export const getPosLiveDraft=(token)=>globalThis.__portableWorkstationFixture.snapshot(token);
    export const getCustomerDisplayLiveDraftTipOptions=async()=>[];
    export const confirmCustomerDisplayLiveDraftTip=async()=>{throw Error('Unexpected cloud tip in check-in acceptance')};
    export const touchCustomerDisplayLiveDraftActivity=async()=>({ok:true});
    export const resetCustomerDisplayCompletedDraft=async()=>({ok:true,data:null});
    export const findLiveDraftCustomerByPhone=async()=>({ok:true,data:null});
    export const createLiveDraftCustomer=async()=>({ok:false,error:'Checkout identity outside check-in acceptance'});
    export const searchCustomerDisplayLiveDraftCustomers=async()=>({ok:true,data:[]});
    ${selected.join('\n')}`;
}

/** Actual API route and SQL with only existing Auth/catalog and delivery boundary adapters. */
export async function workstationBrowserServer(f, { actualUI = false, customerJourney = false, benefitsJourney = false, modern = false, staffSession = null, browserEntryPath = null, browserActionModules = {}, browserPlugins = [], testRoutes = null } = {}) {
  customerJourney ||= benefitsJourney;
  if (modern && (!f.sql || !staffSession?.admission?.signature)) throw Error('Modern acceptance requires a real pairFlowFixture enrollment/session.');
  if (modern) {
    const writerSecret = staffSession.writerSecret ?? staffSession.secret;
    assert.match(writerSecret, /^[a-f0-9]{64}$/, 'modern HTTP writer cookies contain a real strong secret');
    const actor = { ...staffSession.actor, credentialHash: f.hash(writerSecret), enrollmentGeneration: staffSession.admission.enrollment_generation };
    const station = await f.command('select', actor, { workstationId: staffSession.station.id });
    if (station.error) throw Error(station.error);
    staffSession = { ...staffSession, actor, station, writerSecret };
  }
  const activeDraftId = modern ? staffSession.station.draft_id : fixtureId(30);
  const scope = new AsyncLocalStorage(), streams = new Map(), trace = [], frames = [], allStreams = new Set();
  const journey = { holdPhone: false, holdServices: false, waiters: [], serviceWaiters: [], calls: [], catalog: [
    { id: fixtureId(801), name: 'Manicure', basePrice: 30, category: 'Hands', durationMinutes: 30, sortOrder: 1 },
    { id: fixtureId(802), name: 'Pedicure', basePrice: 40, category: 'Feet', durationMinutes: 45, sortOrder: 2 },
  ], releasePhone() { this.holdPhone = false; this.waiters.splice(0).forEach(resolve => resolve()); }, releaseServices() { this.holdServices = false; this.serviceWaiters.splice(0).forEach(resolve => resolve()); } };
  if (customerJourney) await f.db.exec('create table fixture_customer_checkins(id uuid primary key default gen_random_uuid(),customer_id uuid not null default gen_random_uuid(),phone text unique not null,first_name text not null,requested_services jsonb not null default \'[]\',checked_in_at timestamptz not null default clock_timestamp());');
  const benefits = benefitsJourney ? await portableBenefitsFixture(f, { draftId: activeDraftId }) : null;
  function visit(row) { return { id: row.id, customerId: row.customer_id, firstName: row.first_name, requestedServices: row.requested_services, checkedInAt: new Date(row.checked_in_at).toISOString(), status: 'waiting', source: 'customer_screen', appointmentId: null, ticketId: null }; }
  const baseline = process.env.PORTABLE_CHECKIN_BASELINE;
  if (baseline && !/^[a-f0-9]{7,40}$/.test(baseline)) throw Error('Use a Git commit hash for the check-in baseline.');
  const baselinePlugin = { name: 'frozen-checkin-reproduction', setup(builder) { if (baseline) builder.onLoad({ filter: /(?:portable-workstation-server\.ts|portable-workstation-client\.ts|customer-display-client\.tsx)$/ }, ({ path: filename }) => ({ contents: execFileSync('git', ['show', baseline + ':' + path.relative(process.cwd(), filename).replaceAll('\\', '/')], { encoding: 'utf8', windowsHide: true }), loader: filename.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: path.dirname(filename) })); } };
  function deliver(topic, envelope) { for (const response of streams.get(topic) ?? []) response.write('data: ' + JSON.stringify(envelope) + '\n\n'); }
  const fixture = {
    cookies: () => scope.getStore().cookies,
    catalogClient() { return { from(table) {
      assert.ok(['services','service_add_on_links'].includes(table));
      return { select(){return this;},eq(name,value){assert.equal(name,'is_active');assert.equal(value,true);return this;},in(name,ids){
        assert.ok(name==='id'||name==='add_on_service_id');
        return Promise.resolve({data:table==='services'?journey.catalog.filter(service=>ids.includes(service.id)).map(service=>({id:service.id,booking_parent_service_id:null,booking_add_on_group:null})):[],error:null});
      } };
    } }; },
    client() {
      return {
        rpc(name, args) {
          const promise = (async () => {
            try {
              if (benefits) { const result = await benefits.rpc(name, args); if (result !== undefined) return result; }
              // Optional uninstalled providers have ordinary empty read states.
              // Reject every mutation below; background reads must not turn this
              // check-in-only fixture into repeated unrelated 500 responses.
              if (customerJourney && !benefits && name === 'personal_checkin_entry') return {data:null,error:null};
              if (customerJourney && !benefits && name === 'reward_display' && args.p_op === 'load') return {data:{enabled:false,available:0,reserved:0,pending:0,offers:[],request:null},error:null};
              if (customerJourney && !benefits && name === 'gift_card_display' && args.p_op === 'read') return {data:{installed:false,session:null},error:null};
              if (name === 'portable_workstation_command') return { data: await f.command(args.p_action, args.p_actor, args.p_input), error: null };
              if (customerJourney && ['issue_checkin_receipt', 'issue_configured_checkin_receipt', 'read_configured_checkin_receipt'].includes(name)) {
                const draft = await f.db.query('select id from pos_live_drafts where token=$1', [args.p_token]); assert.equal(draft.rows.length, 1);
                const { rows } = await f.db.query('select * from fixture_customer_checkins where id=$1', [args.p_visit]);
                journey.calls.push({ name, args: structuredClone(args) });
                return { data: rows[0] ? { visitId: rows[0].id, salonName: 'Isolated fixture salon', businessDate: '2026-11-25', queueNumber: 17, customerName: rows[0].first_name,
                  ...(name === 'issue_checkin_receipt' ? {} : { printSettings: { enabled: true, paperWidth: 80, footer: 'Scan at the front desk to create your ticket.', showCustomerName: true } }) } : null, error: null };
              }
              if (customerJourney && ['get_customer_display_service_catalog', 'resolve_customer_display_check_in_identity', 'resolve_customer_display_submission_identity', 'update_customer_visit_requested_services'].includes(name)) {
                const draft = await f.db.query('select id from pos_live_drafts where token=$1', [args.p_token]);
                assert.equal(draft.rows.length, 1, 'every legacy check-in RPC receives the active scoped draft token');
                journey.calls.push({ name, args: structuredClone(args) });
                if (name === 'get_customer_display_service_catalog') return { data: journey.catalog, error: null };
                if (name === 'update_customer_visit_requested_services') {
                  if (journey.holdServices) await new Promise(resolve => journey.serviceWaiters.push(resolve));
                  const chosen = journey.catalog.filter(item => args.p_service_ids.includes(item.id));
                  const { rows } = await f.db.query('update fixture_customer_checkins set requested_services=$1::jsonb where id=$2 returning *', [JSON.stringify(chosen), args.p_visit_id]);
                  return { data: rows[0] ? { ok: true, mode: 'check_in', state: 'checked_in', visit: visit(rows[0]) } : { ok: false, message: 'Visit missing' }, error: null };
                }
                if (journey.holdPhone) await new Promise(resolve => journey.waiters.push(resolve));
                assert.equal(name, 'resolve_customer_display_check_in_identity', 'idle paired phones choose the existing check-in-only resolver');
                const phone = String(args.p_phone).replace(/\D/g, '');
                let { rows } = await f.db.query('select * from fixture_customer_checkins where phone=$1', [phone]);
                if (!rows.length && phone === '4145550103' && !args.p_identity_choice && !args.p_new_customer) return { data: { ok: false, code: 'identity_choice_required', mode: 'check_in', message: 'Choose your account.', candidates: [{ id: fixtureId(803), label: 'Maya Fixture', phoneHint: '•••0103' }] }, error: null };
                if (!rows.length && phone !== '4145550101' && !args.p_customer_name && !args.p_identity_choice) return { data: { ok: false, code: 'profile_required', mode: 'check_in', message: 'Enter your name to continue.' }, error: null };
                if (!rows.length) ({ rows } = await f.db.query('insert into fixture_customer_checkins(phone,first_name) values($1,$2) returning *', [phone, args.p_identity_choice ? 'Maya' : args.p_customer_name ? args.p_customer_name.trim().split(/\s+/)[0] : 'Linh']));
                return { data: { ok: true, mode: 'check_in', state: 'checked_in', visit: visit(rows[0]) }, error: null };
              }
              if (modern && name === 'admit_portable_pos_role') {
                const rows = await f.sql('select admit_portable_pos_role($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r', [args.p_access_id,args.p_passcode,args.p_device,args.p_secret,args.p_label,args.p_user_agent,args.p_request,args.p_confirm,args.p_expected_generation,args.p_legacy_resume], 'service_role');
                return { data: rows[0].r, error: null };
              }
              if (modern && name === 'admit_portable_customer_role') {
                const rows = await f.sql('select admit_portable_customer_role($1,$2,$3,$4,$5,$6,$7,$8,$9) as r', [args.p_access_id,args.p_passcode,args.p_request,args.p_secret,args.p_network,args.p_confirm,args.p_expected_connection,args.p_expected_workstation,args.p_expected_generation], 'service_role');
                return { data: rows[0].r, error: null };
              }
              if (name === 'get_portable_device_admission' && !modern) return {data:null,error:null};
              if (modern && name === 'get_portable_device_admission') {
                const rows = await f.sql('select get_portable_device_admission($1,$2) as r', [args.p_key, args.p_signature], 'anon');
                return { data: rows[0].r, error: null };
              }
              if (modern && name === 'enroll_portable_pair_customer') {
                const rows = await f.sql('select enroll_portable_pair_customer($1,$2,$3,$4,$5) as r', [args.p_access_id, args.p_passcode, args.p_request, args.p_secret, args.p_network], 'service_role');
                return { data: rows[0].r, error: null };
              }
              if (name === 'get_pos_portable_access_context') {
                if (modern) {
                  const admission = (await f.sql('select get_portable_device_admission($1,$2) as r', [args.p_key_id, args.p_session_signature], 'anon'))[0].r;
                  if (!admission) return { data: null, error: null };
                  const { rows } = await f.db.query('select id as key_id,salon_id,access_id,capabilities from pos_portable_access_keys where id=$1', [args.p_key_id]);
                  return { data: rows[0] ?? null, error: null };
                }
                if (args.p_session_signature !== 'fixture-portable-signature') return { data: null, error: null };
                const { rows } = await f.db.query('select id as key_id,salon_id from pos_portable_access_keys where id=$1 and is_active', [args.p_key_id]);
                return { data: rows[0] ? { ...rows[0], capabilities: ['portable.pos.use'] } : null, error: null };
              }
              if (name === 'get_pos_workspace_draft') {
                if (modern) {
                  const admission = (await f.sql('select get_portable_device_admission($1,$2) as r', [args.p_key, args.p_signature], 'anon'))[0].r;
                  if (!admission || admission.deviceId !== args.p_device) return { data: null, error: null };
                  const { rows } = await f.db.query('select d.token from portable_workstations w join pos_live_drafts d on d.id=w.draft_id where w.key_id=$1 and w.authority_retired_at is null order by w.created_at,w.id limit 1', [args.p_key]);
                  return { data: rows[0] ?? null, error: null };
                }
                if (args.p_signature !== 'fixture-portable-signature') return { data: null, error: null };
                const { rows } = await f.db.query('select d.token from pos_workspace_drafts w join pos_live_drafts d on d.id=w.draft_id where w.key_id=$1 and w.device_id=$2', [args.p_key, args.p_device]);
                return { data: rows[0] ?? { token: 'fixture-private-draft' }, error: null };
              }
              throw Error('Unapproved fixture RPC: ' + name);
            } catch (error) { trace.push({ type: 'fixture-rpc-error', name, message: error.message }); return { data: null, error }; }
          })();
          promise.abortSignal = () => promise;
          return promise;
        },
        from(table) {
          assert.ok(['pos_live_drafts', 'portable_workstations', ...(benefits ? ['gift_card_sessions'] : [])].includes(table));
          const fields = new Map();
          let projection = '*', ordered = '', limited = '';
          async function read(required) {
            const names = [...fields.keys()];
            const { rows } = await f.db.query(`select ${projection} from ${table} where ${names.map((name, i) => `${name}=$${i + 1}`).join(' and ')}${ordered}${limited}`, [...fields.values()]);
            return { data: rows[0] ?? null, error: required && !rows[0] ? Error('Missing fixture row') : null };
          }
          return { abortSignal(){return this;}, select(value) { assert.ok(['*', 'id', 'token', 'topic', 'token,status,reset_at', ...(benefits ? ['id,customer_id'] : [])].includes(value)); projection = value; return this; }, eq(name, value) { assert.ok(['id', 'salon_id', 'key_id', 'draft_id', 'token', ...(benefits ? ['draft_token'] : [])].includes(name)); fields.set(name, value); return this; }, order(name, options) { assert.equal(name, 'created_at'); ordered = ' order by created_at' + (options?.ascending === false ? ' desc' : ' asc'); return this; }, limit(value) { assert.equal(value, 1); limited = ' limit 1'; return this; }, async single() {
            return read(true);
          }, async maybeSingle() { return read(false);
          } };
        },
        channel(topic) { return { async httpSend(event, envelope) {
          assert.equal(event, 'portable-workstation');
          trace.push({ type: 'broadcast', kind: envelope.kind, id: envelope.messageId, topic, at: performance.now() });
          frames.push({ topic, envelope: structuredClone(envelope) });
          deliver(topic, envelope);
          return { success: true };
        } }; },
        async removeChannel() {},
      };
    },
    async snapshot(token) {
      if (customerJourney) {
        const reset = await f.db.query("update pos_live_drafts set status='draft',reset_at=null where token=$1 and status='closed' and reset_at<=clock_timestamp() returning id", [token]);
        if (reset.rows.length) journey.calls.push({ name: 'fixture-existing-reader-lazy-reset' });
      }
      const { rows } = await f.db.query('select d.id,d.salon_id,d.token,d.status,d.reset_at,w.latest_envelope from pos_live_drafts d left join portable_workstations w on w.draft_id=d.id where d.token=$1', [token]);
      const row = rows[0];
      if (!row) return { ok: false, data: null };
      const customer = benefits ? (await f.db.query('select customer from pos_live_drafts where token=$1', [token])).rows[0]?.customer ?? null : null;
      return { ok: true, data: { ...row, customer, staff_lines: [], total: 0, version: 0 } };
    },
  };
  globalThis.__portableWorkstationFixture = fixture;
  const serverBundle = await build({ ...(benefitsJourney || browserEntryPath ? { stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `export {GET,POST} from '@/app/api/pos/workstation/route';${benefitsJourney ? "export {POST as rewardsPOST} from '@/app/api/rewards/route';" : ""}${browserEntryPath ? "export {getPortableWorkstationSession,handlePortableWorkstationRequest,admitPortablePosRole} from '@/lib/portable-workstation-server';" : ""}` } } : { entryPoints: ['app/api/pos/workstation/route.ts'] }), bundle: true, write: false, format: 'cjs', platform: 'node', plugins: [baselinePlugin, { name: 'isolated-api-boundaries', setup(builder) {
    builder.onResolve({ filter: /^(server-only|next\/headers|next\/server|next\/cache|@supabase\/supabase-js|@\/lib\/supabase\/server|@\/lib\/market-payments|@\/lib\/pos-settings|@\/app\/pos\/actions|@\/lib\/portable-workstation-customer-actions|@\/app\/service-relay\/actions|@\/lib\/gift-display-appearance|@\/lib\/pos-staff-realtime-server|@\/lib\/current-context|@\/lib\/market-plugins|@\/lib\/platform-admin\/auth|@\/lib\/platform-admin\/permissions)$/ }, args => customerJourney && args.path === '@/lib/portable-workstation-customer-actions' ? undefined : ({ path: args.path, namespace: 'workstation-server-fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'workstation-server-fixture' }, args => ({ contents: customerJourney && args.path === '@/app/pos/actions' ? selectedCheckinActions() : {
      'server-only': '',
      'next/headers': 'export const cookies=async()=>globalThis.__portableWorkstationFixture.cookies();',
      'next/cache': 'export const cacheTag=()=>{},cacheLife=()=>{},revalidatePath=()=>{},revalidateTag=()=>{},unstable_noStore=()=>{};export const unstable_cache=fn=>fn;',
      'next/server': 'export const NextResponse={json:(body,init)=>Response.json(body,init)};export const after=()=>{};',
      '@supabase/supabase-js': 'export const createClient=()=>globalThis.__portableWorkstationFixture.client();',
      '@/lib/supabase/server': 'export const createSupabaseServerClient=()=>globalThis.__portableWorkstationFixture.client();export const createAuthenticatedSupabaseServerClient=async()=>null;',
      '@/lib/current-context': 'export const getCurrentBusinessContext=async()=>({currentSalon:null});',
      '@/lib/market-plugins': 'export const marketPluginContext=async()=>{throw Error("Owner branch unavailable in staff acceptance")};',
      '@/lib/platform-admin/auth': 'export const requirePlatformAdmin=async()=>{throw Error("Admin unavailable in staff acceptance")};',
      '@/lib/platform-admin/permissions': 'export const PLATFORM_ADMIN_PERMISSIONS={advertisingManage:"unavailable"};',
      '@/lib/pos-staff-realtime-server': 'export const broadcastPosStaffChange=async()=>{};',
      '@/lib/market-payments': 'export const marketServiceClient=()=>globalThis.__portableWorkstationFixture.catalogClient();',
      '@/lib/pos-settings': 'export const getPublicPosDisplaySettingsByToken=async()=>({appDownloadUrl:"",customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerLeftAdText:"",customerPromoBody:"",customerPromoTitle:"Welcome",customerRightAdImageUrl:null,customerRightAdText:"",customerShowBarcode:false,customerShowCustomerName:true,customerShowReceiptStatus:true,customerShowSalonName:true,customerShowServiceName:true,customerShowStaffName:true,salonLogoUrl:null,salonName:"Isolated fixture salon",tipSuggestions:[10,15,20]});',
      '@/app/pos/actions': 'export const getPosLiveDraft=(token)=>globalThis.__portableWorkstationFixture.snapshot(token);export const getCustomerDisplayServiceCatalog=async()=>[];export const submitCustomerDisplayPhone=async()=>{throw Error("Unapproved legacy phone action")};export const saveCustomerDisplayRequestedServices=async()=>{throw Error("Unapproved service action")};export const confirmCustomerDisplayLiveDraftTip=async()=>{throw Error("Unapproved legacy tip action")};export const getCustomerDisplayLiveDraftTipOptions=async()=>[];export const touchCustomerDisplayLiveDraftActivity=async()=>({ok:true});export const resetCustomerDisplayCompletedDraft=async()=>{throw Error("Unapproved legacy reset")};',
      '@/lib/portable-workstation-customer-actions': 'export const runPairedCustomerExtension=async()=>{throw Error("Unapproved customer extension")};',
      '@/app/service-relay/actions': 'export const issueServiceRelayPass=async()=>{throw Error("Unrelated relay pass unavailable")};',
      '@/lib/gift-display-appearance': 'export const getGiftDisplayAppearance=async()=>({});',
    }[args.path], loader: customerJourney && args.path === '@/app/pos/actions' ? 'ts' : 'js', resolveDir: process.cwd() }));
  } }] });
  const api = { exports: {} };
  new Function('module', 'exports', 'require', serverBundle.outputFiles[0].text)(api, api.exports, require);
  const browserBundle = await build({ ...(actualUI ? { entryPoints: [browserEntryPath ?? 'tests/helpers/portable-workstation-ui-entry.tsx'], outdir: 'fixture-ui', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' } } : { stdin: { resolveDir: process.cwd(), loader: 'ts', contents: (modern ? 'window.__fixtureModern=true;\n' : '') + browserEntry } }), bundle: true, write: false, format: 'iife', platform: 'browser', loader: { '.svg': 'dataurl' }, plugins: [...browserPlugins, baselinePlugin, { name: 'loopback-realtime-adapter', setup(builder) {
    builder.onResolve({ filter: /^(?:@\/lib\/supabase\/browser|@\/lib\/app-local-host)$/ }, args => ({ path: args.path, namespace: 'workstation-browser-fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'workstation-browser-fixture' }, args => ({ contents: args.path.endsWith('app-local-host') ? 'export const getAppLocalHost=()=>({isNative:false});export const appLocalRequestId=()=>crypto.randomUUID();' : browserRealtime }));
  } }, ...(actualUI ? [{ name: 'actual-ui-unrelated-server-boundaries', setup(builder) {
    builder.onResolve({ filter: /^next\/(navigation|link|image)$/ }, args => ({ path: args.path, namespace: 'workstation-ui-fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'workstation-ui-fixture' }, args => ({ loader: 'tsx', contents: args.path === 'next/navigation' ? 'const router={refresh(){},push(){},replace(){},prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>"/pos/portable";export const useSearchParams=()=>new URLSearchParams(location.search);' : args.path === 'next/link' ? 'export default function Link({children,...props}){return <a {...props}>{children}</a>}' : 'export default function Image({priority,unoptimized,fill,...props}){return <img {...props}/>}' }));
    builder.onLoad({ filter: /\.tsx?$/ }, ({ path: filename }) => {
      const source = fs.readFileSync(filename, 'utf8');
      if (!/^\s*['"]use server['"]/.test(source)) return;
      const override = browserActionModules[path.relative(process.cwd(), filename).replaceAll('\\', '/')];
      if (override !== undefined) return { contents: override, loader: 'ts' };
      const names = [...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(match => match[1]);
      return { contents: names.map(name => name === 'getPosLiveDraft' ? 'export async function getPosLiveDraft(){return {ok:true,data:await fetch("/__fixture/draft").then(response=>response.json())}}' : name === 'getCustomerDisplayLiveDraftTipOptions' ? 'export async function getCustomerDisplayLiveDraftTipOptions(){return {ok:true,data:[]}}' : `export async function ${name}(){return {ok:false,error:"This unrelated service is unavailable in isolated workstation acceptance."}}`).join('\n'), loader: 'js' };
    });
  } }] : [])] });
  const js = browserBundle.outputFiles.find(file => file.path.endsWith('.js'))?.text ?? browserBundle.outputFiles[0].text;
  let css = browserBundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  if (actualUI) {
    const globals = fs.readFileSync('app/globals.css', 'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "' + path.resolve('app').replaceAll('\\', '/') + '";');
    css = (await postcss([tailwindcss()]).process(globals, { from: path.resolve('app/globals.css') })).css + '\n' + css;
  }
  let draftVersion = 0, draftPayload = null;
  const draftReplies = new Map();
  const draftSnapshot = async () => {
    const { rows } = await f.db.query('select token from pos_live_drafts where id=$1', [activeDraftId]);
    const snapshot = (await fixture.snapshot(rows[0].token)).data;
    return { ...snapshot, version: draftVersion, customer_version: 0, receipt_version: draftVersion, last_customer_action_id: null, last_tip_action_id: null, server_now: new Date().toISOString(), updated_at: new Date().toISOString(), staff_lines: draftPayload?.staffLines ?? [], customer: draftPayload?.customer ?? snapshot.customer ?? null, selected_staff_id: draftPayload?.selectedStaffId ?? null, subtotal: draftPayload?.subtotal ?? 0, total_before_tip: draftPayload?.totalBeforeTip ?? 0, tax: draftPayload?.tax ?? 0, discount: draftPayload?.discount ?? 0, tip: draftPayload?.tip ?? 0, total: draftPayload?.total ?? 0, completed_at: null, reset_at: null };
  };
  const envKeys = ['SUPABASE_SERVICE_ROLE_KEY', 'PORTABLE_WORKSTATION_SIGNING_KEY', 'NEXT_PUBLIC_SUPABASE_URL'];
  const priorEnv = Object.fromEntries(envKeys.map(name => [name, process.env[name]]));
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-workstation-service-key';
  process.env.PORTABLE_WORKSTATION_SIGNING_KEY = 'synthetic-workstation-signing-key-never-used-outside-this-test';
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (testRoutes && await testRoutes({ request, response, url, origin, fixture, scope, api })) return;
      if (url.pathname === '/__fixture/draft') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(await draftSnapshot())); return; }
      if (url.pathname === '/api/pos/portable/draft') {
        let raw = ''; for await (const chunk of request) raw += chunk;
        const operation = JSON.parse(raw); trace.push({ type: 'legacy-draft-adapter', id: operation.id });
        if (!draftReplies.has(operation.id)) { draftPayload = operation.payload; draftVersion = operation.expectedVersion + 1; if (benefits) await f.db.query('update pos_live_drafts set customer=$1::jsonb where id=$2', [JSON.stringify(draftPayload.customer ?? null), activeDraftId]); draftReplies.set(operation.id, { kind: 'ok', version: draftVersion }); }
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(draftReplies.get(operation.id))); return;
      }
      if (url.pathname.startsWith('/api/pos/portable/')) { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ today: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date()), staff: [], waitingVisits: [], settings: null })); return; }
      if (url.pathname === '/__fixture/stream') {
        const topic = url.searchParams.get('topic');
        if (!streams.has(topic)) streams.set(topic, new Set());
        streams.get(topic).add(response); allStreams.add(response);
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        response.write(': loopback delivery adapter\n\n');
        request.on('close', () => { streams.get(topic)?.delete(response); allStreams.delete(response); });
        return;
      }
      if (url.pathname === '/api/pos/workstation' || benefitsJourney && url.pathname === '/api/rewards') {
        let raw = ''; for await (const chunk of request) raw += chunk;
        let action; try { action = raw ? JSON.parse(raw).action : 'GET'; } catch { action = 'invalid-json'; }
        trace.push({ type: 'request', action, at: performance.now() });
        const values = new Map((request.headers.cookie ?? '').split(';').filter(Boolean).map(pair => { const i = pair.indexOf('='); return [pair.slice(0, i).trim(), decodeURIComponent(pair.slice(i + 1))]; }));
        const writes = [];
        const cookies = { get(name) { return values.has(name) ? { name, value: values.get(name) } : undefined; }, getAll() { return [...values].map(([name, value]) => ({ name, value })); }, set(name, value, options) { values.set(name, value); writes.push(`${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax${options?.httpOnly ? '; HttpOnly' : ''}; Max-Age=${options?.maxAge ?? 31536000}`); }, delete(name) { values.delete(name); writes.push(`${name}=; Path=/; SameSite=Lax; Max-Age=0`); } };
        const headers = new Headers(); for (const [name, value] of Object.entries(request.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value);
        const webRequest = Object.assign(new Request(origin + request.url, { method: request.method, headers, ...(raw ? { body: raw } : {}) }), { nextUrl: new URL(origin + request.url) });
        const result = await scope.run({ cookies }, () => (url.pathname === '/api/rewards' ? api.exports.rewardsPOST : api.exports[request.method])(webRequest));
        response.statusCode = result.status; result.headers.forEach((value, name) => response.setHeader(name, value));
        if (writes.length) response.setHeader('Set-Cookie', writes);
        response.end(await result.text()); return;
      }
      if (url.pathname.startsWith('/api/')) { response.statusCode = 503; response.setHeader('Content-Type', 'application/json'); response.end('{"ok":false,"error":"Unrelated provider unavailable in isolated acceptance."}'); return; }
      if (url.pathname === '/fixture.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js); return; }
      if (url.pathname === '/fixture.css') { response.setHeader('Content-Type', 'text/css'); response.end(css); return; }
      if (/\.(png|jpg|jpeg|webp|svg|woff2)$/.test(url.pathname)) { const filename = path.resolve('public', '.' + url.pathname); if (filename.startsWith(path.resolve('public') + path.sep) && fs.existsSync(filename)) { response.setHeader('Content-Type', url.pathname.endsWith('.svg') ? 'image/svg+xml' : url.pathname.endsWith('.webp') ? 'image/webp' : 'image/png'); response.end(fs.readFileSync(filename)); return; } response.statusCode = 404; response.end(); return; }
      response.setHeader('Content-Type', 'text/html');
      if (actualUI) { response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{height:100%;margin:0}body{font:14px Arial}#root{height:100dvh}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'); return; }
      response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Isolated workstation transport acceptance</title><style>body{font:16px system-ui;margin:24px}input,button{font:inherit;padding:12px}output{display:block;margin:10px 0;white-space:pre-wrap}</style><h1>Isolated workstation acceptance</h1><label>Staff amount<input id="amount" type="number" step="0.01" value="30"></label><output id="staff"></output><output id="customer"></output><output id="status"></output><script src="/fixture.js"></script>');
    } catch (error) { response.statusCode = 500; response.end(JSON.stringify({ error: error.message })); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
  return { origin, trace, frames, streams, deliver, journey, benefits, staffSession, testContext: {fixture,scope,api}, seedDraft(payload) { draftPayload = payload; }, async close() {
    for (const response of allStreams) response.end();
    await new Promise(resolve => server.close(resolve));
    for (const name of envKeys) if (priorEnv[name] === undefined) delete process.env[name]; else process.env[name] = priorEnv[name];
    delete globalThis.__portableWorkstationFixture;
  }, staffCookies: (deviceId = modern ? staffSession.device : fixtureId(100), session = staffSession) => modern ? [
    { name: 'kingpos-portable-pos-key-id', value: session.admission.key_id, url: origin },
    { name: 'kingpos-portable-pos-session', value: session.admission.signature, url: origin },
    { name: 'kingpos-workspace-device', value: deviceId, url: origin },
    { name: 'reylumi-portable-device-secret', value: session.secret, url: origin },
    { name: 'reylumi-portable-workstation', value: session.station.id + '.' + (session.writerSecret ?? session.secret), url: origin },
  ] : [
    { name: 'kingpos-portable-pos-key-id', value: fixtureId(10), url: origin },
    { name: 'kingpos-portable-pos-session', value: 'fixture-portable-signature', url: origin },
    { name: 'kingpos-workspace-device', value: deviceId, url: origin },
  ] };
}

const browserRealtime = `
const channels=new Set();
export function createSupabaseBrowserClient(){return {
 channel(topic){let receive,status,source;const channel={on(event,filter,callback){receive=callback;return channel},subscribe(callback){status=callback;source=new EventSource('/__fixture/stream?topic='+encodeURIComponent(topic));source.onopen=()=>status('SUBSCRIBED');source.onmessage=event=>receive({payload:JSON.parse(event.data)});source.onerror=()=>status('CHANNEL_ERROR');channels.add(channel);return channel},close(){source?.close();channels.delete(channel)},disconnect(){source?.close();status?.('CLOSED')}};return channel},
 async removeChannel(channel){channel.close()}
}}
window.fixtureDisconnectStreams=()=>{for(const channel of channels)channel.disconnect()};
`;

const browserEntry = `
import {workstationRequest,workstationChanged,connectPairedStaffReceipt,createPairedDisplayTransport} from './lib/portable-workstation-client';
let staff,display,unsubscribe,latest,received,version=0;const events=[];
const write=(id,value)=>document.getElementById(id).textContent=JSON.stringify(value);
function stored(){const value=localStorage.getItem('fixture-durable-cart');return value?JSON.parse(value):{cartId:'fixture-cart',revision:'initial',payload:{token:'fixture-private-draft',customer:null,selectedStaffId:null,staffLines:[{staffId:'fixture-staff',staffName:'Fixture staff',serviceName:'Manicure',amount:30}],subtotal:30,totalBeforeTip:30,tax:0,discount:0,tip:0,total:30}}}
function commit(value){latest=value;localStorage.setItem('fixture-durable-cart',JSON.stringify(value));write('staff',value);staff?.publish(value)}
window.fixture={events,request:workstationRequest,changed:workstationChanged,preview:()=>received,rejectPersistence:false,
 async startStaff(){const expectedStaff=window.__fixtureModern?(await workstationRequest(undefined,'staff')).idSession:undefined;window.fixture.staffSnapshot=expectedStaff;await workstationRequest({action:'heartbeat',...(expectedStaff?{expectedStaff}:{}),dirty:true,pending:false,cartId:'fixture-cart',revision:'initial'});staff?.close();staff=connectPairedStaffReceipt({tip(request){events.push({kind:'tip',at:performance.now(),request});if(window.fixture.rejectPersistence||!latest||request.cartId!==latest.cartId||request.revision!==latest.revision)return false;commit({...latest,revision:'tip-'+(++version),payload:{...latest.payload,tip:request.amount,total:latest.payload.totalBeforeTip+request.amount}});return true},customer(request){if(!latest||request.revision!==latest.revision)return false;commit({...latest,revision:'customer-'+(++version),payload:{...latest.payload,customer:request.customer}});return true},dismissCompleted(){}},expectedStaff);commit(stored())},
 startCustomer(id){unsubscribe?.();display=createPairedDisplayTransport(id);unsubscribe=display.subscribe(value=>{received=value;events.push({kind:'preview',at:performance.now(),value});write('customer',value)},status=>write('status',status))},
 publish(amount){const value=latest??stored();const next={...value,revision:'amount-'+(++version)+'-'+crypto.randomUUID(),payload:{...value.payload,staffLines:[{staffId:'fixture-staff',staffName:'Fixture staff',serviceName:'Manicure',amount}],subtotal:amount,totalBeforeTip:amount,total:amount+value.payload.tip}};commit(next);return next},
 empty(){const value=latest??stored();commit({...value,cartId:'empty-'+crypto.randomUUID(),revision:'empty-'+(++version),payload:{...value.payload,staffLines:[],subtotal:0,totalBeforeTip:0,total:0,tip:0,tax:0,discount:0}})},
 async tip(amount,stale){return display.tip(stale??received,amount)},
 close(){staff?.close();unsubscribe?.()},
};document.getElementById('amount').addEventListener('input',event=>window.fixture.publish(Number(event.target.value)));
`;
