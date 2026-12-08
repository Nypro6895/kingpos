import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {launchPortableTestBrowser,portableTestBrowserEngine} from './helpers/portable-test-browser.mjs';
import ts from 'typescript';
import {build} from 'esbuild';

const ORIGIN='https://portable-worker.example',PREFIX='reylumi-offline-pos-v1-',INDEX=PREFIX+'index',META=ORIGIN+'/__experience-offline__/pos';
const ASSET_CACHE='reylumi-offline-assets-v1-fixture-build-0001',ASSET='/_next/static/chunks/portable-0123456789abcdef.js';
const ASSET_BODY='globalThis.portableFixture = true;',HASH=createHash('sha256').update(ASSET_BODY).digest('hex');
const oldGeneration='device-generation-old0001',newGeneration='device-generation-new0002';
const absolute=value=>new URL(typeof value==='string'?value:value.url,ORIGIN).href;
function grant(path='/pos/portable',options={}){return{version:1,path,scope:'salon:old-id',scopes:['salon:old-id'],viewerId:null,workspaceId:'old-id',salonId:'salon',grantRevision:'old-revision',generation:oldGeneration,issuedAt:Date.now()-1000,expiresAt:Date.now()+3600000,kind:'portable',localCommands:true,...options};}
const identity=value=>JSON.stringify([value.viewerId,value.scope,value.generation]);
function html(value,label='prepared'){return '<!doctype html><html><head><style id="reylumi-offline-guard"></style><script id="reylumi-offline-bootstrap"></script><script id="reylumi-offline-boot">null</script></head><body data-experience-offline-scope="'+value.scope+'">'+label+'</body></html>';}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}
function fixture(){
 const stores=new Map(),listeners=new Map(),messages=[],requests=[];
 const caches={async open(name){if(!stores.has(name))stores.set(name,new Map());const rows=stores.get(name);return{async match(key){return rows.get(absolute(key))?.clone();},async put(key,response){rows.set(absolute(key),response.clone());},async keys(){return[...rows.keys()].map(url=>({url}));}};},async keys(){return[...stores.keys()];},async delete(name){return stores.delete(name);}};
 let handle=async url=>{if(url.pathname==='/api/experience/offline-context')return new Response('',{status:503});return new Response('fresh online document');};
 const self={registration:{scope:ORIGIN+'/pos/'},location:{origin:ORIGIN},navigator:{onLine:true},clients:{async matchAll(){return[{postMessage:value=>messages.push(value)}];},async claim(){}},async skipWaiting(){},addEventListener:(name,listener)=>listeners.set(name,listener)};
 const context={self,caches,URL,Response,Headers,Request,AbortSignal,TextEncoder,crypto:webcrypto,fetch:async (input,init)=>{const url=new URL(absolute(input));requests.push(url.href);return handle(url,input,init);}};
 vm.runInNewContext(fs.readFileSync('public/experience-offline-worker.js','utf8'),context);self.installExperienceOfflineShell();
 async function writeMeta(value){await(await caches.open(INDEX)).put(META,Response.json(value));}
 async function meta(){return(await(await caches.open(INDEX)).match(META))?.json();}
 async function seed(path,value,label='old prepared document',cacheName=PREFIX+'page-'+stores.size){
  await(await caches.open(ASSET_CACHE)).put(ASSET,new Response(ASSET_BODY,{headers:{'x-reylumi-sha256':HASH,'x-reylumi-bytes':String(Buffer.byteLength(ASSET_BODY))}}));
  await(await caches.open(cacheName)).put(path,new Response(html(value,label)));
  const previous=await meta()||{entries:{},revisions:{}};
  previous.entries[path]={cache:cacheName,assetCache:ASSET_CACHE,grant:value,authorityPath:value.path,assets:[absolute(ASSET)],preparedAt:Date.now(),bytes:200};
  const family=value.kind==='portable'?'portable':'base';previous.revisions[family]=value.grantRevision;previous.identity=identity(value);
  await writeMeta(previous);return cacheName;
 }
 async function message(data){const work=[];let result;listeners.get('message')({data,ports:[{postMessage:value=>{result=value;}}],waitUntil:value=>work.push(value)});await Promise.all(work);return result;}
 async function request(path,{method='GET',mode='navigate',headers={}}={}){const work=[];let response;listeners.get('fetch')({request:{url:absolute(path),method,mode,headers:new Headers(headers)},respondWith:value=>{response=value;},waitUntil:value=>work.push(value)});if(!response)return{intercepted:false};const value=await response;await Promise.all(work);return{intercepted:true,response:value};}
 function prepare(value){handle=async url=>{
  if(url.pathname==='/api/experience/offline-context')return Response.json(value);
  if(url.pathname==='/api/experience/offline-assets')return Response.json({version:'fixture-build-0001',assets:[ASSET],files:[{path:ASSET,bytes:Buffer.byteLength(ASSET_BODY),sha256:HASH}],totalBytes:Buffer.byteLength(ASSET_BODY)});
  if(url.pathname.startsWith('/_next/static/'))return new Response(ASSET_BODY);
  return new Response(html(value,'fresh prepared document'));
 };}
 return{self,caches,stores,messages,requests,seed,meta,writeMeta,message,request,prepare,restart:()=>self.installExperienceOfflineShell(),setFetch:value=>{handle=value;}};
}

