import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createVisitReportFixture,id,phone} from './helpers/visit-report-resolution-fixture.mjs';

async function fixture(t){
  const db=await createVisitReportFixture(t);
  await db.exec(`
    alter table locations add column name text default 'Fixture salon';
    alter table customer_visits add column status text default 'waiting';
    create table personal_qr_checkins(user_id uuid,request_id uuid,payload jsonb,visit_id uuid,created_at timestamptz default now(),primary key(user_id,request_id));
    create table service_relay_entries(id uuid,display_token text);
    insert into service_relay_entries values('${id(700)}','terminal-a'),('${id(701)}','terminal-b');
    insert into customer_visits values('${id(401)}','${id(11)}','${id(101)}',now(),'waiting');
    create table captured_support(actor uuid,request_id uuid,context jsonb);
    create function personal_qr_issue() returns jsonb language sql as $$select jsonb_build_object('code','fixture-only')$$;
    create function personal_qr_checkin(p_entry uuid,p_services uuid[],p_request uuid) returns uuid language plpgsql as $$
    declare actor uuid:=current_public_user_id(); visit uuid; salon uuid;
    begin
      if actor is null then raise exception 'Sign in required'; end if;
      if current_setting('test.app_fail',true)='1' then raise exception 'Fixture check-in failed'; end if;
      select visit_id into visit from personal_qr_checkins where user_id=actor and request_id=p_request;
      if visit is not null then return visit; end if;
      select d.salon_id into salon from service_relay_entries e join pos_live_drafts d on d.token=e.display_token where e.id=p_entry;
      select v.id into visit from customer_visits v join customers c on c.id=v.customer_id where v.salon_id=salon and c.customer_user_id=actor limit 1;
      if visit is null then raise exception 'Visit unavailable'; end if;
      insert into personal_qr_checkins(user_id,request_id,payload,visit_id) values(actor,p_request,jsonb_build_array(p_entry,p_services),visit);
      return visit;
    end $$;
    create function submit_user_support_case(p_request_id uuid,p_category text,p_summary text,p_message text,p_context jsonb default '{}') returns uuid language plpgsql as $$
    begin
      if current_public_user_id() is null then raise exception 'Sign in required'; end if;
      insert into captured_support values(current_public_user_id(),p_request_id,p_context);
      return p_request_id;
    end $$;
  `);
  await db.exec(readFileSync('supabase/migrations/20261210000500_visit_report_resolution.sql','utf8'));
  return db;
}
const call=async(db,name,args=[])=>{return(await db.query(`select ${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args)).rows[0].result};
const report=(db,request=id(500))=>call(db,'report_my_visit_identity',['purchase',id(200),request]);
const current=async db=>(await call(db,'get_my_visit_identity_report',['purchase',id(200)])).report;
const entry=(db,name=null)=>call(db,'resolve_customer_display_submission_identity',['terminal-a',phone,name,'terminal',null,false]);
const actor=(db,n)=>db.query("select set_config('test.actor',$1,false)",[n?id(n):'']);
const close=(db,reportId,outcome='reviewed',note='We reviewed this visit with the customer.',request=id(600))=>call(db,'resolve_salon_visit_identity_report',[id(10),reportId,outcome,note,request]);

test('blank account names are reviewable without arming an impossible terminal challenge',async t=>{
  const db=await fixture(t);await db.exec(`update users set display_name='' where id='${id(1)}'`);
  const saved=await report(db);assert.equal(saved.report.status,'needs_review');
  assert.equal((await entry(db)).ok,true);
  assert.equal((await db.query("select count(*)::integer as n from customer_identity_name_challenges where status='pending_name_check'")).rows[0].n,0);
});

test('one-character reported account name accepts its exact match; wrong names retain the gate',async t=>{
  const db=await fixture(t);await db.exec(`update users set display_name='A' where id='${id(1)}'`);await report(db);
  assert.equal((await entry(db,'B')).code,'identity_name_mismatch');assert.equal((await entry(db,'A')).ok,true);
  assert.equal((await current(db)).status,'name_verified');assert.equal((await current(db)).resolutionMethod,'terminal_name');
});

test('lost current phone proof or account name retires only that stale salon challenge',async t=>{
  for(const change of ["delete from customer_verified_phones",`update users set phone='+14695558888' where id='${id(1)}'`,`update users set display_name='' where id='${id(1)}'`]){
    const db=await fixture(t);await report(db);await db.exec(change);
    const view=await current(db);assert.equal(view.status,'needs_review');assert.equal((await entry(db)).ok,true);
    assert.equal((await db.query('select status from customer_identity_name_challenges')).rows[0].status,'retired');
    assert.equal((await db.query("select count(*)::integer as n from customer_visit_identity_report_events where event_type='proof_retired'")).rows[0].n,1);
  }
});

test('actual signed-in verified check-in resolves same-salon concern, QR issue and old replay do not',async t=>{
  const db=await fixture(t);await call(db,'personal_qr_checkin',[id(700),[id(900)],id(710)]);
  const saved=await report(db);await call(db,'personal_qr_issue');assert.equal((await current(db)).status,'pending_name_check');
  await call(db,'personal_qr_checkin',[id(700),[id(900)],id(710)]);assert.equal((await current(db)).status,'pending_name_check');
  await call(db,'personal_qr_checkin',[id(701),[id(900)],id(711)]);assert.equal((await current(db)).status,'pending_name_check');
  await db.exec("select set_config('test.app_fail','1',false)");await assert.rejects(call(db,'personal_qr_checkin',[id(700),[id(900)],id(712)]),/failed/);
  assert.equal((await current(db)).status,'pending_name_check');await db.exec("select set_config('test.app_fail','0',false)");
  await call(db,'personal_qr_checkin',[id(700),[id(900)],id(713)]);const outcome=await current(db);assert.equal(outcome.status,'app_verified');assert.ok(outcome.resolvedAt);
  assert.equal((await entry(db)).ok,true);assert.equal(outcome.id,saved.report.id);
});

test('missing-name needs-review can be confirmed by actual app check-in but not an unverified account',async t=>{
  const db=await fixture(t);await db.exec(`update users set display_name='' where id='${id(1)}'`);await report(db);
  await db.exec('delete from customer_verified_phones');await call(db,'personal_qr_checkin',[id(700),[id(900)],id(710)]);assert.equal((await current(db)).status,'needs_review');
  await db.exec(`insert into customer_verified_phones values('${id(1)}','${phone}')`);await call(db,'personal_qr_checkin',[id(700),[id(900)],id(711)]);assert.equal((await current(db)).status,'app_verified');
});

test('owner outcomes are salon scoped, audited, replay safe and never change source ownership or money records',async t=>{
  const db=await fixture(t);const saved=await report(db);await assert.rejects(close(db,saved.report.id),/management access/);
  await actor(db,4);await assert.rejects(close(db,saved.report.id),/management access/);
  await actor(db,3);await db.exec(`update users set status='inactive' where id='${id(3)}'`);await assert.rejects(close(db,saved.report.id),/management access/);
  await db.exec(`update users set status='active' where id='${id(3)}'`);await assert.rejects(close(db,saved.report.id,'reviewed',''),/short review note/);
  const before=(await db.query('select * from customers order by id')).rows;
  const resolved=await close(db,saved.report.id,'wrong_number','The number was entered on the wrong visit.');assert.equal(resolved.report.status,'wrong_number');
  const replay=await close(db,saved.report.id,'wrong_number','The number was entered on the wrong visit.');assert.equal(replay.idempotent,true);
  await assert.rejects(close(db,saved.report.id,'reviewed','Changed outcome'),/already been used/);
  assert.deepEqual((await db.query('select * from customers order by id')).rows,before);assert.equal((await db.query('select count(*)::integer as n from pos_tickets')).rows[0].n,2);
  assert.equal((await db.query("select count(*)::integer as n from customer_visit_identity_report_events where event_type='owner_wrong_number'")).rows[0].n,1);
  await actor(db,1);assert.equal((await current(db)).resolutionNote,'The number was entered on the wrong visit.');assert.equal((await entry(db)).code,'profile_required');
  assert.equal((await entry(db,'Mary')).ok,true);assert.equal((await current(db)).status,'wrong_number');
  assert.equal((await db.query("select count(*)::integer as n from customer_visit_identity_report_events where event_type='name_verified'")).rows[0].n,1);
  const again=await report(db,id(501));assert.equal(again.report.status,'pending_name_check');assert.equal(again.report.resolutionNote,null);assert.equal((await entry(db)).code,'profile_required');
});

test('closing one reported event does not clear another unresolved event for the phone',async t=>{
  const db=await fixture(t);const first=await report(db);await call(db,'report_my_visit_identity',['visit',id(400),id(501)]);await actor(db,3);
  await close(db,first.report.id);await actor(db,1);assert.equal((await entry(db)).code,'profile_required');
});

test('inactive retained salon members cannot read or refresh report state through the owner RPC',async t=>{
  const db=await fixture(t);await report(db);await db.exec('delete from customer_verified_phones');await actor(db,3);
  for(const status of ['inactive','pending_deletion']){
    await db.query('update users set status=$1 where id=$2',[status,id(3)]);
    await assert.rejects(call(db,'get_salon_visit_identity_reports',[id(10),id(100)]),/management access/);
    assert.equal((await db.query('select status from customer_identity_name_challenges')).rows[0].status,'pending_name_check');
  }
  await db.query('update users set status=$1 where id=$2',['active',id(3)]);
  assert.equal((await call(db,'get_salon_visit_identity_reports',[id(10),id(100)])).length,1);
  assert.equal((await db.query('select status from customer_identity_name_challenges')).rows[0].status,'retired');
});

test('support context is authenticated and server-derived, with no raw phone or forged labels',async t=>{
  const db=await fixture(t);const saved=await report(db);const context=await call(db,'get_visit_identity_report_support_context',[saved.report.id]);
  assert.equal(context.visit_identity_report_id,saved.report.id);assert.ok(!JSON.stringify(context).includes(phone));
  await actor(db,2);await assert.rejects(call(db,'get_visit_identity_report_support_context',[saved.report.id]),/unavailable/);
  await assert.rejects(call(db,'submit_user_support_case',[id(800),'account','Help me','A report',{visit_identity_report_id:saved.report.id}]),/unavailable/);
  await actor(db,1);await call(db,'submit_user_support_case',[id(801),'account','Help me','A report',{visit_identity_report_id:saved.report.id,visit_identity_status:'forged',salon_id:id(11),phone:'fake'}]);
  const attached=(await db.query('select context from captured_support')).rows[0].context;assert.equal(attached.visit_identity_status,'pending_name_check');assert.equal(attached.salon_id,id(10));
  await call(db,'submit_user_support_case',[id(802),'other','Ordinary help','Normal',{path:'/settings',visit_identity_status:'forged'}]);
  const ordinary=(await db.query('select context from captured_support where request_id=$1',[id(802)])).rows[0].context;assert.equal(ordinary.path,'/settings');assert.equal(ordinary.visit_identity_status,undefined);
  await actor(db,3);assert.equal((await call(db,'get_visit_identity_report_support_context',[saved.report.id])).visit_identity_report_id,saved.report.id);
});
