import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto,createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {launchPortableTestBrowser,portableTestBrowserEngine} from './helpers/portable-test-browser.mjs';
import ts from 'typescript';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';

const ORIGIN='https://portable-worker.example',PREFIX='reylumi-offline-pos-v1-',INDEX=PREFIX+'index',META=ORIGIN+'/__experience-offline__/pos';
const ASSET_CACHE='reylumi-offline-assets-v1-fixture-build-0001',ASSET='/_next/static/chunks/portable-0123456789abcdef.js';
const ASSET_BODY='globalThis.portableFixture = true;',HASH=createHash('sha256').update(ASSET_BODY).digest('hex');
const oldGeneration='device-generation-old0001',newGeneration='device-generation-new0002';
const enrollment=value=>({scope:value.scope,generation:'id-enrollment-'+value.workspaceId});
const absolute=value=>new URL(typeof value==='string'?value:value.url,ORIGIN).href;
function grant(path='/pos/portable',options={}){return{version:1,path,scope:'salon:old-id',scopes:['salon:old-id'],viewerId:null,workspaceId:'old-id',salonId:'salon',grantRevision:'old-revision',generation:oldGeneration,issuedAt:Date.now()-1000,expiresAt:Date.now()+3600000,kind:'portable',localCommands:true,...options};}
const identity=value=>JSON.stringify([value.viewerId,value.scope,value.generation]);
function html(value,label='prepared'){return '<!doctype html><html><head><style id="reylumi-offline-guard"></style><script id="reylumi-offline-bootstrap"></script><script id="reylumi-offline-boot">null</script></head><body data-experience-offline-scope="'+value.scope+'">'+label+'</body></html>';}
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};}
function fixture(workerSource=fs.readFileSync('public/experience-offline-worker.js','utf8')){
 const stores=new Map(),listeners=new Map(),messages=[],requests=[];
 const caches={async open(name){if(!stores.has(name))stores.set(name,new Map());const rows=stores.get(name);return{async match(key){return rows.get(absolute(key))?.clone();},async put(key,response){rows.set(absolute(key),response.clone());},async keys(){return[...rows.keys()].map(url=>({url}));}};},async keys(){return[...stores.keys()];},async delete(name){return stores.delete(name);}};
 let handle=async url=>{if(url.pathname==='/api/experience/offline-context')return new Response('',{status:503});return new Response('fresh online document');};
 const self={registration:{scope:ORIGIN+'/pos/'},location:{origin:ORIGIN},navigator:{onLine:true,userAgent:'Mozilla/5.0 Electron/44.4.5'},clients:{async matchAll(){return[{postMessage:value=>messages.push(value)}];},async claim(){}},async skipWaiting(){},addEventListener:(name,listener)=>listeners.set(name,listener)};
 const context={self,caches,URL,Response,Headers,Request,AbortSignal,TextEncoder,crypto:webcrypto,fetch:async (input,init)=>{const url=new URL(absolute(input));requests.push(url.href);return handle(url,input,init);}};
 vm.runInNewContext(workerSource,context);self.installExperienceOfflineShell();
 async function writeMeta(value){await(await caches.open(INDEX)).put(META,Response.json(value));}
 async function meta(){return(await(await caches.open(INDEX)).match(META))?.json();}
 async function seed(path,value,label='old prepared document',cacheName=PREFIX+'page-'+stores.size){
  await(await caches.open(ASSET_CACHE)).put(ASSET,new Response(ASSET_BODY,{headers:{'x-reylumi-sha256':HASH,'x-reylumi-bytes':String(Buffer.byteLength(ASSET_BODY))}}));
  await(await caches.open(cacheName)).put(path,new Response(html(value,label)));
  const previous=await meta()||{entries:{},revisions:{}};
  previous.entries[path]={cache:cacheName,assetCache:ASSET_CACHE,grant:value,authorityPath:value.path,...(value.kind==='portable'?{portableSession:enrollment(value)}:{}),assets:[absolute(ASSET)],preparedAt:Date.now(),bytes:200};
  if(value.kind==='portable')previous.portableAccepted={...enrollment(value),denialProtocol:1};
  const family=value.kind==='portable'?'portable':'base';previous.revisions[family]=value.grantRevision;previous.identity=identity(value);
  await writeMeta(previous);return cacheName;
 }
 async function message(data){const work=[];let result;listeners.get('message')({data,ports:[{postMessage:value=>{result=value;}}],waitUntil:value=>work.push(value)});await Promise.all(work);return result;}
 async function request(path,{method='GET',mode='navigate',headers={},body}={}){const work=[];let response;listeners.get('fetch')({request:{url:absolute(path),method,mode,headers:new Headers(headers),clone(){return{async json(){return body;}};}},respondWith:value=>{response=value;},waitUntil:value=>work.push(value)});if(!response)return{intercepted:false};const value=await response;await Promise.all(work);return{intercepted:true,response:value};}
 function prepare(value){handle=async url=>{
  if(url.pathname==='/api/pos/workstation')return Response.json({authorized:true});
  if(url.pathname==='/api/experience/offline-context')return Response.json(value);
  if(url.pathname==='/api/experience/offline-assets')return Response.json({version:'fixture-build-0001',assets:[ASSET],files:[{path:ASSET,bytes:Buffer.byteLength(ASSET_BODY),sha256:HASH}],totalBytes:Buffer.byteLength(ASSET_BODY)});
  if(url.pathname.startsWith('/_next/static/'))return new Response(ASSET_BODY);
  return new Response(html(value,'fresh prepared document'));
 };}
 return{self,caches,stores,messages,requests,seed,meta,writeMeta,message,request,prepare,admit:value=>message({kind:'portable-session-resume',denialProtocol:1,...enrollment(value)}),restart:()=>self.installExperienceOfflineShell(),setFetch:value=>{handle=value;}};
}

