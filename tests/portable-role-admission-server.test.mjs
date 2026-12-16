import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import ts from 'typescript';
const localRequire=createRequire(import.meta.url);
const {MutableRequestCookiesAdapter,appendMutableCookies}=localRequire('next/dist/server/web/spec-extension/adapters/request-cookies');
const {RequestCookies}=localRequire('next/dist/compiled/@edge-runtime/cookies');
const {NextResponse}=localRequire('next/server');
const ids={key:'00000000-0000-4000-8000-000000000001',salon:'00000000-0000-4000-8000-000000000002',station:'00000000-0000-4000-8000-000000000003',g1:'00000000-0000-4000-8000-000000000004',g2:'00000000-0000-4000-8000-000000000005',device:'00000000-0000-4000-8000-000000000006',connection:'00000000-0000-4000-8000-000000000007',request:'00000000-0000-4000-8000-000000000008',document:'00000000-0000-4000-8000-000000000009'};
const signature='a'.repeat(64),customerSecret='b'.repeat(64),deviceSecret='c'.repeat(64),nonce='d'.repeat(64),oldTopic='portable-workstation:'+'e'.repeat(64),newTopic='portable-workstation:'+'f'.repeat(64);
const protocol={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-session-protocol.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:protocol});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
function fixture(options={}){
 const exports={},calls=[],rawCalls=[],writes=[],notifications=[];
 const jar=new Map([['kingpos-portable-pos-key-id',ids.key],['kingpos-portable-pos-session',signature],['kingpos-workspace-device',ids.device],['reylumi-portable-device-secret',deviceSecret],['reylumi-portable-workstation',ids.station+'.'+'1'.repeat(64)],['reylumi-customer-workstation',ids.station+'.'+customerSecret],['owner-cookie','independent-owner']]);
 const cookieStore=options.cookieStore??{get:key=>jar.has(key)?{value:jar.get(key)}:undefined,getAll:()=>[...jar].map(([name,value])=>({name,value})),set:(key,value)=>{writes.push(['set',key,value]);jar.set(key,value)},delete:key=>{writes.push(['delete',key]);jar.delete(key)}};
 const station={id:ids.station,salon_id:ids.salon,key_id:ids.key,draft_id:ids.key,label:'Synthetic counter',generation:7,event_sequence:8,topic:newTopic,writer_hash:'fixture',writer_device:ids.device,lease_until:null,heartbeat_at:null,dirty:false,pending:false,customer_hash:crypto.createHash('sha256').update(customerSecret).digest('hex'),latest_envelope:null,cart_id:null,revision:null,can_interact:true,connections:[],...options.station};
 const client={rpc(name,args){calls.push({name,args});return{async abortSignal(signal){assert.ok(signal instanceof AbortSignal);const result=options.rpc?await options.rpc(name,args):undefined;return result===undefined?{data:name==='portable_workstation_command'?station:{ok:true,role:args.p_role??(name.includes('customer')?'customer':'staff'),replayed:false},error:null}:{data:result,error:null};}}},from(table){const chain={select(){return chain},eq(){return chain},async single(){if(options.holdDraft)await options.holdDraft();return{data:{token:'private-fixture-draft-token',status:'draft',reset_at:null},error:null}},async maybeSingle(){if(options.hangNotification)return new Promise(()=>{});return{data:{topic:options.currentTopic??newTopic},error:null}},abortSignal(){return chain}};return chain},channel(topic){return{async httpSend(event,envelope){notifications.push({topic,event,envelope});if(options.hangSend)return new Promise(()=>{});if(options.rejectSend)throw Error('Synthetic relay offline');return{success:true}}}},async removeChannel(){}};
 const raw={rpc(name,args){rawCalls.push({name,args});return{async abortSignal(){return{data:name==='get_portable_device_admission'?(Object.hasOwn(options,'admission')?options.admission:{generation:options.staffGeneration??ids.g1,deviceId:ids.device}):{key_id:ids.key,salon_id:ids.salon,capabilities:['portable.pos.use'],access_id:'synthetic-counter'},error:null}}}}};
 const modules={'server-only':{},'@supabase/supabase-js':{createClient:()=>client},'next/headers':{cookies:async()=>cookieStore},'node:crypto':crypto,'@/lib/supabase/server':{createSupabaseServerClient:()=>raw},'@/lib/portable-session-protocol':protocol,'@/lib/portable-workstation-protocol':{validWorkstationPreview:()=>true,portableWorkstationSigningPayload:value=>JSON.stringify(value)},'@/lib/pos-settings':{getPublicPosDisplaySettingsByToken:async()=>({label:'Synthetic public settings'})},'@/app/pos/actions':{getCustomerDisplayServiceCatalog:async()=>({services:[]}),getPosLiveDraft:async()=>({ok:true,data:{token:'private-fixture-draft-token'}})}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-workstation-server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in modules,'Unexpected module '+name);return modules[name]},process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-service-fixture',PORTABLE_WORKSTATION_SIGNING_KEY:'synthetic-signing-fixture'}},Buffer,AbortSignal,URL,Request,Headers,Date,Uint8Array,TextEncoder,setTimeout,clearTimeout});
 return{exports,calls,rawCalls,writes,jar,station,notifications,cookieStore,request:input=>exports.handlePortableWorkstationRequest(new Request('https://synthetic.invalid/api/pos/workstation',{headers:{'x-forwarded-for':'198.51.100.1'}}),input)};
}
function actualRouteFixture(options={}){
 const initial=new Map([['kingpos-portable-pos-key-id',ids.key],['kingpos-portable-pos-session',signature],['kingpos-workspace-device',ids.device],['reylumi-portable-device-secret',deviceSecret],['reylumi-portable-workstation',ids.station+'.'+'1'.repeat(64)],['reylumi-customer-workstation',ids.station+'.'+customerSecret],['owner-cookie','independent-owner']]);
 for(const name of options.omitCookies??[])initial.delete(name);
 const cookieStore=MutableRequestCookiesAdapter.wrap(new RequestCookies(new Headers({cookie:[...initial].map(([name,value])=>name+'='+value).join('; ')}))),f=fixture({...options,cookieStore}),route={};
 const modules={'next/server':{NextResponse},'@/lib/request-origin':{isSameOriginMutation:request=>request.headers.get('origin')===new URL(request.url).origin},'@/lib/portable-workstation-server':f.exports};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/api/pos/workstation/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:route,require:name=>modules[name],Response,JSON});
 return{...f,initial,async run({method='GET',query='',input}={}){const request=new Request('https://synthetic.invalid/api/pos/workstation'+query,{method,headers:{Origin:'https://synthetic.invalid'},...(input?{body:JSON.stringify(input)}:{})}),response=await route[method](request),headers=new Headers(response.headers);appendMutableCookies(headers,cookieStore);return{status:response.status,body:await response.json(),cookies:headers.getSetCookie()};}};
}
const modernPair=(extra={})=>({action:'pairCredentials',accessId:'synthetic-counter',passcode:'0012',requestId:ids.request,secret:customerSecret,clientProtocol:3,roleAdmissionVersion:1,...extra});
const staffExit=(extra={})=>({action:'ownExit',role:'staff',requestId:ids.request,expectedStaff:{keyId:ids.key,generation:ids.g1},...extra});
const customerExit=(extra={})=>({action:'ownExit',role:'customer',requestId:ids.request,expectedCustomer:{workstationId:ids.station,generation:7},...extra});
const retired={id:ids.station,generation:7,event_sequence:8,topic:oldTopic};

