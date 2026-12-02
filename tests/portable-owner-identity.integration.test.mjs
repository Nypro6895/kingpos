import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

const q=value=>"'"+String(value).replaceAll("'","''")+"'";

test('real Auth identities resolve to the public Owner for Portable ID creation and retry receipts',{
 skip:process.env.RUN_ISOLATED_SUPABASE!=='1',timeout:900000,
},async()=>{
 let f;
 const evidence={passed:false,syntheticOnly:true,productionWrites:false,providerRequests:false};
 try{
  f=await startIsolatedSupabase('portable-owner-identity',{
   db:'public.ecr.aws/supabase/postgres:17.11.0.006',auth:'public.ecr.aws/supabase/gotrue:v2.197.0',
   storage:'public.ecr.aws/supabase/storage-api:v1.84.19',rest:'public.ecr.aws/supabase/postgrest:v16.5',
  },{allowConcurrentFixtureCleanup:true});
  const owner=f.person('portable-owner'),other=f.person('portable-other');
  assert.notEqual(owner.authId,owner.profileId);
  const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic Portable identity'})[0].account_id;
  const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{
   p_account_id:account,p_create_request_key:randomUUID(),p_name:'Synthetic Portable identity',p_owner_is_staff:false,
   p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US',
  }).salon_id;
  const manage=(actor,action,key=null,pin=null,request=randomUUID())=>f.rpc(actor,'manage_portable_id',{
   p_action:action,p_salon:salon,p_key:key,p_access_id:action==='create'?'identity-counter':null,p_passcode:pin,p_request:request,
  });
  const financial=()=>f.json("select jsonb_build_object('tickets',(select count(*) from public.pos_tickets),'visits',(select count(*) from public.customer_visits),'payroll',(select count(*) from public.payroll_staff_lines))");
  const before=financial(),createRequest=randomUUID();
  const created=manage(owner,'create',null,'0123',createRequest),pair=created.pairs.find(row=>row.accessId==='identity-counter');
  assert.ok(pair?.id);assert.equal(created.replayed,false);
  assert.equal(f.json('select to_jsonb(k) from public.pos_portable_access_keys k where id='+q(pair.id)).created_by,owner.profileId);
  const receipt=f.json('select to_jsonb(r) from public.portable_id_management_receipts r where request_id='+q(createRequest));
  assert.equal(receipt.owner_id,owner.profileId);assert.notEqual(receipt.owner_id,owner.authId);
  assert.equal(manage(owner,'create',null,'0123',createRequest).replayed,true);
  assert.equal(manage(owner,'create',null,'4321',createRequest).status,409);
  assert.throws(()=>manage(other,'list'),/permission/);
  const passcodeRequest=randomUUID();
  assert.equal(manage(owner,'passcode',pair.id,'4321',passcodeRequest).replayed,false);
  assert.equal(manage(owner,'passcode',pair.id,'4321',passcodeRequest).replayed,true);
  assert.equal(manage(owner,'signout',pair.id).replayed,false);
  const deleteRequest=randomUUID();
  assert.equal(manage(owner,'delete',pair.id,null,deleteRequest).replayed,false);
  assert.equal(manage(owner,'delete',pair.id,null,deleteRequest).replayed,true);
  assert.ok(!manage(owner,'list').pairs.some(row=>row.id===pair.id));
  assert.equal(f.sql('select count(*) from public.portable_id_management_receipts where owner_id<>'+q(owner.profileId)),'0');
  assert.deepEqual(financial(),before);
  evidence.migrations=f.evidence.migrationHashes;evidence.distinctAuthAndProfileIds=true;
  evidence.createPasscodeSignoutDeleteAndRetries=true;evidence.otherAccountRejected=true;
  evidence.financialRowsUnchanged=true;evidence.passed=true;
 }catch(error){evidence.error=f?f.redact(error.message):error.message;throw error;}
 finally{if(f){f.save('portable-owner-identity-acceptance.json',evidence);f.close();}}
});
