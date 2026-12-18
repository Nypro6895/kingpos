import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const require=createRequire(import.meta.url),ts=require('typescript');
function load(file,deps={}) {
 const exports={};
 vm.runInNewContext(ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,Buffer,Date,console,FormData,Request,Response,require:name=>name.startsWith('node:')?require(name):deps[name]??(()=>{throw Error('Unexpected dependency '+name)})()});
 return exports;
}
const phoneId='10000000-0000-4000-8000-000000000001',totpId='10000000-0000-4000-8000-000000000002';
function mfaFixture() {
 const sent=[];let factors=[{id:phoneId,status:'verified',factor_type:'phone',phone:'+15035550123'},{id:totpId,status:'verified',factor_type:'totp'}];
 const api=load('lib/supabase/mfa-challenge.ts',{'./mfa-session':{PENDING_MFA_MAX_AGE_SECONDS:300},'@/lib/system-sms':{systemSmsReady:async()=>false}});
 const client={auth:{mfa:{listFactors:async()=>({data:{phone:factors.filter(f=>f.factor_type==='phone'),totp:factors.filter(f=>f.factor_type==='totp')},error:null}),challenge:async input=>{sent.push(input);return {data:{id:'20000000-0000-4000-8000-000000000001',expires_at:Math.floor(Date.now()/1000)+300},error:null}}}}};
 return {api,client,sent,removeTotp:()=>{factors=factors.filter(f=>f.id!==totpId)}};
}
test('enrolled authenticator works with SMS unavailable, methods reveal only last four digits, and selection never enrolls or downgrades',async()=>{
 const f=mfaFixture(),result=await f.api.resumeMfaChallenge(f.client,'session');
 assert.equal(result.challenge.factorType,'totp');assert.equal(f.sent.length,1);assert.equal(result.challenge.methods.length,2);
 assert.equal(result.challenge.methods[0].phone,'0123');assert.ok(!JSON.stringify(result).includes('+15035550123'));
 assert.match((await f.api.resumeMfaChallenge(f.client,'session',result.cookie,'unknown')).error,/already enrolled/);
 assert.equal(f.sent.length,1);
 const sms=await f.api.resumeMfaChallenge(f.client,'session',result.cookie,phoneId);assert.match(sms.error,/SMS.*disabled/);
 const totp=await f.api.resumeMfaChallenge(f.client,'session',result.cookie,totpId);assert.equal(totp.challenge.factorType,'totp');assert.equal(f.sent.length,1);
 f.removeTotp();assert.match((await f.api.resumeMfaChallenge(f.client,'session',result.cookie,totpId)).error,/already enrolled/);
});

