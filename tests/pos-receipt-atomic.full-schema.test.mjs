import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {startIsolatedSupabase} from './helpers/portable-service-grants-isolated-fixture.mjs';
const uuid=()=>randomUUID(),q=value=>"'"+String(value).replaceAll("'","''")+"'";
const migration='20261216060000_pos_receipt_atomic_completion.sql';
const images=JSON.parse(process.env.TEST_SUPABASE_IMAGES||'{"db":"public.ecr.aws/supabase/postgres:17.11.0.006","auth":"public.ecr.aws/supabase/gotrue:v2.197.0","storage":"public.ecr.aws/supabase/storage-api:v1.84.19","rest":"public.ecr.aws/supabase/postgrest:v16.5"}');
test('real isolated canonical receipts retain money and ACLs while completion rolls back atomically and replays preserve newer drafts',{skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000},async t=>{
 let f;const evidence={syntheticOnly:true,productionWrites:false,providerRequests:false,passed:false,cases:[]};
 try{
  let definitionsBefore;
  const signatures=['submit_owner_ticket_inputs(uuid,jsonb,uuid)','submit_pos_portable_receipt(uuid,text,jsonb,date)','finalize_pos_portable_live_draft(uuid,text,text,integer)'];
  const definitions=sql=>sql(`select md5(string_agg(pg_get_functiondef(p.oid)||p.proacl::text,E'\n' order by p.oid)) from pg_proc p where p.oid in(${signatures.map(sig=>q('public.'+sig)+'::regprocedure').join(',')})`);
  f=await startIsolatedSupabase('pos-receipt-atomic',images,{allowConcurrentFixtureCleanup:true,beforeMigration({file,sql}){if(file===migration){definitionsBefore=definitions(sql);return false;}}});
  const check=async(name,run)=>t.test(name,async()=>{await run();evidence.cases.push(name);});
  const owner=f.person('atomic-owner'),other=f.person('atomic-other'),worker={token:f.serviceToken};
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic atomic receipts'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uuid(),p_name:'Synthetic atomic receipts',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
  const staff=uuid(),service=uuid();
  f.sql(`update locations set status='active' where id=${q(salon)};insert into staff(id,salon_id,display_name,is_active,pos_enabled)values(${q(staff)},${q(salon)},'Synthetic professional',true,true);insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active)values(${q(service)},${q(salon)},'Synthetic manicure','Nails',40,30,true);update pos_settings set staff_check_in_enabled=false where salon_id=${q(salon)};`);
  const access='atomic-'+uuid().slice(0,12),created=f.rpc(owner,'manage_portable_id',{p_action:'create',p_salon:salon,p_key:null,p_access_id:access,p_passcode:'0123',p_request:uuid()});
  const key=created.pairs.find(pair=>pair.accessId===access).id,secret=randomBytes(32).toString('hex');f.rememberToken(secret);
  const enrollment=f.rpc(null,'enroll_pos_portable_device',{p_access_id:access,p_passcode:'0123',p_device:uuid(),p_secret:secret,p_label:'Synthetic counter',p_user_agent:'Synthetic atomic regression'});f.rememberToken(enrollment.signature);
  const date=f.sql(`select get_salon_business_date(${q(salon)})::text`);
  const receipt=(extra={})=>({requestId:uuid(),customerId:null,customerName:'Walking',discountType:'fixed_amount',discountValue:0,tipAmount:5,lines:[{staffId:staff,serviceId:service,serviceLabel:'Synthetic manicure',total:40,amountInput:'40',amountParts:[40]}],...extra});
  const draft=(version=3,prefix='atomic')=>{const token=prefix+'-'+uuid();f.sql(`insert into pos_live_drafts(salon_id,token,version,status)values(${q(salon)},${q(token)},${version},'draft')`);return token;};
  const current=token=>f.json(`select jsonb_build_object('status',status,'version',version,'reset',reset_at,'customer',customer) from pos_live_drafts where token=${q(token)}`);
  const count=()=>Number(f.sql('select count(*) from pos_tickets'));
  const originalOwner=body=>f.rpc(owner,'submit_owner_ticket_inputs',{p_salon:salon,p_receipt:body,p_request:body.requestId});
  const ownerSubmit=(body,expected,actor=owner)=>f.rpc(actor,'submit_owner_ticket_inputs_and_finalize',{p_salon:salon,p_receipt:body,p_request:body.requestId,p_expected_version:expected});
  const originalPortable=body=>f.rpc(worker,'submit_pos_portable_receipt',{p_key_id:key,p_session_signature:enrollment.signature,p_receipt:body,p_work_date:date});
  const portableSubmit=(body,expected,extra={})=>f.rpc(worker,'submit_pos_portable_receipt_and_finalize',{p_key_id:key,p_session_signature:enrollment.signature,p_receipt:body,p_work_date:date,p_expected_version:expected,p_reset_seconds:30,...extra});
  const money=id=>f.json(`select jsonb_build_object('payments',(select coalesce(sum(amount),0) from pos_payments where ticket_id=${q(id)}),'service',(select coalesce(sum(service_total),0) from pos_ticket_staff_earnings where ticket_id=${q(id)}),'tip',(select coalesce(sum(tip_amount),0) from pos_ticket_staff_earnings where ticket_id=${q(id)}),'items',(select coalesce(sum(line_total),0) from pos_ticket_items where pos_ticket_id=${q(id)}),'turns',(select count(*) from pos_ticket_item_turn_parts where ticket_id=${q(id)}),'status',(select status from pos_tickets where id=${q(id)}))`);
  const ownerBaseline=originalOwner(receipt()),portableBaseline=originalPortable(receipt());
  await check('old two-RPC submit can commit before its existing finalizer fails',()=>{
   f.sql(`create function public.synthetic_reject_atomic_finalize()returns trigger language plpgsql as $$begin if new.token like 'atomic-fail-%' and new.status='closed' then raise exception 'Synthetic finalizer failure';end if;return new;end$$;create trigger synthetic_reject_atomic_finalize before update on pos_live_drafts for each row execute function synthetic_reject_atomic_finalize();`);
   const token=draft(3,'atomic-fail'),body=receipt({liveDraftToken:token}),before=count();originalPortable(body);assert.equal(count(),before+1);
   assert.throws(()=>f.rpc(worker,'finalize_pos_portable_live_draft',{p_key_id:key,p_session_signature:enrollment.signature,p_token:token,p_reset_seconds:30}),/Synthetic finalizer failure/);assert.equal(count(),before+1);assert.equal(current(token).status,'draft');
  });
  await check('additive migration leaves every original function body and ACL unchanged',()=>{
   const bytes=fs.readFileSync('supabase/migrations/'+migration),normalized=bytes.toString().replaceAll('\r\n','\n');f.sql(normalized);assert.equal(definitions(f.sql),definitionsBefore);
   evidence.migration={file:migration,sha256:createHash('sha256').update(bytes).digest('hex'),normalizedSha256:createHash('sha256').update(normalized).digest('hex')};
   for(const signature of ['submit_pos_portable_receipt_and_finalize(uuid,text,jsonb,date,integer,integer)','submit_owner_ticket_inputs_and_finalize(uuid,jsonb,uuid,uuid,uuid,integer)'])assert.equal(f.sql(`select prosecdef from pg_proc where oid=${q('public.'+signature)}::regprocedure`),'f');
   assert.equal(f.sql("select has_function_privilege('anon','public.submit_owner_ticket_inputs_and_finalize(uuid,jsonb,uuid,uuid,uuid,integer)','execute')"),'f');
   for(const role of ['anon','authenticated','service_role'])assert.equal(f.sql(`select has_function_privilege(${q(role)},'public.finalize_pos_portable_live_draft(uuid,text,text,integer,integer,uuid)','execute')=has_function_privilege(${q(role)},'public.finalize_pos_portable_live_draft(uuid,text,text,integer)','execute')`),'t');
  });
  await check('Owner and Portable composed commits preserve exact canonical money and close only expected draft revision',()=>{
   for(const [submit,baseline]of[[ownerSubmit,ownerBaseline],[portableSubmit,portableBaseline]]){const token=draft(),body=receipt({liveDraftToken:token}),result=submit(body,3);assert.deepEqual(money(result.ticketId),money(baseline.ticketId));assert.equal(current(token).status,'closed');assert.equal(current(token).version,4);assert.ok(result.liveDraft);const before=current(token);assert.equal(submit(body,3).ticketId,result.ticketId);assert.deepEqual(current(token),before);}
  });
  await check('released canonical EXCEPTION subtransactions and Reward checkout use deterministic request identity instead of xmin',()=>{
   const signatures=['submit_owner_ticket_inputs(uuid,jsonb,uuid)','submit_pos_portable_receipt(uuid,text,jsonb,date)','reward_submit_owner(uuid,uuid,jsonb)'];
   const originals=signatures.map(signature=>f.sql(`select pg_get_functiondef(${q('public.'+signature)}::regprocedure)`));
   f.sql(`create table public.synthetic_atomic_xids(ticket uuid,tuple_xid bigint,top_xid bigint);create function public.synthetic_record_atomic_xids()returns trigger language plpgsql as $$begin insert into synthetic_atomic_xids select new.id,t.xmin::text::bigint,txid_current()%4294967296 from pos_tickets t where t.id=new.id;return new;end$$;create trigger synthetic_record_atomic_xids after insert on pos_tickets for each row execute function synthetic_record_atomic_xids();`);
   try{
    for(const signature of signatures){
     const source=f.sql(`select prosrc from pg_proc where oid=${q('public.'+signature)}::regprocedure`);
     const wrapped=source.replace(/end\s*;?\s*$/i,'exception when others then raise; end;');assert.notEqual(wrapped,source);
     f.sql(originals[signatures.indexOf(signature)].replace(source,wrapped));
    }
    const rewardSubmit=(body,expected)=>f.rpc(owner,'submit_owner_ticket_inputs_and_finalize',{p_salon:salon,p_receipt:body,p_request:body.requestId,p_reward_request:body.requestId,p_expected_version:expected});
    for(const submit of[ownerSubmit,portableSubmit,rewardSubmit]){
     const token=draft(),body=receipt({liveDraftToken:token}),before=count(),result=submit(body,3);
     assert.equal(count(),before+1);assert.equal(current(token).status,'closed');assert.equal(current(token).version,4);
     assert.equal(f.sql(`select tuple_xid<>top_xid from synthetic_atomic_xids where ticket=${q(result.ticketId)}`),'t','the real ticket was inserted in a sub-XID, not the top transaction');
     f.sql(`update pos_live_drafts set status='draft',version=version+1,customer='{"name":"Subtransaction replay kept"}' where token=${q(token)}`);
     const newer=current(token);assert.equal(submit(body,newer.version).ticketId,result.ticketId);assert.deepEqual(current(token),newer);
    }
   }finally{for(const original of originals)f.sql(original);f.sql('drop trigger synthetic_record_atomic_xids on pos_tickets;drop function synthetic_record_atomic_xids();drop table synthetic_atomic_xids;');}
  });
  await check('stale expected revision rolls back new receipt and same request can retry after review',()=>{
   for(const submit of[ownerSubmit,portableSubmit]){const token=draft(7),body=receipt({liveDraftToken:token}),before=count();assert.throws(()=>submit(body,6),/receipt changed/i);assert.equal(count(),before);assert.equal(current(token).version,7);const result=submit(body,7);assert.equal(count(),before+1);assert.equal(submit(body,7).ticketId,result.ticketId);assert.equal(count(),before+1);}
  });
  await check('finalizer failure rolls back canonical receipt and retries do not create duplicates',()=>{
   for(const submit of[ownerSubmit,portableSubmit]){const token=draft(3,'atomic-fail'),body=receipt({liveDraftToken:token}),before=count();assert.throws(()=>submit(body,3),/Synthetic finalizer failure/);assert.equal(count(),before);f.sql('alter table pos_live_drafts disable trigger synthetic_reject_atomic_finalize');const result=submit(body,3);assert.equal(count(),before+1);assert.equal(submit(body,3).ticketId,result.ticketId);assert.equal(count(),before+1);f.sql('alter table pos_live_drafts enable trigger synthetic_reject_atomic_finalize');}
  });
  await check('a real competing row lock changes the draft before completion and atomically rolls back the stale ticket',async()=>{
   const token=draft(),body=receipt({liveDraftToken:token}),before=count(),name=f.evidence.containers.db;assert.match(name,/^pos-receipt-atomic-/);
   const docker=process.env.TEST_DOCKER_PATH||(process.platform==='win32'?'C:/Program Files/Docker/Docker/resources/bin/docker.exe':'docker'),context=process.env.TEST_DOCKER_CONTEXT||(process.platform==='win32'?'desktop-linux':'default');
   const child=spawn(docker,['--context',context,'exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres','-At'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
   let output='',errors='';const locked=new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('LOCK_READY'))resolve();});child.once('error',reject);child.once('exit',code=>{if(!output.includes('LOCK_READY'))reject(Error('Competing fixture transaction did not lock the row: '+code));});});
   const completed=new Promise((resolve,reject)=>{child.stderr.on('data',chunk=>{errors+=chunk;});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(f.redact(errors))));});
   child.stdin.end(`begin;update pos_live_drafts set version=version+1,customer='{"name":"Competing current draft"}' where token=${q(token)};select 'LOCK_READY';select pg_sleep(1);commit;`);
   await locked;assert.throws(()=>portableSubmit(body,3),/receipt changed/i);await completed;assert.equal(count(),before);assert.equal(current(token).version,4);assert.equal(current(token).customer.name,'Competing current draft');assert.ok(portableSubmit(body,4).ticketId);assert.equal(count(),before+1);
  });
  await check('a concurrent legacy canonical submit is observed under its same transaction locks before replay cleanup',async()=>{
   for(const [mode,submit]of[['owner',ownerSubmit],['portable',portableSubmit]]){
    const token=draft(),body=receipt({liveDraftToken:token}),before=count(),name=f.evidence.containers.db;assert.match(name,/^pos-receipt-atomic-/);
    const docker=process.env.TEST_DOCKER_PATH||(process.platform==='win32'?'C:/Program Files/Docker/Docker/resources/bin/docker.exe':'docker'),context=process.env.TEST_DOCKER_CONTEXT||(process.platform==='win32'?'desktop-linux':'default');
    const child=spawn(docker,['--context',context,'exec','-i',name,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres','-At'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='',errors='';const locked=new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('LEGACY_SUBMITTED'))resolve();});child.once('error',reject);child.once('exit',code=>{if(!output.includes('LEGACY_SUBMITTED'))reject(Error('Legacy fixture did not submit: '+code));});});
    const completed=new Promise((resolve,reject)=>{child.stderr.on('data',chunk=>{errors+=chunk;});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(f.redact(errors))));});
    const canonical=mode==='owner'?`select submit_owner_ticket_inputs(${q(salon)},${q(JSON.stringify(body))}::jsonb,${q(body.requestId)});`:`select submit_pos_portable_receipt(${q(key)},${q(enrollment.signature)},${q(JSON.stringify(body))}::jsonb,${q(date)}::date);`;
    child.stdin.end(`begin;select set_config('request.jwt.claims',${q(JSON.stringify({sub:owner.authId,role:'authenticated'}))},true);${canonical}select 'LEGACY_SUBMITTED';select pg_sleep(1);commit;`);
    await locked;const result=submit(body,3);await completed;assert.ok(result.ticketId);assert.equal(count(),before+1);assert.equal(current(token).status,'draft');assert.equal(current(token).version,3,'a concurrent old-client success is a replay, not a new display completion');
   }
  });
  await check('lost-response and old-success replays never close a newer competing cart even with its current version',()=>{
   for(const submit of[ownerSubmit,portableSubmit]){const token=draft(),body=receipt({liveDraftToken:token}),result=submit(body,3);f.sql(`update pos_live_drafts set status='draft',version=version+5,customer='{"name":"Newer cart kept"}' where token=${q(token)}`);const newer=current(token);for(const expected of[3,newer.version]){assert.equal(submit(body,expected).ticketId,result.ticketId);assert.deepEqual(current(token),newer);}}
   const token=draft(),body=receipt({liveDraftToken:token}),old=originalPortable(body),before=current(token);assert.equal(portableSubmit(body,3).ticketId,old.ticketId);assert.deepEqual(current(token),before,'a historical committed success must not be recast as a new finalization');
  });
  await check('foreign actor, invalid Portable signature, altered replay and foreign ticket finalization cannot change money',()=>{
   const before=count(),token=draft(),body=receipt({liveDraftToken:token});assert.throws(()=>ownerSubmit(body,3,other),/Owner|permission|authorized/i);assert.throws(()=>portableSubmit(body,3,{p_session_signature:'invalid'}),/authorized|permission/i);assert.equal(count(),before);
   const result=portableSubmit(body,3);assert.throws(()=>portableSubmit({...body,tipAmount:6},3),/different|changed|identity|reused/i);assert.equal(count(),before+1);assert.equal(money(result.ticketId).payments,45);
   const adapterArgs={p_salon:salon,p_key_id:null,p_session_signature:null,p_receipt:body,p_work_date:null,p_request:body.requestId,p_reward_request:null};
   assert.throws(()=>f.rpc(other,'submit_pos_completion_receipt',adapterArgs),/Owner|permission|authorized/i);
   assert.throws(()=>f.rpc(null,'submit_pos_completion_receipt',adapterArgs),/Owner|permission|authorized/i);
   assert.throws(()=>f.rpc(other,'submit_pos_completion_receipt',{...adapterArgs,p_reward_request:body.requestId}),/POS access|required|permission/i);
   assert.throws(()=>f.rpc(worker,'submit_pos_completion_receipt',{...adapterArgs,p_key_id:key,p_session_signature:'invalid'}),/authorized|permission/i);
  });
  evidence.passed=true;
 }catch(error){evidence.error=f?f.redact(error.message):error.message;throw error;}
 finally{if(f){f.save('pos-receipt-atomic-acceptance.json',evidence);f.close();}}
});
