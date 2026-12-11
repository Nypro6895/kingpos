import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const uuid=()=>crypto.randomUUID();
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const migration='20261211233000_portable_saved_walkin_receipt_identity.sql';
const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');

test('real Saved receipt chain reconciles only unlinked legacy anonymous identities and retains strict customer guards',{
 skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000,
},async t=>{
 const f=await startIsolatedSupabase('portable-saved-walkin-receipt',images,{allowConcurrentFixtureCleanup:true});
 t.after(()=>f.close());
 assert.ok(f.evidence.migrationHashes.some(row=>row.file===migration));
 const owner=f.person('saved-walkin-owner');
 const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic saved receipt account'})[0].account_id;
 const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic saved receipt salon',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
 const staff=uuid(),service=uuid();
 f.sql(`update locations set status='active' where id=${q(salon)};
  insert into staff(id,salon_id,display_name,is_active,pos_enabled) values(${q(staff)},${q(salon)},'Synthetic professional',true,true);
  insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active) values(${q(service)},${q(salon)},'Synthetic manicure','Nails',40,30,true);
  update pos_settings set staff_check_in_enabled=false where salon_id=${q(salon)};`);
 const access='synthetic-'+uuid().slice(0,16);
 const created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:salon,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()});
 const key=created.pairs.find(pair=>pair.accessId===access)?.id;
 assert.ok(key);
 const secret=crypto.randomBytes(32).toString('hex');
 const session=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:uuid(),p_secret:secret,p_label:'Synthetic register',p_user_agent:'Synthetic saved receipt regression'});
 f.rememberToken(secret);f.rememberToken(session.signature);
 const rpc=(name,args={})=>f.rpc(null,name,{p_key_id:key,p_session_signature:session.signature,...args});
 function customer(name,extra={}){
  const id=uuid();
  f.sql(`insert into customers(id,location_id,name,phone,email,customer_user_id,status) values(${q(id)},${q(salon)},${q(name)},${extra.phone?q(extra.phone):'null'},${extra.email?q(extra.email):'null'},${extra.user?q(extra.user):'null'},'active')`);
  return {id,name,phone:extra.phone??null};
 }
 const line={id:uuid(),staff_id:staff,staff_name:'Synthetic professional',service_id:service,service_label:'Synthetic manicure',amount:40,amount_input:'40',amount_parts:[40],sort_order:0};
 const recovery=(c,extra={})=>({draft:{customerId:c.id,customerName:c.name,customerLookup:c.phone??'',note:'',...extra},customer:c,lines:[line]});
 const save=(c,extra={},links={})=>rpc('save_pos_portable_shared_draft',{p_id:uuid(),p_expected_revision:0,p_payload:recovery(c,extra),p_label:'Synthetic saved receipt',p_state:'saved',p_visit_id:links.visit??null,p_booking_id:links.booking??null});
 const receipt=(d,extra={})=>({requestId:d.id,sharedDraftId:d.id,sharedDraftRevision:d.revision,customerId:d.payload.draft.customerId,customerName:d.payload.draft.customerName,customerLookup:d.payload.draft.customerLookup,customerVisitId:d.payload.draft.customerVisitId??null,sourceBookingId:d.payload.draft.sourceBookingId??null,discountType:'fixed_amount',discountValue:0,tipAmount:5,note:'Synthetic receipt',lines:[{staffId:staff,serviceId:service,serviceLabel:'Synthetic manicure',total:40,amountInput:'40',amountParts:[40]}],...extra});
 const workDate=f.sql(`select get_salon_business_date(${q(salon)})::text`);
 const submit=(d,extra={})=>rpc('submit_pos_portable_receipt',{p_receipt:receipt(d,extra),p_work_date:workDate});
 const row=(table,id)=>f.json(`select to_jsonb(t) from public.${table} t where id=${q(id)}`);
 const count=table=>Number(f.sql(`select count(*) from public.${table}`));
 const functionCatalog=()=>f.json(`select jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'config',p.proconfig,'securityDefiner',p.prosecdef) order by p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('pos_portable_bind_shared_draft_receipt','submit_pos_portable_receipt','submit_pos_portable_receipt_before_shared_day')`);
 const unaffectedFunctions=()=>f.sql(`select md5(string_agg(concat_ws('|',p.oid::text,p.proowner::text,p.proacl::text,p.proconfig::text,p.prosecdef::text,pg_get_functiondef(p.oid)),E'\n' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and p.proname not in ('pos_portable_bind_shared_draft_receipt','submit_pos_portable_receipt_before_shared_day')`);
 let checksPassed=0;

 await t.test('the original binder reproduces the reported error after the real Walk-in receipt core',()=>{
  const legacy=customer('Walk-in Customer'),d=save(legacy);
  const before=count('pos_tickets');
  const definition=f.sql("select pg_get_functiondef('public.pos_portable_bind_shared_draft_receipt(uuid,uuid,uuid)'::regprocedure)");
  const start=definition.indexOf(' -- portable-saved-walkin-receipt-v1');
  const end=definition.indexOf('\n if d.id is null',start);
  assert.ok(start>=0&&end>start);
  try{
   f.sql(definition.slice(0,start)+definition.slice(end));
   const catalogBefore=functionCatalog(),unaffectedBefore=unaffectedFunctions();
   assert.throws(()=>submit(d),/Receipt and shared customer do not match/);
   assert.equal(count('pos_tickets'),before,'the failed financial transaction rolls back fully');
   assert.equal(row('pos_portable_shared_drafts',d.id).state,'saved');
   f.sql(fs.readFileSync(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
   assert.deepEqual(functionCatalog(),catalogBefore,'first binder reconciliation preserves OID, owner, ACL, config and security mode');
   assert.equal(unaffectedFunctions(),unaffectedBefore,'every unaffected public function definition/catalog entry stays exact');
   f.save('saved-walkin-migration-catalog-preservation.json',{passed:true,catalogBefore,catalogAfter:functionCatalog(),unaffectedBefore,unaffectedAfter:unaffectedFunctions(),productionWrites:false});
  } finally {f.sql(definition);}
  checksPassed++;
 });

 await t.test('two anonymous legacy sales complete independently, normalize recovery and retry without duplicate payments',()=>{
  const legacy=customer('Walking customer'),beforeCustomers=count('customers');
  const ids=[];
  for(let i=0;i<2;i++){
   const d=save(legacy),result=submit(d),ticket=row('pos_tickets',result.ticketId),saved=row('pos_portable_shared_drafts',d.id);
   ids.push(result.ticketId);
   assert.equal(ticket.customer_id,null);assert.equal(ticket.status,'closed');
   assert.equal(saved.state,'completed');assert.equal(saved.receipt_id,result.ticketId);
   assert.equal(saved.payload.draft.customerId,null);assert.equal(saved.payload.customer,null);
   const before=count('pos_payments');assert.equal(submit(d).ticketId,result.ticketId);assert.equal(count('pos_payments'),before);
   assert.equal(Number(f.sql(`select sum(amount) from pos_payments where ticket_id=${q(result.ticketId)}`)),45);
  }
  assert.equal(new Set(ids).size,2);assert.equal(count('customers'),beforeCustomers);
  checksPassed++;
 });

 await t.test('named and contact-linked profiles retain their exact customer; the binder still rejects anonymous or wrong-customer receipts',()=>{
  const named=customer('Synthetic named customer'),contact=customer('Guest',{phone:'4145550132'});
  const anonymousTicket=f.sql(`select id from pos_tickets where salon_id=${q(salon)} and customer_id is null limit 1`);
  for(const c of [named,contact]){
   const d=save(c),before=count('pos_tickets');
   assert.throws(()=>f.sql(`select pos_portable_bind_shared_draft_receipt(${q(salon)},${q(d.id)},${q(anonymousTicket)})`),/Receipt and shared customer do not match/);
   assert.equal(row('pos_portable_shared_drafts',d.id).payload.draft.customerId,c.id);
   assert.throws(()=>submit(d,{customerId:null}),/Shared ticket customer changed/);
   assert.equal(count('pos_tickets'),before);
   const result=submit(d);assert.equal(row('pos_tickets',result.ticketId).customer_id,c.id);
  }
  checksPassed++;
 });

 await t.test('an explicit historical anonymous arrival retains identity and completes its exact visit',()=>{
  const legacy=customer('Guest'),visit=uuid();
  f.sql(`insert into customer_visits(id,salon_id,customer_id,status,source) values(${q(visit)},${q(salon)},${q(legacy.id)},'waiting','walk_in')`);
  const d=save(legacy,{customerVisitId:visit},{visit}),result=submit(d);
  assert.equal(row('pos_tickets',result.ticketId).customer_id,legacy.id);
  assert.equal(row('customer_visits',visit).ticket_id,result.ticketId);
  assert.equal(row('customer_visits',visit).status,'completed');
  assert.equal(row('pos_portable_shared_drafts',d.id).payload.draft.customerId,legacy.id);
  checksPassed++;
 });

 await t.test('stale revision and private helper ACLs stay enforced; migration rerun preserves adapter and grants',()=>{
  const d=save(customer('Synthetic revision customer'));
  assert.throws(()=>submit(d,{sharedDraftRevision:0}),/Ticket changed on another register/);
  const roles=['anon','authenticated','service_role'];
  const privileges=()=>roles.map(role=>f.sql(`select has_function_privilege(${q(role)},'public.pos_portable_bind_shared_draft_receipt(uuid,uuid,uuid)','execute')`));
  const before=privileges();assert.deepEqual(before.slice(0,2),['f','f']);
  f.sql(fs.readFileSync(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'));
  assert.deepEqual(privileges(),before,'CREATE OR REPLACE must preserve installed function grants');
  assert.equal(submit(d).ok,true);
  checksPassed++;
 });
 assert.equal(checksPassed,5,'All financial subtests must pass before a success receipt is written');
 f.save('portable-saved-walkin-receipt-results.json',{passed:true,syntheticOnly:true,productionWrites:false,actualReceiptChain:true,checks:checksPassed});
});
