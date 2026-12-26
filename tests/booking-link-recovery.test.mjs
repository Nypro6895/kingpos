import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = 'd'.repeat(64);
const state = {};
globalThis.bookingRecoveryFixture = state;
async function compile(entry, stubs) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', plugins: [{ name: 'isolated', setup(b) {
    b.onResolve({ filter: /^@\/|^server-only$|^@supabase/ }, args => {
      if (args.path in stubs) return { path: args.path, namespace: 'stub' };
      if (args.path.startsWith('@/')) return { path: new URL('../' + args.path.slice(2) + '.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') };
      throw Error('Unexpected dependency: ' + args.path);
    });
    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
  } }] });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { POST } = await compile('app/api/public-booking/recover/route.ts', {
  '@/lib/abuse-server': `export const assertAbuseRequest=async(...args)=>{globalThis.bookingRecoveryFixture.abuse.push(args)};export const abuseServiceClient=()=>({rpc:async(...args)=>{globalThis.bookingRecoveryFixture.requests.push(args);return {data:globalThis.bookingRecoveryFixture.data,error:null}}});export const getAbuseErrorResponse=()=>({error:'Try again later.',status:503,challengeRequired:false});`,
});
test('recovery validates origin/input first and gives the same receipt without disclosing a match', async () => {
  Object.assign(state, { abuse: [], requests: [], data: { ok: true, secret: token, matches: 2 } });
  const request = (input, origin = 'https://audit.invalid') => POST(new Request('https://audit.invalid/api/public-booking/recover', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(input) }));
  assert.equal((await request({ channel: 'email', contact: 'a@example.invalid', requestId: id(1) }, 'https://other.invalid')).status, 403);
  assert.equal((await request({ channel: 'sms', contact: '123', requestId: id(1) })).status, 400);
  assert.equal(state.abuse.length, 0); assert.equal(state.requests.length, 0);
  const first = await request({ channel: 'sms', contact: '(469) 555-1234', requestId: id(1), recipient: '+19995550100' });
  const receipt = await first.json(); assert.equal(first.status, 200); assert.equal(receipt.ok, true); assert.doesNotMatch(JSON.stringify(receipt), new RegExp(token + '|matches|secret'));
  assert.equal(state.requests[0][1].p_contact, '+14695551234'); assert.equal('recipient' in state.requests[0][1], false);
  state.data = { ok: true }; assert.deepEqual(await (await request({ channel: 'email', contact: 'nobody@example.invalid', requestId: id(2) })).json(), receipt);
});

