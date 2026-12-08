import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {pairFlowFixture} from './helpers/portable-pair-flow-fixture.mjs';
const salon='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000002',requestId='00000000-0000-4000-8000-000000000003';
function fixture(options={}){
 const calls=[],notifications=[],deadlines=[];let notified=0;const scale=options.scale??0.01;
 const signalFor=milliseconds=>{deadlines.push(milliseconds);return AbortSignal.timeout(Math.max(1,Math.ceil(milliseconds*scale)));};
 const client={from:()=>({select:()=>({eq(){return this;},async maybeSingle(){return{data:options.foreign?null:{id:key}};}})}),rpc(name,input){calls.push({name,input});return{async abortSignal(signal){assert.ok(signal instanceof AbortSignal);if(options.rpc)return options.rpc(input,calls.length,signal);return options.rpcError?{status:options.status,error:{message:'Retry later'}}:{data:options.businessError?{error:'Passcode must differ from the current passcode.'}:{pairs:[],replayed:!!options.replayed}};}};}};
 const modules={
  '@/lib/current-context':{getCurrentBusinessContext:async()=>({user:options.guest?null:{id:'owner'},salonId:options.changed?'other-salon':salon}),isSalonManageContext:()=>!options.portable},
  '@/lib/permissions':{requirePermission:async permission=>{assert.equal(permission,'salon_settings.manage');if(options.denied)throw Error('Permission denied');}},
  '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client},
  '@/lib/settings-target-context':{withSettingsTarget:async(id,run,mode)=>{assert.equal(id,salon);assert.equal(mode,'manage');return run();}},
  '@/lib/portable-workstation-server':{prepareOwnerConnectionNotification:async id=>{notifications.push(id);if(options.prepare)return options.prepare(id);return async()=>{notified++;if(options.hangNotify)await new Promise(()=>{});};}},
  'next/cache':{revalidatePath(){}},
 };
 const exports={};const code=ts.transpileModule(fs.readFileSync('app/pos/portable-pairs-actions.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,Error,AbortSignal:{timeout:signalFor},setTimeout:(callback,milliseconds)=>setTimeout(callback,Math.max(1,Math.ceil(milliseconds*scale))),clearTimeout,require:name=>{if(!modules[name])throw Error('Unexpected import '+name);return modules[name];}});
 return{run:input=>exports.managePortablePairAction(salon,input),calls,notifications,deadlines,notified:()=>notified};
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


test('an applied RPC with lost response returns unknown and explicit same-UUID SQL retry never revokes a newer session', {timeout:30000},async()=>{
 const db=await pairFlowFixture();try{
  const made=await db.manage('create',null,'owner-timeout','0012'),actualKey=made.pairs.find(row=>row.accessId==='owner-timeout').id,old=await db.enroll('owner-timeout','0012',db.id(5000),'a'.repeat(64));
  const f=fixture({scale:0.03,rpc:async(input,count,signal)=>{const data=await db.manage(input.p_action,input.p_key,input.p_access_id,input.p_passcode,input.p_salon,input.p_request);if(count===1)return new Promise((resolve,reject)=>{const fail=()=>reject(Error('Lost response after commit'));signal.addEventListener('abort',fail,{once:true});if(signal.aborted)fail();});return{data,error:null};}});
  const input={action:'signout',keyId:actualKey,requestId};const unknown=await f.run(input);assert.match(unknown.error,/could not be confirmed/);assert.equal(unknown.pairs,undefined);assert.equal(f.calls.length,1);assert.equal(f.notified(),0);assert.equal((await db.sql('select get_portable_device_admission($1,$2) as r',[actualKey,old.signature],'anon'))[0].r,null);
  const fresh=await db.enroll('owner-timeout','0012',db.id(5001),'b'.repeat(64));assert.ok(fresh.signature);const retry=await f.run(input);assert.equal(retry.error,undefined);assert.equal(retry.replayed,true);assert.deepEqual(f.calls.map(row=>row.input.p_request),[requestId,requestId]);assert.equal(f.notified(),0);assert.ok((await db.sql('select get_portable_device_admission($1,$2) as r',[actualKey,fresh.signature],'anon'))[0].r);assert.ok(f.deadlines.includes(12000));
 }finally{await db.close();}
});

test('RPC abort responses return unknown instead of success or notification',async()=>{
 const f=fixture({rpcError:true,status:0}),result=await f.run({action:'signout',keyId:key,requestId});assert.match(result.error,/could not be confirmed/);assert.equal(result.pairs,undefined);assert.equal(f.calls.length,1);assert.equal(f.notified(),0);
});

test('hanging post-commit notifier cannot block a successful ID revocation response',async()=>{
 const f=fixture({hangNotify:true}),result=await f.run({action:'signout',keyId:key,requestId});assert.equal(result.error,undefined);assert.deepEqual(result.pairs,[]);assert.equal(f.calls.length,1);assert.equal(f.notified(),1);
});

test('notification preparation that completes after its deadline is never delivered after revocation',async()=>{
 let resolve,delivered=0;const f=fixture({prepare:()=>new Promise(done=>{resolve=done;})}),result=await f.run({action:'signout',keyId:key,requestId});assert.equal(result.error,undefined);assert.equal(f.calls.length,1);resolve(async()=>{delivered++;});await new Promise(done=>setTimeout(done,10));assert.equal(delivered,0);assert.equal(f.notified(),0);
});

test('actual old-channel capture sets its own 8-second read abort and never sends before capture succeeds',async()=>{
 const source=ts.createSourceFile('server.ts',fs.readFileSync('lib/portable-workstation-server.ts','utf8'),ts.ScriptTarget.Latest,true),fn=source.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='prepareOwnerConnectionNotification').getText(source).replace('export async','async');
 const deadlines=[],exports={};let sent=0;const query={select(value){assert.equal(value,'*');return this;},eq(name,value){assert.equal(name,'key_id');assert.equal(value,key);return this;},abortSignal(signal){assert.ok(signal instanceof AbortSignal);return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('read aborted')),{once:true}));}};
 vm.runInNewContext(ts.transpileModule(fn+';exports.run=prepareOwnerConnectionNotification;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,serviceClient:()=>({from:name=>{assert.equal(name,'portable_workstations');return query;}}),AbortSignal:{timeout:milliseconds=>{deadlines.push(milliseconds);return AbortSignal.timeout(5);}},PortableWorkstationError:Error,notifyRetiredChannel:async()=>{sent++;}});
 const keepAlive=setTimeout(()=>{},100);try{await assert.rejects(exports.run(key));}finally{clearTimeout(keepAlive);}assert.deepEqual(deadlines,[8000]);assert.equal(sent,0);
});