test('service-only POS admission sends one exact PIN attempt and never invokes the user financial client',async()=>{
 const f=fixture({rpc:()=>({kind:'transfer_required',role:'staff',expectedGeneration:ids.g1})});
 await f.exports.admitPortablePosRole({accessId:'synthetic-counter',passcode:'0012',deviceId:ids.device,deviceSecret,label:'QA device',userAgent:'Fixture',requestId:ids.request,confirm:false,legacyResume:false});
 assert.equal(f.calls.length,1);assert.equal(f.rawCalls.length,0);assert.equal(f.calls[0].name,'admit_portable_pos_role');assert.equal(f.calls[0].args.p_request,ids.request);assert.equal(f.calls[0].args.p_legacy_resume,false);assert.equal(f.calls[0].args.p_confirm,false);assert.equal(f.calls[0].args.p_passcode,'0012');assert.deepEqual(f.writes,[]);
});

test('a committed signed preview survives relay failure; only delivery is deferred and no business ACK is invented',async()=>{
 const f=fixture({rejectSend:true});
 const result=await f.request({action:'preview',expectedStaff:{keyId:ids.key,generation:ids.g1},payload:{cartId:'relay-fixture',revision:'relay-revision',payload:{staffLines:[],subtotal:0,total:0,tax:0,tip:0,discount:0,totalBeforeTip:0}}});
 assert.equal(result.delivery,'deferred');assert.equal(result.envelope.kind,'preview');assert.equal(result.envelope.payload.cartId,'relay-fixture');assert.ok(result.envelope.signature);
 assert.deepEqual(f.calls.filter(call=>call.name==='portable_workstation_command').map(call=>call.args.p_action),['reserveEvent','commitEvent']);
 assert.equal(f.calls.some(call=>call.args?.p_input?.kind==='ack'),false);
 assert.equal(result.envelope.payload.accepted,undefined);
});

