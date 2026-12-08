import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {execFileSync} from 'node:child_process';
import {webcrypto} from 'node:crypto';

const origin='https://reentry-fixture.example';
const baselineWorker=execFileSync('git',['show','360c19cff947606c4af2e85d5e50139703378cf3:public/experience-offline-worker.js'],{encoding:'utf8',windowsHide:true});
function reentry(isNative){
 const opened=[],assigned=[],exports={},location={origin:isNative?'null':origin,href:isNative?'reylumi-app://bundle/pos/portable':origin+'/pos/portable?date=2026-12-08'};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-session-reentry.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URLSearchParams,crypto:webcrypto,location,window:{location:{assign:target=>assigned.push(target)}},require:name=>{assert.equal(name,'@/lib/app-local-host');return{getAppLocalHost:()=>({isNative,openOnline:async target=>opened.push(target)})};}});
 return{reopen:exports.reopenPortableSession,opened,assigned,targets:isNative?opened:assigned};
}
async function oldWorker(){
 const stores=new Map(),listeners=new Map(),requests=[],absolute=value=>new URL(typeof value==='string'?value:value.url,origin).href;
 const caches={async open(name){if(!stores.has(name))stores.set(name,new Map());const rows=stores.get(name);return{async match(key){return rows.get(absolute(key))?.clone();},async put(key,response){rows.set(absolute(key),response.clone());},async keys(){return[...rows.keys()].map(url=>({url}));}};},async keys(){return[...stores.keys()];},async delete(name){return stores.delete(name);}};
 const now=Date.now(),grant={version:1,path:'/pos/portable',kind:'portable',viewerId:null,scope:'fixture:old-id',scopes:['fixture:old-id'],generation:'fixture-device-generation0001',grantRevision:'old-revision',issuedAt:now-1000,expiresAt:now+3600000};
 await(await caches.open('fixture-assets')).put('/_next/static/fixture.js',new Response('public asset'));await(await caches.open('fixture-old-page')).put('/pos/portable',new Response('old generation G1 prepared HTML'));
 await(await caches.open('fixture-owner-page')).put('/pos/book',new Response('Owner private cached HTML'));
 await(await caches.open('reylumi-offline-pos-v1-index')).put('/__experience-offline__/pos',Response.json({entries:{'/pos/portable':{cache:'fixture-old-page',assetCache:'fixture-assets',assets:[absolute('/_next/static/fixture.js')],grant,preparedAt:now}}}));
 const self={registration:{scope:origin+'/pos/'},location:{origin},navigator:{onLine:true},clients:{async matchAll(){return[];}},addEventListener:(name,listener)=>listeners.set(name,listener)};
 const fetch=async request=>{requests.push(absolute(request));return new Response('fresh server document');};
 vm.runInNewContext(baselineWorker,{self,caches,URL,Response,Headers,AbortSignal,TextEncoder,crypto:webcrypto,fetch});self.installExperienceOfflineShell();
 return{stores,requests,async navigate(target){let response;const background=[];listeners.get('fetch')({request:{url:absolute(target),method:'GET',mode:'navigate',headers:new Headers()},respondWith:value=>{response=value;},waitUntil:value=>background.push(value)});const value=response?await response:await fetch(target);await Promise.all(background);return value.text();}};
}

test('both web and opaque-origin native reentry bypass the actual live-baseline worker old POS HTML',async()=>{
 for(const native of [false,true]){const f=reentry(native),worker=await oldWorker();await f.reopen();assert.equal(f.targets.length,1);const target=f.targets[0],url=new URL(target,origin);assert.equal(url.pathname,'/pos/portable');assert.deepEqual([...url.searchParams.keys()],['portable_reentry']);assert.match(url.searchParams.get('portable_reentry'),/^[a-f0-9-]{36}$/);assert.equal(await worker.navigate(target),'fresh server document');assert.deepEqual(worker.requests,[origin+target]);assert.ok(worker.stores.has('fixture-owner-page'));assert.ok(worker.stores.has('fixture-assets'));assert.equal((native?f.assigned:f.opened).length,0);}
});

test('every staff/customer reopen gets a distinct one-use target without copying other page queries',async()=>{
 for(const native of [false,true]){const f=reentry(native),worker=await oldWorker();await f.reopen();await f.reopen('/pos/portable/display');await f.reopen('/pos/portable/display');assert.equal(new Set(f.targets).size,3);
  const values=f.targets.map(target=>new URL(target,origin));assert.deepEqual(values.map(url=>url.pathname),['/pos/portable','/pos/portable/display','/pos/portable/display']);assert.equal(new Set(values.map(url=>url.searchParams.get('portable_reentry'))).size,3);assert.ok(values.every(url=>[...url.searchParams.keys()].join(',')==='portable_reentry'));
  assert.equal(await worker.navigate(f.targets[1]),'fresh server document');assert.equal(await worker.navigate(f.targets[2]),'fresh server document');assert.ok(worker.stores.has('fixture-old-page'),'a navigation escape does not delete saved state or unrelated prepared documents');
 }
});
