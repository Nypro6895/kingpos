// Exact working source + disposable real Supabase/Auth. No production environment.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomBytes, randomUUID, createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {startIsolatedSupabase} from '../tests/helpers/isolated-supabase-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve(process.cwd()), root, 'Run from the exact source worktree.');
const output = path.join(root, 'artifacts/notification-confirm-20261215/full-source');
fs.mkdirSync(output, {recursive: true});
assert.deepEqual(fs.readdirSync(root).filter(name => /^\.env(?:\.|$)/.test(name) && name !== '.env.example'), [], 'Isolated QA cannot load environment files.');
const serve = process.argv.includes('--serve');
const docker = process.env.TEST_DOCKER_PATH || 'C:/Program Files/Docker/Docker/resources/bin/docker.exe';
const dockerContext = process.env.TEST_DOCKER_CONTEXT || 'desktop-linux';
const receipt = {startedAt: new Date().toISOString(), source: root, checks: [], viewportChecks: [], exclusions: ['production transactions or provider delivery', 'physical iPhone/iPad/Safari acceptance', 'installed Windows binary', 'actual virtual keyboard']};
const save = () => fs.writeFileSync(path.join(output, 'full-source-qa.json'), JSON.stringify(receipt, null, 2));
const record = (name, details = {}) => {receipt.checks.push({name, ...details}); console.log(name); save();};
const log = fs.createWriteStream(path.join(output, 'next-development.log'), {flags: 'w'});
let fixture, backend, server, base, backendUrl, closing = false, rerunning = false;
let people = {}, cookieSets = {}, ids = {};
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
async function freePort() {const probe = http.createServer(); await listen(probe); const port = probe.address().port; await new Promise(resolve => probe.close(resolve)); return port;}
async function close() {
  if (closing) return;
  closing = true;
  if (server && server.exitCode === null) {server.kill(); await Promise.race([new Promise(resolve => server.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);}
  if (backend) {backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve));}
  if (fixture) fixture.close();
  log.end();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {void close().finally(() => process.exit());});

