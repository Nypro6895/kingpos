import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import ts from 'typescript';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fixture(){
 const key=id(1),salon=id(2),generation=id(3),device=id(4),station=id(5),secret='a'.repeat(64),signature='b'.repeat(64),calls=[],writes=[];
 const cookies=new Map([['kingpos-portable-pos-key-id',key],['kingpos-portable-pos-session',signature],['kingpos-workspace-device',device],['reylumi-portable-device-secret',secret],['reylumi-portable-workstation',station+'.'+'c'.repeat(64)]]);
 const enrollment={device_id:device,secret_hash:crypto.createHash('sha256').update(secret).digest('hex'),generation,revoked_at:null};
 const service={rpc(name,args){calls.push({name,args});return{abortSignal:async()=>({error:null,data:name==='portable_workstation_command'?{id:station,salon_id:salon,key_id:key}:name==='admit_portable_native_customer'?{kind:'ready',workstationId:station,salonId:salon,generation:1}:{ok:true,role:'staff',replayed:false}})};},from(table){assert.equal(table,'portable_device_enrollments');const chain={select(){return chain},eq(){return chain},abortSignal(){return chain},maybeSingle:async()=>({error:null,data:enrollment})};return chain;}};
 const rawClient={rpc(name){return{abortSignal:async()=>({error:null,data:name==='get_portable_device_admission'?{generation,deviceId:device}:{key_id:key,salon_id:salon,capabilities:['portable.pos.use']}})};}};
 const modules={'server-only':{},'@/lib/request-origin':{effectiveRequestOrigin:request=>new URL(request.url).origin},'@/lib/portable-session-protocol':{supportsPortableSessionProtocol:()=>true},'@supabase/supabase-js':{createClient:()=>service},'next/headers':{cookies:async()=>({get:name=>cookies.has(name)?{value:cookies.get(name)}:undefined,set:(...args)=>writes.push(args),delete:(...args)=>writes.push(args)})},'node:crypto':crypto,'@/lib/supabase/server':{createSupabaseServerClient:()=>rawClient},'@/lib/portable-workstation-protocol':{}};
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-workstation-server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name]},process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture'}},Buffer,AbortSignal,URL,Request,Headers,Date,setTimeout,clearTimeout});
 const body=patch=>JSON.stringify({action:'enroll',scope:salon+':'+key,generation,requestId:id(6),at:Date.now(),customerSecret:'d'.repeat(64),...patch});
 const request=(raw,{origin='https://fixture.invalid',proofRaw=raw,proofSecret=secret}={})=>exports.handlePortableNativeCustomerRequest(new Request(origin+'/api/pos/portable/native-customer',{headers:{'x-reylumi-native-proof':crypto.createHmac('sha256',proofSecret).update('reylumi-native-customer:v1\n'+origin+'\n/api/pos/portable/native-customer\n'+proofRaw).digest('hex')}}),raw);
 return{body,request,calls,writes,enrollment,cookies,key,salon,generation,device,station};
}
test('only main-process body proof can delegate Customer; renderer body tampering, stale time, wrong registered device secret are rejected before SQL admission',async()=>{
 const f=fixture(),raw=f.body();
 await assert.rejects(f.request(raw,{proofSecret:'e'.repeat(64)}),error=>error.status===403);
 await assert.rejects(f.request(f.body({generation:id(99)}),{proofRaw:raw}),error=>error.status===403);
 await assert.rejects(f.request(f.body({at:Date.now()-120000})),error=>error.status===400);
 f.enrollment.secret_hash='f'.repeat(64);await assert.rejects(f.request(raw),error=>error.status===401);
 assert.equal(f.calls.some(call=>call.name==='admit_portable_native_customer'),false);assert.deepEqual(f.writes,[]);
});
test('native delegation derives station/device/credentials on server and returns minimal screen data without setting any shared cookie',async()=>{
 const f=fixture(),ready=await f.request(f.body());assert.equal(ready.kind,'ready');assert.equal(ready.workstationId,f.station);
 const call=f.calls.find(call=>call.name==='admit_portable_native_customer');assert.equal(call.args.p_workstation,f.station);assert.equal(call.args.p_key,f.key);assert.equal(call.args.p_device,f.device);assert.equal(call.args.p_generation,f.generation);
 assert.deepEqual(f.writes,[]);assert.equal(JSON.stringify(ready).includes('signature'),false);assert.equal(JSON.stringify(ready).includes('secret'),false);
});
test('stale native generation and swapped device cannot bootstrap a Customer; exact own-role exit preserves screen and cookies',async()=>{
 const f=fixture();await assert.rejects(f.request(f.body({generation:id(99)})),error=>error.status===401);
 f.enrollment.device_id=id(99);await assert.rejects(f.request(f.body()),error=>error.status===401);f.enrollment.device_id=f.device;
 const result=await f.request(f.body({action:'exit'}));assert.equal(result.ok,true);const call=f.calls.find(call=>call.name==='exit_portable_pos_role');assert.equal(call.args.p_key,f.key);assert.equal(call.args.p_generation,f.generation);assert.equal(call.args.p_request,id(6));assert.deepEqual(f.writes,[]);
});
