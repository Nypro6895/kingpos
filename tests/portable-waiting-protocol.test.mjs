import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as nodeCrypto from 'node:crypto';

const salon='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000002',scope=salon+':'+key;
const source=file=>fs.readFileSync(file,'utf8');
const serial=value=>JSON.parse(JSON.stringify(value));
function loadText(text,deps={},extra={}) {
 const exports={};vm.runInNewContext(ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText,{
  exports,require:name=>{assert.ok(Object.hasOwn(deps,name),'Unexpected dependency '+name);return deps[name];},Error,Request,Response,Headers,URL,URLSearchParams,AbortController,Date,Map,Set,JSON,...extra,
 });return exports;
}
const load=(file,deps={},extra={})=>loadText(source(file),deps,extra);
function functions(file,names) {
 const ast=ts.createSourceFile(file,source(file),ts.ScriptTarget.Latest,true);
 return names.map(name=>{const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert.ok(node,'Original '+name);return node.getText(ast);}).join('\n')+'\nexport {'+names.join(',')+'};';
}
const queue=[
 {id:'visit-walkin',salonId:salon,customerId:'customer-a',customerName:'Walk-in',checkedInAt:'2026-12-10T20:00:00Z',queueKind:'visit',source:'walk_in'},
 {id:'visit-arrived',salonId:salon,customerId:'customer-b',customerName:'Arrived booking',checkedInAt:'2026-12-10T20:00:00Z',queueKind:'visit',appointmentId:'booking-arrived',source:'appointment'},
 {id:'booking:due',salonId:salon,customerId:'customer-c',customerName:'Due booking',checkedInAt:'2026-12-10T20:00:00Z',queueKind:'booking',appointmentId:'booking-due',source:'appointment'},
];
function fixture() {
 const calls={rpc:[],auth:[],scope:0,reads:[],forward:[],fallback:[]};
 const session={salon_id:salon,key_id:key,capabilities:['portable.pos.use','portable.book.view']};
 const state={locked:false,revoked:false};
 const jar=new Map([['kingpos-portable-pos-key-id',{value:key}],['kingpos-portable-pos-session',{value:'fixture-session'}]]);
 const nextHeaders={headers:async()=>new Headers({cookie:'private-fixture-cookie'}),cookies:async()=>({get:name=>name==='kingpos-portable-local-lock'&&state.locked?{value:'1'}:jar.get(name)})};
 const actions=loadText(functions('app/pos/portable/actions.ts',[
  'normalizePortableNumber','normalizePortableString','normalizePortableNullableString','normalizePortableRequestedService','normalizePortableRequestedServices','normalizePortableVisitSource','normalizePortableVisitStatus','normalizePortableWaitingVisit','normalizePortableWaitingVisits','getPortablePosDeskData','portableGetWaitingQueue',
 ]),{}, {
  PORTABLE_VISIT_SOURCES:new Set(['appointment','customer_screen','walk_in']),PORTABLE_VISIT_STATUSES:new Set(['cancelled','checkout','completed','in_service','waiting']),
  PORTABLE_POS_CAPABILITIES:{posUse:'portable.pos.use',turnAdjust:'portable.turn.adjust'},hasPortableCapability:(s,cap)=>s.capabilities.includes(cap),
  requirePortableCapability:async capability=>{calls.auth.push(capability);return {portableSession:session,keyId:key,signature:'server-signature',supabase:{rpc:async(name,args)=>{calls.rpc.push({name,args});return {data:queue,error:null};}}};},
  loadPortablePosDeskData:async()=>({salonId:salon,waitingVisits:[{id:'unsafe-baseline-row'}]}),
 });
 const metadata=load('lib/app-local-portable-metadata.ts');
 const context=load('lib/app-local-portable-context-server.ts',{
  'server-only':{},'next/headers':nextHeaders,'@/app/pos/portable/actions':{getCurrentPortablePosSession:async()=>{calls.scope++;return state.revoked?null:session;}},'@/app/api/experience/offline-context/route':{},'./experience-offline-policy':{},'./app-local-portable-metadata':metadata,'./bounded-get':{runReadWithDeadline:async value=>value},'./receipt-brand-server':{},
 });
 const otherGetter=async date=>({date});
 const workspace=load('lib/app-local-portable-server.ts',{
  'server-only':{},'node:crypto':nodeCrypto,'./app-local-portable-context-server':context,'@/app/pos/portable/actions':{...actions,getPortableCheckInData:otherGetter,getPortableBookData:otherGetter,getPortableTicketData:otherGetter,getPortableReportData:otherGetter},'./app-local-portable-metadata':metadata,'./bounded-get':{runReadWithDeadline:async value=>value},
 });
 const route=load('app/api/pos/portable/waiting/route.ts',{'next/server':{NextResponse:Response},'@/app/pos/portable/actions':actions});
 const httpMetadata=load('lib/app-local-portable-http-metadata.ts');
 const never=()=>{throw Error('Unrelated handler');};
 const http=load('lib/app-local-portable-http-server.ts',{
  '@/lib/request-origin':{},'server-only':{},'@/app/api/gift-cards/route':{},'@/app/api/rewards/route':{},'node:crypto':nodeCrypto,'next/headers':nextHeaders,'next/server':{NextRequest:Request,NextResponse:Response},'./app-local-portable-context-server':context,'./app-local-portable-http-metadata':httpMetadata,
  '@/app/api/pos/portable/workspace/route':{GET:never},'@/app/api/pos/portable/staff/route':{GET:never},'@/app/api/pos/portable/tickets/route':{GET:never},'@/app/api/pos/portable/waiting/route':{GET:request=>{calls.forward.push({url:request.url,cookie:request.headers.get('cookie')});return route.GET(request);}},'@/app/api/pos/connection/route':{GET:never},'@/app/api/pos/portable/offline-staff/route':{GET:never},'@/app/api/pos/portable/operations/route':{},'@/app/api/pos/portable/draft/route':{},'@/app/api/pos/portable/device/route':{},
 });
 const host={isNative:true,read:async(name,args,options)=>{calls.reads.push({name,args:serial(args),scope:options.scope});return http.readAppLocalPortableHttpResource(name,args,options);}};
 const client=load('lib/app-local-portable-http-client.ts',{'./app-local-host':{getAppLocalHost:()=>host},'./app-local-portable-http-metadata':httpMetadata},{location:{href:'reylumi-app://bundle/pos/portable'}});
 const fetch=client.createAppLocalPortableHttpFetch({scope:()=>scope,host:()=>host,fetch:async(...args)=>{calls.fallback.push(args);throw Error('Native waiting must not fall through to a custom-scheme URL');}});
 return {calls,state,actions,workspace,http,fetch,route};
}
const ids=rows=>rows.map(row=>row.id);

