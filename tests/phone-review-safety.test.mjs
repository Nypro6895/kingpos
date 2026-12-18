import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const phone='+14695550101';
const read=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8').replaceAll('\r','');
const functionSql=(source,name)=>{const start=source.indexOf('function '+name+'(');assert.ok(start>=0,name);return 'create or replace '+source.slice(start,source.indexOf('$$;',start)+3)};
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`
  create role anon;create role authenticated;create role service_role;create schema auth;create schema reylumi_security;
  create table auth.users(id uuid primary key,phone text,phone_confirmed_at timestamptz,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
  create table auth.sessions(id uuid primary key,user_id uuid,live boolean default true);
  create table auth.mfa_factors(user_id uuid,phone text,status text,factor_type text);
  create table users(id uuid primary key,auth_user_id uuid,status text default 'active');
  create table customer_verified_phones(user_id uuid,normalized_phone text);
  create table reylumi_security.phone_requests(id uuid primary key,target text,owner_id uuid,requester uuid,state text,created_at timestamptz default now(),updated_at timestamptz default now(),expires_at timestamptz default now()+interval '7 days');
  create table reylumi_security.phone_retirements(id uuid primary key default gen_random_uuid(),actor uuid,target text not null,source text,original_at timestamptz,retired_at timestamptz default now());
  create table platform_reports(id uuid primary key,subject_user_id uuid,source text,category text,status text,support_context jsonb);
  create table account_recovery_requests(id uuid primary key,admin_case_id uuid,user_id uuid,status text);
  create table recovery_contact_challenges(case_id uuid,user_id uuid,email text,revoked_at timestamptz,verified_at timestamptz);
  create table platform_admin_audit_logs(actor_user_id uuid,action text,target_type text,target_id uuid,reason text,metadata jsonb);
  create table admin_permissions(user_id uuid,code text);
  create table effects(kind text,actor uuid);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.auth',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;
  create function current_public_user_id() returns uuid language sql stable as $$select id from public.users where auth_user_id=auth.uid()$$;
  create function platform_admin_has_permission(text) returns boolean language sql stable as $$select exists(select 1 from public.admin_permissions where user_id=public.current_public_user_id() and code=$1)$$;
  create function platform_admin_require_permission(text) returns void language plpgsql as $$begin if not public.platform_admin_has_permission($1) then raise exception 'Platform admin permission denied';end if;end$$;
  create function platform_admin_normalize_reason(text) returns text language plpgsql as $$begin if length(btrim($1))<3 then raise exception 'Reason required';end if;return $1;end$$;
  create function reylumi_security.live_phone_session(uuid,uuid) returns boolean language sql stable as $$select exists(select 1 from auth.sessions where user_id=$1 and id=$2 and live)$$;
  create function reylumi_security.phone_notice(uuid,text) returns void language sql as $$insert into public.effects values('notice',$1)$$;
  create function quarantine_account_phone_contacts(text,uuid) returns void language sql as $$insert into public.effects values('quarantine',$2)$$;
  create function admin_user_workspace(uuid) returns jsonb language plpgsql as $$begin perform public.platform_admin_require_permission('admin.users.read');return jsonb_build_object('userId',$1);end$$;
 `);
 await db.exec(functionSql(read('202608100003_customer_identity_claims'),'public.normalize_customer_claim_phone'));
 await db.exec(functionSql(read('20261111233000_recovery_completion'),'public.recovery_contact_verified'));
 const root=read('20261217210000_phone_access_safety');
 await db.exec(functionSql(root,'public.account_phone_available'));
 await db.exec(functionSql(root,'public.account_phone_contact_safe'));
 await db.exec(`
  insert into auth.users(id,phone,phone_confirmed_at,email,email_confirmed_at) values('${id(1)}',null,null,'admin@example.invalid',now()),('${id(2)}','${phone}',now(),'owner@example.invalid',now()),('${id(3)}',null,null,'other@example.invalid',now());
  insert into users values('${id(11)}','${id(1)}','active'),('${id(12)}','${id(2)}','active'),('${id(13)}','${id(3)}','active');
  insert into auth.sessions values('${id(20)}','${id(1)}',true);
  insert into admin_permissions select '${id(11)}',unnest(array['admin.users.read','admin.recovery.manage','admin.users.read_sensitive','admin.users.auth.manage','admin.reports.update']);
  insert into platform_reports values('${id(30)}','${id(12)}','admin_user_security','lost_access','under_review','{"identity_verified":true,"verification_evidence":"Independent original-owner evidence reviewed","recovery_contact":"owner@example.invalid"}');
  insert into account_recovery_requests values('${id(40)}','${id(30)}','${id(12)}','approved');
  insert into recovery_contact_challenges values('${id(30)}','${id(12)}','owner@example.invalid',null,now());
  insert into reylumi_security.phone_requests(id,target,owner_id,requester,state) values('${id(50)}','${phone}','${id(2)}','${id(3)}','disputed');
  insert into reylumi_security.phone_retirements(actor,target,source) values('${id(2)}','${phone}','auth');
 `);
 await db.exec(read('20261217210400_phone_review_safety'));
 await db.query("select set_config('test.auth',$1,false),set_config('test.jwt',$2,false)",[id(1),JSON.stringify({session_id:id(20),aal:'aal2',amr:[{method:'totp',timestamp:Math.floor(Date.now()/1000)}]})]);
 return db;
}
const hold=async db=>(await db.query('select * from reylumi_security.phone_requests where id=$1',[id(50)])).rows[0];
const review=async(db,{owner=id(12),caseId=id(30),decision='cancel',request=id(60),expected}={})=>(await db.query('select admin_review_phone_hold($1,$2,$3,$4,$5,$6,$7) result',[owner,caseId,id(50),expected??(await hold(db)).updated_at,decision,'Independently verified original owner; documented decision.',request])).rows[0].result;