test('online Portable navigation reads current cookies from the server instead of the old prepared ID',async()=>{
 const f=fixture();await f.seed('/pos/portable',grant());
 const result=await f.request('/pos/portable');assert.equal(await result.response.text(),'fresh online document');
 assert.deepEqual(f.requests,[absolute('/pos/portable')]);assert.deepEqual(f.messages,[]);
});

test('durable Portable offline/recoverable-network fallback keeps the complete prepared document',async()=>{
 for(const offline of [true,false]){const f=fixture();await f.seed('/pos/portable',grant());f.self.navigator.onLine=!offline;f.setFetch(async()=>{throw Error('network unavailable');});
  const result=await f.request('/pos/portable');assert.match(await result.response.text(),/old prepared document/);assert.equal(result.response.status,200);assert.deepEqual(f.messages,[]);
 }
});

test('fresh ordinary browser documents cannot revive old no-PIN Portable HTML while durable presentations keep fallback',async()=>{
 const browsers=['','Mozilla/5.0 Version/18.0 Mobile Safari/605.1.15','Mozilla/5.0 Chrome/144.0.0.0 Safari/537.36','Mozilla/5.0 ReylumiAndroid/1.0','Mozilla/5.0 ReylumiAndroidPOS/1.0','Mozilla/5.0 FakeElectron/44.4.5','Mozilla/5.0 Electron/not-a-version'];
 const durable=['Mozilla/5.0 Electron/44.4.5','Mozilla/5.0 ReylumiIOS/1.0','Mozilla/5.0 ReylumiAndroid/1.0 ReylumiAndroidPOS/1.0'];
 for(const userAgent of [...browsers,...durable])for(const failure of ['offline','error',503]){
  const f=fixture();f.self.navigator.userAgent=userAgent;await f.seed('/pos/portable',grant(),'old06 HTML without a BrowserPinGate');const before=JSON.stringify(await f.meta());f.self.navigator.onLine=failure!=='offline';f.setFetch(async()=>{if(failure===503)return new Response('server unavailable',{status:503});throw Error('network unavailable');});
  const result=await f.request('/pos/portable');assert.equal(result.response.status,durable.includes(userAgent)?200:503,userAgent+' '+failure);
  const body=await result.response.text();assert.equal(body.includes('old06 HTML'),durable.includes(userAgent));assert.equal(JSON.stringify(await f.meta()),before,'navigation policy must not erase prepared data');assert.deepEqual(f.messages,[]);
 }
});

test('navigation Request UA takes precedence over worker UA and message flags cannot grant durable fallback',async()=>{
 for(const [workerAgent,requestAgent,expected] of [['Mozilla/5.0 Electron/44.4.5','Mozilla/5.0 Safari/605.1.15',503],['Mozilla/5.0 Safari/605.1.15','Mozilla/5.0 ReylumiIOS/1.0',200]]){
  const f=fixture();f.self.navigator.userAgent=workerAgent;await f.seed('/pos/portable',grant());f.self.navigator.onLine=false;f.setFetch(async()=>{throw Error('offline');});await f.message({kind:'portable-durable-presentation',durable:true});const result=await f.request('/pos/portable',{headers:{'user-agent':requestAgent}});assert.equal(result.response.status,expected);
 }
 const f=fixture();f.self.navigator.userAgent='Mozilla/5.0 Safari/605.1.15';await f.seed('/pos/portable',grant());f.self.navigator.onLine=false;f.setFetch(async()=>{throw Error('offline');});await f.message({kind:'portable-durable-presentation',durable:true});assert.equal((await f.request('/pos/portable')).response.status,503);
});

test('one-use PIN handoff and reentry are network-only and cannot prepare on browser or durable presentations',async()=>{
 for(const userAgent of ['Mozilla/5.0 Safari/605.1.15','Mozilla/5.0 Electron/44.4.5','Mozilla/5.0 ReylumiIOS/1.0'])for(const key of ['portable_handoff','portable_reentry']){
  const f=fixture(),path='/pos/portable?'+key+'='+'a'.repeat(64);f.self.navigator.userAgent=userAgent;await f.seed('/pos/portable',grant());await f.seed(path,grant(path),'exact old handoff HTML');const before=JSON.stringify(await f.meta());f.self.navigator.onLine=false;f.setFetch(async()=>{throw Error('offline');});
  const result=await f.request(path);assert.equal(result.response.status,503);assert.doesNotMatch(await result.response.text(),/exact old handoff/);const reads=f.requests.length;
  assert.equal((await f.message({kind:'experience-offline-prepare',path,generation:oldGeneration,scope:'salon:old-id'})).ok,false);assert.equal(f.requests.length,reads);assert.equal(JSON.stringify(await f.meta()),before);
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
 const fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id',generation:newGeneration,grantRevision:'new-revision'});f.prepare(fresh);await f.admit(fresh);
 const result=await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation});assert.equal(result.ok,true);
 const meta=await f.meta();assert.equal(meta.identity,identity(owner));assert.equal(meta.portableIdentity,identity(fresh));assert.equal(meta.entries['/pos/book'].cache,ownerCache);assert.equal(meta.entries['/pos/portable'].grant.workspaceId,'new-id');
 assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));assert.deepEqual(f.messages,[]);
});

test('legacy Portable identity migrates without rejecting the first new ID or erasing unrelated Owner pages',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'});const ownerCache=await f.seed('/pos/book',owner),old=grant();await f.seed('/pos/portable',old);
 const fresh=grant('/pos/portable',{scope:'salon:fresh',scopes:['salon:fresh'],workspaceId:'fresh',grantRevision:'fresh-revision'});f.prepare(fresh);await f.admit(fresh);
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
  const fresh=grant('/pos/portable',{scope:'salon:fresh',scopes:['salon:fresh'],workspaceId:'fresh',generation:newGeneration});f.prepare(fresh);await f.admit(fresh);
  assert.equal((await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation})).ok,true);assert.equal((await f.meta()).entries[fresh.path].grant.workspaceId,'fresh');
 }
});