test('public recovery action enforces abuse checks before service redemption and keeps invalid results generic',async()=>{
 const calls=[],acknowledgements=[];let blocked=true,accepted=false;
 const api=load('app/account-recovery/actions.ts',{
  'next/server':{after:callback=>acknowledgements.push(callback)},'@/lib/support-email':{},
  '@/lib/phone-normalization':load('lib/phone-normalization.ts'),
  '@/lib/account-access-help':load('lib/account-access-help.ts'),
  '@/lib/abuse-server':{
   assertAbuseRequest:async(action,subject)=>{assert.equal(action,'recovery');assert.equal(subject,'original@example.invalid');if(blocked)throw Error('blocked')},
   getAbuseErrorResponse:()=>({error:'Please wait before trying again.'}),
   abuseServiceClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:{accepted,request_id:'00000000-0000-4000-8000-000000000099'},error:null}}}),
  },
 });
 const input={account_identifier:'Original@example.invalid',recovery_code:'RL-ABCDABCD-ABCDABCD',contact_email:'safe@example.invalid',details:'Lost email',access_issue:'compromised'};
 assert.match((await api.redeemRecoveryCodeAction(input)).error,/wait/);assert.equal(calls.length,0);
 blocked=false;const rejected=await api.redeemRecoveryCodeAction(input);assert.equal(rejected.error,null);assert.match(rejected.message,/If the account and recovery code match/);assert.equal(acknowledgements.length,0);
 assert.match(calls[0].args.p_details,/^\[Account access: compromised\]/);assert.equal(calls[0].args.p_code_digest.length,64);assert.ok(!JSON.stringify(calls).includes(input.recovery_code));
 accepted=true;const success=await api.redeemRecoveryCodeAction(input);assert.equal(success.message,rejected.message);assert.equal(acknowledgements.length,1,'delivery is deferred, never executed by this isolated test');
 assert.ok(!JSON.stringify(success).includes('request_id'));
});

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const source=readFileSync('supabase/migrations/20261217210200_phone_recovery_safety.sql','utf8');
const fn=(file,name)=>{const sql=readFileSync(file,'utf8'),start=sql.indexOf('create function public.'+name+'(');assert.ok(start>=0);return sql.slice(start,sql.indexOf('$$;',start)+3)};
async function fixture() {
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
  create table users(id uuid primary key,email text,phone text,status text default 'active');
  create table account_recovery_codes(id uuid primary key,user_id uuid references users,code_digest text,used_at timestamptz,revoked_at timestamptz);
  create table account_recovery_requests(id uuid primary key default gen_random_uuid(),user_id uuid,request_type text,status text,priority text,risk_level text,contact_email text,contact_phone text,details text);
  create table account_recovery_request_events(request_id uuid,actor_user_id uuid,event_type text,from_status text,to_status text,note text,metadata jsonb);
  create table account_login_activity(user_id uuid,activity_type text,metadata jsonb);
  create function normalize_customer_claim_phone(p text) returns text language sql immutable as $$select case when length(regexp_replace(p,'\\D','','g'))=10 then '+1'||regexp_replace(p,'\\D','','g') when length(regexp_replace(p,'\\D','','g'))>=11 then '+'||regexp_replace(p,'\\D','','g') end$$;
  create table platform_reports(id uuid primary key default gen_random_uuid(),source text,subject_user_id uuid,status text default 'new',category text,priority text default 'normal',support_context jsonb default '{}',updated_at timestamptz default now());
  create table support_inbox_threads(id uuid primary key,customer_name text,customer_email text,message text,network_hash text,platform_report_id uuid,created_at timestamptz default now());
  create function link_test_report() returns trigger language plpgsql as $$begin insert into platform_reports(source) values('guest_support') returning id into new.platform_report_id; return new;end$$;
  create trigger link_test_report before insert on support_inbox_threads for each row execute function link_test_report();`);
 await db.exec(fn('supabase/migrations/202610070006_support_inbox.sql','submit_support_contact'));
 await db.exec(source);
 return db;
}
async function code(db,user,number,digest='a'.repeat(64),extra='') {
 await db.query('insert into users(id,email,phone) values($1,$2,$3)',[id(user),`user${user}@example.invalid`,number]);
 await db.query(`insert into account_recovery_codes(id,user_id,code_digest${extra?',revoked_at':''}) values($1,$2,$3${extra?',now()':''})`,[id(user+100),id(user),digest]);
}
const redeem=(db,identifier,digest='a'.repeat(64),details='')=>db.query('select redeem_account_recovery_code($1,$2,$3,null,$4) result',[identifier,digest,'safe@example.invalid',details]).then(r=>r.rows[0].result);
test('a code identifies the correct user among shared formatted phone profiles and can be consumed only once',async()=>{
 const db=await fixture();try {
  await code(db,1,'5035550100','b'.repeat(64));await code(db,2,'+1 (503) 555-0100');
  const result=await redeem(db,'+15035550100');assert.equal(result.accepted,true);
  assert.equal((await db.query('select user_id from account_recovery_requests')).rows[0].user_id,id(2));
  assert.equal((await redeem(db,'user2@example.invalid')).accepted,false);
  assert.equal((await db.query('select used_at from account_recovery_codes where user_id=$1',[id(1)])).rows[0].used_at,null);
  assert.equal((await db.query("select has_function_privilege('anon','public.redeem_account_recovery_code(text,text,text,text,text)','execute') permitted")).rows[0].permitted,false);
 }finally{await db.close()}
});
test('ambiguous duplicated proofs, wrong identifier and revoked codes create no recovery or credential change',async()=>{
 const db=await fixture();try {
  await code(db,1,'5035550100');await code(db,2,'+15035550100');await code(db,3,'5035550101','b'.repeat(64),'revoked');
  for(const [identifier,digest] of [['+15035550100','a'.repeat(64)],['missing@example.invalid','a'.repeat(64)],['user3@example.invalid','b'.repeat(64)]]) assert.equal((await redeem(db,identifier,digest)).accepted,false);
  assert.equal((await db.query('select count(*)::int count from account_recovery_requests')).rows[0].count,0);
  const [a,b]=await Promise.all([redeem(db,'user1@example.invalid'),redeem(db,'user1@example.invalid')]);assert.equal([a,b].filter(x=>x.accepted).length,1);
 }finally{await db.close()}
});
test('compromise and pending-deletion code requests are urgent review only, preserving original user status',async()=>{
 const db=await fixture();try {
  await code(db,1,'5035550100');await code(db,2,'5035550101','b'.repeat(64));await db.query("update users set status='pending_deletion' where id=$1",[id(2)]);
  await redeem(db,'user1@example.invalid','a'.repeat(64),'[Account access: compromised]\nLost email');
  await redeem(db,'user2@example.invalid','b'.repeat(64),'[Account access: pending-deletion]\nDeadline soon');
  const rows=(await db.query('select request_type,priority from account_recovery_requests order by user_id')).rows;
  assert.equal(rows[0].request_type,'account_compromised');assert.equal(rows[0].priority,'urgent');assert.equal(rows[1].priority,'urgent');
  assert.equal((await db.query('select status from users where id=$1',[id(2)])).rows[0].status,'pending_deletion');
 }finally{await db.close()}
});
test('guest recovery routing preserves support idempotency, urgent triage and absence of claimed account authority',async()=>{
 const db=await fixture();try {
  const args=[id(30),'Person','safe@example.invalid','Deadline tomorrow','a'.repeat(64),'pending-deletion'];
  const submit=()=>db.query('select submit_account_access_support($1,$2,$3,$4,$5,$6)',args);
  await submit();let report=(await db.query('select * from platform_reports')).rows[0];
  assert.equal(report.priority,'urgent');assert.equal(report.subject_user_id,null);assert.equal(report.support_context.identity_verified,false);assert.equal(report.support_context.reported_only,true);
  await db.query("update platform_reports set support_context=support_context||'{\"review_note\":\"kept\"}'::jsonb");await submit();
  report=(await db.query('select * from platform_reports')).rows[0];assert.equal(report.support_context.review_note,'kept');
  assert.equal((await db.query('select count(*)::int count from support_inbox_threads')).rows[0].count,1);
  assert.equal((await db.query('select count(*)::int count from account_recovery_requests')).rows[0].count,0);
  await assert.rejects(db.query('select submit_account_access_support($1,$2,$3,$4,$5,$6)',[...args.slice(0,5),'unknown']));
 }finally{await db.close()}
});