test('approved owner-matched review closes only its exact hold and is safely replayable',async t=>{
 const db=await fixture(t),before=(await db.query('select * from auth.users order by id')).rows;
 assert.equal((await review(db)).state,'cancelled');assert.equal((await review(db)).idempotent,true);
 assert.deepEqual((await db.query('select * from auth.users order by id')).rows,before,'review grants no credentials or phone mutation');
 assert.equal((await db.query('select count(*) n from reylumi_security.phone_review_events')).rows[0].n,1);
 assert.equal((await db.query('select count(*) n from platform_admin_audit_logs')).rows[0].n,1);
 assert.equal((await db.query('select count(*) n from effects where kind=\'notice\'')).rows[0].n,1);
 assert.equal((await db.query('select account_phone_available($1,$2) ok',[phone,id(3)])).rows[0].ok,false,'closing protection cannot release the actual owning Auth phone to requester');
 await assert.rejects(review(db,{decision:'retain'}),/already been used/);
});

test('permission, fresh MFA, live session, independent identity/contact, approved status, exact owner/case and optimistic version all fail closed',async t=>{
 const db=await fixture(t);
 await db.exec("delete from admin_permissions where code='admin.users.auth.manage'");await assert.rejects(review(db),/permission denied/);
 await db.exec(`insert into admin_permissions values('${id(11)}','admin.users.auth.manage')`);
 for(const claims of [{session_id:id(20),aal:'aal1',amr:[]},{session_id:id(20),aal:'aal2',amr:[{method:'totp',timestamp:1}]}]){
  await db.query("select set_config('test.jwt',$1,false)",[JSON.stringify(claims)]);await assert.rejects(review(db),/fresh MFA/);
 }
 await db.query("select set_config('test.jwt',$1,false)",[JSON.stringify({session_id:id(20),aal:'aal2',amr:[{method:'mfa/totp',timestamp:Math.floor(Date.now()/1000)}]})]);
 await db.exec('update auth.sessions set live=false');await assert.rejects(review(db),/fresh MFA/);await db.exec('update auth.sessions set live=true');
 await assert.rejects(review(db,{owner:id(13)}),/does not belong/);
 await db.exec("update platform_reports set support_context=support_context||'{\"identity_verified\":false}'");await assert.rejects(review(db),/approved original-owner/);
 await db.exec("update platform_reports set support_context=support_context||'{\"identity_verified\":true}'");
 await db.exec("update recovery_contact_challenges set verified_at=now()-interval '2 days'");await assert.rejects(review(db),/approved original-owner/);
 await db.exec('update recovery_contact_challenges set verified_at=now()');
 await db.exec("update account_recovery_requests set status='reviewing'");await assert.rejects(review(db),/approved original-owner/);
 await db.exec("update account_recovery_requests set status='approved'");
 await assert.rejects(review(db,{caseId:id(99)}),/approved original-owner/);
 await assert.rejects(review(db,{expected:new Date(0).toISOString()}),/changed/);
 assert.equal((await hold(db)).state,'disputed');assert.equal((await db.query('select count(*) n from reylumi_security.phone_review_events')).rows[0].n,0);
 assert.equal((await db.query("select has_function_privilege('anon','public.admin_review_phone_hold(uuid,uuid,uuid,timestamptz,text,text,uuid)','execute') ok")).rows[0].ok,false);
});