test('a hanging relay has a bounded deadline after commit; Customer intent remains an intent until staff ACK',async()=>{
 const f=fixture({hangSend:true}),started=Date.now();
 const result=await f.request({action:'intent',expectedCustomer:{workstationId:ids.station,generation:7},payload:{kind:'tip',id:ids.request,cartId:'relay-fixture',revision:'relay-revision',amount:5}});
 assert.ok(Date.now()-started<3500);assert.equal(result.delivery,'deferred');assert.equal(result.envelope.kind,'intent');assert.equal(result.envelope.payload.amount,5);assert.equal(result.envelope.payload.accepted,undefined);
 assert.ok(f.calls.some(call=>call.args?.p_action==='commitEvent'));assert.equal(f.calls.some(call=>call.args?.p_input?.kind==='ack'),false);
});
test('modern customer transfer challenge is successful structured data without role-cookie or bearer mutation',async()=>{
 const f=fixture({rpc:()=>({kind:'transfer_required',role:'customer',expectedConnection:ids.connection,expectedWorkstation:ids.station,expectedGeneration:7,deviceLabel:'Old kiosk',signature:'must-not-leak',retiredStation:retired})});const before=[...f.jar];
 const result=await f.request(modernPair());assert.equal(result.kind,'transfer_required');assert.equal(result.expectedConnection,ids.connection);assert.equal(result.expectedGeneration,7);assert.equal('signature'in result,false);assert.equal('retiredStation'in result,false);assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'admit_portable_customer_role');assert.equal(f.calls[0].args.p_expected_connection,null);assert.deepEqual([...f.jar],before);assert.deepEqual(f.writes,[]);
});
test('malformed transfer confirmation is rejected before PIN RPC or cookie changes',async()=>{
 for(const extra of [{transferConfirm:true},{transferConfirm:'true'},{roleAdmissionVersion:2}]){const f=fixture();await assert.rejects(f.request(modernPair(extra)),error=>[400,426].includes(error.status));assert.equal(f.calls.length,0);assert.deepEqual(f.writes,[]);}
});
test('confirmed customer admission privately binds only Customer and returns handoff plus safe session',async()=>{
 let f;f=fixture({rpc:(name)=>name==='admit_portable_customer_role'?{kind:'ready',role:'customer',data:{...f.station,signature:'must-not-leak'},handoffNonce:nonce,replayed:false}:undefined});
 const result=await f.request(modernPair({transferConfirm:true,transferExpectedConnection:ids.connection,transferExpectedWorkstation:ids.station,transferExpectedGeneration:7}));assert.equal(result.kind,'ready');assert.equal(result.entryHandoff.nonce,nonce);assert.equal(result.data.role,'customer');assert.equal(JSON.stringify(result).includes('must-not-leak'),false);assert.equal(JSON.stringify(result).includes('private-fixture-draft-token'),false);assert.equal(f.calls[0].args.p_confirm,true);assert.equal(f.calls[0].args.p_expected_connection,ids.connection);assert.equal(f.jar.get('kingpos-portable-pos-session'),signature);assert.equal(f.jar.get('owner-cookie'),'independent-owner');assert.deepEqual(f.writes.map(x=>x.slice(0,2)),[['set','reylumi-customer-workstation']]);
});
test('legacy Customer admission keeps its old response shape and never opts into transfer',async()=>{
 let f;f=fixture({rpc:name=>name==='enroll_portable_pair_customer'?f.station:undefined});const input=modernPair();delete input.roleAdmissionVersion;const result=await f.request(input);assert.equal(result.role,'customer');assert.equal('kind'in result,false);assert.equal('entryHandoff'in result,false);assert.equal(f.calls[0].name,'enroll_portable_pair_customer');
});
test('own POS exit uses HttpOnly proof and exact generation while preserving Owner and Customer cookies',async()=>{
 const f=fixture();const before=[...f.jar],result=await f.request(staffExit({actor:{role:'owner',keyId:ids.salon},signature:'forged',keyId:ids.salon}));assert.equal(result.ok,true);assert.equal(result.role,'staff');assert.equal(f.rawCalls.length,0);assert.equal(f.calls.length,1);assert.equal(f.calls[0].name,'exit_portable_pos_role');assert.equal(f.calls[0].args.p_key,ids.key);assert.equal(f.calls[0].args.p_signature,signature);assert.equal(f.calls[0].args.p_generation,ids.g1);assert.deepEqual([...f.jar],before);assert.deepEqual(f.writes,[]);
});
test('delayed old Customer exit response cannot clear a newer same-browser role cookie',async()=>{
 const started=deferred(),held=deferred();const f=fixture({rpc:async name=>{if(name==='exit_portable_customer_role'){started.resolve();return held.promise}}});const pending=f.request(customerExit());await started.promise;const freshSecret='9'.repeat(64);f.jar.set('reylumi-customer-workstation',ids.station+'.'+freshSecret);f.jar.set('kingpos-portable-pos-session','new-pos-signature');held.resolve({ok:true,role:'customer',replayed:false});const result=await pending;assert.equal(result.ok,true);assert.equal(f.calls[0].args.p_secret,customerSecret);assert.equal(f.calls[0].args.p_connection,null);assert.equal(f.calls[0].args.p_generation,7);assert.equal(f.jar.get('reylumi-customer-workstation'),ids.station+'.'+freshSecret);assert.equal(f.jar.get('kingpos-portable-pos-session'),'new-pos-signature');assert.deepEqual(f.writes,[]);
});
test('exit can replay after authority was removed without pre-reading or adopting another role',async()=>{
 const f=fixture({rpc:name=>name==='exit_portable_customer_role'?{ok:true,role:'customer',replayed:true}:undefined});const result=await f.request(customerExit());assert.equal(result.replayed,true);assert.equal(f.calls.length,1);assert.equal(f.calls[0].args.p_connection,null);assert.deepEqual(f.writes,[]);
});
test('missing exact role snapshots and forged Owner role never reach own-exit RPC',async()=>{
 for(const input of [staffExit({expectedStaff:undefined}),customerExit({expectedCustomer:undefined}),staffExit({role:'owner'}),staffExit({requestId:'bad'}),staffExit({expectedStaff:{keyId:ids.salon,generation:ids.g1}})]){const f=fixture();await assert.rejects(f.request(input),error=>[400,401,426].includes(error.status));assert.equal(f.calls.length,0);assert.deepEqual(f.writes,[]);}
});
test('old document generation cannot consume handoff using replacement shared POS cookies',async()=>{
 const f=fixture({staffGeneration:ids.g2});await assert.rejects(f.request({action:'consumeEntry',role:'staff',nonce,documentId:ids.document,expectedStaff:{keyId:ids.key,generation:ids.g1}}),error=>error.status===401);assert.equal(f.calls.length,0);assert.deepEqual(f.writes,[]);
});
test('staff document consume derives scope and credentials on server without cookie mutation',async()=>{
 const f=fixture();const result=await f.request({action:'consumeEntry',role:'staff',nonce,documentId:ids.document,expectedStaff:{keyId:ids.key,generation:ids.g1},scope:'forged',actor:{role:'owner'}});assert.equal(result.authorized,true);assert.equal(result.scope,ids.salon+':'+ids.key);assert.equal(result.generation,ids.g1);const rpc=f.calls.find(x=>x.name==='consume_portable_role_handoff');assert.equal(rpc.args.p_signature,signature);assert.equal(rpc.args.p_staff_generation,ids.g1);assert.equal(rpc.args.p_document,ids.document);assert.deepEqual(f.writes,[]);
});
test('Customer document consume checks old snapshot before accepting a replacement cookie and derives connection privately',async()=>{
 const old=fixture({station:{generation:8}});await assert.rejects(old.request({action:'consumeEntry',role:'customer',nonce,documentId:ids.document,expectedCustomer:{workstationId:ids.station,generation:7}}),error=>error.status===401);assert.equal(old.calls.some(x=>x.name==='consume_portable_role_handoff'),false);
 const f=fixture();const result=await f.request({action:'consumeEntry',role:'customer',nonce,documentId:ids.document,expectedCustomer:{workstationId:ids.station,generation:7},connectionId:ids.salon});assert.equal(result.authorized,true);assert.equal(result.scope,ids.salon+':'+ids.key);const rpc=f.calls.find(x=>x.name==='consume_portable_role_handoff');assert.equal(rpc.args.p_key,ids.key);assert.equal(rpc.args.p_secret,customerSecret);assert.equal(rpc.args.p_connection,null);assert.equal(rpc.args.p_customer_generation,7);assert.deepEqual(f.writes,[]);
});
test('confirmed nonreplayed role change notifies private old topic without exposing it; replay never broadcasts',async()=>{
 for(const replayed of [false,true]){const f=fixture({rpc:name=>name==='exit_portable_pos_role'?{ok:true,role:'staff',replayed,retiredStation:retired}:undefined});const result=await f.request(staffExit());assert.equal('retiredStation'in result,false);assert.equal(JSON.stringify(result).includes(oldTopic),false);assert.equal(f.notifications.length,replayed?0:1);if(!replayed){assert.equal(f.notifications[0].topic,oldTopic);assert.equal(f.notifications[0].envelope.kind,'revoked');assert.equal(f.notifications[0].envelope.payload.reason,'handover')}assert.deepEqual(f.writes,[]);}
});
test('notification hang is bounded and cannot turn confirmed exit into a failure',{timeout:5000},async()=>{
 const f=fixture({hangNotification:true,rpc:name=>name==='exit_portable_pos_role'?{ok:true,role:'staff',replayed:false,retiredStation:retired}:undefined});const began=Date.now(),result=await f.request(staffExit());assert.equal(result.ok,true);assert.ok(Date.now()-began<3500,'Post-commit notification must be bounded');assert.deepEqual(f.writes,[]);
});
test('Customer admission returns safe topic/verification metadata for missed-notification reconciliation',async()=>{
 const f=fixture({station:{latest_envelope:{payload:{token:'private-fixture-draft-token'}}}});const result=await f.request({action:'customerAdmission',expectedCustomer:{workstationId:ids.station,generation:7}});assert.equal(result.current.topic,newTopic);assert.equal(typeof result.current.verificationKey,'string');assert.equal(result.current.id,ids.station);assert.equal(result.current.generation,7);assert.equal(result.current.role,'customer');assert.equal(result.current.latestEnvelope,null);assert.equal(JSON.stringify(result).includes('private-fixture-draft-token'),false);
});

