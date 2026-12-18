import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

async function load(entry, stubs={}) {
  const out=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'fixture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],loader:'ts'}));
  }}]});
  return import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
}

test('account contact uses own identity, keeps saved contact and never turns another account into a suggestion',async()=>{
  const {bookingAccountContact:contact}=await load('lib/booking-account-contact.ts');
  const user={auth_user_id:'account-a',phone:null,email:'saved@example.test'};
  const auth={id:'account-a',phone:'+14695551234',phone_confirmed_at:'2026-12-01T00:00:00Z',user_metadata:{signup_phone:'+14695559999'}};
  assert.equal(contact(user,auth).phone,'+14695551234');
  assert.equal(contact({...user,phone:'(214) 555-1234'},auth).phone,'(214) 555-1234');
  assert.equal(contact(user,{...auth,id:'account-b'}).phone,null);
  assert.equal(contact(user,{...auth,phone_confirmed_at:undefined}).phone,null, 'signup metadata cannot revive a removed contact');
  assert.equal(contact(user,{...auth,phone_confirmed_at:undefined,user_metadata:{}}).phone,null);
  assert.equal(contact({...user,email:null},auth).email,null);
  assert.deepEqual(user,{auth_user_id:'account-a',phone:null,email:'saved@example.test'});
});

test('private return link is stable and rejects a caller-controlled origin or token',async()=>{
  const {bookingMessageBody:body}=await load('lib/booking-message-body.ts');
  const path='/booking/manage/'+'a'.repeat(64), text=body('Your appointment is confirmed.',path);
  assert.ok(text.includes('https://reylumi.com'+path));
  assert.equal(body(text,path),text);
  assert.throws(()=>body('test','https://other.test/booking/manage/'+'a'.repeat(64)));
  assert.throws(()=>body('test','/booking/manage/not-a-token'));
});

