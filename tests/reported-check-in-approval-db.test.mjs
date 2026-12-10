import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createVisitReportFixture,id,phone} from './helpers/visit-report-resolution-fixture.mjs';

const call=async(db,name,args=[])=> (await db.query(`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args)).rows[0].result;
const actor=(db,n)=>db.query("select set_config('test.actor',$1,false)",[n?id(n):'']);
const report=(db,n=500)=>call(db,'report_my_visit_identity',['purchase',id(200),id(n)]);
const begin=(db,n=600,token='terminal-a',p=phone)=>call(db,'begin_reported_check_in_approval',[token,p,id(n)]);
const read=(db,a,token='terminal-a')=>call(db,'read_reported_check_in_approval',[token,a]);
const respond=(db,a,accept=true,n=700)=>call(db,'respond_reported_check_in_approval',[a,accept,id(n)]);
const complete=(db,a,token='terminal-a',p=phone)=>call(db,'complete_reported_check_in_approval',[token,a,p]);
const name=(db,a,value='Mary Ann')=>call(db,'complete_reported_check_in_name',['terminal-a',a,phone,value]);
const entry=(db,value=null,p=phone)=>call(db,'resolve_customer_display_check_in_identity',['terminal-a',p,value,id(900),null,false]);
const effects=async db=> (await db.query('select kind from terminal_effects order by kind')).rows.map(x=>x.kind);

async function fixture(t){
  const db=await createVisitReportFixture(t);
  await db.exec(`
    create role service_role;
    alter table locations add column name text default 'Fixture salon';
    alter table customer_visits add column status text default 'waiting';
    alter table pos_live_drafts add column id uuid default gen_random_uuid(),add column customer_version integer default 0,
      add column receipt_version integer default 0,add column staff_lines jsonb default '[]',add column subtotal numeric default 0,
      add column total numeric default 0,add column tip numeric default 0;
    create table personal_qr_checkins(user_id uuid,request_id uuid,payload jsonb,visit_id uuid,created_at timestamptz default now(),primary key(user_id,request_id));
    create table service_relay_entries(id uuid,display_token text);
    create function personal_qr_checkin(p_entry uuid,p_services uuid[],p_request uuid) returns uuid language sql as $$select '${id(400)}'::uuid$$;
    create function submit_user_support_case(p_request_id uuid,p_category text,p_summary text,p_message text,p_context jsonb default '{}') returns uuid language sql as $$select p_request_id$$;
  `);
  await db.exec(readFileSync('supabase/migrations/20261210000500_visit_report_resolution.sql','utf8'));
  // The real check-in core calls its private canonical body, not the submission
  // public report wrapper. Keep that distinction in this narrow synthetic core.
  await db.exec(`create or replace function resolve_customer_display_check_in_identity_before_report(p_token text,p_phone text,p_customer_name text default null,p_request_id text default null,p_identity_choice uuid default null,p_new_customer boolean default false)
    returns jsonb language sql as $$select resolve_customer_display_submission_identity_before_report(p_token,p_phone,p_customer_name,p_request_id,p_identity_choice,p_new_customer)$$;`);
  await db.exec(readFileSync('supabase/migrations/20261210000600_reported_check_in_approval.sql','utf8'));
  return db;
}

test('blank-name verified account stays gated and app request is private, idempotent and has no visit effects',async t=>{
  const db=await fixture(t);await db.exec(`update users set display_name='' where id='${id(1)}'`);await report(db);
  const missing=await entry(db);assert.equal(missing.appConfirmationOnly,true);assert.equal(missing.nameCheckRequired,true);
  const saved=await begin(db);assert.equal(saved.attempt.status,'pending');assert.deepEqual(await effects(db),[]);
  assert.equal((await begin(db)).attempt.id,saved.attempt.id);assert.equal((await begin(db,601)).attempt.id,saved.attempt.id);
  assert.equal((await db.query("select count(*)::int n from app_notifications where notification_type='check_in_identity_confirmation'")).rows[0].n,1);
  const view=await call(db,'get_my_reported_check_in_approval',[saved.attempt.id]);assert.equal(view.attempt.salonName,'Fixture salon');assert.ok(!JSON.stringify(view).includes(phone));
  await actor(db,2);await assert.rejects(call(db,'get_my_reported_check_in_approval',[saved.attempt.id]),/unavailable/);await assert.rejects(respond(db,saved.attempt.id),/unavailable/);
  assert.equal((await read(db,saved.attempt.id,'terminal-b')).ok,false);
});

test('app accepts only owning current verified account and completion returns canonical payload exactly once',async t=>{
  const db=await fixture(t);await report(db);const saved=await begin(db);const a=saved.attempt.id;
  assert.equal((await complete(db,a)).code,'approval_pending');await respond(db,a);assert.deepEqual(await effects(db),[]);
  assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'pending_name_check');
  await actor(db,0);const result=await complete(db,a);assert.equal(result.ok,true);assert.equal(result.visit.id,id(400));
  assert.deepEqual(await complete(db,a),result);assert.deepEqual(await effects(db),['identity','points','visit']);
  await actor(db,1);assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'app_verified');
  assert.equal((await read(db,a)).attempt.status,'completed');
});

test('declined, expired and cancelled attempts cannot be used by later name or app completion',async t=>{
  for(const outcome of ['declined','expired','cancelled']){
    const db=await fixture(t);await report(db);const a=(await begin(db)).attempt.id;
    if(outcome==='declined')await respond(db,a,false);
    if(outcome==='expired')await db.query("update reported_check_in_approvals set expires_at=now()-interval '1 second' where id=$1",[a]);
    if(outcome==='cancelled')await call(db,'cancel_reported_check_in_approval',['terminal-a',a]);
    assert.equal((await complete(db,a)).code,'approval_'+outcome);assert.equal((await name(db,a)).code,'approval_'+outcome);
    assert.deepEqual(await effects(db),[]);assert.equal((await read(db,a)).attempt.status,outcome);
  }
});

test('exact full stored normalized name competes with app proof; wrong name denies only its attempt',async t=>{
  const db=await fixture(t);await report(db);let a=(await begin(db)).attempt.id;
  assert.equal((await name(db,a,'Mary')).code,'identity_name_mismatch');assert.equal((await name(db,a,'Mary Ann')).code,'approval_declined');
  assert.deepEqual(await effects(db),[]);a=(await begin(db,601)).attempt.id;await respond(db,a);
  assert.equal((await name(db,a,' MARY ANN ')).ok,true);assert.equal((await read(db,a)).attempt.status,'completed');
  assert.deepEqual(await effects(db),['identity','points','visit']);
  assert.equal((await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report.status,'name_verified');
});

test('ordinary exact-name gate keeps one-character names, rejects first-name shorthand and never exposes expected name',async t=>{
  const db=await fixture(t);await report(db);assert.equal((await entry(db,'Mary')).code,'identity_name_mismatch');assert.deepEqual(await effects(db),[]);
  await db.exec(`update users set display_name='A' where id='${id(1)}'`);assert.equal((await entry(db,'A')).ok,true);
  assert.deepEqual(await effects(db),['identity','points','visit']);
});

test('different phone/name identity action cancels own wait, other terminals stay isolated and old completion replay is fenced',async t=>{
  const db=await fixture(t);await report(db);let a=(await begin(db)).attempt.id;
  await entry(db,'Wrong name');assert.equal((await read(db,a)).attempt.status,'cancelled');
  a=(await begin(db,601)).attempt.id;await respond(db,a);const completed=await complete(db,a);assert.equal(completed.ok,true);
  await entry(db,null,'+14695559999');assert.equal((await complete(db,a)).code,'approval_unavailable');
  assert.equal((await read(db,a,'terminal-b')).ok,false);
});

test('stale phone proof, changed generation and active checkout never authorize the old app attempt',async t=>{
  for(const change of ["delete from customer_verified_phones",`update users set phone='+14695558888' where id='${id(1)}'`,`update users set status='inactive' where id='${id(1)}'`,"update pos_live_drafts set receipt_version=receipt_version+1 where token='terminal-a'","update pos_live_drafts set subtotal=20,total=20 where token='terminal-a'","update customer_identity_name_challenges set generation=generation+1"]){
    const db=await fixture(t);await report(db);const a=(await begin(db)).attempt.id;await respond(db,a);await db.exec(change);
    assert.equal((await complete(db,a)).code,'approval_cancelled');assert.deepEqual(await effects(db),[]);
  }
  const db=await fixture(t);await report(db);await db.exec("update pos_live_drafts set subtotal=20 where token='terminal-a'");assert.equal((await begin(db)).ok,false);
});

test('failed or wrong-owner canonical result rolls back visit/points and retains the report gate',async t=>{
  for(const change of ["select set_config('test.reject','1',false)",`update customers set customer_user_id='${id(2)}' where id='${id(100)}'`]){
    const db=await fixture(t);await report(db);const a=(await begin(db)).attempt.id;await respond(db,a);await db.exec(change);
    assert.equal((await complete(db,a)).ok,false);assert.deepEqual(await effects(db),[]);
    assert.equal((await db.query('select status from customer_identity_name_challenges')).rows[0].status,'pending_name_check');
  }
});

test('response request identities cannot change record/decision; new requests are bounded after active reuse',async t=>{
  const db=await fixture(t);await report(db);const first=(await begin(db)).attempt.id;await respond(db,first,false);await respond(db,first,false);
  await assert.rejects(respond(db,first,true),/already/);const second=(await begin(db,601)).attempt.id;
  await assert.rejects(respond(db,second,true),/already/);await respond(db,second,false,701);
  const third=(await begin(db,602)).attempt.id;assert.equal((await begin(db,603)).attempt.id,third);
  await respond(db,third,false,702);assert.equal((await begin(db,604)).code,'approval_rate_limited');
  assert.equal((await db.query("select count(*)::int n from app_notifications where notification_type='check_in_identity_confirmation'")).rows[0].n,3);
  assert.equal((await entry(db,'Mary Ann')).ok,true);
});

test('private consuming proof cannot be minted from GUCs or called by anonymous/authenticated roles',async t=>{
  const db=await fixture(t);await report(db);await db.exec("select set_config('app.visit_identity_approval','true',false)");assert.equal((await entry(db)).ok,false);
  for(const signature of ['complete_reported_check_in_attempt(text,uuid,text,text,boolean)','reported_check_in_approval_matches(reported_check_in_approvals)','refresh_reported_check_in_approval(uuid)','check_reported_pos_phone_name(uuid,text,text)']){
    for(const role of ['anon','authenticated'])assert.equal((await db.query('select has_function_privilege($1,$2,$3) allowed',[role,signature,'execute'])).rows[0].allowed,false);
  }
});
