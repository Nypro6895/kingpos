import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function load(file,dependencies={},globals={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,structuredClone,setTimeout,clearTimeout,require:name=>{assert.ok(name in dependencies,name);return dependencies[name];},...globals});return exports;}
const {portableSyncFailure,validCounterAttentionPage}=load('lib/portable-counter-attention.ts');
const {DraftOutbox}=load('lib/pos-draft-outbox.ts');

test('sync failures distinguish sign-in, permission, conflict, storage, configuration, recovery and retryable availability',()=>{
 for(const[value,status,code]of [['Portable POS is logged out.',undefined,'auth_required'],['network failed',401,'auth_required'],['not allowed',undefined,'permission'],['receipt changed on another screen',undefined,'conflict'],['storage full',undefined,'storage'],['Offline check-in needs server configuration',undefined,'configuration'],['This work belongs to an earlier device registration. Review it before sending.',undefined,'recovery'],['fetch failed',undefined,'retryable'],['',429,'retryable'],['',503,'retryable']])assert.equal(portableSyncFailure(value,status).code,code,value);
});
test('malformed successful pages never replace the readable appointment snapshot',()=>{
 for(const data of [null,{},[],{ok:false,error:'unavailable'},{items:[],cursor:null,attentionCount:-1,requestCount:0,unreadCount:0},{items:[{id:'bad'}],cursor:null,attentionCount:0,requestCount:0,unreadCount:0}])assert.equal(validCounterAttentionPage(data),false);
 assert.equal(validCounterAttentionPage({items:[],cursor:null,attentionCount:0,requestCount:0,unreadCount:0}),true);
});
test('uncertain draft retries retain exact operation identity and payload while surfacing the saved retry reason',async()=>{
 const sent=[],saved=[];let attempt=0;
 const q=new DraftOutbox({version:4,id:()=> 'one-operation',authority:()=>({generation:'g',deviceId:'device'}),online:()=>true,persist:state=>saved.push(structuredClone(state)),send:async operation=>{sent.push(structuredClone(operation));return ++attempt===1?{kind:'retry',message:'Reply was lost; same operation will retry.'}:{kind:'ok',version:5};}});
 try{q.enqueue({total:25});await q.pump();assert.equal(q.state.retryMessage,'Reply was lost; same operation will retry.');assert.equal(q.state.head.id,'one-operation');await q.pump();assert.equal(q.pending,false);assert.equal(q.state.retryMessage,undefined);assert.deepEqual(sent[0],sent[1]);assert.ok(saved.some(x=>x.retryMessage));}finally{q.stop();}
});
test('auth-blocked drafts remain durable and cannot automatically retry or clear a conflict',async()=>{
 let sends=0;let persisted;
 const q=new DraftOutbox({version:1,id:()=> 'retained-operation',online:()=>true,persist:state=>{persisted=structuredClone(state);},send:async()=>{sends++;return{kind:'blocked',code:'auth_required',message:'Sign in with the original POS ID.'};}});
 try{q.enqueue({total:10});await q.pump();assert.equal(persisted.blockedCode,'auth_required');assert.equal(persisted.head.id,'retained-operation');await q.pump();assert.equal(sends,1);assert.equal(await q.flush(50),false);}finally{q.stop();}
 const restored=new DraftOutbox({version:1,restored:persisted,id:()=> 'new-id-must-not-be-used',online:()=>true,persist:()=>{},send:async()=>{throw Error('must stay blocked');}});
 try{assert.equal(restored.state.blockedCode,'auth_required');assert.equal(restored.state.head.id,'retained-operation');await restored.pump();}finally{restored.stop();}
});

test('installed native operation schema accepts new diagnostics without a binary update or changed operation identity',async()=>{
 let stored={id:'native-operation',scope:'salon:key',kind:'receipt',occurredAt:'2026-12-15T12:00:00Z',payload:{total:25},state:'pending'};
 const saved=[],requests=[];let status=401;
 const native={operations:{list:async()=>[structuredClone(stored)],save:async operation=>{assert.ok(!('errorCode'in operation));assert.ok(!('lastAttemptAt'in operation));saved.push(structuredClone(operation));stored=structuredClone(operation);}}};
 const ops=load('lib/portable-operations.ts',{
  './portable-device-storage':{portableDevice:()=>native,iosPortableDevice:()=>null},
  './portable-operation-generation':{operationAuthority:()=>undefined,operationNeedsRecovery:()=>false,OPERATION_RECOVERY_MESSAGE:'review registration'},
  './portable-counter-attention':{portableSyncFailure},
 },{window:{__reylumiPortableDevice:{},dispatchEvent:()=>{}},Event,navigator:{onLine:true},AbortSignal,fetch:async(url,options)=>{requests.push(JSON.parse(options.body));return status===401?new Response('{}',{status}):Response.json({kind:'ok',data:{ticketId:'native-ticket'}});}});
 await ops.syncPortableOperations('salon:key');assert.equal(stored.state,'attention');assert.match(stored.error,/Sign in/);assert.equal((await ops.listPortableOperations('salon:key'))[0].errorCode,'auth_required');
 status=200;await ops.retryPortableOperation('salon:key','native-operation');assert.equal(stored.state,'synced');assert.equal(requests.length,2);assert.equal(requests[0].id,requests[1].id);assert.deepEqual(requests[0].payload,requests[1].payload);assert.ok(saved.length>=3);
});

test('counter GET and viewed writes reject a changed cookie identity before reading or acknowledging salon data',async()=>{
 let current='["salon:key","generation","device"]',reads=0,views=0;
 const route=load('app/api/pos/portable/attention/route.ts',{
  '@/app/pos/portable/actions':{getPortableWorkspaceReadIdentity:async()=>current,portableCounterAttention:async()=>{reads++;return{items:[],attentionCount:0,requestCount:0,unreadCount:0,cursor:null};},portableViewCounterEvents:async()=>{views++;return{ok:true};}},
  '@/lib/portable-counter-attention':{portableSyncFailure},
  '@/lib/request-origin':{isSameOriginMutation:request=>request.headers.get('origin')==='http://fixture.invalid'},
 },{Response,URL,Request,AbortSignal});
 const headers={'x-reylumi-portable-identity':current,origin:'http://fixture.invalid','Content-Type':'application/json'};
 assert.equal((await route.GET(new Request('http://fixture.invalid/api/pos/portable/attention',{headers}))).status,200);assert.equal(reads,1);
 current='["other-salon:other-key","new-generation","other-device"]';
 const denied=await route.GET(new Request('http://fixture.invalid/api/pos/portable/attention',{headers}));assert.equal(denied.status,401);assert.equal((await denied.json()).code,'auth_required');assert.equal(reads,1);
 assert.equal((await route.POST(new Request('http://fixture.invalid/api/pos/portable/attention',{method:'POST',headers,body:JSON.stringify({ids:['00000000-0000-4000-8000-000000000001']})}))).status,401);assert.equal(views,0);
 assert.equal((await route.GET(new Request('http://fixture.invalid/api/pos/portable/attention?limit=31',{headers}))).status,400);
});