const sender = await compile('lib/booking-notifications.ts', {
  'server-only': '',
  '@supabase/supabase-js': `export const createClient=()=>({from:()=>({update:result=>{
    const q={eq:()=>q,is:()=>q,select:()=>q,single:async()=>{globalThis.bookingRecoveryFixture.updates.push(result);return {error:null}}};return q;
  }}),rpc:async(name,args)=>{
    const state=globalThis.bookingRecoveryFixture;state.rpc.push({name,args});
    if(name==='reserve_booking_deliveries')return args.p_recovery?{data:[],error:state.recoveryError}:{data:state.normal??[]};
    if(name==='begin_booking_delivery')return {data:!state.lostLease};
    if(name==='booking_message_manage_path')return {data:'/booking/manage/${token}'};
    return {data:true};
  }});`,
  '@/lib/booksms': `export const bookSmsConfig=async()=>({enabled:true,accountSid:'synthetic',authToken:'synthetic',from:'+14145550100'});`,
  '@/lib/support-email': `export const getNotificationEmailConfig=async()=>null;export const sendSupportEmail=async()=>{throw Error('Unexpected email');};`,
  '@/lib/smtp-mail': `export const sendSmtp=async()=>{throw Error('Unexpected SMTP');};`,
});
test('SMS uses normalized saved US/international numbers and counts final link body before sending', async () => {
  const before = globalThis.fetch;
  const saved = new Map([
    'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
    'KINGPOS_DISABLE_BACKGROUND_DISPATCH', 'REYLUMI_DISABLE_BACKGROUND_DISPATCH',
  ].map(key => [key, process.env[key]]));
  Object.assign(state, { rpc: [], sends: [], updates: [], recoveryError: null, normal: [] });
  globalThis.fetch = async (url, init) => { state.sends.push({ url, init }); return Response.json({ sid: 'synthetic-message' }); };
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://fixture.invalid';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic';
    for (const [recipient, expected] of [['(469) 555-1234', '+14695551234'], ['1 469 555 1234', '+14695551234'], ['+44 7700 900123', '+447700900123']]) {
      const outcome = await sender.sendBookingMessage({ id: id(30), salon_id: id(1), channel: 'sms', event_key: 'recovery:' + id(7), message: 'Your appointment', recipient });
      assert.equal(outcome.state, 'accepted'); const params = state.sends.at(-1).init.body;
      assert.equal(params.get('To'), expected); assert.ok(params.get('Body').includes(`https://reylumi.com/booking/manage/${token}`));
      const reservation = state.rpc.at(-2);
      assert.equal(reservation.name, 'booksms_reserve_send'); assert.equal(reservation.args.p_reminder, false); assert.ok(reservation.args.p_segments >= 1);
      assert.equal(state.rpc.at(-1).name, 'booking_message_manage_path');
    }
    const reservations = state.rpc.filter(x => x.name === 'booksms_reserve_send').length;
    assert.equal((await sender.sendBookingMessage({ id: id(30), salon_id: id(1), channel: 'sms', event_key: 'recovery:' + id(7), message: 'Your appointment', recipient: '123' })).state, 'failed');
    assert.equal(state.rpc.filter(x => x.name === 'booksms_reserve_send').length, reservations); assert.equal(state.sends.length, 3);
    state.normal = [{ id: id(31), salon_id: id(1), channel: 'sms', event_key: 'confirmed', message: 'Your appointment', recipient: '(469) 555-1234' }];
    state.recoveryError = { code: 'fixture-unavailable' };
    // Enable dispatch only inside this test's synthetic provider and fetch boundary.
    process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH = '0';
    process.env.REYLUMI_DISABLE_BACKGROUND_DISPATCH = '0';
    await assert.rejects(sender.dispatchBookingMessages(), /Unable to claim requested booking links/);
    assert.equal(state.sends.length, 4, 'An unavailable recovery queue must not prevent an already claimed normal notification from sending');
    assert.equal(state.updates.length, 1); assert.equal(state.updates[0].state, 'accepted');
    const reserved=state.rpc.find(x=>x.name==='reserve_booking_deliveries');
    assert.equal(state.rpc.find(x=>x.name==='begin_booking_delivery').args.p_reservation,reserved.args.p_reservation);
    state.lostLease=true;
    await assert.rejects(sender.dispatchBookingMessages(),/Unable to start/);
    assert.equal(state.sends.length,4,'a stale worker cannot call the provider');

  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    globalThis.fetch = before;
  }
});