test('a still-open old document cannot erase a newer ID snapshot using a wrong-scope or rejected prepare request',async()=>{
 for(const failure of [401,'scope']){const f=fixture(),fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id',grantRevision:'new-revision'}),cache=await f.seed('/pos/portable',fresh);
  if(failure==='scope'){f.prepare(fresh);await f.admit(fresh);}else f.setFetch(async()=>new Response('',{status:401}));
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
   for(const [path,value,label] of [['/pos/portable',portable,'old Portable ID prepared HTML'],['/pos/book',owner,'Owner private prepared HTML']]){const cache=prefix+'page-'+value.kind;await(await caches.open(cache)).put(path,new Response('<!doctype html><html><body>'+label+'</body></html>',{headers:{'Content-Type':'text/html'}}));entries[path]={cache,assetCache,assets:[new URL(asset,location.origin).href],grant:value,authorityPath:path,...(value.kind==='portable'?{portableSession:{scope:value.scope,generation:'id-enrollment-'+value.workspaceId}}:{}),preparedAt:Date.now(),bytes:200};}
   await(await caches.open(prefix+'index')).put('/__experience-offline__/pos',Response.json({identity:JSON.stringify([owner.viewerId,owner.scope,owner.generation]),portableIdentity:JSON.stringify([portable.viewerId,portable.scope,portable.generation]),portableAccepted:{scope:portable.scope,generation:'id-enrollment-'+portable.workspaceId,denialProtocol:1},revisions:{base:owner.grantRevision,portable:portable.grantRevision},entries}));
  },{portable,owner,asset:ASSET,body:ASSET_BODY,hash:HASH,assetCache:ASSET_CACHE,prefix:PREFIX});
  await page.goto(origin+'/pos/portable');assert.equal(await page.locator('body').innerText(),'fresh server cookie none');
  await page.goto(origin+'/pos/book');assert.equal(await page.locator('body').innerText(),'Owner private prepared HTML');
  // The already-open browser DOM survives offline; a new document requires PIN/network.
  await page.goto(origin+'/pos/portable');await page.evaluate(()=>window.openDocument=document.body);await context.setOffline(true);assert.equal(await page.evaluate(()=>window.openDocument===document.body),true);assert.equal((await page.goto(origin+'/pos/portable')).status(),503);assert.doesNotMatch(await page.locator('body').innerText(),/old Portable ID prepared HTML/);await context.setOffline(false);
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

function cacheHelper(f,navigator={},isNative=false,isDesktop=false){
 const exports={},source=ts.transpileModule(fs.readFileSync('lib/portable-session-cache.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(source,{exports,require:name=>{if(name==='@/lib/portable-device-storage')return{desktopDevice:()=>isDesktop?{session:{}}:undefined};assert.equal(name,'@/lib/app-local-host');return{getAppLocalHost:()=>({isNative})};},URL,Response,location:{origin:ORIGIN},navigator,caches:f.caches,MessageChannel,setTimeout,clearTimeout,Date});return exports;
}

test(`${portableTestBrowserEngine} an online old06 worker update blocks browser cold offline HTML without changing open DOM or durable caches`,{timeout:60000},async()=>{
 const oldSource=execFileSync('git',['show','06c99dc0f6aa5c67c07ac0242fc736e406eb12c4:public/experience-offline-worker.js'],{encoding:'utf8'}),currentSource=fs.readFileSync('public/experience-offline-worker.js','utf8');
 let workerRevision=0;
 const server=createServer((req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/portable-sw.js'){res.setHeader('Content-Type','application/javascript');res.end('// worker revision '+workerRevision+'\nimportScripts("/experience-offline-worker.js");self.installExperienceOfflineShell();');return;}
  if(url.pathname==='/experience-offline-worker.js'){res.setHeader('Content-Type','application/javascript');res.end(workerRevision?currentSource:oldSource);return;}
  if(url.pathname.startsWith('/api/')){res.statusCode=503;res.setHeader('Content-Type','application/json');res.end('{}');return;}
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body>current online PIN document</body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await launchPortableTestBrowser();
  for(const userAgent of [null,'Mozilla/5.0 Electron/44.4.5','Mozilla/5.0 ReylumiIOS/1.0','Mozilla/5.0 ReylumiAndroid/1.0 ReylumiAndroidPOS/1.0']){
   workerRevision=0;const context=await browser.newContext(userAgent?{userAgent}:{}),page=await context.newPage();
   try{
    await page.goto(origin+'/pos/browser-migration');
    await page.evaluate(async()=>{await navigator.serviceWorker.register('/portable-sw.js',{scope:'/pos/',updateViaCache:'none'});await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
    const portable=grant(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner',workspaceId:'owner'});
    await page.evaluate(async({portable,owner,asset,assetBody,assetHash,assetCache,prefix})=>{
     const entries={};await(await caches.open(assetCache)).put(asset,new Response(assetBody,{headers:{'x-reylumi-sha256':assetHash,'x-reylumi-bytes':String(assetBody.length)}}));
     for(const [path,value,label] of [['/pos/portable',portable,'old06 prepared Portable HTML without PIN gate'],['/pos/book',owner,'unchanged Owner HTML']]){
      const cache=prefix+'page-'+value.kind;await(await caches.open(cache)).put(path,new Response('<!doctype html><html><body>'+label+'</body></html>',{headers:{'Content-Type':'text/html'}}));entries[path]={cache,assetCache,assets:[new URL(asset,location.origin).href],grant:value,authorityPath:path,...(value.kind==='portable'?{portableSession:{scope:value.scope,generation:'id-enrollment-'+value.workspaceId}}:{}),preparedAt:Date.now(),bytes:200};
     }
     await(await caches.open(prefix+'index')).put('/__experience-offline__/pos',Response.json({identity:JSON.stringify([owner.viewerId,owner.scope,owner.generation]),portableIdentity:JSON.stringify([portable.viewerId,portable.scope,portable.generation]),portableAccepted:{scope:portable.scope,generation:'id-enrollment-'+portable.workspaceId,denialProtocol:1},revisions:{base:owner.grantRevision,portable:portable.grantRevision},entries}));localStorage.setItem('synthetic-draft-operation','unchanged-operation-uuid-and-bytes');
    },{portable,owner,asset:ASSET,assetBody:ASSET_BODY,assetHash:HASH,assetCache:ASSET_CACHE,prefix:PREFIX});
    // The old controller cannot learn a policy that has not downloaded online.
    await context.setOffline(true);assert.equal((await page.goto(origin+'/pos/portable')).status(),200);assert.match(await page.locator('body').innerText(),/old06 prepared Portable HTML/);
    await context.setOffline(false);await page.goto(origin+'/pos/browser-migration');
    await page.evaluate(()=>{window.openDocument=document.body;window.stillOpenOperation={id:'inflight-synthetic-operation'};});
    workerRevision=1;
    await page.evaluate(async()=>{
     const registration=await navigator.serviceWorker.getRegistration('/pos/'),changed=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('worker controller did not update')),15000);navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});});await registration.update();await changed;
    });
    // Installing/claiming the policy must not unload an already-open offline POS.
    await context.setOffline(true);assert.deepEqual(await page.evaluate(()=>({sameDocument:window.openDocument===document.body,operation:window.stillOpenOperation.id,draft:localStorage.getItem('synthetic-draft-operation')})),{sameDocument:true,operation:'inflight-synthetic-operation',draft:'unchanged-operation-uuid-and-bytes'});
    const cold=await page.goto(origin+'/pos/portable');assert.equal(cold.status(),userAgent?200:503,userAgent||'ordinary browser');assert.equal((await page.locator('body').innerText()).includes('old06 prepared Portable HTML'),Boolean(userAgent));
    const preserved=await page.evaluate(async({prefix,assetCache,asset})=>({draft:localStorage.getItem('synthetic-draft-operation'),portable:await(await(await caches.open(prefix+'page-portable')).match('/pos/portable')).text(),asset:await(await(await caches.open(assetCache)).match(asset)).text()}),{prefix:PREFIX,assetCache:ASSET_CACHE,asset:ASSET});assert.equal(preserved.draft,'unchanged-operation-uuid-and-bytes');assert.match(preserved.portable,/old06 prepared Portable HTML/);assert.equal(preserved.asset,ASSET_BODY);
    assert.equal((await page.goto(origin+'/pos/book')).status(),200);assert.equal(await page.locator('body').innerText(),'unchanged Owner HTML');
    for(const key of ['portable_handoff','portable_reentry']){const response=await page.goto(origin+'/pos/portable?'+key+'='+'a'.repeat(64));assert.equal(response.status(),503);assert.doesNotMatch(await page.locator('body').innerText(),/old06 prepared Portable HTML/);}
   }finally{await context.close();}
  }
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
function workerFor(f,{supported=true,state='activated'}={}){const listeners=new Set();return{scriptURL:ORIGIN+'/portable-sw.js',state,addEventListener:(event,fn)=>listeners.add(fn),removeEventListener:(event,fn)=>listeners.delete(fn),activate(){this.state='activated';for(const fn of listeners)fn();},postMessage(data,ports){if(supported)void f.message(data).then(value=>ports[0].postMessage(value));}};}

test('transition ACK retires old in-flight prepare without waiting, pauses across worker restart, and verified RSC resume opens the new ID',async()=>{
 const f=fixture(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),oldCache=await f.seed('/pos/portable',grant()),started=deferred(),response=deferred();
 f.setFetch(async()=>{started.resolve();return response.promise;});const old=f.message({kind:'experience-offline-prepare',path:'/pos/portable',scope:'salon:old-id',generation:oldGeneration});await started.promise;
 const transitioned=await f.message({kind:'portable-session-transition'});assert.equal(transitioned.ok,true);assert.equal(transitioned.portableSessionTransition,true);assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));
 response.resolve(Response.json(grant()));assert.equal((await old).ok,false);f.restart();
 const count=f.requests.length;assert.equal((await f.message({kind:'experience-offline-prepare',path:'/pos/portable',scope:'salon:old-id',generation:oldGeneration})).ok,false);assert.equal(f.requests.length,count,'persisted transition stops old pages issuing another authority read');
 const admission=[];f.setFetch(async(url,input,init)=>{assert.equal(url.pathname,'/api/pos/workstation');assert.equal(init.method,'POST');const body=JSON.parse(init.body);admission.push(body);return body.scope==='salon:new-id'&&body.generation==='new-enrollment-generation'?Response.json({authorized:true}):new Response('',{status:409});});
 assert.equal((await f.message({kind:'portable-session-resume',denialProtocol:1,scope:'salon:old-id',generation:'old-enrollment-generation'})).ok,false);assert.equal((await f.meta()).portableTransition,true);
 assert.equal((await f.message({kind:'portable-session-resume',denialProtocol:1,scope:'salon:new-id',generation:'new-enrollment-generation'})).ok,true);assert.equal((await f.meta()).portableTransition,undefined);assert.deepEqual(admission.map(value=>value.action),['staffAdmission','staffAdmission']);
 const fresh=grant('/pos/portable',{scope:'salon:new-id',scopes:['salon:new-id'],workspaceId:'new-id'});f.prepare(fresh);await f.admit(fresh);assert.equal((await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation})).ok,true);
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

test('old33ab positive ACK without denial protocol cannot permit new enrollment when worker update is unavailable',async()=>{
 const f=fixture(),worker=workerFor(f),registration={scope:ORIGIN+'/pos/',active:worker,async update(){throw Error('offline update');}},serviceWorker={controller:worker,async getRegistrations(){return[registration];},async register(){return registration;}};
 worker.postMessage=(data,ports)=>ports[0].postMessage({ok:true,portableSessionTransition:true,portableSessionResume:true});
 const caller=[];await assert.rejects(async()=>{await cacheHelper(f,{serviceWorker}).resetPortablePreparedSession();caller.push('enroll');},error=>error.requiresReload===true);
 assert.deepEqual(caller,[]);
});

test('app-local native reset skips browser worker update and leaves the native durable store untouched',async()=>{
 const f=fixture();await f.caches.open('native-vault-must-stay');let read=false;const helper=cacheHelper(f,{serviceWorker:{async getRegistrations(){read=true;throw Error('native does not use this');}}},true);await helper.resetPortablePreparedSession();assert.equal(read,false);assert.ok(f.stores.has('native-vault-must-stay'));await helper.resumePortablePreparedSession('native-scope','native-generation');
});
test('Windows native session reentry bypasses browser worker transitions and retains its installed durable store',async()=>{
 const f=fixture();await f.caches.open('windows-native-shell-must-stay');let touched=false;
 const helper=cacheHelper(f,{serviceWorker:{async getRegistrations(){touched=true;throw Error('Not the Windows session authority');}}},false,true);
 await helper.resetPortablePreparedSession();await helper.revokePortablePreparedSession('scope','generation');await helper.resumePortablePreparedSession('scope','generation');
 assert.equal(touched,false);assert.ok(f.stores.has('windows-native-shell-must-stay'));
});

test('confirmed G1 revocation persists through worker restart and offline reload without touching Owner, assets or drafts',async()=>{
 const f=fixture(),old=grant(),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner),oldCache=await f.seed(old.path,old);
 await f.caches.open('portable-drafts-must-stay');
 assert.equal((await f.message({kind:'portable-session-revoke',...enrollment(old)})).ok,true);
 assert.equal(f.stores.has(oldCache),false);assert.ok(f.stores.has(ownerCache));assert.ok(f.stores.has(ASSET_CACHE));assert.ok(f.stores.has('portable-drafts-must-stay'));assert.deepEqual(f.messages,[]);
 f.restart();f.self.navigator.onLine=false;assert.equal((await f.request(old.path)).response.status,503);
 f.setFetch(async()=>Response.json({authorized:true}));assert.equal((await f.admit(old)).ok,false,'a denied enrollment cannot be revived by a delayed successful reply');
 assert.equal((await f.meta()).portableRevoked[JSON.stringify([old.scope,enrollment(old).generation])],true);
});

test('same-ID G2 with the same global offline generation survives late G1 loss and remains available offline',async()=>{
 const f=fixture(),old=grant(),fresh={...old};await f.seed('/pos/portable/ticket',old);f.prepare(fresh);
 const g2={scope:fresh.scope,generation:'new-id-enrollment-same-global-generation'};
 assert.equal((await f.message({kind:'portable-session-resume',denialProtocol:1,...g2})).ok,true);
 assert.equal((await f.message({kind:'experience-offline-prepare',path:fresh.path,scope:fresh.scope,generation:fresh.generation})).ok,true);
 const newCache=(await f.meta()).entries[fresh.path].cache;
 await f.message({kind:'portable-session-revoke',...enrollment(old)});f.restart();f.self.navigator.onLine=false;
 assert.ok(f.stores.has(newCache));assert.equal((await f.meta()).entries['/pos/portable/ticket'],undefined);
 assert.match(await(await f.request(fresh.path)).response.text(),/fresh prepared document/);
 assert.deepEqual((await f.meta()).entries[fresh.path].portableSession,g2);assert.equal((await f.meta()).entries[fresh.path].grant.generation,oldGeneration);
});

test('legacy unbound Portable HTML requires fresh exact admission and a newly prepared binding',async()=>{
 const f=fixture(),old=grant();await f.seed(old.path,old);let meta=await f.meta();delete meta.portableAccepted;delete meta.entries[old.path].portableSession;await f.writeMeta(meta);
 f.self.navigator.onLine=false;assert.equal((await f.request(old.path)).response.status,503);
 f.prepare(old);assert.equal((await f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation})).ok,false);
 f.self.navigator.onLine=true;assert.equal((await f.admit(old)).ok,true);
 f.self.navigator.onLine=false;assert.equal((await f.request(old.path)).response.status,503,'admission cannot relabel old unbound HTML');
 f.self.navigator.onLine=true;assert.equal((await f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation})).ok,true);
 f.self.navigator.onLine=false;assert.match(await(await f.request(old.path)).response.text(),/fresh prepared document/);
});