test('online Portable navigation reads current cookies from the server instead of the old prepared ID',async()=>{
 const f=fixture();await f.seed('/pos/portable',grant());
 const result=await f.request('/pos/portable');assert.equal(await result.response.text(),'fresh online document');
 assert.deepEqual(f.requests,[absolute('/pos/portable')]);assert.deepEqual(f.messages,[]);
});

test('regular Portable offline/recoverable-network fallback keeps the complete prepared document',async()=>{
 for(const offline of [true,false]){const f=fixture();await f.seed('/pos/portable',grant());f.self.navigator.onLine=!offline;f.setFetch(async()=>{throw Error('network unavailable');});
  const result=await f.request('/pos/portable');assert.match(await result.response.text(),/old prepared document/);assert.equal(result.response.status,200);assert.deepEqual(f.messages,[]);
 }
});

test('one-use Portable recovery never revives prepared HTML offline or after a network error and cannot be prepared',async()=>{
 for(const offline of [true,false]){const f=fixture(),path='/pos/portable?portable_reentry=00000000-0000-4000-8000-000000000001';await f.seed('/pos/portable',grant());await f.seed(path,grant(path),'even an exact old recovery cache');f.self.navigator.onLine=!offline;f.setFetch(async()=>{throw Error('network unavailable');});
  const result=await f.request(path);assert.equal(result.response.status,503);assert.doesNotMatch(await result.response.text(),/old prepared|exact old recovery/);
  const before=f.requests.length;const prepared=await f.message({kind:'experience-offline-prepare',path,generation:oldGeneration});assert.equal(prepared.ok,false);assert.equal(f.requests.length,before);
 }
});

test('Owner navigation retains cache-first behavior and its cached private document',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner',workspaceId:'owner',grantRevision:'owner-revision'}),cache=await f.seed('/pos/book',owner,'owner prepared document');
 const result=await f.request('/pos/book');assert.match(await result.response.text(),/owner prepared document/);
 assert.equal(f.requests.some(url=>new URL(url).pathname==='/pos/book'),false);assert.ok(f.stores.has(cache));assert.deepEqual(f.messages,[]);
});

test('new Portable ID/generation replaces only Portable snapshots and preserves Owner identity and public assets',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner',workspaceId:'owner',grantRevision:'owner-revision'});
 const ownerCache=await f.seed('/pos/book',owner,'owner prepared'),oldCache=await f.seed('/pos/portable',grant());
 const initial=await f.meta();initial.identity=identity(owner);await f.writeMeta(initial);
 const fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id',generation:newGeneration,grantRevision:'new-revision'});f.prepare(fresh);
 const result=await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation});assert.equal(result.ok,true);
 const meta=await f.meta();assert.equal(meta.identity,identity(owner));assert.equal(meta.portableIdentity,identity(fresh));assert.equal(meta.entries['/pos/book'].cache,ownerCache);assert.equal(meta.entries['/pos/portable'].grant.workspaceId,'new-id');
 assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));assert.deepEqual(f.messages,[]);
});