function transport(request, response) {
  void (async () => {
    const url = new URL(request.url, backendUrl);
    if (url.pathname === '/qa-rerun' && request.method === 'POST' && request.headers['x-reylumi-qa-rerun'] === 'local-synthetic-only') {
      if (rerunning) {response.writeHead(409); response.end('{"error":"QA already running"}'); return;}
      try {await runBrowserChecks(); response.writeHead(200, {'content-type':'application/json'}); response.end('{"ok":true}');}
      catch {response.writeHead(500, {'content-type':'application/json'}); response.end('{"ok":false,"evidence":"full-source-qa.json"}');}
      return;
    }
    if (request.method === 'OPTIONS') {response.writeHead(204, {'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS'}); response.end(); return;}
    const login = /^\/qa-(owner|staff|outsider)-login$/.exec(url.pathname);
    if (login) {
      response.writeHead(302, {'Set-Cookie': cookieSets[login[1]].map(cookie => `${cookie.name}=${cookie.value}; Path=/; SameSite=Lax${cookie.httpOnly ? '; HttpOnly' : ''}`), Location: base + (login[1] === 'outsider' ? '/notifications' : `/notifications/open/${login[1] === 'owner' ? ids.ownerNotice : ids.staffNotice}`)});
      response.end(); return;
    }
    const auth = url.pathname.startsWith('/auth/v1/'), rest = url.pathname.startsWith('/rest/v1/');
    if (!auth && !rest) {response.writeHead(404); response.end('{}'); return;}
    const parts = []; let bytes = 0;
    for await (const part of request) {bytes += part.length; if (bytes > 2 * 1024 * 1024) throw Error('Fixture request too large'); parts.push(part);}
    const raw = Buffer.concat(parts).toString(), bearer = String(request.headers.authorization ?? '').replace(/^Bearer /i, '');
    const quote = value => JSON.stringify(String(value));
    const config = [`url = ${quote(`http://127.0.0.1:${auth ? 9999 : 3000}${request.url.slice((auth ? '/auth/v1' : '/rest/v1').length)}`)}`, `request = ${quote(request.method)}`, 'silent', 'show-error', 'include', 'max-time = 25', 'header = "Content-Type: application/json"',
      ...['prefer','accept','range','range-unit'].filter(key => request.headers[key]).map(key => `header = ${quote(`${key}: ${request.headers[key]}`)}`),
      bearer && bearer !== 'isolated-notification-anon' ? `header = ${quote('Authorization: Bearer ' + bearer)}` : '', raw ? `data = ${quote(raw)}` : ''].filter(Boolean).join('\n');
    const child = spawn(docker, ['--context', dockerContext, 'exec', '-i', fixture.evidence.containers.db, 'curl', '--config', '-'], {windowsHide: true, stdio: ['pipe','pipe','pipe']});
    let result = ''; child.stdout.on('data', data => {result += data;}); child.stderr.resume(); child.stdin.end(config);
    child.on('error', () => {if (!response.headersSent) {response.writeHead(503); response.end('{}');}});
    child.on('close', code => {
      if (response.headersSent) return;
      if (code) {response.writeHead(503); response.end('{"message":"Isolated fixture transport unavailable"}'); return;}
      result = result.replace(/^HTTP\/\S+ 100[^\r\n]*\r?\n\r?\n/, '');
      const separator = result.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n', at = result.indexOf(separator);
      const head = result.slice(0, at), body = result.slice(at + separator.length), headers = {'Access-Control-Allow-Origin': base};
      for (const line of head.split(/\r?\n/).slice(1)) {const index = line.indexOf(':'), key = line.slice(0, index).toLowerCase(); if (index > 0 && ['content-type','content-range','range-unit','preference-applied'].includes(key)) headers[key] = line.slice(index + 1).trim();}
      response.writeHead(Number(head.match(/^HTTP\/\S+ (\d+)/)?.[1] ?? 502), headers); response.end(body);
    });
  })().catch(() => {if (!response.headersSent) response.writeHead(500); response.end('{"message":"Isolated fixture request failed"}');});
}

const sizes = [
  ...[320,360,375,390,414,430].flatMap(width => [[width,844],[844,width]]),
  [768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],
  [1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600],
];
async function layout(page, label) {
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height}); await page.waitForTimeout(50);
    const metrics = await page.evaluate(() => {
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1), bounds = dialog?.getBoundingClientRect();
      return {horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1, dialog: bounds ? {left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom} : null,
        primary: [...(dialog?.querySelectorAll('button') ?? [])].filter(node => node.getClientRects().length && /confirm|close|back to book/i.test((node.getAttribute('aria-label') || '') + ' ' + node.textContent)).map(node => ({name: node.getAttribute('aria-label') || node.textContent, height: node.getBoundingClientRect().height}))};
    });
    assert.equal(metrics.horizontalOverflow, false, `${label} ${width}x${height} page overflow`);
    assert.ok(metrics.dialog && metrics.dialog.left >= -1 && metrics.dialog.right <= width + 1 && metrics.dialog.top >= -1 && metrics.dialog.bottom <= height + 1, `${label} ${width}x${height} dialog fits`);
    for (const control of metrics.primary) assert.ok(control.height >= 43.5, `${label} ${width}x${height} target too short: ${control.name}`);
    receipt.viewportChecks.push({label,width,height,...metrics});
    if ([[320,844],[390,844],[844,390],[820,1180],[1440,900]].some(([w,h]) => w === width && h === height)) await page.screenshot({path: path.join(output, `${label}-${width}x${height}.png`), fullPage: true});
  }
  await page.setViewportSize({width:390,height:844}); save();
}
function cookies(person, workspace) {return [{name:'sb-access-token',value:person.token,httpOnly:true}, ...(workspace ? [{name:'kingpos-current-account-id',value:ids.account},{name:'kingpos-current-manage-salon-id',value:ids.salon},{name:'kingpos-current-staff-salon-id',value:ids.salon},{name:'kingpos-selected-workspace',value:workspace}] : [])];}
const booking = id => fixture.json(`select row_to_json(b) from public.bookings b where id='${id}'`);