test('old-client resume without denial protocol cannot authorize offline HTML even with a valid ID session',async()=>{
 const f=fixture(),old=grant();f.prepare(old);
 const before=f.requests.length;
 assert.equal((await f.message({kind:'portable-session-resume',...enrollment(old)})).ok,false);
 assert.equal(f.requests.length,before,'old clients cannot stamp an admission for code that ignores persistent revocation');
 assert.equal((await f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation})).ok,false);
 assert.equal((await f.admit(old)).ok,true);assert.equal((await f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation})).ok,true);
 assert.equal((await f.meta()).portableAccepted.denialProtocol,1);
});

test('an in-flight G1 preparation denial cannot erase a same-scope G2 prepared document',async()=>{
 const f=fixture(),old=grant(),held=deferred(),started=deferred();await f.seed(old.path,old);
 f.setFetch(async()=>{started.resolve();return held.promise;});const preparation=f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation});await started.promise;
 f.prepare(old);const g2={scope:old.scope,generation:'second-enrollment-same-id'};assert.equal((await f.message({kind:'portable-session-resume',denialProtocol:1,...g2})).ok,true);
 // New preparation queues behind the old one; its G2 authority must survive the old response.
 held.resolve(new Response('',{status:401}));assert.equal((await preparation).ok,false);
 assert.deepEqual((await f.meta()).portableAccepted,{...g2,denialProtocol:1});
 assert.equal((await f.message({kind:'experience-offline-prepare',path:old.path,scope:old.scope,generation:old.generation})).ok,true);
 assert.deepEqual((await f.meta()).entries[old.path].portableSession,g2);
});