test('legacy waiting actions receive only real visit IDs while protocol 2 includes due bookings from the same authoritative queue',async()=>{
 const f=fixture();
 for(const method of ['getPortablePosDeskData','portableGetWaitingQueue']) {
  const rows=result=>method==='getPortablePosDeskData'?result.waitingVisits:result.data;
  assert.deepEqual(ids(rows(await f.actions[method]())),['visit-walkin','visit-arrived']);
  assert.deepEqual(ids(rows(await f.actions[method](1))),['visit-walkin','visit-arrived']);
  assert.deepEqual(ids(rows(await f.actions[method](2))),['visit-walkin','visit-arrived','booking:due']);
 }
 assert.equal(f.calls.rpc.length,6);assert.ok(f.calls.rpc.every(call=>call.name==='get_pos_portable_waiting_queue_v2'));
 assert.ok(f.calls.rpc.every(call=>call.args.p_key_id===key&&call.args.p_session_signature==='server-signature'));
});

test('app-local workspace negotiates protocol independently of date and retains legacy default with fresh capability admission',async()=>{
 const f=fixture();
 const legacy=await f.workspace.readAppLocalPortableResource('portable.workspace',{}, {scope});
 const modern=await f.workspace.readAppLocalPortableResource('portable.workspace',{protocol:'2'}, {scope});
 assert.deepEqual(ids(legacy.data.waitingVisits),['visit-walkin','visit-arrived']);
 assert.deepEqual(ids(modern.data.waitingVisits),['visit-walkin','visit-arrived','booking:due']);
 assert.notEqual(legacy.etag,modern.etag);assert.equal(f.calls.scope,2);
 assert.equal((await f.workspace.readAppLocalPortableResource('portable.book',{date:'2026-12-10'},{scope})).data.date,'2026-12-10');
 for(const [name,args]of [['portable.workspace',{protocol:2}],['portable.workspace',{protocol:'3'}],['portable.workspace',{protocol:'2026-12-10'}],['portable.workspace',{date:'2026-12-10'}],['portable.book',{protocol:'2'}],['portable.book',{date:'2'}]]) {
  await assert.rejects(f.workspace.readAppLocalPortableResource(name,args,{scope}),error=>error.status===400);
 }
 assert.equal(f.calls.scope,3,'Malformed filters cannot reach authentication or RPCs');
});