test('legacy Portable identity migrates without rejecting the first new ID or erasing unrelated Owner pages',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'});const ownerCache=await f.seed('/pos/book',owner),old=grant();await f.seed('/pos/portable',old);
 const fresh=grant('/pos/portable',{scope:'salon:fresh',scopes:['salon:fresh'],workspaceId:'fresh',grantRevision:'fresh-revision'});f.prepare(fresh);
 const result=await f.message({kind:'portable-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation});assert.equal(result.ok,true);
 const meta=await f.meta();assert.equal(meta.identity,undefined);assert.equal(meta.portableIdentity,identity(fresh));assert.ok(f.stores.has(ownerCache));assert.deepEqual(f.messages,[]);
});

test('Portable authorization failures and wrong-scope preparations clear only Portable without a global authority-loss broadcast',async()=>{
 for(const failure of [401,403,'scope']){const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'});const ownerCache=await f.seed('/pos/book',owner),portableCache=await f.seed('/pos/portable',grant());
  if(failure==='scope')f.prepare(grant('/pos/portable',{scope:'salon:replacement',scopes:['salon:replacement']}));else f.setFetch(async()=>new Response('',{status:failure}));
  const result=await f.message({kind:'experience-offline-prepare',path:'/pos/portable',scope:'salon:old-id',generation:oldGeneration});assert.equal(result.ok,false);
  const meta=await f.meta();assert.equal(meta.entries['/pos/portable'],undefined);assert.ok(meta.entries['/pos/book']);assert.ok(f.stores.has(ownerCache));assert.equal(f.stores.has(portableCache),false);assert.ok(f.stores.has(ASSET_CACHE));assert.deepEqual(f.messages,[]);
 }
});

test('a stale Portable preparation response cannot clear or publish after a fresh Portable document navigation',async()=>{
 for(const status of [200,401]){const f=fixture(),old=grant(),oldCache=await f.seed('/pos/portable',old),started=deferred(),response=deferred();
  f.setFetch(async url=>{if(url.pathname==='/api/experience/offline-context'){started.resolve();return response.promise;}return new Response('new authenticated document');});
  const oldPreparation=f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation});await started.promise;
  const nav=await f.request('/pos/portable?portable_reentry=00000000-0000-4000-8000-000000000002');assert.equal(await nav.response.text(),'new authenticated document');
  response.resolve(status===200?Response.json(old):new Response('',{status}));assert.equal((await oldPreparation).ok,false);assert.ok(f.stores.has(oldCache),'old response must neither clear nor republish against the new cookie');assert.deepEqual(f.messages,[]);
  const fresh=grant('/pos/portable',{scope:'salon:fresh',scopes:['salon:fresh'],workspaceId:'fresh',generation:newGeneration});f.prepare(fresh);
  assert.equal((await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation})).ok,true);assert.equal((await f.meta()).entries[fresh.path].grant.workspaceId,'fresh');
 }
});


test('a still-open old document cannot erase a newer ID snapshot using a wrong-scope or rejected prepare request',async()=>{
 for(const failure of [401,'scope']){const f=fixture(),fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id',grantRevision:'new-revision'}),cache=await f.seed('/pos/portable',fresh);
  if(failure==='scope')f.prepare(fresh);else f.setFetch(async()=>new Response('',{status:401}));
  const result=await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:'salon:old-id',generation:oldGeneration});assert.equal(result.ok,false);
  assert.ok(f.stores.has(cache));assert.equal((await f.meta()).entries[fresh.path].grant.workspaceId,'new-id');assert.deepEqual(f.messages,[]);
 }
});

test('Portable navigation 401 preserves Owner/private-other and public asset caches without broadcasting stale expiry',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'});const ownerCache=await f.seed('/pos/book',owner),portableCache=await f.seed('/pos/portable',grant());f.setFetch(async()=>new Response('signed out',{status:401}));
 const result=await f.request('/pos/portable');assert.equal(result.response.status,401);assert.equal(await result.response.text(),'signed out');assert.ok(f.stores.has(ownerCache));assert.equal(f.stores.has(portableCache),false);assert.ok(f.stores.has(ASSET_CACHE));assert.deepEqual(f.messages,[]);
});

test('APIs, POST actions, RSC and payment navigation remain network-only and cannot be cached by the worker',async()=>{
 const f=fixture();await f.seed('/pos/portable',grant());const before=[...f.stores.keys()];
 for(const [path,options] of [['/api/pos/workstation',{}],['/pos/portable',{method:'POST'}],['/pos/portable',{headers:{rsc:'1'}}],['/pos/portable?_rsc=abc',{}],['/pos/portable/payment',{}]])assert.equal((await f.request(path,options)).intercepted,false);
 assert.deepEqual([...f.stores.keys()],before);assert.deepEqual(f.requests,[]);assert.deepEqual(f.messages,[]);
});


