import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as nodeCrypto from 'node:crypto';
const tick=()=>new Promise(r=>setImmediate(r));
function load(file,require=()=>({}),extra={}){
 const exports={};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,require,console,Buffer,Response,Request,Headers,URL,AbortSignal,TextEncoder,Uint8Array,Date,Map,Set,Event,Promise,JSON,crypto:nodeCrypto.webcrypto,structuredClone,atob,btoa,queueMicrotask,setTimeout,clearTimeout,...extra});return exports;
}
const requestOrigin=load('lib/request-origin.ts');
function clientFixture(){
 let generation=1,monotonic=1000,stamp=Date.now()-600000;
 const subscriptions=[],intervals=[],requests=[],storage=new Map();
 const surface={addEventListener(){},removeEventListener(){},dispatchEvent(){}};
 const benefits=load('lib/portable-benefits-events.ts',undefined,{window:surface});
 const protocol=load('lib/portable-session-protocol.ts');
 const workstationProtocol=load('lib/portable-workstation-protocol.ts');
 const lifecycle=load('lib/portable-session-lifecycle.ts',undefined,{window:surface});
 const desktopReceipt=load('lib/portable-desktop-receipt.ts',name=>name.endsWith('portable-device-storage')?{desktopDevice:()=>undefined}:{appLocalRequestId:()=>nodeCrypto.randomUUID(),validWorkstationPreview:()=>true},{window:surface});
 const descriptor=()=>({id:'00000000-0000-4000-8000-000000000500',role:'staff',generation,label:'Counter',topic:'topic-'+generation,staffOnline:true,customerPaired:true,canHandover:false,verificationKey:'fixture'});
 const client=load('lib/portable-workstation-client.ts',name=>name.endsWith('app-local-host')?{getAppLocalHost:()=>({isNative:false}),appLocalRequestId:()=>nodeCrypto.randomUUID()}
 :name.endsWith('supabase/browser')?{createSupabaseBrowserClient:()=>({channel(topic){subscriptions.push(topic);return{on(){return this;},subscribe(){return this;}};},removeChannel(){}})}
 :name.endsWith('portable-workstation-signature')?{verifyPortableWorkstationSignature:async()=>true}
 :name.endsWith('portable-benefits-events')?benefits
 :name.endsWith('portable-session-protocol')?protocol
 :name.endsWith('portable-workstation-protocol')?workstationProtocol
 :name.endsWith('portable-session-lifecycle')?lifecycle
 :name.endsWith('portable-desktop-receipt')?desktopReceipt
 :{workstationSignedBody:()=>'',validWorkstationPreview:()=>true},
 {window:surface,document:{...surface,visibilityState:'visible'},performance:{now:()=>monotonic},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  fetch:async(url,opts)=>{const input=opts?.body?JSON.parse(opts.body):null;requests.push({url,input});return Response.json({role:'staff',idSession:{keyId:'00000000-0000-4000-8000-000000000010',generation:'00000000-0000-4000-8000-000000000900'},current:descriptor(),serverNow:stamp});},
  setInterval:(callback,delay)=>{intervals.push({callback,delay});return intervals.length;},clearInterval(){}});
 return{client,subscriptions,intervals,requests,storage,descriptor,setGeneration:n=>generation=n,setMonotonic:n=>monotonic=n,setStamp:n=>stamp=n};
}
test('a successful staff heartbeat rejoins the new generation after an Owner-only channel rotation',async()=>{
 const f=clientFixture();const connection=f.client.connectPairedStaffReceipt({tip:()=>true,customer:()=>true,dismissCompleted(){}});
 await tick();assert.deepEqual(f.subscriptions,['topic-1']);f.setGeneration(2);
 f.intervals.find(x=>x.delay===10000).callback();await tick();await tick();
 assert.deepEqual(f.subscriptions,['topic-1','topic-2']);connection.close();
});
test('pair retries retain their request ID and secret before any response; a new code starts a new attempt',async()=>{
 const f=clientFixture();const first=await f.client.pendingCustomerPair('12345678'),retry=await f.client.pendingCustomerPair('12345678');
 assert.equal(first.requestId,retry.requestId);assert.equal(first.secret,retry.secret);assert.match(first.secret,/^[a-f0-9]{64}$/);
 const changed=await f.client.pendingCustomerPair('87654321');assert.notEqual(changed.requestId,first.requestId);assert.notEqual(changed.secret,first.secret);
 f.client.completeCustomerPair();assert.equal(f.storage.size,0);
});
test('Customer document identity is stable per module but does not come from copied session storage',async()=>{
 const a=clientFixture();await a.client.workstationRequest({action:'customerAdmission'});await a.client.workstationRequest({action:'intent',payload:{}});
 assert.equal(a.requests[0].input.windowId,a.requests[1].input.windowId);
 assert.equal(a.requests[0].input.windowId!==undefined,true);
 // A new document has its own module, independently of the shared enrollment cookie.
 const b=clientFixture();await b.client.workstationRequest({action:'pair'});await b.client.workstationRequest({action:'customerAdmission'});
 assert.equal(b.requests[0].input.windowId,undefined);
 assert.notEqual(a.requests[0].input.windowId,b.requests[1].input.windowId);
});
test('server clock calibration accepts current frames on a slow device and still rejects expired or future frames',async()=>{
 const f=clientFixture();const server=Date.now()-600000;f.setStamp(server);await f.client.workstationRequest();
 const frame={version:1,workstationId:f.descriptor().id,generation:1,sequence:1,kind:'presence',messageId:'fixture',issuedAt:server,expiresAt:server+30000,payload:{online:true},signature:'fixture'};
 assert.equal(await f.client.verifyWorkstationEnvelope(frame,f.descriptor()),true);
 f.setMonotonic(32000);assert.equal(await f.client.verifyWorkstationEnvelope(frame,f.descriptor()),false);
 f.setMonotonic(1000);assert.equal(await f.client.verifyWorkstationEnvelope({...frame,issuedAt:server+60000,expiresAt:server+90000},f.descriptor()),false);
});
function authorityFixture(){
 const generation=load('lib/portable-operation-generation.ts');
 const proof=load('lib/portable-operation-recovery.server.ts',name=>name==='server-only'?{}:name==='node:crypto'?nodeCrypto:generation,{process:{env:{PORTABLE_OPERATION_RECOVERY_KEY:'isolated-test-key-not-a-provider-credential'}}});
 return{generation,proof};
}
const operation=()=>({id:'00000000-0000-4000-8000-000000000901',scope:'salon:key',kind:'receipt',occurredAt:'2026-11-30T20:00:00Z',payload:{total:25,lines:[{serviceLabel:'Fixture',total:25}]},state:'pending',enrollmentGeneration:'old-generation',originDeviceId:'same-device'});
test('recovery proof binds the exact original item, registration, device and expiry',()=>{
 const {generation,proof}=authorityFixture(),item=operation(),authority={generation:'new-generation',deviceId:'same-device'},now=1000000;
 const approval=proof.authorizeOperationRecovery(item,authority,now);const approved={...item,recoveryApproval:approval};
 assert.equal(proof.verifyOperationRecovery(approved,authority,now),true);
 assert.equal(proof.verifyOperationRecovery({...approved,payload:{total:999}},authority,now),false);
 assert.equal(proof.verifyOperationRecovery({...approved,id:'other-id'},authority,now),false);
 assert.equal(proof.verifyOperationRecovery(approved,{...authority,deviceId:'other-device'},now),false);
 assert.equal(proof.verifyOperationRecovery(approved,{...authority,generation:'later-generation'},now),false);
 assert.equal(proof.verifyOperationRecovery(approved,authority,now+600001),false);
 assert.equal(generation.operationNeedsRecovery(item,authority),true);
 assert.equal(generation.operationNeedsRecovery(approved,authority),false);
 assert.equal(generation.canonicalOperation({...item,payload:{b:1,a:2}}),generation.canonicalOperation({...item,payload:{a:2,b:1}}));
});
test('retired and pre-migration items stay on disk and cannot silently upload; explicit recovery keeps their IDs and values',async()=>{
 const {generation,proof}=authorityFixture();const authority={generation:'new-generation',deviceId:'same-device'};generation.registerOperationAuthority('salon:key',authority.generation,authority.deviceId);
 let item=operation();const original=JSON.stringify(item.payload),requests=[];
 const uploader=load('lib/portable-operations.ts',name=>name.endsWith('portable-operation-generation')?generation:{portableDevice:()=>({operations:{list:async()=>[item],save:async value=>{item=value;}}}),iosPortableDevice:()=>null},
 {navigator:{onLine:true},window:{dispatchEvent(){}},fetch:async(url,opts)=>{const body=JSON.parse(opts.body);requests.push(body);if(body.action==='authorizeRecovery')return Response.json({recoveryApproval:proof.authorizeOperationRecovery(body,authority)});assert.equal(proof.verifyOperationRecovery(body,authority),true);return Response.json({kind:'ok',data:{fixture:true}});}});
 await uploader.syncPortableOperations(item.scope);assert.equal(requests.length,0);assert.equal(item.state,'attention');assert.equal(item.id,operation().id);assert.equal(JSON.stringify(item.payload),original);
 await uploader.recoverPortableOperation(item.scope,item.id);assert.equal(requests.length,2);assert.equal(item.state,'synced');assert.equal(item.id,operation().id);assert.equal(item.enrollmentGeneration,'old-generation');assert.equal(JSON.stringify(item.payload),original);
 item={...operation(),enrollmentGeneration:undefined,originDeviceId:undefined};requests.length=0;await uploader.syncPortableOperations(item.scope);assert.equal(requests.length,0);assert.equal(item.state,'attention');
});
test('newly created offline items carry registration authority and use the normal uploader',async()=>{
 const {generation}=authorityFixture();generation.registerOperationAuthority('salon:key','current','device');const items=[],sent=[];const navigator={onLine:false};
 const uploader=load('lib/portable-operations.ts',name=>name.endsWith('portable-operation-generation')?generation:{portableDevice:()=>({operations:{list:async()=>items,save:async value=>{const i=items.findIndex(x=>x.id===value.id);if(i<0)items.push(value);else items[i]=value;}}}),iosPortableDevice:()=>null},
 {navigator,window:{dispatchEvent(){}},fetch:async(_,opts)=>{sent.push(JSON.parse(opts.body));return Response.json({kind:'ok',data:{}});}});
 const created=await uploader.savePortableOperation('salon:key','receipt',{total:25});assert.equal(created.enrollmentGeneration,'current');assert.equal(created.originDeviceId,'device');assert.equal(sent.length,0);
 navigator.onLine=true;await uploader.syncPortableOperations('salon:key');assert.equal(sent.length,1);assert.equal(items[0].state,'synced');
});
test('legacy draft import keeps its source and operation ID, and completes safely after an interrupted archive write',()=>{
 const recovery=load('lib/portable-legacy-recovery.ts');const source={schema:1,savedAt:100,outbox:{schema:1,version:4,head:{id:'original-request',payload:{total:25}},next:null},recovery:{lines:[{total:25}]}};
 const map=new Map([['old-1',JSON.stringify(source)],['old-2',JSON.stringify({...source,savedAt:200})]]);let failed=true;
 const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>{if(k==='old-1'&&failed)throw Error('Disk full');map.set(k,v);}};
 const candidates=recovery.legacyDraftCandidates(storage,['old-1','old-2']);assert.equal(candidates.length,2,'ambiguity is returned for explicit selection');
 assert.throws(()=>recovery.importLegacyDraft(storage,'new',candidates[0]),/Disk full/);assert.equal(map.get('old-1'),JSON.stringify(source));
 failed=false;recovery.finishLegacyDraftImport(storage,'new');const target=JSON.parse(map.get('new')),old=JSON.parse(map.get('old-1'));
 assert.equal(target.outbox.head.id,'original-request');assert.equal(old.outbox.head.id,'original-request');assert.equal(old.importedTo,'new');assert.equal(target.importedFrom,'old-1');
 assert.equal(recovery.legacyDraftCandidates(storage,['old-1','old-2']).length,1);assert.throws(()=>recovery.importLegacyDraft(storage,'new',candidates[1]),/already has saved work/);
});
test('DraftOutbox adds authority to new requests without rewriting a retained in-flight request',async()=>{
 const {DraftOutbox}=load('lib/pos-draft-outbox.ts');const sent=[];const old={id:'retained-id',expectedVersion:4,payload:{total:25},enrollmentGeneration:'old',originDeviceId:'device',occurredAt:'2026-11-30T20:00:00Z'};
 const outbox=new DraftOutbox({version:4,restored:{schema:1,version:4,head:old,next:null,blocked:null},authority:()=>({generation:'new',deviceId:'device'}),persist(){},id:()=> 'new-id',online:()=>true,send:async item=>{sent.push(item);return {kind:'blocked',message:'fixture stop'};}});
 await outbox.pump();assert.equal(sent[0].id,'retained-id');assert.equal(sent[0].enrollmentGeneration,'old');outbox.stop();
});
test('device identity is acknowledged before enrollment and remains stable on retry; preparation rejects other origins',async()=>{
 const jar=new Map();class Reply extends Response{constructor(body,init){super(body,init);this.issued=[];this.cookies={set:(name,value,options)=>this.issued.push({name,value,options})};}static json(value,init){return new Reply(JSON.stringify(value),init);}}
 const route=load('app/api/pos/portable/device/route.ts',name=>name==='next/server'?{NextResponse:Reply}:name==='next/headers'?{cookies:async()=>({get:name=>jar.has(name)?{value:jar.get(name)}:undefined})}:name.endsWith('request-origin')?requestOrigin:nodeCrypto);
 const request=()=>new Request('https://fixture.example/api/pos/portable/device',{method:'POST',headers:{origin:'https://fixture.example'}});
 const first=await route.POST(request());assert.equal(first.status,200);assert.equal(first.issued.length,2);assert.deepEqual(await first.json(),{ok:true});
 for(const cookie of first.issued){assert.equal(cookie.options.httpOnly,true);assert.equal(cookie.options.secure,true);jar.set(cookie.name,cookie.value);}
 const second=await route.POST(request());assert.equal(second.issued.length,0,'a retry does not allocate a different identity');
 const blocked=await route.POST(new Request('https://fixture.example/api/pos/portable/device',{method:'POST',headers:{origin:'https://other.example'}}));assert.equal(blocked.status,403);assert.equal(blocked.issued.length,0);
});
test('old iOS binaries receive an update requirement before migrating or writing newer authority metadata',async()=>{
 let protocol=undefined,migrations=0;const surface={dispatchEvent(){}};
 const device={version:1,platform:'ios',storage:{get:()=>null,set(){},remove(){}},request:async()=>({ok:true,scope:'salon:key',prepared:true,offlineReady:true,storage:'native',expiresAt:new Date(Date.now()+600000).toISOString(),connectionProtocol:protocol})};
 const native=load('lib/portable-native-client.ts',name=>name.endsWith('portable-device-storage')?{nativePortableDevice:()=>device,expectedPortableNativePlatform:()=>'ios'}:{migratePortableOperationsToNative:async()=>{migrations++;}},{window:surface});
 await assert.rejects(()=>native.preparePortableNativeStorage('salon:key'),/Install the latest Reylumi update/);assert.equal(migrations,0);
 protocol=2;await native.preparePortableNativeStorage('salon:key');assert.equal(migrations,1);
});
test('the bundled Portable gateway carries both identity cookies privately and retains its scope check',async()=>{
 const jar=new Map(),scope='00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000010';let scopeChecks=0;
 class Reply extends Response{constructor(body,init){super(body,init);const issued=new Map();this.cookies={set:(name,value,options)=>issued.set(name,{name,value,...options}),get:name=>issued.get(name)};}static json(value,init){return new Reply(JSON.stringify(value),init);}}
 const nextHeaders={cookies:async()=>({get:name=>jar.get(name),set:cookie=>jar.set(cookie.name,cookie)}),headers:async()=>new Headers()};
 const prepare=load('app/api/pos/portable/device/route.ts',name=>name==='next/server'?{NextResponse:Reply}:name==='next/headers'?nextHeaders:name.endsWith('request-origin')?requestOrigin:nodeCrypto);
 const metadata=load('lib/app-local-portable-http-metadata.ts');
 const server=load('lib/app-local-portable-http-server.ts',name=>name==='server-only'?{}:name==='node:crypto'?nodeCrypto:name==='next/server'?{NextResponse:Reply,NextRequest:Request}:name==='next/headers'?nextHeaders:name.endsWith('request-origin')?requestOrigin:name.endsWith('app-local-portable-context-server')?{requireAppLocalPortableScope:async value=>{scopeChecks++;if(value!==scope)throw Error('scope mismatch');}}:name.endsWith('app-local-portable-http-metadata')?metadata:name.endsWith('/api/pos/portable/device/route')?prepare:{});
 const request=new Request('https://fixture.example/api/app-local/command',{method:'POST',headers:{origin:'https://fixture.example'}});
 const result=await server.runAppLocalPortableHttpCommand('portable.http.prepare-device',{input:{}},request,scope);
 assert.equal(result.status,200);assert.equal(scopeChecks,1);assert.equal(jar.size,2);assert.equal(jar.get('reylumi-portable-device-secret').httpOnly,true);
 assert.equal(result.data.body,JSON.stringify({ok:true}));assert.equal(result.data.body.includes(jar.get('reylumi-portable-device-secret').value),false);
 await assert.rejects(()=>server.runAppLocalPortableHttpCommand('portable.http.prepare-device',{input:{}},request,'wrong'),/scope mismatch/);
});
test('bundled Portable bootstrap retains the generation, device and eligible legacy draft tokens',async()=>{
 const metadata=load('lib/app-local-portable-metadata.ts'),salon='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000010',scope=salon+':'+key;
 const session={salon_id:salon,key_id:key,salon_name:'Fixture salon',salon_timezone:'America/Chicago',capabilities:['portable.pos.use'],enrollment_generation:'generation-v2',device_id:'fixture-device',legacy_draft_tokens:['retired-fixture-token']};
 const jar=new Map([['kingpos-portable-pos-key-id',key],['kingpos-portable-pos-session','fixture-signature'],['kingpos-workspace-device','fixture-device']]);
 const grant={kind:'portable',salonId:salon,workspaceId:key,scope,grantRevision:'fixture-revision',localCommands:true};
 // Exercise the real brand loader; only its optional external contact lookup is unavailable.
 const receiptBrand=load('lib/receipt-brand-server.ts',name=>name==='server-only'?{}:{marketServiceClient:()=>({from(){throw Error('Optional contact lookup unavailable in this fixture.');}})});
 const context=load('lib/app-local-portable-context-server.ts',name=>name==='server-only'?{}:name==='next/headers'?{cookies:async()=>({get:k=>jar.has(k)?{value:jar.get(k)}:undefined}),headers:async()=>new Headers()}:name.endsWith('/pos/portable/actions')?{getCurrentPortablePosSession:async()=>session}:name.endsWith('/api/experience/offline-context/route')?{GET:async()=>Response.json(grant)}:name.endsWith('experience-offline-policy')?{getExperienceOfflinePath:path=>path,isExperienceOfflineGrant:()=>true}:name.endsWith('app-local-portable-metadata')?metadata:name.endsWith('receipt-brand-server')?receiptBrand:{runReadWithDeadline:async value=>value});
 const data=await context.readAppLocalPortableContext('/pos/portable','fixture-bundle-generation-0001',new Headers());
 assert.equal(data.portable.enrollmentGeneration,session.enrollment_generation);assert.equal(data.portable.deviceId,session.device_id);assert.equal(data.portable.legacyDraftTokens[0],'retired-fixture-token');
});