let browserRuns=0;
async function runBrowserChecks(){
  if(rerunning)throw Error('QA is already running');
  rerunning=true;
  try{
    if(browserRuns++){
      // Reset only the three disposable synthetic scenarios owned by this runner.
      // Historical audit/outbox records remain for inspection; no provider runs.
      fixture.sql(`update public.bookings set status='pending',confirmation_status='requested' where salon_id='${ids.salon}' and id in ('${ids.ownerBooking}','${ids.detailBooking}','${ids.staffBooking}');update public.app_notifications set read_at=null,title='New booking request' where salon_id='${ids.salon}' and id in ('${ids.ownerNotice}','${ids.staffNotice}');`);
    }
    const {runNotificationConfirmBrowser}=await import('./qa-notification-confirm-browser.mjs?run='+Date.now());
    await runNotificationConfirmBrowser({fixture,base,ids,cookieSets,output,receipt,record,save,layout,booking});
    receipt.sourceHashes=Object.fromEntries(['app/bookings/appointment-detail-dialog.tsx','app/bookings/actions.ts','app/notifications/notification-preview.tsx','lib/app-notifications.ts','supabase/migrations/20261215020000_owner_booking_atomic_response.sql','supabase/migrations/20261215223000_notification_booking_workspace_access.sql'].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
    receipt.status='passed';receipt.finishedAt=new Date().toISOString();delete receipt.error;process.exitCode=0;save();
  }catch(error){receipt.status='failed';receipt.error=fixture.redact(error.stack||error.message);save();throw error;}
  finally{rerunning=false;}
}

try {
  process.env.BOOKING_TEST_OUTPUT_DIR = path.join(output, 'isolated-fixture');
  const images = JSON.parse(process.env.TEST_SUPABASE_IMAGES || '{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
  console.log('Starting owned disposable Supabase fixture with no external network or published database ports.');
  fixture = await startIsolatedSupabase('notification-confirm', images, {allowConcurrentFixtureCleanup:true});
  fixture.sql('update public.abuse_system_settings set enforce_signup_tickets=false where id;');
  people = {owner:fixture.person('notification-owner'),staff:fixture.person('notification-staff'),outsider:fixture.person('notification-outsider')};
  ids = Object.fromEntries(['account','salon','service','ownerStaff','otherStaff','customer','ownerBooking','detailBooking','staffBooking','deniedBooking','ownerNotice','staffNotice','deniedNotice'].map(key => [key,randomUUID()]));
  fixture.sql(`begin;
    insert into public.accounts(id,name,status) values('${ids.account}','Notification Confirm QA','active');
    insert into public.locations(id,account_id,name,status) values('${ids.salon}','${ids.account}','QA Notification Salon','active');
    insert into public.salon_settings(salon_id,business_name,public_discovery_enabled) values('${ids.salon}','QA Notification Salon',true);
    insert into public.booking_settings(salon_id,booking_enabled,confirmation_mode,confirmation_email_enabled,confirmation_sms_enabled) values('${ids.salon}',true,'request_confirmation',false,false);
    insert into public.roles(account_id,name,code,is_system) values('${ids.account}','Owner','OWNER',true),('${ids.account}','Staff','STAFF',true);
    insert into public.salon_memberships(account_id,salon_id,user_id,role_id,status) select '${ids.account}','${ids.salon}','${people.owner.profileId}',id,'active' from public.roles where account_id='${ids.account}' and code='OWNER';
    insert into public.account_memberships(account_id,user_id,role_id,status) select '${ids.account}','${people.owner.profileId}',id,'active' from public.roles where account_id='${ids.account}' and code='OWNER';
    insert into public.salon_memberships(account_id,salon_id,user_id,role_id,status) select '${ids.account}','${ids.salon}','${people.staff.profileId}',id,'active' from public.roles where account_id='${ids.account}' and code='STAFF';
    insert into public.staff(id,salon_id,user_id,account_user_id,display_name,email,is_active,pos_enabled) values
      ('${ids.ownerStaff}','${ids.salon}','${people.owner.profileId}','${people.owner.profileId}','QA Owner Staff','${people.owner.email}',true,true),
      ('${ids.otherStaff}','${ids.salon}','${people.staff.profileId}','${people.staff.profileId}','QA Other Staff','${people.staff.email}',true,true);
    insert into public.services(id,salon_id,name,category,base_price,duration_minutes) values('${ids.service}','${ids.salon}','QA Full Set','Nails',40,45);
    insert into public.staff_service_assignments(salon_id,staff_id,service_id) values('${ids.salon}','${ids.ownerStaff}','${ids.service}'),('${ids.salon}','${ids.otherStaff}','${ids.service}');
    insert into public.salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${ids.salon}',day,'09:00','18:00',true from generate_series(0,6) day;
    insert into public.staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local,timezone_iana,is_active)
      select '${ids.salon}',member::uuid,'working',day,'09:00','18:00','America/Chicago',true from (values('${ids.ownerStaff}'),('${ids.otherStaff}')) members(member) cross join generate_series(0,6) day;
    insert into public.customers(id,location_id,name,email,phone,source) values('${ids.customer}','${ids.salon}','QA Booking Customer','customer@example.invalid','+12025550199','manual');
    insert into public.bookings(id,salon_id,customer_id,staff_id,start_at,end_at,status,confirmation_status,source)
      select key::uuid,'${ids.salon}','${ids.customer}',member::uuid,
        (date_trunc('day',now() at time zone 'America/Chicago')+interval '2 days'+make_interval(hours=>hour)) at time zone 'America/Chicago',
        (date_trunc('day',now() at time zone 'America/Chicago')+interval '2 days 45 minutes'+make_interval(hours=>hour)) at time zone 'America/Chicago',
        'pending','requested','owner_manual' from (values('${ids.ownerBooking}',10,'${ids.otherStaff}'),('${ids.detailBooking}',12,'${ids.otherStaff}'),('${ids.staffBooking}',14,'${ids.otherStaff}'),('${ids.deniedBooking}',16,'${ids.ownerStaff}')) seeded(key,hour,member);
    insert into public.booking_lines(salon_id,booking_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,assigned_staff_id,scheduled_start_at,scheduled_end_at)
      select salon_id,id,'${ids.service}','QA Full Set',40,40,45,staff_id,start_at,end_at from public.bookings where salon_id='${ids.salon}';
    insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key) values
      ('${ids.ownerNotice}','${ids.account}','${ids.salon}','${people.owner.profileId}','staff','public_booking_created','${ids.ownerBooking}','New booking request','Synthetic request assigned to another employee.','/staff/appointments','public_booking_created_staff:${ids.ownerBooking}:${people.owner.profileId}'),
      ('${ids.staffNotice}','${ids.account}','${ids.salon}','${people.staff.profileId}','staff','public_booking_created','${ids.staffBooking}','New booking request','Synthetic assigned request.','/staff/appointments','public_booking_created_staff:${ids.staffBooking}:${people.staff.profileId}'),
      ('${ids.deniedNotice}','${ids.account}','${ids.salon}','${people.staff.profileId}','staff','public_booking_created','${ids.deniedBooking}','New booking request','Synthetic unassigned Staff recipient.','/staff/appointments','public_booking_created_staff:${ids.deniedBooking}:${people.staff.profileId}');
    commit;`);
  ids.date = fixture.sql(`select to_char(start_at at time zone salon_timezone_snapshot,'YYYY-MM-DD') from public.bookings where id='${ids.ownerBooking}'`);
  cookieSets = {owner:cookies(people.owner,`staff:${ids.salon}`),staff:cookies(people.staff,`staff:${ids.salon}`),outsider:cookies(people.outsider)};
  // Next's development redirect origin is localhost. Keep its host-only Auth
  // cookies on that same origin instead of crossing localhost/127.0.0.1.
  backend = http.createServer(transport); await listen(backend); backendUrl = `http://localhost:${backend.address().port}`;
  const port = await freePort(); base = `http://localhost:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|Path|SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS)$/i.test(key)));
  Object.assign(env,{NODE_ENV:'development',NEXT_TELEMETRY_DISABLED:'1',KINGPOS_DISABLE_BACKGROUND_DISPATCH:'1',REYLUMI_DISABLE_BACKGROUND_DISPATCH:'1',NEXT_PUBLIC_SUPABASE_URL:backendUrl,NEXT_PUBLIC_SUPABASE_ANON_KEY:'isolated-notification-anon',SUPABASE_SERVICE_ROLE_KEY:fixture.serviceToken,ANTISPAM_SIGNING_KEY:randomBytes(32).toString('hex'),KINGPOS_BUILD_OUTPUT:'.next-notification-confirm-qa',NEXT_PUBLIC_APP_URL:base,NEXT_PUBLIC_SITE_URL:base});
  server = spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'dev','--webpack','-H','127.0.0.1','-p',String(port)],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  for(const stream of [server.stdout,server.stderr]) stream.on('data',bytes=>log.write(fixture.redact(bytes.toString())));
  let ready=false;
  for(let attempt=0;attempt<90;attempt++){try{const response=await fetch(base+'/robots.txt',{signal:AbortSignal.timeout(3000)});if(response.ok){ready=true;break;}}catch{}if(server.exitCode!==null)break;await new Promise(resolve=>setTimeout(resolve,1000));}
  assert.ok(ready,'Exact source server starts');
  receipt.server={base,ownerLoginUrl:backendUrl+'/qa-owner-login',staffLoginUrl:backendUrl+'/qa-staff-login',browserRerunUrl:backendUrl+'/qa-rerun',source:root,pid:server.pid,productionCredentialsLoaded:false,dispatchDisabled:true,fixture:{db:fixture.evidence.containers.db,label:fixture.evidence.label,network:fixture.evidence.network,migrations:fixture.evidence.migrationHashes.length}};
  fs.writeFileSync(path.join(output,'preview-server.json'),JSON.stringify(receipt.server,null,2));
  console.log(`Exact source server ${base}; synthetic Owner login ${backendUrl}/qa-owner-login`);
  await runBrowserChecks();
  receipt.sourceHashes=Object.fromEntries(['app/bookings/appointment-detail-dialog.tsx','app/bookings/actions.ts','app/notifications/notification-preview.tsx','lib/app-notifications.ts','supabase/migrations/20261215020000_owner_booking_atomic_response.sql','supabase/migrations/20261215223000_notification_booking_workspace_access.sql'].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
  receipt.status='passed';receipt.finishedAt=new Date().toISOString();save();
  if(serve){console.log('Owned exact-source HMR preview stays running; terminate this runner to remove only its labelled disposable fixture.');await new Promise(()=>{});}
}catch(error){receipt.status='failed';receipt.error=fixture?fixture.redact(error.stack||error.message):error.message;save();console.error(receipt.error);process.exitCode=1;if(serve&&server&&server.exitCode===null){console.log('Owned source remains available for browser-only rerun: POST '+backendUrl+'/qa-rerun with x-reylumi-qa-rerun:local-synthetic-only');await new Promise(()=>{});}}
finally{await close();}