test('recovery queue preserves delivery gates, retry safety, stored-contact authority and owner permissions', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create table users(id uuid primary key,status text default 'active'); create table locations(id uuid primary key,name text);
    create table customers(id uuid primary key,location_id uuid,name text,phone text,email text,customer_user_id uuid);
    create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,start_at timestamptz,end_at timestamptz,status text,confirmation_status text,salon_timezone_snapshot text default 'America/Chicago',customer_cancellation_token_hash text);
    create table booking_settings(salon_id uuid primary key,confirmation_email_enabled boolean default true);
    create table booking_message_outbox(id uuid primary key default gen_random_uuid(),salon_id uuid,booking_id uuid references bookings(id),channel text,event_key text,recipient text,message text,state text default 'pending',attempts int default 0,created_at timestamptz default now(),updated_at timestamptz default now(),unique(booking_id,channel,event_key));
    create function booksms_allows(uuid,boolean) returns boolean language sql stable as $$select coalesce(current_setting('test.sms',true),'')='1'$$;
    create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$select current_public_user_id()='${id(2)}'::uuid$$;`);
  const normalization = readFileSync('supabase/migrations/202608100003_customer_identity_claims.sql', 'utf8').split('create or replace function public.customer_claim_token_hash(')[0];
  await db.exec(normalization);
  await db.exec(readFileSync('supabase/migrations/20261210000100_booking_message_manage_link.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261210000400_booking_link_recovery.sql', 'utf8'));
  // The recovery fixture does not install the ordinary producer. Use its real
  // timeout statement so the reservation migration can guard it as deployed.
  const ordinary=readFileSync('supabase/migrations/202609240003_booking_notifications.sql','utf8');
  const timeout=ordinary.slice(ordinary.indexOf("update booking_message_outbox set state='unknown'"),ordinary.indexOf("return query update booking_message_outbox"));
  await db.exec(`alter table booking_message_outbox add column detail text;
    create function claim_booking_messages(integer,boolean,boolean) returns setof booking_message_outbox language plpgsql as $$begin ${timeout}return;end $$;`);
  await db.exec(readFileSync('supabase/migrations/20261225030000_booking_dispatch_reservations.sql','utf8'));
  await db.exec(`insert into users(id) values('${id(2)}');insert into locations values('${id(1)}','Synthetic salon');insert into booking_settings(salon_id) values('${id(1)}');
    insert into customers values('${id(10)}','${id(1)}','Synthetic','(469) 555-1234','Saved@Example.invalid',null);
    insert into bookings values('${id(20)}','${id(1)}','${id(10)}',now()+interval '2 days',now()+interval '2 days 30 minutes','confirmed','confirmed','America/Chicago','${token}');`);
  const scalar = async sql => (await db.query(sql)).rows[0].v;
  const request = (n, channel = 'email', contact = 'saved@example.invalid') => scalar(`select request_booking_manage_links('${channel}','${contact}','${id(n)}') as v`);
  assert.deepEqual(await request(100, 'email', 'nobody@example.invalid'), { ok: true });
  assert.equal(await scalar('select count(*)::int as v from booking_link_recovery_targets'), 0);
  assert.deepEqual(await request(101), { ok: true }); await request(101); await request(102);
  assert.equal(await scalar('select count(*)::int as v from booking_link_recovery_targets'), 1);
  assert.equal(await scalar('select count(*)::int as v from claim_booking_link_recovery_messages(20,false,false)'), 0);
  const rows = (await db.query(`select * from reserve_booking_deliveries('${id(901)}',20,true,false,true)`)).rows;
  assert.equal(rows.length, 1); assert.equal(rows[0].recipient, 'Saved@Example.invalid'); assert.equal(rows[0].state, 'sending');
  const message = rows[0].id;
  await db.exec("update booking_message_outbox set updated_at=now()-interval '6 minutes'; select * from claim_booking_messages(20,true,true)");
  assert.equal(await scalar(`select count(*)::int as v from reserve_booking_deliveries('${id(902)}',20,false,false,true)`),0);
  assert.equal(await scalar(`select id as v from reserve_booking_deliveries('${id(903)}',20,true,false,true)`),message);
  assert.equal(await scalar(`select begin_booking_delivery('${message}','${id(901)}') as v`),false);
  assert.equal(await scalar(`select begin_booking_delivery('${message}','${id(903)}') as v`),true);
  assert.equal(await scalar(`select booking_message_manage_path('${message}') as v`), '/booking/manage/' + token);
  await db.exec(`update bookings set start_at=start_at+interval '1 hour' where id='${id(20)}'`);
  assert.equal(await scalar(`select booking_message_manage_path('${message}') as v`), null);
  await db.exec(`update booking_message_outbox set state='unknown' where id='${message}'`);
  assert.equal(await scalar('select count(*)::int as v from claim_booking_link_recovery_messages()'), 0);
  assert.equal(await scalar(`select state as v from booking_message_outbox where id='${message}'`), 'unknown');
  await request(110, 'sms', '+14695551234'); assert.equal(await scalar("select count(*)::int as v from booking_link_recovery_targets where channel='sms'"), 0);
  await db.exec("set test.sms='1';update booking_link_recovery_requests set created_at=now()-interval '6 minutes' where contact_key=encode(sha256(convert_to('sms:+14695551234','UTF8')),'hex')");
  await request(111, 'sms', '+14695551234'); assert.equal(await scalar("select count(*)::int as v from booking_link_recovery_targets where channel='sms'"), 1);
  await db.exec(`update customers set phone='+14695559999' where id='${id(10)}'`);
  assert.equal(await scalar('select count(*)::int as v from claim_booking_link_recovery_messages()'), 0);
  assert.equal(await scalar("select state as v from booking_link_recovery_targets where channel='sms'"), 'skipped');
  assert.equal(await scalar("select has_function_privilege('anon','request_booking_manage_links(text,text,uuid,uuid)','execute') as v"), false);
  assert.equal(await scalar("select has_function_privilege('authenticated','claim_booking_link_recovery_messages(integer,boolean,boolean)','execute') as v"), false);
  await assert.rejects(scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(120)}') as v`), /Not authorized/);
  await db.exec(`set test.actor='${id(2)}';update booking_link_recovery_requests set created_at=now()-interval '6 minutes' where id='${id(101)}';`);
  assert.deepEqual(await scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(120)}') as v`), { ok: true });
  assert.equal(await scalar(`select requested_by as v from booking_link_recovery_requests where id='${id(120)}'`), id(2));
  await db.exec(`update customers set email='changed@example.invalid';`);
  assert.equal((await scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(120)}') as v`)).code, 'appointment_changed');
  await db.exec(`update customers set email='Saved@Example.invalid';`);
  assert.equal((await scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(122)}') as v`)).code, 'cooldown');
  await db.exec(`update booking_settings set confirmation_email_enabled=false;`);
  assert.equal((await scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(123)}') as v`)).code, 'messaging_disabled');
  await db.exec(`update booking_settings set confirmation_email_enabled=true;`);
  await db.exec(`update users set status='inactive' where id='${id(2)}';`);
  await assert.rejects(scalar(`select request_salon_booking_manage_link('${id(20)}','email','${id(121)}') as v`), /Not authorized/);
  await db.exec(`update users set status='active';update booking_link_recovery_requests set created_at=now()-interval '6 minutes' where id='${id(120)}';`);
  for (let n=21;n<=26;n++) await db.exec(`insert into bookings select '${id(n)}',salon_id,customer_id,start_at+interval '${n} hours',end_at+interval '${n} hours',status,confirmation_status,salon_timezone_snapshot,null from bookings where id='${id(20)}'`);
  await request(130); assert.equal(await scalar(`select count(*)::int as v from booking_link_recovery_targets where request_id='${id(130)}'`), 5);
  await db.exec(`update booking_link_recovery_requests set created_at=now()-interval '6 minutes' where id='${id(130)}'`);
  await request(131); assert.equal(await scalar(`select count(*)::int as v from booking_link_recovery_requests where id='${id(131)}'`), 0, 'Daily cap applies even after the short cooldown');
  await db.exec(`insert into customers values('${id(11)}','${id(1)}','Consolidated','+14695559999','Saved@Example.invalid',null);update bookings set customer_id='${id(11)}';delete from customers where id='${id(10)}';`);
  assert.equal(await scalar(`select count(*)::int as v from customers where id='${id(10)}'`), 0, 'Ephemeral recovery snapshots must not block CRM consolidation');

});

test('recovery route remains online-only and scoped inventory generation preserves the existing strict classifier', async () => {
  const { generateAppLocalInventory } = await import('../scripts/generate-app-local-routes.mjs');
  const generated = await generateAppLocalInventory(process.cwd(), { routes: ['/booking/recover'] });
  assert.equal(generated.routes.length, 1); assert.equal(generated.routes[0].renderStrategy, 'online-only'); assert.equal(generated.routes[0].scope, 'none');
  const actual = JSON.parse(readFileSync('lib/app-local-route-inventory.generated.json', 'utf8'));
  assert.deepEqual(actual.routes.find(row => row.route === '/booking/recover'), generated.routes[0]);
  await assert.rejects(generateAppLocalInventory(process.cwd(), { routes: ['/booking/missing-fixture-page'] }), /Requested app page is missing/);
});
