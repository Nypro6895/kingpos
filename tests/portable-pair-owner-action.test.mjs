import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const salon='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000002',requestId='00000000-0000-4000-8000-000000000003';
function fixture(options={}){
 const calls=[],notifications=[];let notified=0;
 const client={from:()=>({select:()=>({eq(){return this;},async maybeSingle(){return{data:options.foreign?null:{id:key}};}})}),async rpc(name,input){calls.push({name,input});return options.rpcError?{error:{message:'Retry later'}}:{data:options.businessError?{error:'Passcode must differ from the current passcode.'}:{pairs:[],replayed:!!options.replayed}};}};
 const modules={
  '@/lib/current-context':{getCurrentBusinessContext:async()=>({user:options.guest?null:{id:'owner'},salonId:options.changed?'other-salon':salon}),isSalonManageContext:()=>!options.portable},
  '@/lib/permissions':{requirePermission:async permission=>{assert.equal(permission,'salon_settings.manage');if(options.denied)throw Error('Permission denied');}},
  '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client},
  '@/lib/settings-target-context':{withSettingsTarget:async(id,run,mode)=>{assert.equal(id,salon);assert.equal(mode,'manage');return run();}},
  '@/lib/portable-workstation-server':{prepareOwnerConnectionNotification:async id=>{notifications.push(id);return async()=>{notified++;};}},
  'next/cache':{revalidatePath(){}},
 };
 const exports={};const code=ts.transpileModule(fs.readFileSync('app/pos/portable-pairs-actions.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{if(!modules[name])throw Error('Unexpected import '+name);return modules[name];}});
 return{run:input=>exports.managePortablePairAction(salon,input),calls,notifications,notified:()=>notified};
}

test('ID management requires Owner workspace, selected salon and permission before RPC or notifications',async()=>{
 for(const options of [{guest:true},{changed:true},{denied:true},{portable:true}]){const f=fixture(options);assert.ok((await f.run({action:'signout',keyId:key,requestId})).error);assert.equal(f.calls.length,0);assert.equal(f.notifications.length,0);}
});
test('creation validates ID and exact four-digit PIN, preserving leading zeros',async()=>{
 const f=fixture();for(const passcode of ['123','12345','12ab','１２３４',' 1234',1234])assert.ok((await f.run({action:'create',accessId:'Front-Pair',passcode,requestId})).error);
 assert.ok((await f.run({action:'create',accessId:'a',passcode:'0012',requestId})).error);assert.equal(f.calls.length,0);
 assert.equal((await f.run({action:'create',accessId:' Front-Pair ',passcode:'0012',requestId})).error,undefined);
 assert.equal(f.calls[0].name,'manage_portable_id');assert.equal(f.calls[0].input.p_access_id,'Front-Pair');assert.equal(f.calls[0].input.p_passcode,'0012');assert.equal(f.calls[0].input.p_request,requestId);
});
test('all mutations require caller-stable retry identity, while list needs none',async()=>{
 const f=fixture();for(const action of ['create','signout','passcode','delete'])for(const id of [undefined,'','bad-id'])assert.match((await f.run({action,keyId:key,accessId:'Front-Pair',passcode:'0123',requestId:id})).error,/updated Owner app/);
 assert.equal(f.calls.length,0);assert.equal((await f.run({action:'list'})).error,undefined);assert.equal(f.calls[0].input.p_request,null);
});
test('retired platform and bulk policies cannot be invoked through the public Owner action',async()=>{
 const f=fixture();for(const action of ['createWindows','protectWindows','convertBrowser','signoutAll','deleteAll','reset'])assert.match((await f.run({action,keyId:key,accessId:'Front-Pair',passcode:'0123',requestId})).error,/Owner app/);
 assert.equal(f.calls.length,0);assert.equal(f.notifications.length,0);
});
test('foreign keys never reach privileged notifications or mutation RPC',async()=>{
 for(const action of ['signout','passcode','delete']){const f=fixture({foreign:true});assert.ok((await f.run({action,keyId:key,passcode:'0123',requestId})).error);assert.equal(f.notifications.length,0);assert.equal(f.calls.length,0);}
});
test('ID-wide mutations notify only after success and receipt replays never retire a newer session',async()=>{
 for(const action of ['signout','passcode','delete'])for(const replayed of [false,true]){
  const f=fixture({replayed});const result=await f.run({action,keyId:key,passcode:action==='passcode'?'0123':undefined,requestId});assert.equal(result.error,undefined);assert.equal(result.replayed,replayed);assert.equal(f.calls[0].name,'manage_portable_id');assert.equal(f.calls[0].input.p_key,key);assert.equal(f.calls[0].input.p_request,requestId);assert.deepEqual(f.notifications,[key]);assert.equal(f.notified(),replayed?0:1);
 }
 for(const options of [{rpcError:true},{businessError:true}]){const f=fixture(options);assert.ok((await f.run({action:'passcode',keyId:key,passcode:'0123',requestId})).error);assert.equal(f.notified(),0);}
});
