import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as nodeCrypto from 'node:crypto';

const salon='00000000-0000-4000-8000-000000000001',key='00000000-0000-4000-8000-000000000002',scope=salon+':'+key;
function load(file,deps={},extra={}){
 const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{if(!(name in deps))throw Error('Unexpected dependency '+name);return deps[name];},Error,Request,Response,Headers,URL,URLSearchParams,AbortController,AbortSignal,Date,Map,Set,Buffer,crypto:nodeCrypto.webcrypto,setTimeout,clearTimeout,...extra});return exports;
}
function fixture({prepared=false,clientScope=scope,holdRead=false}={}){
 const jar=new Map([['kingpos-portable-pos-key-id',{name:'kingpos-portable-pos-key-id',value:key}],['kingpos-portable-pos-session',{name:'kingpos-portable-pos-session',value:'fixture-session'}]]),handlers=[],reads=[],commands=[],raw=[];
 if(prepared){jar.set('kingpos-workspace-device',{name:'kingpos-workspace-device',value:'00000000-0000-4000-8000-000000000003'});jar.set('reylumi-portable-device-secret',{name:'reylumi-portable-device-secret',value:'a'.repeat(64)});}
 const store={get:name=>jar.get(name),set:(name,value,options)=>{const row=typeof name==='object'?name:{name,value,...options};jar.set(row.name,row);}};
 const nextHeaders={cookies:async()=>store,headers:async()=>new Headers({cookie:'fixture=true'})};
 class Reply extends Response{
  constructor(body,init){super(body,init);const issued=new Map();this.cookies={set:(name,value,options)=>issued.set(name,{name,value,...options}),get:name=>issued.get(name)};}
  static json(value,init){return new Reply(JSON.stringify(value),init);}
 }
 const origin=load('lib/request-origin.ts');
 const route=load('app/api/pos/portable/device/route.ts',{'next/server':{NextResponse:Reply},'next/headers':nextHeaders,'node:crypto':nodeCrypto,'@/lib/request-origin':origin});
 const context=load('lib/app-local-portable-context-server.ts',{
  'server-only':{},'next/headers':nextHeaders,'@/app/pos/portable/actions':{getCurrentPortablePosSession:async()=>({salon_id:salon,key_id:key,capabilities:['portable.pos.use']})},'@/app/api/experience/offline-context/route':{},'./experience-offline-policy':{},'./app-local-portable-metadata':{},'./bounded-get':{runReadWithDeadline:async value=>value},'./receipt-brand-server':{},
 });
 const metadata=load('lib/app-local-portable-http-metadata.ts');
 const never=()=>{throw Error('Unexpected business handler');};
 const server=load('lib/app-local-portable-http-server.ts',{
  '@/lib/request-origin':origin,'server-only':{},'@/app/api/gift-cards/route':{POST:never},'@/app/api/rewards/route':{POST:never},'node:crypto':nodeCrypto,'next/headers':nextHeaders,'next/server':{NextRequest:Request,NextResponse:Reply},'./app-local-portable-context-server':context,'./app-local-portable-http-metadata':metadata,
  '@/app/api/pos/portable/workspace/route':{GET:never},'@/app/api/pos/portable/staff/route':{GET:never},'@/app/api/pos/portable/tickets/route':{GET:never},'@/app/api/pos/portable/waiting/route':{GET:never},'@/app/api/pos/connection/route':{GET:never},'@/app/api/pos/portable/offline-staff/route':{GET:never},'@/app/api/pos/portable/operations/route':{POST:never},'@/app/api/pos/portable/draft/route':{POST:never},
  '@/app/api/pos/portable/device/route':{GET:async()=>{handlers.push('GET');return route.GET();},POST:async request=>{handlers.push('POST');return route.POST(request);}},
 });
 const host={isNative:true,async read(name,args,options){
  reads.push(name);
  if(holdRead)await new Promise((resolve,reject)=>{options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});});
  return server.readAppLocalPortableHttpResource(name,args,{scope:options.scope,signal:options.signal});
 },async command(name,args,options){commands.push(name);const result=await server.runAppLocalPortableHttpCommand(name,args,new Request('https://reylumi.com/api/app-local/command',{method:'POST',headers:{origin:'https://reylumi.com'}}),options.scope);assert.equal(result.handled,true);return result.data;}};
 const client=load('lib/app-local-portable-http-client.ts',{'./app-local-host':{getAppLocalHost:()=>host},'./app-local-portable-http-metadata':metadata},{location:{href:'reylumi-app://bundle/index.html'}});
 const fetch=client.createAppLocalPortableHttpFetch({scope:()=>clientScope,host:()=>host,fetch:async(input,init)=>{raw.push({input:String(input),method:init?.method??'GET'});throw Error('A native resource must never fall through to custom-scheme fetch');}});
 const prepare=load('lib/portable-device-preparation.ts',{}, {fetch,navigator:{}});
 return{jar,handlers,reads,commands,raw,fetch,prepare:prepare.preparePortableDevice,server};
}

test('actual native prepare GET false -> existing POST -> GET true carries HttpOnly identity cookies without exposing them',async()=>{
 const f=fixture();await f.prepare();assert.deepEqual(f.handlers,['GET','GET','POST','GET']);assert.deepEqual(f.reads,['portable.http.device','portable.http.device','portable.http.device']);assert.deepEqual(f.commands,['portable.http.prepare-device']);assert.deepEqual(f.raw,[]);
 const device=f.jar.get('kingpos-workspace-device'),secret=f.jar.get('reylumi-portable-device-secret');assert.match(device.value,/^[a-f0-9-]{36}$/);assert.match(secret.value,/^[a-f0-9]{64}$/);assert.equal(device.httpOnly,true);assert.equal(secret.httpOnly,true);
 const read=await f.fetch('/api/pos/portable/device'),body=await read.text();assert.equal(body,'{"ok":true}');assert.equal(body.includes(device.value),false);assert.equal(body.includes(secret.value),false);assert.equal(read.headers.get('cache-control'),'private, no-store');
});

test('already prepared native device performs only the scoped GET and preserves its existing proof',async()=>{
 const f=fixture({prepared:true}),before=JSON.stringify([...f.jar]);await f.prepare();assert.deepEqual(f.handlers,['GET']);assert.deepEqual(f.commands,[]);assert.deepEqual(f.raw,[]);assert.equal(JSON.stringify([...f.jar]),before);
});

test('wrong native scope is rejected before either actual device handler or cookie mutation',async()=>{
 const f=fixture({clientScope:salon+':00000000-0000-4000-8000-000000000099'}),before=JSON.stringify([...f.jar]);await assert.rejects(f.prepare());assert.deepEqual(f.handlers,[]);assert.deepEqual(f.commands,[]);assert.deepEqual(f.raw,[]);assert.equal(JSON.stringify([...f.jar]),before);
});

test('native preparation read deadline aborts before any POST or device handler is run',async()=>{
 const f=fixture({holdRead:true});await assert.rejects(f.prepare(20),error=>/timed out/.test(error.message));assert.deepEqual(f.reads,['portable.http.device']);assert.deepEqual(f.handlers,[]);assert.deepEqual(f.commands,[]);assert.deepEqual(f.raw,[]);
});
