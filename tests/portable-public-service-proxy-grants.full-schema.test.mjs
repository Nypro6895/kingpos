import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {startIsolatedSupabase} from './helpers/portable-service-grants-isolated-fixture.mjs';
const uuid=()=>crypto.randomUUID(),q=v=>"'"+String(v).replaceAll("'","''")+"'";
const migration='20261211220000_portable_public_service_proxy_grants.sql';
const expectedHash='0283a2a0b91a58b91aefec9a1d4cfe85a06ad975b5aa9c2e517af422517fdb8d';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
const wrappers=['replay_pos_portable_operation(uuid,text,uuid,text,timestamptz,jsonb)','submit_pos_portable_receipt(uuid,text,jsonb,date)'];
const privateFunctions=['expire_portable_shared_drafts(integer)','replay_pos_portable_operation_before_shared_day(uuid,text,uuid,text,timestamptz,jsonb)','submit_pos_portable_receipt_before_shared_day(uuid,text,jsonb,date)'];
const privateTables=['pos_portable_shared_replay_context','pos_portable_day_reset_context','pos_portable_day_reset_evidence'];

test('explicit additive service proxy grants repair production-like defaults without bypassing receipt authority or money',{
 skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000,
},async t=>{
 let fixture,normalized=false;
 const evidence={syntheticOnly:true,network:'none',providerRequests:false,productionWrites:false,passed:false,passedCases:[]};
 try{
  const f=fixture=await startIsolatedSupabase('portable-service-grants',images,{allowConcurrentFixtureCleanup:true,beforeMigration({file,sql}){
   if(file==='20261211200000_portable_shared_draft_day_boundary.sql'){
    assert.equal(sql('select current_user'),'supabase_admin');
    // Production creates these as postgres. This fresh image uses supabase_admin;
    // remove BOTH global and public defaults for the actual function creator.
    sql('alter default privileges for role supabase_admin revoke execute on functions from anon,authenticated,service_role; alter default privileges for role supabase_admin in schema public revoke execute on functions from anon,authenticated,service_role;');normalized=true;
   }
   if(file===migration)return false;
  }});
  assert.equal(normalized,true);assert.equal(f.evidence.migrationHashes.length,527);assert.deepEqual(f.evidence.deferredMigrations,[migration]);
  evidence.defaultsNormalization={actualFixtureCreator:'supabase_admin',productionCreator:'postgres',beforeMigration:'20261211200000_portable_shared_draft_day_boundary.sql',globalAndPublicSchemaDefaultsRevoked:true};
  const owner=f.person('service-grants-owner'),outsider=f.person('service-grants-outsider'),worker={token:f.serviceToken};
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic grant repair'})[0].account_id;
  const salonFor=name=>f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:name,p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const salon=salonFor('Synthetic service proxy'),foreignSalon=salonFor('Synthetic foreign proxy'),staff=uuid(),service=uuid();
  f.sql(`update locations set status='active' where id in(${q(salon)},${q(foreignSalon)});update salon_settings set operating_timezone_iana='UTC' where salon_id in(${q(salon)},${q(foreignSalon)});insert into staff(id,salon_id,display_name,is_active,pos_enabled) values(${q(staff)},${q(salon)},'Synthetic professional',true,true);insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active) values(${q(service)},${q(salon)},'Synthetic manicure','Nails',40,30,true);`);
  function enroll(salonId){
   const access='synthetic-'+uuid().slice(0,16),created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:salonId,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()});
   const key=created.pairs.find(p=>p.accessId===access).id,secret=crypto.randomBytes(32).toString('hex');
   const session=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:uuid(),p_secret:secret,p_label:'Synthetic proxy',p_user_agent:'Synthetic full schema'});
   assert.equal(session.key_id,key);assert.ok(session.signature);f.rememberToken(session.signature);f.rememberToken(secret);return{key,signature:session.signature};
  }
  const device=enroll(salon),foreign=enroll(foreignSalon),retired=enroll(salon),customer=uuid();
  f.sql(`insert into customers(id,location_id,name,status) values(${q(customer)},${q(salon)},'Synthetic receipt client','active')`);
  const today=f.sql(`select get_salon_business_date(${q(salon)})::text`),oldDate=f.sql(`select (${q(today)}::date-45)::text`),occurredAt=oldDate+'T18:00:00Z';
  const receipt=(extra={})=>({requestId:uuid(),customerId:customer,discountType:'fixed_amount',discountValue:0,tipAmount:5,lines:[{staffId:staff,serviceId:service,serviceLabel:'Synthetic manicure',total:40,amountInput:'40',amountParts:[40]}],...extra});
  const args=(actor=device)=>({p_key_id:actor.key,p_session_signature:actor.signature});
  const direct=(r,actor=device,identity=worker)=>f.rpc(identity,'submit_pos_portable_receipt',{...args(actor),p_receipt:r,p_work_date:today});
  const replay=(r,operation=uuid(),actor=device,identity=worker)=>f.rpc(identity,'replay_pos_portable_operation',{...args(actor),p_operation_id:operation,p_kind:'receipt',p_occurred_at:occurredAt,p_payload:r});
  const count=(table,where='true')=>Number(f.sql(`select count(*) from public.${table} where ${where}`));
  const financial=()=>Object.fromEntries(['pos_tickets','pos_ticket_items','pos_payments','pos_ticket_staff_earnings','pos_ticket_item_turn_parts','gift_card_ledger','reward_ledger','pos_portable_operations'].map(table=>[table,count(table)]));
  const acl=()=>{
   const functions=Object.fromEntries([...wrappers,...privateFunctions].map(sig=>[sig,Object.fromEntries(['anon','authenticated','service_role'].map(role=>[role,f.sql(`select has_function_privilege(${q(role)},${q('public.'+sig)},'execute')`)==='t']))]));
   const tables=Object.fromEntries(privateTables.map(table=>[table,Object.fromEntries(['anon','authenticated','service_role'].map(role=>[role,Object.fromEntries(['SELECT','INSERT','UPDATE','DELETE'].map(priv=>[priv,f.sql(`select has_table_privilege(${q(role)},${q('public.'+table)},${q(priv)})`)==='t']))]))]));return{functions,tables};
  };
  const check=(name,run)=>t.test(name,async()=>{await run();evidence.passedCases.push(name);});
  let beforeACL;
  await check('production-like creator defaults reproduce the exact public service grant gap through real PostgREST',()=>{
   beforeACL=acl();evidence.beforeACL=beforeACL;
   for(const sig of wrappers)assert.deepEqual(beforeACL.functions[sig],{anon:true,authenticated:true,service_role:false});
   for(const sig of privateFunctions)assert.deepEqual(beforeACL.functions[sig],{anon:false,authenticated:false,service_role:false});
   for(const table of privateTables)for(const privileges of Object.values(beforeACL.tables[table]))assert.ok(Object.values(privileges).every(v=>v===false));
   const before=financial();assert.throws(()=>direct(receipt()),/42501|permission denied/i);assert.throws(()=>replay(receipt()),/42501|permission denied/i);assert.deepEqual(financial(),before);
  });
  await check('migration37 changes only the two intended service EXECUTE ACLs and preserves all function bodies',()=>{
   const bytes=fs.readFileSync('supabase/migrations/'+migration),normalized=bytes.toString().replaceAll('\r\n','\n');assert.equal(hash(normalized),expectedHash);
   const statements=normalized.replace(/--[^\n]*/g,'').split(';').map(s=>s.trim()).filter(Boolean);assert.equal(statements.length,2);assert.ok(statements.every(s=>/^grant execute on function public\.(?:replay_pos_portable_operation|submit_pos_portable_receipt)\([^;]+\) to service_role$/i.test(s)));
   const definitionHash=()=>f.sql("select md5(string_agg(p.oid::text||':'||pg_get_functiondef(p.oid),E'\\n' order by p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f'");
   const before=definitionHash();f.sql(normalized);assert.equal(definitionHash(),before);
   const after=acl();for(const sig of wrappers)assert.deepEqual(after.functions[sig],{anon:true,authenticated:true,service_role:true});for(const sig of privateFunctions)assert.deepEqual(after.functions[sig],beforeACL.functions[sig]);assert.deepEqual(after.tables,beforeACL.tables);
   evidence.afterACL=after;evidence.additiveMigration={file:migration,lfSha256:hash(normalized),appliedAfterRealHTTPGapProof:true,onlyTwoPublicExecuteGrants:true,functionDefinitionsUnchanged:true};
   f.evidence.migrationHashes.push({file:migration,sha256:hash(bytes),executedSha256:hash(normalized),lineEndingNormalization:'CRLF to LF only',deferredForBeforeAfterProof:true});
  });
  function assertMoney(result,workDate){
   assert.ok(result.ticketId);const id=result.ticketId;
   const actual=f.json(`select jsonb_build_object('status',(select status from pos_tickets where id=${q(id)}),'customer',(select customer_id from pos_tickets where id=${q(id)}),'items',(select count(*) from pos_ticket_items where pos_ticket_id=${q(id)}),'subtotal',(select sum(line_total) from pos_ticket_items where pos_ticket_id=${q(id)}),'payments',(select count(*) from pos_payments where ticket_id=${q(id)}),'paid',(select sum(amount) from pos_payments where ticket_id=${q(id)}),'service',(select sum(service_total) from pos_ticket_staff_earnings where ticket_id=${q(id)}),'tips',(select sum(tip_amount) from pos_ticket_staff_earnings where ticket_id=${q(id)}),'dates',(select jsonb_agg(distinct work_date) from pos_ticket_staff_earnings where ticket_id=${q(id)}))`);
   assert.deepEqual(actual,{status:'closed',customer,items:1,subtotal:40,payments:1,paid:45,service:40,tips:5,dates:[workDate]});
  }
  await check('real service JWT direct receipt and exact retry retain original atomic money and no duplicates',()=>{
   const r=receipt(),result=direct(r);assertMoney(result,today);const before=financial();assert.deepEqual(direct(r),result);assert.deepEqual(financial(),before);
  });
  await check('real service JWT durable replay retains unbounded offline date and immutable operation identity',()=>{
   const r=receipt(),operation=uuid(),result=replay(r,operation);assertMoney(result,oldDate);const before=financial();assert.deepEqual(replay(r,operation),result);assert.deepEqual(financial(),before);assert.throws(()=>replay({...r,tipAmount:6},operation),/identity mismatch/i);assert.deepEqual(financial(),before);
   assert.equal(count('pos_portable_operations',`key_id=${q(device.key)} and operation_id=${q(operation)}`),1);
  });
  await check('service grant never bypasses signatures, salon, capability, revoked enrollment or atomic money rollback',()=>{
   const before=financial(),bad={...device,signature:'invalid-synthetic-signature'};
   for(const action of [direct,replay]){
    assert.throws(()=>action===direct?direct(receipt(),bad):replay(receipt(),uuid(),bad),/authorized|access|signature/i);
    assert.throws(()=>action===direct?direct(receipt(),foreign):replay(receipt(),uuid(),foreign),/salon|customer|staff|service|authorized/i);
   }
   f.sql(`update pos_portable_access_keys set capabilities=array_remove(capabilities,'portable.pos.use') where id=${q(device.key)}`);assert.throws(()=>direct(receipt()),/authorized|access/i);assert.throws(()=>replay(receipt()),/authorized|access/i);f.sql(`update pos_portable_access_keys set capabilities=array_append(capabilities,'portable.pos.use') where id=${q(device.key)}`);
   f.rpc(owner,'manage_portable_id',{p_action:'signout',p_salon:salon,p_key:retired.key,p_access_id:null,p_passcode:null,p_request:uuid()});assert.throws(()=>direct(receipt(),retired),/authorized|access/i);assert.throws(()=>replay(receipt(),uuid(),retired),/authorized|access/i);
   assert.throws(()=>direct(receipt({lines:[{staffId:staff,serviceId:service,serviceLabel:'Synthetic manicure',total:-40,amountInput:'-40',amountParts:[-40]}]})),/amount|invalid|positive|zero/i);assert.deepEqual(financial(),before);
  });
  await check('anon and authenticated public wrappers still validate enrollment; private contexts remain inaccessible even to service JWT',()=>{
   for(const identity of [null,owner,worker]){
    const result=direct(receipt(),device,identity);assertMoney(result,today);
   }
   const privateInputs={pos_portable_shared_replay_context:{transaction_id:9912347,key_id:device.key,operation_id:uuid(),salon_id:salon,payload_hash:'synthetic-private-context',occurred_at:new Date().toISOString(),work_date:today},pos_portable_day_reset_context:{transaction_id:9912347},pos_portable_day_reset_evidence:{entity_kind:'bookings',entity_id:uuid(),salon_id:salon,before_data:{status:'confirmed'},after_hash:'synthetic-evidence-hash'}};
   for(const identity of [null,outsider,worker])for(const table of privateTables){const response=f.http(3000,'/'+table,'POST',privateInputs[table],identity?.token);assert.ok([401,403,404].includes(response.status),table+' private write: '+response.status);assert.equal(count(table),0,table+' remains empty after denied write');}
   for(const table of ['pos_portable_shared_replay_context','pos_portable_day_reset_context'])assert.equal(count(table),0);
   const after=acl();for(const sig of privateFunctions)assert.deepEqual(after.functions[sig],{anon:false,authenticated:false,service_role:false});assert.deepEqual(after.tables,beforeACL.tables);
  });
  evidence.passed=true;evidence.totalMigrations=f.evidence.migrationHashes.length;assert.equal(evidence.totalMigrations,528);f.save('portable-public-service-proxy-grants-proof.json',evidence);
 }finally{if(fixture){fixture.save('portable-public-service-proxy-grants-proof.json',evidence);fixture.close();}}
});