test('native relative waiting HTTP reads forward protocol 2 through the scoped host and actual route, never local URL fetch',async()=>{
 const f=fixture();const response=await f.fetch('/api/pos/portable/waiting?protocol=2');
 assert.equal(response.status,200);assert.deepEqual(ids((await response.json()).data),['visit-walkin','visit-arrived','booking:due']);
 assert.deepEqual(f.calls.reads,[{name:'portable.http.waiting',args:{protocol:'2'},scope}]);
 assert.deepEqual(f.calls.forward,[{url:'https://reylumi.com/api/pos/portable/waiting?protocol=2',cookie:'private-fixture-cookie'}]);
 assert.deepEqual(f.calls.fallback,[]);assert.equal(f.calls.scope,1);assert.equal(f.calls.auth.length,1);
 const legacy=await f.fetch('/api/pos/portable/waiting');assert.deepEqual(ids((await legacy.json()).data),['visit-walkin','visit-arrived']);
 assert.equal((await f.fetch('/api/pos/portable/waiting?protocol=1')).status,200);
});

test('unknown or duplicate native waiting filters reject before dispatch; invalid protocol rejects before Portable admission',async()=>{
 const f=fixture();
 for(const path of ['/api/pos/portable/waiting?protocol=2&protocol=1','/api/pos/portable/waiting?date=2026-12-10'])await assert.rejects(f.fetch(path),/Invalid POS filters/);
 assert.equal(f.calls.reads.length,0);
 await assert.rejects(f.fetch('/api/pos/portable/waiting?protocol=3'),error=>error.status===400);
 assert.equal(f.calls.scope,0);assert.equal(f.calls.forward.length,0);assert.deepEqual(f.calls.fallback,[]);
});

test('native waiting retains scope, lock and revoked-session checks before its authoritative queue can run',async()=>{
 const f=fixture();
 await assert.rejects(f.http.readAppLocalPortableHttpResource('portable.http.waiting',{protocol:'2'},{scope:salon+':00000000-0000-4000-8000-000000000099'}),error=>error.status===409);
 f.state.locked=true;await assert.rejects(f.fetch('/api/pos/portable/waiting?protocol=2'),error=>error.status===401);
 f.state.locked=false;f.state.revoked=true;await assert.rejects(f.fetch('/api/pos/portable/waiting?protocol=2'),error=>error.status===503);
 assert.deepEqual(f.calls.rpc,[]);assert.deepEqual(f.calls.forward,[]);assert.deepEqual(f.calls.fallback,[]);
});

test('current app-local POS renderer opts into protocol 2 while dated Book reads keep their existing filters',()=>{
 const calls=[];
 const {AreaView}=loadText(functions('components/app-local-portable-workspace.tsx',['AreaView']),{}, {
  React:{createElement:()=>null},useAppLocalResource:(scope,name,args)=>{calls.push({scope,name,args:serial(args)});return {data:null,loading:true};},
 });
 const context={context:{scope},portable:{devicePrepared:true}};
 AreaView({area:'pos',path:'/pos/portable',context});AreaView({area:'book',path:'/pos/portable/book?date=2026-12-10',context});
 assert.deepEqual(calls,[{scope,name:'portable.workspace',args:{protocol:'2'}},{scope,name:'portable.book',args:{date:'2026-12-10'}}]);
 const page=ts.createSourceFile('page.tsx',source('app/(app)/pos/portable/page.tsx'),ts.ScriptTarget.Latest,true);
 let initialRead;function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(page)==='getPortablePosDeskData')initialRead=node.arguments.map(arg=>arg.getText(page));ts.forEachChild(node,visit);}visit(page);
 assert.deepEqual(initialRead,['2'],'Hosted Portable initial read also opts into the new queue protocol');
});