const actionSource=ts.createSourceFile('actions.ts',fs.readFileSync('app/pos/portable/actions.ts','utf8'),ts.ScriptTarget.Latest,true),actionText=actionSource.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='signInPortablePosAction').getText(actionSource);
function actionFixture(admission){
 const f=fixture({rpc:name=>name==='admit_portable_pos_role'?admission:undefined}),redirects=[];const module={...f.exports,getPortableWorkstationSession:async()=>({role:'staff',current:{id:ids.station},workstations:[]})};const context={exports:{},...protocol,randomUUID:crypto.randomUUID,Request,AbortSignal,URLSearchParams,process:{env:{}},readString:(form,key)=>form.get(key)??'',readPortableReturnTo:()=>'/pos/portable',createSupabaseServerClient:()=>({}),headers:async()=>new Headers(),cookies:async()=>f.cookieStore,cookieOptions:()=>({}),PORTABLE_POS_KEY_ID_COOKIE:'kingpos-portable-pos-key-id',PORTABLE_POS_SIGNATURE_COOKIE:'kingpos-portable-pos-session',PORTABLE_POS_REMEMBERED_ID_COOKIE:'remembered',redirect:target=>{redirects.push(target);throw Error('REDIRECT')},require:name=>{assert.equal(name,'@/lib/portable-workstation-server');return module}};vm.runInNewContext(ts.transpileModule(actionText,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);return{...f,redirects,run:form=>context.exports.signInPortablePosAction({},form)};
}
function form({modern=true,confirm=false}={}){const f=new FormData();f.set('access_id','synthetic-counter');f.set('passcode','0012');f.set('client_protocol','3');if(modern)f.set('transfer_request_id',ids.request);if(confirm){f.set('transfer_confirm','yes');f.set('transfer_expected_generation',ids.g1)}return f}
const readyStaff={kind:'ready',role:'staff',data:{key_id:ids.key,signature:'8'.repeat(64),access_id:'synthetic-counter'},handoffNonce:nonce,replayed:false};
test('POS action challenge never mutates cookies and confirmation preserves exact request/generation without auto-confirm',async()=>{
 const f=actionFixture({kind:'transfer_required',role:'staff',expectedGeneration:ids.g1,signature:'never-forward'}),result=await f.run(form());assert.equal(result.admission.kind,'transfer_required');assert.equal(result.transferRequestId,ids.request);assert.equal(f.calls[0].args.p_confirm,false);assert.equal(f.calls[0].args.p_legacy_resume,false);assert.deepEqual(f.writes,[]);assert.deepEqual(f.redirects,[]);assert.equal(JSON.stringify(result).includes('never-forward'),false);
 const c=actionFixture(readyStaff);await assert.rejects(c.run(form({confirm:true})),/REDIRECT/);assert.equal(c.calls[0].args.p_request,ids.request);assert.equal(c.calls[0].args.p_expected_generation,ids.g1);assert.equal(c.calls[0].args.p_confirm,true);assert.equal(new URL(c.redirects[0],'https://synthetic.invalid').searchParams.get('portable_handoff'),nonce);assert.equal(c.redirects[0].includes(readyStaff.data.signature),false);assert.equal(c.jar.get('kingpos-portable-pos-session'),readyStaff.data.signature);assert.equal(c.jar.get('reylumi-customer-workstation'),ids.station+'.'+customerSecret);assert.equal(c.redirects.length,1);
});
test('legacy POS PIN success only resumes exact proof and redirects with fresh UUID plus server-minted handoff',async()=>{
 const f=actionFixture(readyStaff);await assert.rejects(f.run(form({modern:false})),/REDIRECT/);assert.equal(f.calls[0].args.p_legacy_resume,true);assert.equal(f.calls[0].args.p_confirm,false);assert.match(f.calls[0].args.p_request,/^[a-f0-9-]{36}$/);const target=new URL(f.redirects[0],'https://synthetic.invalid');assert.equal(target.pathname,'/pos/portable');assert.equal(target.searchParams.get('portable_handoff'),nonce);assert.match(target.searchParams.get('portable_reentry'),/^[a-f0-9-]{36}$/);
 const occupied=actionFixture({kind:'transfer_required',role:'staff',expectedGeneration:ids.g1});const result=await occupied.run(form({modern:false}));assert.match(result.error,/already in use/);assert.equal(result.admission,undefined);assert.deepEqual(occupied.writes,[]);
});
test('workstation POST carries valid-PIN transfer challenge as HTTP200, retaining same-origin policy',async()=>{
 const f=fixture({rpc:()=>({kind:'transfer_required',role:'customer',expectedConnection:ids.connection,expectedWorkstation:ids.station,expectedGeneration:7})}),route={};const modules={'next/server':{NextResponse:{json:(value,init)=>new Response(JSON.stringify(value),{...init,headers:{'Content-Type':'application/json',...init?.headers}})}},'@/lib/request-origin':{isSameOriginMutation:request=>request.headers.get('origin')===new URL(request.url).origin},'@/lib/portable-workstation-server':f.exports};vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/api/pos/workstation/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:route,require:name=>modules[name],Response,JSON});
 const denied=await route.POST(new Request('https://synthetic.invalid/api/pos/workstation',{method:'POST',headers:{Origin:'https://other.invalid'},body:JSON.stringify(modernPair())}));assert.equal(denied.status,403);assert.equal(f.calls.length,0);const response=await route.POST(new Request('https://synthetic.invalid/api/pos/workstation',{method:'POST',headers:{Origin:'https://synthetic.invalid'},body:JSON.stringify(modernPair())}));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal((await response.json()).kind,'transfer_required');assert.deepEqual(f.writes,[]);
});

