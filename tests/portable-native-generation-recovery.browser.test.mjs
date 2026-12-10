import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const scope='00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002';
const g1='00000000-0000-4000-8000-000000000101',g2='00000000-0000-4000-8000-000000000102',g3='00000000-0000-4000-8000-000000000103';
const prefix='kingpos:portable-draft:v1:'+scope+':native-device';
const pointer='kingpos:portable-native-recovery:v1:'+scope;
const pending=(generation,id,total=25)=>({schema:1,savedAt:Date.now(),enrollmentGeneration:generation,originDeviceId:'original-local-session',outbox:{schema:1,version:4,head:{id,expectedVersion:4,payload:{token:'old-private-alias',selectedStaffId:null,staffLines:[],customer:null,discount:0,subtotal:total,tax:0,tip:0,total,totalBeforeTip:total},enrollmentGeneration:generation,originDeviceId:'original-local-session',occurredAt:'2026-12-01T20:00:00Z',recoveryApproval:{generation,proof:'original-proof'}},next:null,blocked:null},recovery:{total}});
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState,useCallback,useLayoutEffect}from'react';import{createRoot}from'react-dom/client';
 import{usePortableDraft}from'./app/pos/portable/use-portable-draft';import{DraftRegistrationRecovery}from'./app/pos/portable/draft-registration-recovery';import{registerOperationAuthority}from'./lib/portable-operation-generation';
 function App(){const q=new URL(location.href).searchParams,generation=q.get('g'),operationScope=q.get('id')??'${scope}';useLayoutEffect(()=>registerOperationAuthority(operationScope,generation,'current-local-session'),[operationScope,generation]);const[value,setValue]=useState({total:0});const restore=useCallback(v=>setValue(v),[]),onVersion=useCallback(()=>{},[]);const d=usePortableDraft({scope:'${scope}',operationScope,registrationGeneration:generation,registeredDeviceId:'current-local-session',version:4,recovery:value,emptyRecovery:{total:0},restore,onVersion,paired:true});window.fixtureCheckpoint=()=>d.checkpoint({total:0});return <><output aria-label="Ready">{String(d.ready)}</output><output aria-label="Sync status">{d.status}</output><output aria-label="Retained values">{JSON.stringify(value)}</output><DraftRegistrationRecovery required={d.registrationReview} candidates={d.legacyCandidates} recover={d.recoverRegistration} choose={d.chooseLegacy}/></>;}createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'native-generation-adapters',setup(b){
 b.onResolve({filter:/^(?:@\/lib\/portable-operations|@\/lib\/portable-native-client|@\/lib\/pos-local-display|@\/components\/workspace-language)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('portable-operations')?'export const portableCheckpoint=async(scope,key)=>Number(localStorage.getItem("checkpoint:"+key))||0;':path.endsWith('portable-native-client')?'export const PORTABLE_NATIVE_READY_CHANGED="fixture-native-ready";':path.endsWith('pos-local-display')?'export const publishLocalDisplaySnapshot=()=>{};':'export const WorkspaceText=({text})=>text;'}));
}}]});

