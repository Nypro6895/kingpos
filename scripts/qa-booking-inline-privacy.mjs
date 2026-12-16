// Actual Next source + disposable Supabase/Auth. No production credentials or writes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { startIsolatedSupabase } from '../tests/helpers/isolated-supabase-fixture.mjs';

const root = process.cwd();
const output = path.join(root, 'artifacts/booking-inline-privacy-20261215');
const serve = process.argv.includes('--serve');
const bootstrapOnly = process.argv.includes('--bootstrap-only');
const finalRun = process.argv.includes('--final');
fs.mkdirSync(output, { recursive: true });
const envFiles = fs.readdirSync(root).filter(name => /^\.env(?:\.|$)/.test(name) && name !== '.env.example');
assert.deepEqual(envFiles, [], 'QA requires a source checkout without local environment files; never load production credentials.');
process.env.BOOKING_TEST_OUTPUT_DIR = path.join(output, 'isolated-fixture');
const receipt = { startedAt: new Date().toISOString(), source: root, scope: 'Actual Next development server and real disposable Supabase/Auth; synthetic owner; no production providers.', checks: [], routes: [], engines: [], exclusions: ['production data/provider delivery', 'physical Safari/iOS', 'installed Windows binary', 'actual virtual keyboard and device safe areas'] };
const save = () => fs.writeFileSync(path.join(output, 'browser-qa.json'), JSON.stringify(receipt, null, 2));
let fixture, backend, server, base, backendUrl, closing = false, syntheticOwner, fixtureIds;
let staffCookies = [];
const docker = process.env.TEST_DOCKER_PATH || 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const dockerContext = process.env.TEST_DOCKER_CONTEXT || 'desktop-linux';
const logFile = path.join(output, finalRun ? 'next-development-final.log' : 'next-development.log');
const log = fs.createWriteStream(logFile, { flags: 'w' });