test('actual browser ownExit helper reaches exact server role RPC with stable request ID',async()=>{
 const f=fixture(),entry={},modules={'@/lib/app-local-host':{appLocalRequestId:crypto.randomUUID,getAppLocalHost:()=>({isNative:false})},'@/lib/portable-device-storage':{desktopDevice:()=>null},'@/lib/portable-native-platform':{portableNativePlatform:()=>null},'@/lib/portable-workstation-client':{workstationRequest:input=>f.request(input)},'@/lib/portable-session-reentry':{PORTABLE_REENTRY_PARAMETER:'portable_reentry'},'@/lib/portable-session-cache':{resetPortablePreparedSession:async()=>{}}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-browser-entry.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:entry,require:name=>{assert.ok(name in modules);return modules[name]},URL,Map,Set,Promise,Error});
 const authority={role:'staff',scope:ids.salon+':'+ids.key,expectedStaff:{keyId:ids.key,generation:ids.g1}};await entry.exitPortableBrowserRole(authority);await entry.exitPortableBrowserRole(authority);assert.equal(f.calls.length,2);assert.ok(f.calls.every(c=>c.name==='exit_portable_pos_role'));assert.equal(f.calls[0].args.p_request,f.calls[1].args.p_request);assert.equal(f.calls[0].args.p_signature,signature);assert.equal(f.calls[0].args.p_generation,ids.g1);assert.deepEqual(f.writes,[]);
});