test('legacy paired display preparation uses its Portable authority quietly while its navigation remains cache-first',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),path='/pos/customer-display?token=legacy-fixture';await f.seed(path,grant(),'legacy paired display');f.setFetch(async()=>new Response('',{status:401}));
 const result=await f.request(path);assert.match(await result.response.text(),/legacy paired display/);assert.ok(f.stores.has(ownerCache));assert.ok((await f.meta()).entries['/pos/book']);assert.equal((await f.meta()).entries[path],undefined);assert.deepEqual(f.messages,[]);
});

test('an explicit shared offline lock keeps its existing broad security reset and retains public assets',async()=>{
 const f=fixture();await f.seed('/pos/book',grant('/pos/book',{kind:'owner'}));await f.seed('/pos/portable',grant());const result=await f.message({kind:'experience-offline-lock',status:401});assert.equal(result.ok,true);assert.equal([...f.stores.keys()].some(name=>name.startsWith(PREFIX)),false);assert.ok(f.stores.has(ASSET_CACHE));assert.equal(f.messages.length,1);assert.equal(f.messages[0].status,401);
});


test(`${portableTestBrowserEngine} actual worker and reset helper prevent old ID HTML after admission while preserving Owner/offline rules`,{timeout:30000},async()=>{
 const helper=await build({entryPoints:['lib/portable-session-cache.ts'],bundle:true,write:false,format:'esm',plugins:[{name:'native-host-fixture',setup(builder){builder.onResolve({filter:/^@\/lib\/app-local-host$/},()=>({path:'native-host',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const getAppLocalHost=()=>({isNative:false});',loader:'js'}));}}]});
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/portable-sw.js'){res.setHeader('Content-Type','application/javascript');res.end("importScripts('/experience-offline-worker.js');self.installExperienceOfflineShell();");return;}
  if(url.pathname==='/experience-offline-worker.js'){res.setHeader('Content-Type','application/javascript');res.end(fs.readFileSync('public/experience-offline-worker.js','utf8'));return;}
  if(url.pathname==='/portable-cache-test.mjs'){res.setHeader('Content-Type','application/javascript');res.end(helper.outputFiles[0].text);return;}
  if(url.pathname.startsWith('/api/')){
   if(req.method==='POST'&&url.pathname==='/api/pos/workstation'){let body='';for await(const part of req)body+=part;let input;try{input=JSON.parse(body);}catch{}if(input?.action==='staffAdmission'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({authorized:String(req.headers.cookie||'').includes('new-id')&&input.scope==='salon:new-id'&&input.generation==='new-enrollment-generation'}));return;}}
   res.statusCode=url.pathname==='/api/experience/offline-context'?503:200;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({source:'uncached server API'}));return;
  }
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body>fresh server cookie '+String(req.headers.cookie||'none')+'</body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await launchPortableTestBrowser();const context=await browser.newContext(),page=await context.newPage();await page.goto(origin+'/pos/worker-test');
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/portable-sw.js',{scope:'/pos/',updateViaCache:'none'});await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
  const portable=grant(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner',workspaceId:'owner'});
  await page.evaluate(async({portable,owner,asset,body,hash,assetCache,prefix})=>{
   await(await caches.open(assetCache)).put(asset,new Response(body,{headers:{'x-reylumi-sha256':hash,'x-reylumi-bytes':String(body.length)}}));const entries={};
   for(const [path,value,label] of [['/pos/portable',portable,'old Portable ID prepared HTML'],['/pos/book',owner,'Owner private prepared HTML']]){const cache=prefix+'page-'+value.kind;await(await caches.open(cache)).put(path,new Response('<!doctype html><html><body>'+label+'</body></html>',{headers:{'Content-Type':'text/html'}}));entries[path]={cache,assetCache,assets:[new URL(asset,location.origin).href],grant:value,authorityPath:path,preparedAt:Date.now(),bytes:200};}
   await(await caches.open(prefix+'index')).put('/__experience-offline__/pos',Response.json({identity:JSON.stringify([owner.viewerId,owner.scope,owner.generation]),portableIdentity:JSON.stringify([portable.viewerId,portable.scope,portable.generation]),revisions:{base:owner.grantRevision,portable:portable.grantRevision},entries}));
  },{portable,owner,asset:ASSET,body:ASSET_BODY,hash:HASH,assetCache:ASSET_CACHE,prefix:PREFIX});
  await page.goto(origin+'/pos/portable');assert.equal(await page.locator('body').innerText(),'fresh server cookie none');
  await page.goto(origin+'/pos/book');assert.equal(await page.locator('body').innerText(),'Owner private prepared HTML');
  // Before any new admission, the current prepared session still works offline.
  await context.setOffline(true);await page.goto(origin+'/pos/portable');assert.equal(await page.locator('body').innerText(),'old Portable ID prepared HTML');await context.setOffline(false);
  await page.goto(origin+'/pos/worker-test');await page.evaluate(async()=>{await(await import('/portable-cache-test.mjs')).resetPortablePreparedSession();});
  // Simulate the caller admitting a new ID only after the real reset ACK.
  await context.addCookies([{name:'portable-fixture-id',value:'new-id',url:origin}]);await page.goto(origin+'/pos/portable?portable_reentry=00000000-0000-4000-8000-000000000003');assert.match(await page.locator('body').innerText(),/fresh server cookie portable-fixture-id=new-id/);
  await page.evaluate(async()=>{await(await import('/portable-cache-test.mjs')).resumePortablePreparedSession('salon:new-id','new-enrollment-generation');});
  await context.setOffline(true);const ordinary=await page.goto(origin+'/pos/portable');assert.equal(ordinary.status(),503);assert.doesNotMatch(await page.locator('body').innerText(),/old Portable/);
  await page.goto(origin+'/pos/book');assert.equal(await page.locator('body').innerText(),'Owner private prepared HTML');
  const recovery=await page.goto(origin+'/pos/portable?portable_reentry=00000000-0000-4000-8000-000000000004');assert.equal(recovery.status(),503);assert.match(await page.locator('body').innerText(),/Please connect to continue/);
  await context.setOffline(false);const online=await page.evaluate(async()=>({api:await(await fetch('/api/pos/workstation')).json(),post:await(await fetch('/api/pos/workstation',{method:'POST',body:'fixture action'})).json(),keys:await Promise.all((await caches.keys()).map(async name=>(await(await caches.open(name)).keys()).map(row=>row.url)))}));assert.equal(online.api.source,'uncached server API');assert.equal(online.post.source,'uncached server API');assert.equal(online.keys.flat().some(url=>new URL(url).pathname.startsWith('/api/')),false);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

function cacheHelper(f,navigator={},isNative=false){
 const exports={},source=ts.transpileModule(fs.readFileSync('lib/portable-session-cache.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,require:name=>{assert.equal(name,'@/lib/app-local-host');return{getAppLocalHost:()=>({isNative})};},URL,Response,location:{origin:ORIGIN},navigator,caches:f.caches,MessageChannel,setTimeout,clearTimeout,Date});return exports;
}
function workerFor(f,{supported=true,state='activated'}={}){const listeners=new Set();return{scriptURL:ORIGIN+'/portable-sw.js',state,addEventListener:(event,fn)=>listeners.add(fn),removeEventListener:(event,fn)=>listeners.delete(fn),activate(){this.state='activated';for(const fn of listeners)fn();},postMessage(data,ports){if(supported)void f.message(data).then(value=>ports[0].postMessage(value));}};}

test('transition ACK retires old in-flight prepare without waiting, pauses across worker restart, and verified RSC resume opens the new ID',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),oldCache=await f.seed('/pos/portable',grant()),started=deferred(),response=deferred();
 f.setFetch(async()=>{started.resolve();return response.promise;});const old=f.message({kind:'experience-offline-prepare',path:'/pos/portable',scope:'salon:old-id',generation:oldGeneration});await started.promise;
 const transitioned=await f.message({kind:'portable-session-transition'});assert.equal(transitioned.ok,true);assert.equal(transitioned.portableSessionTransition,true);assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));
 response.resolve(Response.json(grant()));assert.equal((await old).ok,false);f.restart();
 const count=f.requests.length;assert.equal((await f.message({kind:'experience-offline-prepare',path:'/pos/portable',scope:'salon:old-id',generation:oldGeneration})).ok,false);assert.equal(f.requests.length,count,'persisted transition stops old pages issuing another authority read');
 const admission=[];f.setFetch(async(url,input,init)=>{assert.equal(url.pathname,'/api/pos/workstation');assert.equal(init.method,'POST');const body=JSON.parse(init.body);admission.push(body);return body.scope==='salon:new-id'&&body.generation==='new-enrollment-generation'?Response.json({authorized:true}):new Response('',{status:409});});
 assert.equal((await f.message({kind:'portable-session-resume',scope:'salon:old-id',generation:'old-enrollment-generation'})).ok,false);assert.equal((await f.meta()).portableTransition,true);
 assert.equal((await f.message({kind:'portable-session-resume',scope:'salon:new-id',generation:'new-enrollment-generation'})).ok,true);assert.equal((await f.meta()).portableTransition,undefined);assert.deepEqual(admission.map(value=>value.action),['staffAdmission','staffAdmission']);
 const fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id'});f.prepare(fresh);assert.equal((await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation})).ok,true);
 f.self.navigator.onLine=false;const result=await f.request('/pos/portable');assert.match(await result.response.text(),/fresh prepared document/);assert.equal((await f.meta()).entries['/pos/portable'].grant.workspaceId,'new-id');assert.deepEqual(f.messages,[]);
});

test('reset helper upgrades an unsupported controlling worker, waits for activation and positive scoped ACK, then allows admission',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),oldCache=await f.seed('/pos/portable',grant()),old=workerFor(f,{supported:false}),next=workerFor(f,{state:'installing'}),events=[];
 const oldRegistration={scope:ORIGIN+'/pos/',active:old},nextRegistration={scope:ORIGIN+'/pos/',active:old,installing:next,async update(){events.push('update');setTimeout(()=>{this.active=next;this.installing=null;next.activate();},1);}};
 const serviceWorker={controller:old,async getRegistrations(){return[oldRegistration];},async register(script,options){assert.equal(script,old.scriptURL);assert.equal(options.updateViaCache,'none');events.push('register');return nextRegistration;}};
 const helper=cacheHelper(f,{serviceWorker});await helper.resetPortablePreparedSession();assert.deepEqual(events,['register','update']);assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));assert.equal((await f.meta()).portableTransition,true);
 const caller=[];caller.push('enroll');assert.deepEqual(caller,['enroll']);
});

test('reset helper with no worker removes only Portable prepared metadata and legacy shell while preserving Owner/public and draft stores',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),portableCache=await f.seed('/pos/portable',grant());await f.caches.open('kingpos-portable-shell-v1');await f.caches.open('portable-drafts-must-stay');
 const helper=cacheHelper(f);await helper.resetPortablePreparedSession();assert.ok(f.stores.has(ownerCache));assert.equal(f.stores.has(portableCache),false);assert.equal(f.stores.has('kingpos-portable-shell-v1'),false);assert.ok(f.stores.has('portable-drafts-must-stay'));assert.ok(f.stores.has(ASSET_CACHE));assert.ok((await f.meta()).entries['/pos/book']);assert.equal((await f.meta()).entries['/pos/portable'],undefined);
 f.self.navigator.onLine=false;const result=await f.request('/pos/portable');assert.equal(result.response.status,503);assert.doesNotMatch(await result.response.text(),/old prepared/);
});

test('reset helper refuses a failed transition instead of allowing enrollment',async()=>{
 const f=fixture(),worker=workerFor(f),registration={scope:ORIGIN+'/pos/',active:worker,async update(){}},serviceWorker={controller:worker,async getRegistrations(){return[registration];},async register(){return registration;}};worker.postMessage=(data,ports)=>ports[0].postMessage({ok:false,portableSessionTransition:true});
 const helper=cacheHelper(f,{serviceWorker});const caller=[];await assert.rejects(async()=>{await helper.resetPortablePreparedSession();caller.push('enroll');},error=>error.requiresReload===true&&/No new session/.test(error.message));assert.deepEqual(caller,[]);
});

test('app-local native reset skips browser worker update and leaves the native durable store untouched',async()=>{
 const f=fixture();await f.caches.open('native-vault-must-stay');let read=false;const helper=cacheHelper(f,{serviceWorker:{async getRegistrations(){read=true;throw Error('native does not use this');}}},true);await helper.resetPortablePreparedSession();assert.equal(read,false);assert.ok(f.stores.has('native-vault-must-stay'));await helper.resumePortablePreparedSession('native-scope','native-generation');
});