test('erasure removes raw hold/retirement contacts and identities but preserves hashed suppression and manual review',async t=>{
 const db=await fixture(t);
 assert.equal((await db.query('select reylumi_security.phone_was_retired($1) ok',[phone])).rows[0].ok,true);
 let retired=(await db.query('select * from reylumi_security.phone_retirements')).rows[0];assert.notEqual(retired.target,phone);assert.ok(retired.target_hash);
 await db.query('delete from auth.users where id=$1',[id(2)]);
 const r=await hold(db);assert.equal(r.owner_id,null);assert.equal(r.requester,null);assert.equal(r.review_needed,true);assert.notEqual(r.target,phone);
 assert.equal((await db.query('select account_phone_available($1,$2) ok',[phone,id(3)])).rows[0].ok,false);
 retired=(await db.query('select * from reylumi_security.phone_retirements')).rows[0];assert.equal(retired.actor,null);
 const queue=(await db.query('select admin_phone_orphan_reviews() data')).rows[0].data;
 assert.equal(queue.length,1);assert.deepEqual(Object.keys(queue[0]).sort(),['id','since']);assert.ok(!JSON.stringify(queue).includes(phone));
 await assert.rejects(review(db),/does not belong/);
 assert.equal((await db.query("select count(*) n from effects where kind='quarantine'")).rows[0].n,1);
 assert.equal((await db.query("select has_table_privilege('authenticated','reylumi_security.phone_number_suppressions','select') ok")).rows[0].ok,false);
});

test('requester erasure does not create an indefinite owner dispute, while final profile erasure preserves orphan suppression',async t=>{
 const db=await fixture(t);
 await db.exec("update reylumi_security.phone_requests set state='review'");
 await db.query('delete from auth.users where id=$1',[id(3)]);
 assert.equal((await hold(db)).state,'review');assert.equal((await hold(db)).owner_id,id(2));assert.equal((await hold(db)).requester,null);
 assert.equal((await db.query("select count(*) n from effects where kind='quarantine'")).rows[0].n,0);
 await db.query("update users set status='deleted' where id=$1",[id(12)]);
 assert.equal((await hold(db)).owner_missing_at!==null,true);
 assert.equal((await db.query('select account_phone_available($1,$2) ok',[phone,id(3)])).rows[0].ok,false);
 assert.equal((await db.query('select count(*) n from reylumi_security.phone_number_suppressions')).rows[0].n,1);
});

test('erasure without a pending hold still quarantines stale contacts and hashes retired/closed contact data',async t=>{
 const db=await fixture(t);
 await db.exec("update reylumi_security.phone_requests set state='completed';delete from reylumi_security.phone_retirements");
 await db.query('delete from auth.users where id=$1',[id(2)]);
 assert.equal((await hold(db)).state,'completed');assert.notEqual((await hold(db)).target,phone);
 assert.equal((await hold(db)).owner_id,null);assert.equal((await hold(db)).requester,null);
 assert.equal((await db.query("select count(*) n from effects where kind='quarantine'")).rows[0].n,1);
 assert.equal((await db.query('select reylumi_security.phone_was_retired($1) ok',[phone])).rows[0].ok,true);
 assert.equal((await db.query('select account_phone_contact_safe($1,$2) ok',[phone,id(13)])).rows[0].ok,false);
 assert.equal((await db.query('select count(*) n from reylumi_security.phone_number_suppressions')).rows[0].n,0);
 const retired=(await db.query('select * from reylumi_security.phone_retirements')).rows[0];assert.notEqual(retired.target,phone);assert.equal(retired.actor,null);
});