test('an old Customer GET returning401 after a replacement cannot merge stale role cookies into the newer browser session',async()=>{
 const started=deferred(),release=deferred();const f=actualRouteFixture({holdDraft:async()=>{started.resolve();await release.promise;}});
 const pending=f.run({query:'?role=customer&expectedWorkstationId='+ids.station+'&expectedGeneration=7'});await started.promise;
 const newerCookie=ids.station+'.'+'9'.repeat(64);f.station.generation=8;release.resolve();const response=await pending;
 assert.equal(response.status,401);assert.deepEqual(response.cookies,[],'Next merges mutable cookies even on caught failure, so passive reads must not mutate them');
 const browser=new Map(f.initial);browser.set('reylumi-customer-workstation',newerCookie);for(const cookie of response.cookies){const[name,value]=cookie.split(';')[0].split('=');browser.set(name,value);}assert.equal(browser.get('reylumi-customer-workstation'),newerCookie);assert.equal(browser.get('owner-cookie'),'independent-owner');
});

test('delayed successful Customer and Staff reads emit no cookies that can restore an old ID or device',async()=>{
 for(const role of ['customer','staff']){
  const f=actualRouteFixture(),query=role==='customer'?'?role=customer&expectedWorkstationId='+ids.station+'&expectedGeneration=7':'?role=staff&expectedKeyId='+ids.key+'&expectedStaffGeneration='+ids.g1;
  const response=await f.run({query});assert.equal(response.status,200);assert.equal(response.body.role,role);assert.deepEqual(response.cookies,[]);
  // Delivery can occur after a later login has committed, even if the read
  // completed successfully before that login. HTTP arrival order is arbitrary.
  const browser=new Map(f.initial),fresh=[['reylumi-customer-workstation',ids.station+'.'+'9'.repeat(64)],['reylumi-portable-workstation',ids.station+'.'+'8'.repeat(64)],['kingpos-workspace-device',ids.document]];
  for(const[name,value]of fresh)browser.set(name,value);for(const cookie of response.cookies){const[name,value]=cookie.split(';')[0].split('=');browser.set(name,value);}for(const[name,value]of fresh)assert.equal(browser.get(name),value);
 }
});