test('old-client terminal staffAdmission is observed without altering financial responses or caching any API',async()=>{
 const f=fixture(),old=grant(),oldCache=await f.seed(old.path,old);const before=JSON.stringify(await f.meta());
 f.setFetch(async()=>new Response('unchanged command conflict',{status:409,headers:{'Content-Type':'text/plain'}}));
 const command=await f.request('/api/pos/workstation',{method:'POST',body:{action:'completeTicket',scope:old.scope,generation:enrollment(old).generation}});
 assert.equal(command.response.status,409);assert.equal(await command.response.text(),'unchanged command conflict');assert.equal(JSON.stringify(await f.meta()),before);assert.ok(f.stores.has(oldCache));
 const admission=await f.request('/api/pos/workstation',{method:'POST',body:{action:'staffAdmission',...enrollment(old)}});
 assert.equal(admission.response.status,409);assert.equal(await admission.response.text(),'unchanged command conflict');assert.equal(f.stores.has(oldCache),false);
 f.restart();f.self.navigator.onLine=false;assert.equal((await f.request(old.path)).response.status,503);assert.deepEqual(f.messages,[]);
 assert.equal([...f.stores.values()].some(rows=>[...rows.keys()].some(url=>new URL(url).pathname.startsWith('/api/'))),false);
});