async function close() {
  if (closing) return;
  closing = true;
  if (server && server.exitCode === null) {
    server.kill();
    await Promise.race([new Promise(resolve => server.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  if (backend) { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); }
  if (fixture) fixture.close();
  log.end();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void close().finally(() => process.exit()); });
// Windows exec can terminate the process group before Node receives Ctrl+C.
// This explicit stdin command lets the owning task close its labelled fixture cleanly.
if(serve){process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{if(chunk.trim()==='stop-qa')void close().finally(()=>process.exit());});}
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
async function freePort() { const probe = http.createServer(); await listen(probe); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port; }

function transport(request, response) {
  void (async () => {
    const url = new URL(request.url, backendUrl);
    if (request.method === 'OPTIONS') { response.writeHead(204, { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' }); response.end(); return; }
    if (url.pathname === '/qa-owner-login') {
      response.writeHead(302, { 'Set-Cookie': ownerCookies.map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax${cookie.httpOnly ? '; HttpOnly' : ''}`), Location: base + '/bookings' }); response.end(); return;
    }
    if (url.pathname === '/qa-staff-login') {
      response.writeHead(302, { 'Set-Cookie': staffCookies.map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax${cookie.httpOnly ? '; HttpOnly' : ''}`), Location: base + '/staff/appointments' }); response.end(); return;
    }
    if (url.pathname === '/qa-meta') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(fixtureIds)); return; }
    if (url.pathname === '/qa-state') {
      const state = fixture.json(`select json_build_object('bookings',(select json_agg(json_build_object('id',id,'status',status,'updatedAt',updated_at,'reason',coalesce(cancellation_reason,no_show_reason))) from bookings where salon_id='${fixtureIds.salon}'),'events',(select count(*) from booking_status_events where salon_id='${fixtureIds.salon}'),'contactsVisible',(select staff_customer_contacts_visible from salon_settings where salon_id='${fixtureIds.salon}'))`);
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(state)); return;
    }
    if (url.pathname === '/qa-control' && request.method === 'POST') {
      const parts=[];for await(const part of request)parts.push(part);const input=JSON.parse(Buffer.concat(parts).toString());
      if(input.action==='contacts'&&typeof input.visible==='boolean') fixture.rpc(syntheticOwner,'salon_staff_customer_contacts',{p_salon:fixtureIds.salon,p_visible:input.visible});
      else if(input.action==='stale'&&Object.values(fixtureIds.bookings).includes(input.bookingId)) fixture.sql(`update bookings set internal_notes='Synthetic concurrent edit ${randomUUID()}' where id='${input.bookingId}'`);
      else {response.writeHead(400);response.end('{}');return;}
      response.writeHead(200, { 'Content-Type': 'application/json' });response.end('{"ok":true}');return;
    }
    const auth = url.pathname.startsWith('/auth/v1/'), rest = url.pathname.startsWith('/rest/v1/');
    if (!auth && !rest) { response.writeHead(404); response.end('{}'); return; }
    const port = auth ? 9999 : 3000, suffix = request.url.slice((auth ? '/auth/v1' : '/rest/v1').length);
    const parts = []; for await (const part of request) parts.push(part); const raw = Buffer.concat(parts).toString();
    const bearer = String(request.headers.authorization ?? '').replace(/^Bearer /i, '');
    const quote = value => JSON.stringify(String(value));
    const config = [`url = ${quote(`http://127.0.0.1:${port}${suffix}`)}`, `request = ${quote(request.method)}`, 'silent', 'show-error', 'include', 'max-time = 25', 'header = "Content-Type: application/json"',
      ...['prefer', 'accept', 'range', 'range-unit'].filter(key => request.headers[key]).map(key => `header = ${quote(`${key}: ${request.headers[key]}`)}`),
      bearer && bearer !== 'isolated-owner-anon' ? `header = ${quote('Authorization: Bearer ' + bearer)}` : '', raw ? `data = ${quote(raw)}` : ''].filter(Boolean).join('\n');
    const child = spawn(docker, ['--context', dockerContext, 'exec', '-i', fixture.evidence.containers.db, 'curl', '--config', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let result = ''; child.stdout.on('data', bytes => result += bytes); child.stderr.resume(); child.stdin.end(config);
    child.on('error', () => { if (!response.headersSent) { response.writeHead(503); response.end('{}'); } });
    child.on('close', code => {
      if (response.headersSent) return;
      if (code) { response.writeHead(503); response.end('{"message":"Isolated fixture transport unavailable"}'); return; }
      // curl can prepend HTTP 100 Continue before the final response.
      result = result.replace(/^HTTP\/\S+ 100[^\r\n]*\r?\n\r?\n/, '');
      const separator = result.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n', at = result.indexOf(separator);
      const head = result.slice(0, at), body = result.slice(at + separator.length), headers = { 'Access-Control-Allow-Origin': base };
      for (const line of head.split(/\r?\n/).slice(1)) { const index = line.indexOf(':'); const key = line.slice(0, index).toLowerCase(); if (index > 0 && ['content-type', 'content-range', 'range-unit', 'preference-applied'].includes(key)) headers[key] = line.slice(index + 1).trim(); }
      response.writeHead(Number(head.match(/^HTTP\/\S+ (\d+)/)?.[1] ?? 502), headers); response.end(body);
    });
  })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end('{"message":"Isolated fixture request failed"}'); });
}
let ownerCookies = [];

const sizes = [
  ...[320,360,375,390,414,430].flatMap(width => [{ width, height: 844, label: `mobile-${width}-portrait` }, { width: 844, height: width, label: `mobile-${width}-landscape` }]),
  ...[768,820,1024].flatMap(width => [{ width, height: width === 1024 ? 1366 : 1180, label: `tablet-${width}-portrait` }, { width: width === 1024 ? 1366 : 1180, height: width, label: `tablet-${width}-landscape` }]),
  ...[1280,1366,1440,1920].map(width => ({ width, height: 960, label: `desktop-${width}` })),
  { width: 900, height: 650, label: 'windows-minimum-900x650' },
  { width: 900, height: 600, label: 'windows-small-900x600' },
];