test('passive GET and POST list/current never bootstrap missing device cookies; signed device identity stays server-derived',async()=>{
 for(const method of ['GET','POST'])for(const action of method==='POST'?['list','current']:['GET'])for(const admission of [{generation:ids.g1,deviceId:ids.device},null]){
  const f=actualRouteFixture({omitCookies:['kingpos-workspace-device',...(admission?[]:['reylumi-portable-workstation'])],admission});
  const response=await f.run({method,query:'?role=staff',...(method==='POST'?{input:{action}}:{})});assert.equal(response.status,200);assert.equal(response.body.role,'staff');assert.deepEqual(response.cookies,[]);
  const commands=f.calls.filter(call=>call.name==='portable_workstation_command');assert.ok(commands.length);assert.ok(commands.every(call=>/^[a-f0-9-]{36}$/.test(call.args.p_actor.deviceId)));if(admission)assert.ok(commands.every(call=>call.args.p_actor.deviceId===ids.device),'read-only device comes from signature-verified admission');
 }
});

test('POST list/current retains its staff-auth requirement and body generation fence without cookie side effects',async()=>{
 for(const action of ['list','current']){
  const stale=actualRouteFixture({staffGeneration:ids.g2}),rejected=await stale.run({method:'POST',input:{action,expectedStaff:{keyId:ids.key,generation:ids.g1}}});assert.equal(rejected.status,401);assert.deepEqual(rejected.cookies,[]);assert.equal(stale.calls.length,0,'Stale body snapshot is rejected before any workstation command');
  const customerOnly=actualRouteFixture({omitCookies:['kingpos-portable-pos-key-id','kingpos-portable-pos-session']}),denied=await customerOnly.run({method:'POST',input:{action}});assert.equal(denied.status,401);assert.deepEqual(denied.cookies,[]);assert.equal(customerOnly.calls.length,0,'A Customer cookie cannot adopt the staff read action');
 }
});