test('late successful G1 resume cannot replace a newer successfully verified G2 binding',async()=>{
 const f=fixture(),old=grant(),held=deferred(),started=deferred();await f.seed(old.path,old);
 f.setFetch(async(url,input,init)=>{const body=JSON.parse(init.body);if(body.generation===enrollment(old).generation){started.resolve();return held.promise;}return Response.json({authorized:true});});
 const oldResume=f.admit(old);await started.promise;const fresh={scope:old.scope,generation:'accepted-newer-enrollment'};
 assert.equal((await f.message({kind:'portable-session-resume',denialProtocol:1,...fresh})).ok,true);held.resolve(Response.json({authorized:true}));assert.equal((await oldResume).ok,false);
 assert.deepEqual((await f.meta()).portableAccepted,{...fresh,denialProtocol:1});
});

test('scoped revoke helper updates an old worker and preserves a newer same-ID binding and draft stores',async()=>{
 const f=fixture(),old=grant(),fresh=grant('/pos/portable',{workspaceId:'old-id'});await f.seed(fresh.path,fresh);const meta=await f.meta(),newBinding={scope:old.scope,generation:'newer-enrollment'};meta.portableAccepted={...newBinding,denialProtocol:1};meta.entries[fresh.path].portableSession=newBinding;await f.writeMeta(meta);
 const cache=meta.entries[fresh.path].cache;await f.caches.open('portable-drafts-must-stay');const prior=workerFor(f,{supported:false}),next=workerFor(f),events=[];
 const registration={scope:ORIGIN+'/pos/',active:next,async update(){events.push('update');}},serviceWorker={controller:prior,async getRegistrations(){return[{scope:ORIGIN+'/pos/',active:prior}];},async register(){events.push('register');return registration;}};
 await cacheHelper(f,{serviceWorker}).revokePortablePreparedSession(old.scope,enrollment(old).generation);
 assert.deepEqual(events,['register','update']);assert.ok(f.stores.has(cache));assert.ok(f.stores.has('portable-drafts-must-stay'));assert.deepEqual((await f.meta()).portableAccepted,{...newBinding,denialProtocol:1});
 f.restart();f.self.navigator.onLine=false;assert.match(await(await f.request(fresh.path)).response.text(),/old prepared document/);
});

test('failed worker upgrade retires proven old33ab G1 HTML without rewriting the index or deleting legacy G2',async()=>{
 const source=execFileSync('git',['show','33ab47f35c33054a5677a73cc5d2236513f26dbd:public/experience-offline-worker.js'],{encoding:'utf8'}),f=fixture(source),old=grant(),g1=enrollment(old),g2={scope:old.scope,generation:'legacy-unbound-g2'};
 const first=await f.seed('/pos/portable/ticket',old),second=await f.seed('/pos/portable',old),owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'}),ownerCache=await f.seed('/pos/book',owner);
 for(const [path,cache,binding] of [['/pos/portable/ticket',first,g1],['/pos/portable',second,g2]])await(await f.caches.open(cache)).put(path,new Response('<html><body><div data-portable-session-editor="true" data-portable-session-scope="'+binding.scope+'" data-portable-session-generation="'+binding.generation+'">'+binding.generation+'</div></body></html>'));
 const meta=await f.meta();delete meta.portableAccepted;for(const row of Object.values(meta.entries))delete row.portableSession;await f.writeMeta(meta);const before=JSON.stringify(await f.meta());
 const worker=workerFor(f),registration={scope:ORIGIN+'/pos/',active:worker,async update(){throw Error('offline');}},serviceWorker={controller:worker,async getRegistrations(){return[registration];},async register(){throw Error('offline');}};
 worker.postMessage=(data,ports)=>ports[0].postMessage({ok:true,portableSessionRevoke:true});
 await assert.rejects(cacheHelper(f,{serviceWorker}).revokePortablePreparedSession(g1.scope,g1.generation),error=>error.requiresReload===true);
 assert.equal(JSON.stringify(await f.meta()),before);assert.equal(f.stores.has(first),false);assert.ok(f.stores.has(second));assert.ok(f.stores.has(ownerCache));f.self.navigator.onLine=false;
 assert.equal((await f.request('/pos/portable/ticket')).response.status,503);assert.match(await(await f.request('/pos/portable')).response.text(),/legacy-unbound-g2/);
});

