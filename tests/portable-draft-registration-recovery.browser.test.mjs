import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHmac,createHash} from 'node:crypto';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState,useCallback,useLayoutEffect} from 'react';import{createRoot}from'react-dom/client';
 import{usePortableDraft}from'./app/pos/portable/use-portable-draft';
 import{DraftRegistrationRecovery}from'./app/pos/portable/draft-registration-recovery';
 import{registerOperationAuthority}from'./lib/portable-operation-generation';
 function App(){const[generation,setGeneration]=useState('new-generation');useLayoutEffect(()=>registerOperationAuthority('salon:key',generation,'same-device'),[generation]);const[value,setValue]=useState({lines:[]});const restore=useCallback(v=>setValue(v),[]);const onVersion=useCallback(()=>{},[]);
 const d=usePortableDraft({scope:'salon:draft-token',operationScope:'salon:key',registrationGeneration:generation,registeredDeviceId:'same-device',version:new URL(location.href).searchParams.has('conflict')?9:4,recovery:value,emptyRecovery:{lines:[]},restore,onVersion,paired:true});
 return <><button onClick={()=>setGeneration('later-generation')}>Change registration</button><output aria-label="Sync status">{d.status}</output><output aria-label="Retained values">{JSON.stringify(value)}</output><DraftRegistrationRecovery required={d.registrationReview} candidates={d.legacyCandidates} recover={d.recoverRegistration} choose={d.chooseLegacy}/></>;}
 createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'isolated-draft-adapters',setup(b){
 b.onResolve({filter:/^(?:@\/lib\/portable-operations|@\/lib\/portable-native-client|@\/lib\/pos-local-display|@\/components\/workspace-language)$|portable-device-storage$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('portable-operations')?'export const portableCheckpoint=async()=>0;':path.endsWith('portable-native-client')?'export const PORTABLE_NATIVE_READY_CHANGED="fixture-native-ready";':path.endsWith('pos-local-display')?'export const publishLocalDisplaySnapshot=()=>{};':path.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;':'export const desktopDevice=()=>undefined;export const iosPortableDevice=()=>null;export const nativePortableDevice=()=>null;export const PORTABLE_NATIVE_STORAGE_FAILED="fixture-storage-failed";export const PORTABLE_NATIVE_HOST_READY="fixture-host-ready";export const portableDevice=()=>undefined;export const portableDeviceStorage={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k)};'}));
}}]});
// Same canonical operation identity as the server module; the crypto helper is
// separately tested with real HMAC and tamper/expiry cases in runtime tests.
function canonical(input){const sort=v=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,sort(x)])):v;return JSON.stringify(sort({id:input.id,scope:input.scope,kind:input.kind,occurredAt:input.occurredAt,payload:input.payload,enrollmentGeneration:input.enrollmentGeneration,originDeviceId:input.originDeviceId}));}
test('a retained draft is not uploaded before explicit review; recovery preserves its request ID and receipt values',{timeout:30000},async()=>{
 const posts=[];let approved;
 const oldKey='kingpos:portable-draft:v1:salon:draft-token:paired-device',key=oldKey+':new-generation';
 const payload={token:'draft-token',customer:null,selectedStaffId:null,staffLines:[{staffId:'fixture-staff',serviceName:'Fixture service',total:25}],discount:0,subtotal:25,tax:0,tip:0,total:25,totalBeforeTip:25};
 const original={id:'00000000-0000-4000-8000-000000000901',expectedVersion:4,payload,enrollmentGeneration:'old-generation',originDeviceId:'same-device',occurredAt:'2026-11-30T20:00:00Z'};
 const server=createServer(async(req,res)=>{
  res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':req.method==='POST'?'application/json':'text/html');
  if(req.method!=='POST'){res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');return;}
  let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);posts.push({path:req.url,input});
  if(req.url==='/api/pos/portable/operations'&&input.action==='authorizeRecovery'){
   approved=canonical(input);const proof=Date.now()+600000+'.'+createHmac('sha256','isolated-test-key').update(createHash('sha256').update(approved).digest()).digest('hex');
   res.end(JSON.stringify({recoveryApproval:{generation:'new-generation',proof}}));return;
  }
  const operation={...input,scope:'salon:key',kind:'draft',payload:{token:input.token,expectedVersion:input.expectedVersion,snapshot:input.payload}};
  assert.equal(canonical(operation),approved,'the item admitted for recovery is exactly the item uploaded');
  assert.equal(input.recoveryApproval.generation,'new-generation');
  res.end(JSON.stringify({kind:'ok',version:5}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1024,height:768}});page.setDefaultTimeout(5000);
  await page.addInitScript(({key,original})=>localStorage.setItem(new URL(location.href).searchParams.has('conflict')?key+':new-generation':key,JSON.stringify({schema:1,savedAt:Date.now(),enrollmentGeneration:'old-generation',originDeviceId:'same-device',outbox:{schema:1,version:4,head:original,next:null,blocked:null},recovery:{lines:[{total:25}]}})),{key:oldKey,original});
  await page.goto(`http://127.0.0.1:${server.address().port}`);await page.getByRole('button',{name:'Review this saved draft'}).waitFor();assert.equal(posts.length,0);
  await page.getByRole('button',{name:'Review this saved draft'}).click();assert.equal(posts.length,0);
  await page.getByRole('button',{name:'Authorize this draft',exact:true}).click();await page.getByLabel('Sync status').getByText('Draft synced',{exact:true}).waitFor();
  assert.equal(posts.filter(x=>x.path==='/api/pos/portable/draft').length,1);const upload=posts.find(x=>x.path==='/api/pos/portable/draft').input;
  assert.equal(upload.id,original.id);assert.equal(upload.enrollmentGeneration,'old-generation');assert.deepEqual(upload.payload,payload);
  const saved=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);assert.equal(saved.outbox.head,null);assert.equal(saved.enrollmentGeneration,'new-generation');
  const postCount=posts.length;
  await page.getByRole('button',{name:'Change registration',exact:true}).click();
  await page.getByRole('button',{name:'Review this saved draft'}).click();
  await page.getByRole('button',{name:'Authorize this draft',exact:true}).click();
  await page.getByLabel('Sync status').getByText('Draft synced',{exact:true}).waitFor();
  assert.equal(posts.length,postCount,'reviewing an acknowledged retained cart sends no operation');
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).enrollmentGeneration,oldKey+':later-generation'),'later-generation');
  await page.goto(`http://127.0.0.1:${server.address().port}/?conflict=1`);
  await page.getByLabel('Sync status').getByText('The server receipt changed while this draft was offline. Review before continuing.',{exact:true}).waitFor();
  assert.equal(posts.filter(x=>x.path==='/api/pos/portable/draft').length,1,'registration recovery does not bypass an existing receipt version conflict');
  assert.equal(await page.getByRole('button',{name:'Authorize this draft',exact:true}).count(),0);
  assert.match(await page.getByLabel('Retained values').innerText(),/25/);
  const lockName='kingpos:native-draft:'+key;
  const held=()=>page.evaluate(name=>navigator.locks.query().then(q=>q.held.some(lock=>lock.name===name)),lockName);
  assert.equal(await held(),true);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kingpos:pair-writer-retired',{detail:{ownershipScope:'different:key:new-generation'}})));assert.equal(await held(),true,'another pair cannot release this draft writer');
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kingpos:pair-writer-retired',{detail:{ownershipScope:'salon:key:new-generation'}})));
  await page.waitForFunction(name=>navigator.locks.query().then(q=>!q.held.some(lock=>lock.name===name)),lockName);
  assert.match(await page.getByLabel('Retained values').innerText(),/25/);assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).outbox.schema,key),1,'retirement never erases original durable work');

 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