test('missing-device status and receipt-event requests cannot write session cookies or bypass the expected staff generation',async()=>{
 const expectedStaff={keyId:ids.key,generation:ids.g1},inputs=[
  {action:'staffAdmission',scope:ids.salon+':'+ids.key,generation:ids.g1},
  {action:'heartbeat',expectedStaff,dirty:false,pending:false},
  {action:'preview',expectedStaff,payload:{cartId:'existing-cart',revision:'same-operation',payload:{total:25}}},
  {action:'ack',expectedStaff,payload:{id:ids.request,cartId:'existing-cart',revision:'same-operation',accepted:true}},
 ];
 for(const input of inputs){
  const f=actualRouteFixture({omitCookies:['kingpos-workspace-device']}),result=await f.run({method:'POST',input});assert.equal(result.status,200,input.action);assert.deepEqual(result.cookies,[],input.action);assert.ok(f.calls.every(call=>call.args.p_actor?.deviceId===ids.device),'Server signature admission supplies the device; no new registration is created');
  const stale=actualRouteFixture({omitCookies:['kingpos-workspace-device'],staffGeneration:ids.g2}),denied=await stale.run({method:'POST',input});assert.equal(denied.status,input.action==='staffAdmission'?409:401,input.action);assert.deepEqual(denied.cookies,[]);assert.equal(stale.calls.length,0,'A stale generation cannot publish an event using replacement cookies');
 }
});

test('explicit legacy select still creates persistent device and writer cookies after a read-only bootstrap',async()=>{
 const f=actualRouteFixture({omitCookies:['kingpos-workspace-device','reylumi-portable-workstation'],admission:null});
 const read=await f.run({query:'?role=staff'});assert.equal(read.status,200);assert.equal(read.body.current,null);assert.deepEqual(read.cookies,[]);
 const selected=await f.run({method:'POST',input:{action:'select',workstationId:ids.station}});assert.equal(selected.status,200);assert.equal(selected.body.current.id,ids.station);
 assert.equal(selected.cookies.length,2);assert.ok(selected.cookies.some(cookie=>cookie.startsWith('kingpos-workspace-device=')));assert.ok(selected.cookies.some(cookie=>cookie.startsWith('reylumi-portable-workstation='+ids.station+'.')));
 const selectedDevice=f.cookieStore.get('kingpos-workspace-device').value,command=f.calls.find(call=>call.args.p_action==='select');assert.equal(command.args.p_actor.deviceId,selectedDevice);assert.equal(f.cookieStore.get('owner-cookie').value,'independent-owner');assert.equal(f.cookieStore.get('reylumi-customer-workstation').value,ids.station+'.'+customerSecret);
});

test('explicit correct-PIN Customer admission still sends its initial HttpOnly role cookie',async()=>{
 let f;f=actualRouteFixture({omitCookies:['reylumi-customer-workstation'],rpc:name=>name==='admit_portable_customer_role'?{kind:'ready',role:'customer',data:{...f.station},handoffNonce:nonce,replayed:false}:undefined});
 const response=await f.run({method:'POST',input:modernPair()});assert.equal(response.status,200);assert.equal(response.body.kind,'ready');assert.equal(response.cookies.length,1);assert.ok(response.cookies[0].startsWith('reylumi-customer-workstation='+ids.station+'.'+customerSecret+';'));assert.match(response.cookies[0],/HttpOnly/);
});