try {
  console.log('Starting disposable offline-network Supabase fixture; no production environment loaded.');
  const images = JSON.parse(process.env.TEST_SUPABASE_IMAGES || '{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  receipt.cachedFixtureImages = images;
  fixture = await startIsolatedSupabase(finalRun?'booking-inline-privacy-final':'booking-inline-privacy', images, { allowConcurrentFixtureCleanup: true });
  fixture.sql('update public.abuse_system_settings set enforce_signup_tickets=false where id;');
  const owner = syntheticOwner = fixture.person('booking-inline-privacy'), account = randomUUID(), salon = randomUUID();
  fixture.sql(`begin; insert into accounts(id,name,status) values('${account}','Owner web entry QA','active');
    insert into locations(id,account_id,name,status) values('${salon}','${account}','Isolated Owner QA Salon','active');
    insert into salon_settings(salon_id,business_name,public_discovery_enabled) values('${salon}','Isolated Owner QA Salon',true);
    insert into roles(account_id,name,code,is_system) values('${account}','Owner','OWNER',true);
    insert into salon_memberships(account_id,salon_id,user_id,role_id,status) select '${account}','${salon}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1;
    insert into account_memberships(account_id,user_id,role_id,status) select '${account}','${owner.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='OWNER' limit 1; commit;`);
  ownerCookies = [{ name: 'sb-access-token', value: owner.token, httpOnly: true }, { name: 'kingpos-current-account-id', value: account }, { name: 'kingpos-current-manage-salon-id', value: salon }, { name: 'kingpos-selected-workspace', value: `manage:${salon}` }];
  const employee=fixture.person('booking-privacy-staff'),staffA=randomUUID(),staffB=randomUUID(),gel=randomUUID(),pedi=randomUUID(),nailArt=randomUUID(),customerA=randomUUID(),customerB=randomUUID(),customerC=randomUUID();
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const tomorrow=new Date(date+'T12:00:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);const nextDate=tomorrow.toISOString().slice(0,10);
  const bookings={pending:randomUUID(),noShow:randomUUID(),cancel:randomUUID(),future:randomUUID(),long:randomUUID()};
  fixtureIds={salon,account,staffA,staffB,gel,pedi,nailArt,customerA,customerB,customerC,bookings,date,nextDate,privatePhone:'4145557788',privateEmail:'booking-privacy-client@example.invalid',source:root};
  staffCookies=[{name:'sb-access-token',value:employee.token,httpOnly:true},{name:'kingpos-current-account-id',value:account},{name:'kingpos-current-staff-salon-id',value:salon},{name:'kingpos-selected-workspace',value:`staff:${salon}`}];
  fixture.sql(`begin;
    insert into roles(account_id,name,code,is_system) values('${account}','Staff','STAFF',true);
    insert into salon_memberships(account_id,salon_id,user_id,role_id,status) select '${account}','${salon}','${employee.profileId}',id,'active' from roles where account_id='${account}' and upper(code)='STAFF' limit 1;
    update salon_settings set operating_timezone_iana='America/Chicago',staff_booking_creation_enabled=true where salon_id='${salon}';
    insert into booking_settings(salon_id,timezone_iana,booking_enabled,online_booking_visible,guest_booking_enabled,minimum_lead_time_minutes,maximum_advance_window_days,same_day_booking_enabled,confirmation_mode,confirmation_email_enabled,confirmation_sms_enabled,reminder_enabled,default_cleanup_buffer_minutes)
      values('${salon}','America/Chicago',true,true,true,0,365,true,'request_confirmation',false,false,false,0) on conflict(salon_id) do update set timezone_iana=excluded.timezone_iana,booking_enabled=true,minimum_lead_time_minutes=0,maximum_advance_window_days=365,same_day_booking_enabled=true,confirmation_email_enabled=false,confirmation_sms_enabled=false,reminder_enabled=false;
    insert into staff(id,salon_id,display_name,account_user_id,is_active,online_booking_enabled) values('${staffA}','${salon}','Jenny','${employee.profileId}',true,true),('${staffB}','${salon}','Anna',null,true,true);
    insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled) values('${gel}','${salon}','Gel manicure','Nails',40,45,true,true),('${pedi}','${salon}','Classic pedicure','Nails',35,40,true,true),('${nailArt}','${salon}','Nail art','Nails',15,15,true,true);
    insert into staff_service_assignments(salon_id,staff_id,service_id,is_active) select '${salon}',s.id,v.id,true from staff s cross join services v where s.salon_id='${salon}' and v.salon_id='${salon}';
    insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',n,'00:00','23:59',true from generate_series(0,6)n;
    insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}',s.id,'working',n,'00:00','23:59',true from staff s cross join generate_series(0,6)n where s.salon_id='${salon}';
    insert into customers(id,location_id,name,phone,email,status) values('${customerA}','${salon}','Emma Wilson','4145557788','booking-privacy-client@example.invalid','active'),('${customerB}','${salon}','Mia Nguyen','4145550102','mia@example.invalid','active'),('${customerC}','${salon}','Alexandra Magnolia Montgomery-Wellington','4145550103','alexandra@example.invalid','active');
    -- Synthetic historical fixture rows only. The real time-policy guard correctly
    -- rejects creating past appointments. Restore all triggers before any tested action.
    set session_replication_role=replica;
    insert into bookings(id,salon_id,customer_id,staff_id,start_at,end_at,status,confirmation_status,source,public_notes,internal_notes,salon_timezone_snapshot) values
      ('${bookings.pending}','${salon}','${customerA}','${staffA}','${date}T09:00'::timestamp at time zone 'America/Chicago','${date}T10:40'::timestamp at time zone 'America/Chicago','pending','requested','public_profile','Soft pink; preserve the length.','Synthetic internal owner note.','America/Chicago'),
      ('${bookings.noShow}','${salon}','${customerB}','${staffA}','${date}T10:45'::timestamp at time zone 'America/Chicago','${date}T11:30'::timestamp at time zone 'America/Chicago','confirmed','confirmed','owner_manual',null,null,'America/Chicago'),
      ('${bookings.cancel}','${salon}','${customerC}','${staffA}','${date}T14:00'::timestamp at time zone 'America/Chicago','${date}T14:40'::timestamp at time zone 'America/Chicago','confirmed','confirmed','owner_manual',null,null,'America/Chicago'),
      ('${bookings.long}','${salon}','${customerC}','${staffB}','${date}T16:00'::timestamp at time zone 'America/Chicago','${date}T16:45'::timestamp at time zone 'America/Chicago','pending','requested','public_profile','A longer note for checking wrapping and preservation of appointment information on a narrow screen.',null,'America/Chicago'),
      ('${bookings.future}','${salon}','${customerA}','${staffA}','${nextDate}T12:00'::timestamp at time zone 'America/Chicago','${nextDate}T12:45'::timestamp at time zone 'America/Chicago','pending','requested','owner_manual',null,null,'America/Chicago');
    insert into booking_lines(salon_id,booking_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,display_order,assigned_staff_id,scheduled_start_at,scheduled_end_at,line_type,line_status)
      select '${salon}',id,'${gel}','Gel manicure',40,40,45,0,staff_id,start_at,start_at+interval '45 minutes','service','scheduled' from bookings where salon_id='${salon}' and id<>'${bookings.cancel}';
    insert into booking_lines(salon_id,booking_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,display_order,assigned_staff_id,scheduled_start_at,scheduled_end_at,line_type,line_status)
      values('${salon}','${bookings.cancel}','${pedi}','Classic pedicure',35,35,40,0,'${staffA}','${date}T14:00'::timestamp at time zone 'America/Chicago','${date}T14:40'::timestamp at time zone 'America/Chicago','service','scheduled');
    insert into booking_lines(salon_id,booking_id,parent_booking_line_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,display_order,assigned_staff_id,scheduled_start_at,scheduled_end_at,line_type,line_status)
      select '${salon}','${bookings.pending}',id,'${nailArt}','Nail art',15,15,15,1,'${staffA}',scheduled_end_at,scheduled_end_at+interval '15 minutes','add_on','scheduled' from booking_lines where booking_id='${bookings.pending}';
    insert into booking_lines(salon_id,booking_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,display_order,assigned_staff_id,scheduled_start_at,scheduled_end_at,line_type,line_status)
      values('${salon}','${bookings.pending}','${pedi}','Classic pedicure',35,35,40,2,'${staffB}','${date}T10:00'::timestamp at time zone 'America/Chicago','${date}T10:40'::timestamp at time zone 'America/Chicago','service','scheduled');
    set session_replication_role=origin;
    commit;`);
  fs.writeFileSync(path.join(output,'synthetic-fixture-ids.json'),JSON.stringify(fixtureIds,null,2));
  fixture.rpc(owner,'attest_staff_offline_binding',{p_staff_id:staffA,p_expected_viewer_id:employee.profileId});
  backend = http.createServer(transport); await listen(backend); backendUrl = `http://127.0.0.1:${backend.address().port}`;
  const port = await freePort(); base = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|Path|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(key)));
  Object.assign(env, { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', KINGPOS_DISABLE_BACKGROUND_DISPATCH: '1', REYLUMI_DISABLE_BACKGROUND_DISPATCH: '1', NEXT_PUBLIC_SUPABASE_URL: backendUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'isolated-owner-anon', SUPABASE_SERVICE_ROLE_KEY: fixture.serviceToken, ANTISPAM_SIGNING_KEY: randomBytes(32).toString('hex'), KINGPOS_BUILD_OUTPUT: finalRun?'.next-booking-inline-privacy-qa-final':'.next-booking-inline-privacy-qa', NEXT_PUBLIC_APP_URL: base, NEXT_PUBLIC_SITE_URL: base });
  server = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--webpack', '-H', '127.0.0.1', '-p', String(port)], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', bytes => log.write(fixture.redact(bytes.toString())));
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) { try { const response = await fetch(base + '/robots.txt', { signal: AbortSignal.timeout(3000) }); if (response.ok) { ready = true; break; } } catch {} if (server.exitCode !== null) break; await new Promise(resolve => setTimeout(resolve, 1000)); }
  assert.ok(ready, 'Exact source dev server starts');
  receipt.server = { base, ownerLoginUrl: backendUrl + '/qa-owner-login', pid: server.pid, source: root, isolatedSupabase: backendUrl, productionCredentialsLoaded: false, dispatchDisabled: true };
  fs.writeFileSync(path.join(output, 'preview-server.json'), JSON.stringify(receipt.server, null, 2));
  console.log(`Verified source server ready: ${base}; owner fixture login: ${backendUrl}/qa-owner-login`);

  if(!bootstrapOnly){const {runChecks}=await import('./qa-booking-inline-privacy-checks.mjs');await runChecks({server:receipt.server,output,sizes,fixtureIds});}
  receipt.status=bootstrapOnly?'source-server-ready':'passed';receipt.finishedAt=new Date().toISOString();save();
  if(serve){console.log('Task-only server and labelled disposable fixture retained. SIGINT cleans only owned resources.');await new Promise(()=>{});}
}catch(error){receipt.status='failed';receipt.error=fixture?fixture.redact(error.stack||error.message):error.message;save();console.error(receipt.error);process.exitCode=1;if(serve&&fixture&&server){console.log('Task-only QA server retained for inspection/retry.');await new Promise(()=>{});}}
finally{await close();}