async function fixture(work){
 const posts=[],server=createServer((req,res)=>{if(req.method==='POST'){posts.push(req.url);res.setHeader('Content-Type','application/json');res.end('{}');return;}res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{const context=await browser.newContext();context.setDefaultTimeout(7000);await context.addInitScript(()=>{
   Object.defineProperty(navigator,'onLine',{get:()=>false});const documentId='fixture-document-'+Date.now()+'-'+Math.random();window.nativeCalls=[];
   window.__reylumiNativePayments=1;window.webkit={messageHandlers:{reylumi:{}}};
   // The backing map is hidden behind the actual synchronous native storage
   // API. Like Swift, a living owner refuses same-key writes/acquisition.
   window.__reylumiPortableDevice={version:1,platform:'ios',storage:{
    get:key=>localStorage.getItem('vault:'+key),
    set(key,value){window.nativeCalls.push({action:'set',key});if(key.startsWith('kingpos:portable-draft:v1:')&&localStorage.getItem('writer:'+key)!==documentId)throw Error('writer-required');localStorage.setItem('vault:'+key,value);},
    remove(key){if(key.startsWith('kingpos:portable-draft:v1:')&&localStorage.getItem('writer:'+key)!==documentId)throw Error('writer-required');localStorage.removeItem('vault:'+key);}
   },async request(input){window.nativeCalls.push(structuredClone(input));if(input.action==='writer.acquire'){const owner=localStorage.getItem('writer:'+input.key);if(owner&&owner!==documentId)return {acquired:false};localStorage.setItem('writer:'+input.key,documentId);return {acquired:true,token:documentId};}if(input.action==='writer.release'){if(localStorage.getItem('writer:'+input.key)===input.token)localStorage.removeItem('writer:'+input.key);return {released:true};}throw Error('Unexpected native action');}};
  });const page=await context.newPage(),errors=[];context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));page.on('pageerror',e=>errors.push(e.message));
  await work({page,context,url:'http://127.0.0.1:'+server.address().port+'/pos/portable',posts});assert.deepEqual(errors,[]);assert.deepEqual(posts,[],'a retained native draft must not upload before explicit review');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
}

test('new native ID session opens beside a living old writer and copies original operation/proof without mutating it',{timeout:30000},async()=>fixture(async({page,context,url})=>{
 await page.goto(url+'?g='+g1);await page.getByLabel('Ready').getByText('true',{exact:true}).waitFor();const oldKey=prefix+':'+g1,raw=JSON.stringify(pending(g1,'original-operation'));
 await page.evaluate(({key,raw,pointer})=>{window.__reylumiPortableDevice.storage.set(key,raw);window.__reylumiPortableDevice.storage.set(pointer,key);},{key:oldKey,raw,pointer});
 const next=await context.newPage();await next.goto(url+'?g='+g2);await next.getByRole('button',{name:'Review this saved draft'}).waitFor();assert.equal(await next.getByLabel('Ready').innerText(),'true');
 assert.equal(await next.evaluate(key=>window.__reylumiPortableDevice.storage.get(key),oldKey),raw);
 const copied=await next.evaluate(key=>JSON.parse(window.__reylumiPortableDevice.storage.get(key)),prefix+':'+g2);assert.deepEqual(copied.outbox.head,JSON.parse(raw).outbox.head);assert.equal(copied.recovery.total,25);
 assert.equal(await page.evaluate(key=>localStorage.getItem('writer:'+key),oldKey)!==null,true);assert.equal(await next.evaluate(key=>window.nativeCalls.some(c=>c.action==='writer.release'&&c.key===key),oldKey),false);
 const duplicate=await context.newPage();await duplicate.goto(url+'?g='+g2);await duplicate.getByLabel('Sync status').getByText('POS is already open in another window.',{exact:false}).waitFor();assert.equal(await duplicate.getByLabel('Ready').innerText(),'false');
}));

test('native upgrade discovers the legacy stable slot without acquiring or marking its held writer',{timeout:30000},async()=>fixture(async({page,url})=>{
 const raw=JSON.stringify(pending('legacy-generation','legacy-operation'));
 await page.addInitScript(({key,raw})=>{localStorage.setItem('vault:'+key,raw);localStorage.setItem('writer:'+key,'suspended-old-document');},{key:prefix,raw});
 await page.goto(url+'?g='+g2);await page.getByRole('button',{name:'Review this saved draft'}).waitFor();assert.equal(await page.getByLabel('Ready').innerText(),'true');
 assert.equal(await page.evaluate(key=>window.__reylumiPortableDevice.storage.get(key),prefix),raw);assert.equal(await page.evaluate(key=>window.nativeCalls.some(c=>c.action==='writer.acquire'&&c.key===key),prefix),false);
 assert.equal(await page.evaluate(key=>JSON.parse(window.__reylumiPortableDevice.storage.get(key)).outbox.head.id,prefix+':'+g2),'legacy-operation');
}));

test('native source checkpoints and acknowledged lineage survive reload without resurrecting a completed request',{timeout:30000},async()=>fixture(async({page,context,url})=>{
 const raw=JSON.stringify(pending('legacy-generation','checkpointed-operation'));
 await page.addInitScript(({key,raw})=>localStorage.setItem('vault:'+key,raw),{key:prefix,raw});
 await page.goto(url+'?g='+g1);await page.getByRole('button',{name:'Review this saved draft'}).waitFor();
 await page.evaluate(key=>{const value=JSON.parse(window.__reylumiPortableDevice.storage.get(key));localStorage.setItem('checkpoint:'+key,String(Date.now()+10000));window.fixtureCheckpoint();},prefix+':'+g1);
 const tombstone=await page.evaluate(key=>JSON.parse(window.__reylumiPortableDevice.storage.get(key)),prefix+':'+g1);assert.equal(tombstone.outbox,undefined);assert.equal(tombstone.savedAt,0);assert.ok(tombstone.recoveryKeys.includes(prefix));
 const next=await context.newPage();await next.goto(url+'?g='+g2);await next.getByLabel('Ready').getByText('true',{exact:true}).waitFor();assert.equal(await next.getByRole('button',{name:'Review this saved draft'}).count(),0);assert.equal(await next.getByLabel('Retained values').innerText(),'{"total":0}');
 const later=await context.newPage();await later.goto(url+'?g='+g3);await later.getByLabel('Ready').getByText('true',{exact:true}).waitFor();assert.equal(await later.getByRole('button',{name:'Review this saved draft'}).count(),0);assert.equal(await later.evaluate(key=>window.__reylumiPortableDevice.storage.get(key),prefix),raw);
}));

test('native manifest rejects another ID and offers multiple retained same-ID drafts for explicit choice',{timeout:30000},async()=>fixture(async({page,url})=>{
 const foreign='kingpos:portable-draft:v1:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000099:native-device:'+g1;
 const one=JSON.stringify(pending(g1,'operation-one',25)),two=JSON.stringify(pending(g2,'operation-two',50));
 await page.addInitScript(({prefix,pointer,g1,g2,foreign,one,two})=>{localStorage.setItem('vault:'+prefix+':'+g1,one);const value=JSON.parse(two);value.recoveryKeys=[prefix+':'+g1,foreign];localStorage.setItem('vault:'+prefix+':'+g2,JSON.stringify(value));localStorage.setItem('vault:'+pointer,prefix+':'+g2);localStorage.setItem('vault:'+foreign,JSON.stringify({...value,recovery:{total:999}}));},{prefix,pointer,g1,g2,foreign,one,two});
 await page.goto(url+'?g='+g3);await page.getByRole('button',{name:'Review this saved draft'}).click();await page.getByRole('button',{name:'Open saved draft',exact:false}).first().waitFor();assert.equal(await page.getByRole('button',{name:'Open saved draft',exact:false}).count(),2);
 await page.getByRole('button',{name:'Open saved draft',exact:false}).first().click();await page.getByRole('button',{name:'Review this saved draft'}).waitFor();assert.doesNotMatch(await page.getByLabel('Retained values').innerText(),/999/);assert.equal(await page.evaluate(key=>window.nativeCalls.some(c=>c.key===key),foreign),false);
}));