test('pre33ab Flight proof removes only an exact enrollment and never evaluates cached scripts',async()=>{
 const f=fixture(),old=grant(),cache=await f.seed(old.path,old),meta=await f.meta();delete meta.portableAccepted;delete meta.entries[old.path].portableSession;await f.writeMeta(meta);
 const data='1:'+JSON.stringify(['$','Provider',null,{scope:old.scope,enrollmentGeneration:enrollment(old).generation}])+'\n';
 await(await f.caches.open(cache)).put(old.path,new Response('<html><body>Legacy</body><script>self.__next_f.push('+JSON.stringify([1,data])+')</script><script>throw new Error("must never execute")</script></html>'));
 const worker=workerFor(f),registration={scope:ORIGIN+'/pos/',active:worker},serviceWorker={controller:worker,async getRegistrations(){return[registration];},async register(){throw Error('offline');}};worker.postMessage=(data,ports)=>ports[0].postMessage({ok:false});
 await assert.rejects(cacheHelper(f,{serviceWorker}).revokePortablePreparedSession(old.scope,enrollment(old).generation));assert.equal(f.stores.has(cache),false);
});

test(`${portableTestBrowserEngine} R3 known loss under actual old33ab worker cannot reload its old G1 HTML when upgrade is offline`,{timeout:30000},async()=>{
 const oldWorker=execFileSync('git',['show','33ab47f35c33054a5677a73cc5d2236513f26dbd:public/experience-offline-worker.js'],{encoding:'utf8'});
 const helper=await build({entryPoints:['lib/portable-session-cache.ts'],bundle:true,write:false,format:'esm',plugins:[{name:'native-host-fixture',setup(builder){builder.onResolve({filter:/^@\/lib\/app-local-host$/},()=>({path:'native-host',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const getAppLocalHost=()=>({isNative:false});',loader:'js'}));}}]});
 const server=createServer(async(req,res)=>{const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/portable-sw.js'){res.setHeader('Content-Type','application/javascript');res.end("importScripts('/experience-offline-worker.js');self.installExperienceOfflineShell();");return;}
  if(url.pathname==='/experience-offline-worker.js'){res.setHeader('Content-Type','application/javascript');res.end(oldWorker);return;}
  if(url.pathname==='/portable-cache-test.mjs'){res.setHeader('Content-Type','application/javascript');res.end(helper.outputFiles[0].text);return;}
  if(url.pathname==='/api/pos/workstation'){res.statusCode=401;res.end('revoked');return;}
  res.setHeader('Content-Type','text/html');res.end('<html><body>fresh R3 document</body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await launchPortableTestBrowser();const context=await browser.newContext(),page=await context.newPage(),old=grant(),g1=enrollment(old),g2={scope:old.scope,generation:'legacy-newer-g2'};await page.goto(origin+'/pos/portable?portable_reentry=fixture');
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/portable-sw.js',{scope:'/pos/',updateViaCache:'none'});await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));window.cacheHelper=await import('/portable-cache-test.mjs');});
  const seed=async binding=>page.evaluate(async({binding,value,prefix,asset,assetCache})=>{await(await caches.open(assetCache)).put(asset,new Response('fixture public asset'));const index=await caches.open(prefix+'index'),response=await index.match('/__experience-offline__/pos'),meta=response?await response.json():{entries:{}},cache=prefix+'page-'+crypto.randomUUID();await(await caches.open(cache)).put('/pos/portable',new Response('<html><body><div data-portable-session-editor="true" data-portable-session-scope="'+binding.scope+'" data-portable-session-generation="'+binding.generation+'">legacy '+binding.generation+'</div></body></html>',{headers:{'Content-Type':'text/html'}}));meta.entries['/pos/portable']={cache,assetCache,assets:[new URL(asset,location.origin).href],grant:value,authorityPath:'/pos/portable',preparedAt:Date.now(),bytes:200};await index.put('/__experience-offline__/pos',Response.json(meta));return cache;},{binding,value:old,prefix:PREFIX,asset:ASSET,assetCache:ASSET_CACHE});
  const oldCache=await seed(g1);assert.equal(await page.evaluate(async()=>{const response=await fetch('/api/pos/workstation',{method:'POST',body:JSON.stringify({action:'staffAdmission'})});return response.status;}),401);
  await context.setOffline(true);const result=await page.evaluate(async binding=>{localStorage.setItem('known-denial:'+binding.generation,'1');try{await window.cacheHelper.revokePortablePreparedSession(binding.scope,binding.generation);return 'unexpected success';}catch(error){return error.requiresReload;}},g1);assert.equal(result,true);
  assert.equal((await page.evaluate(()=>caches.keys())).includes(oldCache),false);assert.equal((await page.reload()).status(),503);assert.doesNotMatch(await page.locator('body').innerText(),/legacy id-enrollment/);
  await context.setOffline(false);await page.goto(origin+'/pos/portable?portable_reentry=fixture2');await page.evaluate(async()=>{window.cacheHelper=await import('/portable-cache-test.mjs');});const newCache=await seed(g2);
  await context.setOffline(true);await page.evaluate(async binding=>{await window.cacheHelper.revokePortablePreparedSession(binding.scope,binding.generation).catch(()=>{});},g1);
  assert.ok((await page.evaluate(()=>caches.keys())).includes(newCache));assert.equal((await page.goto(origin+'/pos/portable')).status(),200);assert.match(await page.locator('body').innerText(),/legacy legacy-newer-g2/);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

test(`${portableTestBrowserEngine} durable worker persists old-client admission loss and permits clean same-ID G2 offline preparation`,{timeout:30000},async()=>{
 const helper=await build({entryPoints:['lib/portable-session-cache.ts'],bundle:true,write:false,format:'esm',plugins:[{name:'native-host-fixture',setup(builder){builder.onResolve({filter:/^@\/lib\/app-local-host$/},()=>({path:'native-host',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const getAppLocalHost=()=>({isNative:false});',loader:'js'}));}}]});
 const old=grant(),g1=enrollment(old),g2={scope:old.scope,generation:'actual-browser-new-enrollment'},owner=grant('/pos/book',{kind:'owner',scope:'owner-scope',scopes:['owner-scope'],viewerId:'owner'});
 let current=g1;
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/portable-sw.js'){res.setHeader('Content-Type','application/javascript');res.end("importScripts('/experience-offline-worker.js');self.installExperienceOfflineShell();");return;}
  if(url.pathname==='/experience-offline-worker.js'){res.setHeader('Content-Type','application/javascript');res.end(fs.readFileSync('public/experience-offline-worker.js','utf8'));return;}
  if(url.pathname==='/portable-cache-test.mjs'){res.setHeader('Content-Type','application/javascript');res.end(helper.outputFiles[0].text);return;}
  if(url.pathname==='/api/pos/workstation'){let body='';for await(const value of req)body+=value;let input;try{input=JSON.parse(body);}catch{}res.setHeader('Content-Type','application/json');if(input?.action==='staffAdmission'&&input.scope===current.scope&&input.generation===current.generation){res.end(JSON.stringify({authorized:true}));return;}res.statusCode=409;res.end(JSON.stringify({error:'same immutable conflict response'}));return;}
  if(url.pathname==='/api/experience/offline-context'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(old));return;}
  if(url.pathname==='/api/experience/offline-assets'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version:'fixture-build-0001',assets:[ASSET],files:[{path:ASSET,bytes:Buffer.byteLength(ASSET_BODY),sha256:HASH}],totalBytes:Buffer.byteLength(ASSET_BODY)}));return;}
  if(url.pathname===ASSET){res.setHeader('Content-Type','application/javascript');res.end(ASSET_BODY);return;}
  res.setHeader('Content-Type','text/html');res.end(html(old,'actual prepared '+current.generation));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await launchPortableTestBrowser();const context=await browser.newContext({userAgent:'Mozilla/5.0 Electron/44.4.5'}),page=await context.newPage();await page.goto(origin+'/pos/portable');
  await page.evaluate(async()=>{await navigator.serviceWorker.register('/portable-sw.js',{scope:'/pos/',updateViaCache:'none'});await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));});
  const prepare=async binding=>page.evaluate(async({binding,globalGeneration})=>{
   await(await import('/portable-cache-test.mjs')).resumePortablePreparedSession(binding.scope,binding.generation);
   return new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=event=>resolve(event.data.ok);navigator.serviceWorker.controller.postMessage({kind:'experience-offline-prepare',path:'/pos/portable',scope:binding.scope,generation:globalGeneration},[channel.port2]);});
  },{binding,globalGeneration:oldGeneration});
  assert.equal(await prepare(g1),true);
  await page.evaluate(async({owner,prefix})=>{const index=await caches.open(prefix+'index'),meta=await(await index.match('/__experience-offline__/pos')).json(),cache=prefix+'page-owner';await(await caches.open(cache)).put('/pos/book',new Response('<html><body>Owner stays</body></html>',{headers:{'Content-Type':'text/html'}}));meta.entries['/pos/book']={...meta.entries['/pos/portable'],cache,grant:owner,authorityPath:'/pos/book'};delete meta.entries['/pos/book'].portableSession;await index.put('/__experience-offline__/pos',Response.json(meta));await caches.open('portable-drafts-must-stay');},{owner,prefix:PREFIX});
  await context.setOffline(true);await page.reload();assert.match(await page.locator('body').innerText(),/actual prepared id-enrollment-old-id/);await context.setOffline(false);
  current=g2;
  const denied=await page.evaluate(async binding=>{const response=await fetch('/api/pos/workstation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'staffAdmission',...binding})});return{status:response.status,text:await response.text()};},g1);
  assert.equal(denied.status,409);assert.equal(denied.text,JSON.stringify({error:'same immutable conflict response'}));
  await context.setOffline(true);assert.equal((await page.reload()).status(),503);assert.doesNotMatch(await page.locator('body').innerText(),/actual prepared/);await page.goto(origin+'/pos/book');assert.equal(await page.locator('body').innerText(),'Owner stays');await context.setOffline(false);
  await page.goto(origin+'/pos/portable');assert.equal(await prepare(g2),true);
  await page.evaluate(async binding=>{await(await import('/portable-cache-test.mjs')).revokePortablePreparedSession(binding.scope,binding.generation);},g1);
  await context.setOffline(true);assert.equal((await page.goto(origin+'/pos/portable')).status(),200);assert.match(await page.locator('body').innerText(),/actual prepared actual-browser-new-enrollment/);
  assert.ok((await page.evaluate(()=>caches.keys())).includes('portable-drafts-must-stay'));
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