async function bookingMessageFixture() {
  const db=new PGlite();
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table customers(id uuid primary key,location_id uuid,customer_user_id uuid,email text,phone text);
      create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,customer_cancellation_token_hash text,status text,confirmation_status text,start_at timestamptz);
      create table booking_message_outbox(id uuid primary key,booking_id uuid,salon_id uuid,channel text,recipient text,state text,event_key text,created_at timestamptz default now());`);
    const normalize=readFileSync('supabase/migrations/202608100003_customer_identity_claims.sql','utf8');
    await db.exec(normalize.slice(0,normalize.indexOf('create or replace function public.customer_claim_token_hash(')));
    await db.exec(`insert into customers values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',null,'guest@example.test','+14695551234');
      insert into bookings values('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001',null,'confirmed','confirmed',now()+interval '2 days');
      insert into booking_message_outbox(id,booking_id,salon_id,channel,recipient,state,event_key)
      select '00000000-0000-4000-8000-000000000004',id,salon_id,'email','guest@example.test','sending',status||':'||confirmation_status||':'||extract(epoch from start_at)::text||':customer:'||customer_id::text from bookings;
      insert into booking_message_outbox(id,booking_id,salon_id,channel,recipient,state,event_key)
      select '00000000-0000-4000-8000-000000000005',id,salon_id,'sms','(469) 555-1234','sending',status||':'||confirmation_status||':'||extract(epoch from start_at)::text||':customer:'||customer_id::text from bookings;`);
    await db.exec(readFileSync('supabase/migrations/20261210000100_booking_message_manage_link.sql','utf8'));
    const link=async n=>(await db.query(`select booking_message_manage_path('00000000-0000-4000-8000-${String(n).padStart(12,'0')}') path`)).rows[0].path;
    const currentEvents=()=>db.exec(`update booking_message_outbox m set event_key=b.status||':'||b.confirmation_status||':'||extract(epoch from b.start_at)::text||':customer:'||b.customer_id::text from bookings b where b.id=m.booking_id;`);
    const move=async({email='other@example.test',phone='+14695559999',owner=null}={})=>{
      await db.query("insert into customers values('00000000-0000-4000-8000-000000000006','00000000-0000-4000-8000-000000000002',$1,$2,$3)",[owner,email,phone]);
      await db.exec("update bookings set customer_id='00000000-0000-4000-8000-000000000006'");
    };
    const token=async()=>(await db.query('select customer_cancellation_token_hash token from bookings')).rows[0].token;
    return {db,link,currentEvents,move,token};
}

test('outbox links remain stable for both channels, initialize staff-created links, and exclude a former recipient',async()=>{
  const {db,link}=await bookingMessageFixture();
  try {
    const first=await link(4);assert.match(first,/^\/booking\/manage\/[a-f0-9]{64}$/);
    assert.equal(await link(5),first);assert.equal(await link(4),first);
    await db.exec(`update customers set email='changed@example.test'`);assert.equal(await link(4),null);
    await db.exec(`set role anon`);await assert.rejects(link(4),/permission denied/);await db.exec('reset role');
    await db.exec(`update booking_message_outbox set state='pending'`);assert.equal(await link(5),null);
  } finally {await db.close();}
});

test('customer reassignment rotates an existing manage capability while legitimate CRM consolidation preserves it',async t=>{
  const sameOwner='00000000-0000-4000-8000-000000000010',otherOwner='00000000-0000-4000-8000-000000000011';
  const scenario=async(name,run)=>t.test(name,async()=>{const f=await bookingMessageFixture();try{await run(f);}finally{await f.db.close();}});
  await scenario('different recipient loses the old bearer capability and receives a fresh link',async f=>{
    const oldPath=await f.link(4);await f.move();const fresh=await f.token();assert.notEqual('/booking/manage/'+fresh,oldPath);
    assert.equal((await f.db.query('select count(*)::integer n from bookings where customer_cancellation_token_hash=$1',[oldPath.split('/').at(-1)])).rows[0].n,0);
    assert.equal(await f.link(4),null,'Old claimed customer event never receives the new token');
    await f.currentEvents();assert.equal(await f.link(4),null,'Old recipient never receives the new token even with a current event');
    await f.db.exec("update booking_message_outbox set recipient='other@example.test' where channel='email'");assert.equal(await f.link(4),'/booking/manage/'+fresh);
  });
  await scenario('same established account keeps its token even when contact spelling changes',async f=>{
    await f.db.query('update customers set customer_user_id=$1',[sameOwner]);const old=await f.link(4);
    await f.move({owner:sameOwner});assert.equal('/booking/manage/'+await f.token(),old);
  });
  for(const [priorOwner,nextOwner]of [[null,null],[null,sameOwner],[sameOwner,null]])await scenario(`same normalized contact preserves an ownership-compatible merge (${priorOwner?'owned':'guest'} to ${nextOwner?'owned':'guest'})`,async f=>{
    await f.db.query('update customers set customer_user_id=$1',[priorOwner]);const old=await f.link(4);
    await f.move({owner:nextOwner,email:' GUEST@EXAMPLE.TEST ',phone:'(469) 555-1234'});assert.equal('/booking/manage/'+await f.token(),old);
  });
  await scenario('different established accounts rotate even with the same phone and email',async f=>{
    await f.db.query('update customers set customer_user_id=$1',[sameOwner]);const old=await f.link(4);
    await f.move({owner:otherOwner,email:'guest@example.test',phone:'+14695551234'});assert.notEqual('/booking/manage/'+await f.token(),old);
  });
  for(const contact of [{email:'different@example.test',phone:'+14695551234'},{email:'guest@example.test',phone:'+14695559999'},{email:'',phone:'+14695551234'}])await scenario(`a partial contact match cannot preserve a guest capability (${contact.email||'empty email'})`,async f=>{
    const old=await f.link(4);await f.move(contact);assert.notEqual('/booking/manage/'+await f.token(),old);
  });
});

test('claimed messages must still match the current booking event before exposing its manage link',async t=>{
  const scenario=async(name,run)=>t.test(name,async()=>{const f=await bookingMessageFixture();try{await run(f);}finally{await f.db.close();}});
  await scenario('rescheduling keeps the token but suppresses the already claimed old time',async f=>{
    const old=await f.link(4);await f.db.exec("update bookings set start_at=start_at+interval '1 day'");
    assert.equal(await f.link(4),null);assert.equal('/booking/manage/'+await f.token(),old);await f.currentEvents();assert.equal(await f.link(4),old);
  });
  await scenario('confirmation/status changes suppress old notices; current cancellation remains deliverable',async f=>{
    const old=await f.link(4);await f.db.exec("update bookings set confirmation_status='requested'");assert.equal(await f.link(4),null);
    await f.currentEvents();assert.equal(await f.link(4),old);await f.db.exec("update bookings set status='cancelled',start_at=now()-interval '1 day'");assert.equal(await f.link(4),null);
    await f.currentEvents();assert.equal(await f.link(4),old);
  });
  await scenario('reminders accept current legacy/customer keys only while the booking remains confirmed and upcoming',async f=>{
    await f.db.exec("update booking_message_outbox m set event_key='reminder:'||extract(epoch from b.start_at)::text from bookings b where b.id=m.booking_id");const old=await f.link(4);assert.match(old,/manage/);
    await f.db.exec("update booking_message_outbox m set event_key=m.event_key||':customer:'||b.customer_id::text from bookings b where b.id=m.booking_id");assert.equal(await f.link(4),old);
    await f.db.exec("update bookings set confirmation_status='requested'");assert.equal(await f.link(4),null);
    await f.db.exec("update bookings set confirmation_status='confirmed',status='cancelled'");assert.equal(await f.link(4),null);
    await f.db.exec("update bookings set status='confirmed',start_at=now()-interval '1 second'");assert.equal(await f.link(4),null);
  });
  await scenario('legacy update keys remain compatible but an expired outbox message does not send',async f=>{
    await f.db.exec("update booking_message_outbox m set event_key=b.status||':'||b.confirmation_status||':'||extract(epoch from b.start_at)::text from bookings b where b.id=m.booking_id");assert.match(await f.link(4),/manage/);
    await f.db.exec("update booking_message_outbox set created_at=now()-interval '25 hours'");assert.equal(await f.link(4),null);
  });
});

test('email/SMS carry the same private link and SMS counts the complete text before sending',async()=>{
  globalThis.messageFixture={path:'/booking/manage/'+'b'.repeat(64),sent:[],reserved:null};
  const originalFetch=globalThis.fetch;
  const env={};for(const k of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY']){env[k]=process.env[k];process.env[k]=k==='NEXT_PUBLIC_SUPABASE_URL'?'https://fixture.invalid':'fixture-key';}
  try {
    const {sendBookingMessage}=await load('lib/booking-notifications.ts',{
      'server-only':'',
      '@supabase/supabase-js':`export const createClient=()=>({rpc:async(name,args)=>{if(name==='booking_message_manage_path')return {data:globalThis.messageFixture.path,error:null};if(name==='booksms_reserve_send'){globalThis.messageFixture.reserved=args;return {data:true,error:null};}return {data:true,error:null};}});`,
      '@/lib/booksms':`export const bookSmsConfig=async()=>({enabled:true,accountSid:'fixture',authToken:'fixture',from:'+14695559999'});`,
      '@/lib/support-email':`export const getNotificationEmailConfig=async()=>({provider:'smtp',from:'appointments@example.test',smtp:{}});export const sendSupportEmail=async()=>{throw Error('unexpected')};`,
      '@/lib/smtp-mail':`export const sendSmtp=async(config,msg)=>{globalThis.messageFixture.sent.push(msg);return {status:'sent',providerId:'fixture'};};`,
    });
    globalThis.fetch=async(url,options)=>{globalThis.messageFixture.sent.push({url,options});return Response.json({sid:'fixture'});};
    const message={id:'fixture',channel:'email',recipient:'guest@example.test',salon_id:'salon',event_key:'confirmed',message:'Your appointment is confirmed.'};
    assert.equal((await sendBookingMessage(message)).state,'accepted');
    assert.match(globalThis.messageFixture.sent[0].text,/Manage appointment: https:\/\/reylumi.com\/booking\/manage\/b{64}/);
    assert.equal((await sendBookingMessage({...message,channel:'sms',recipient:'+14695551234'})).state,'accepted');
    const sms=globalThis.messageFixture.sent[1].options.body.get('Body');
    assert.equal(sms,globalThis.messageFixture.sent[0].text);
    const {smsSegments}=await load('lib/sms-segments.ts');assert.equal(globalThis.messageFixture.reserved.p_segments,smsSegments(sms));
    globalThis.messageFixture.path=null;const count=globalThis.messageFixture.sent.length;
    assert.equal((await sendBookingMessage(message)).state,'failed');assert.equal(globalThis.messageFixture.sent.length,count);
  } finally {globalThis.fetch=originalFetch;for(const [k,v]of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}delete globalThis.messageFixture;}
});

test('hosted booking schedule requires cron authorization and does not invoke payroll',async()=>{
  globalThis.workerFixture={messages:0,payroll:0};
  const old=process.env.CRON_SECRET;process.env.CRON_SECRET='fixture-cron';
  const backgroundNames=['KINGPOS_DISABLE_BACKGROUND_DISPATCH','REYLUMI_DISABLE_BACKGROUND_DISPATCH'];
  const oldBackground=Object.fromEntries(backgroundNames.map(name=>[name,process.env[name]]));
  try {
    const {GET}=await load('app/api/internal/booking-messages/route.ts',{
      '@/lib/payroll-close-worker':'export const closeDuePayrollPeriods=async()=>{globalThis.workerFixture.payroll++;return {}};',
      '@/lib/notification-reminders':'export const enqueueNotificationReminders=async()=>({});',
      '@/lib/booking-notifications':'export const dispatchBookingMessages=async()=>{globalThis.workerFixture.messages++;return {processed:1}};',
    });
    assert.equal((await GET(new Request('https://fixture.test'))).status,401);
    assert.equal(globalThis.workerFixture.messages,0);
    process.env.KINGPOS_DISABLE_BACKGROUND_DISPATCH='1';
    const disabled=await GET(new Request('https://fixture.test',{headers:{authorization:'Bearer fixture-cron'}}));
    assert.equal((await disabled.json()).disabled,true);assert.equal(globalThis.workerFixture.messages,0);
    // Only this fully isolated module has synthetic notification/payroll
    // functions. The surrounding QA process keeps its real dispatch disabled.
    for(const name of backgroundNames)process.env[name]='0';
    const r=await GET(new Request('https://fixture.test',{headers:{authorization:'Bearer fixture-cron'}}));
    assert.equal(r.status,200);assert.equal(globalThis.workerFixture.messages,1);assert.equal(globalThis.workerFixture.payroll,0);
  } finally {if(old===undefined)delete process.env.CRON_SECRET;else process.env.CRON_SECRET=old;for(const name of backgroundNames){if(oldBackground[name]===undefined)delete process.env[name];else process.env[name]=oldBackground[name];}delete globalThis.workerFixture;}
});
