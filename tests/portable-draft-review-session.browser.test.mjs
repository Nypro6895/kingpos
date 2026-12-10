import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const prefix='kingpos:portable-draft:v1:salon:draft-token:paired-device';
const originalId='00000000-0000-4000-8000-000000000901';
const payload={token:'draft-token',selectedStaffId:null,staffLines:[{staffId:'fixture-staff',label:'Manicure',amount:25}],customer:null,discount:0,subtotal:25,tax:0,tip:0,total:25,totalBeforeTip:25};
const record=generation=>({schema:1,savedAt:Date.now(),enrollmentGeneration:generation,originDeviceId:'same-device',outbox:{schema:1,version:4,head:{id:originalId,expectedVersion:4,payload,enrollmentGeneration:generation,originDeviceId:'same-device',occurredAt:'2026-12-10T20:00:00Z'},next:null,blocked:null},recovery:{lines:[{label:'Manicure',amount:25}]}});
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState,useCallback,useLayoutEffect}from'react';import{createRoot}from'react-dom/client';
 import{usePortableDraft}from'./app/pos/portable/use-portable-draft';import{DraftRegistrationRecovery}from'./app/pos/portable/draft-registration-recovery';import{registerOperationAuthority}from'./lib/portable-operation-generation';
 function App(){const[generation,setGeneration]=useState('new-generation'),[tokens,setTokens]=useState(['retired-a','retired-b']),[note,setNote]=useState(''),[value,setValue]=useState({lines:[]});
 useLayoutEffect(()=>registerOperationAuthority('salon:key',generation,'same-device'),[generation]);const restore=useCallback(value=>setValue(value),[]),onVersion=useCallback(()=>{},[]);
 const draft=usePortableDraft({scope:'salon:draft-token',operationScope:'salon:key',registrationGeneration:generation,registeredDeviceId:'same-device',legacyTokens:tokens,version:4,recovery:value,emptyRecovery:{lines:[]},restore,onVersion,paired:true});
 window.fixture={recreateTokens:()=>setTokens(current=>[...current].reverse()),changeGeneration:()=>setGeneration('later-generation'),retire:()=>window.dispatchEvent(new CustomEvent('kingpos:pair-writer-retired',{detail:{ownershipScope:'salon:key:'+generation}}))};
 return <main className="fixture-shell"><DraftRegistrationRecovery required={draft.registrationReview} candidates={draft.legacyCandidates} recover={draft.recoverRegistration} choose={draft.chooseLegacy}/><section className="fixture-entry"><label>Ticket note<input aria-label="Ticket note" value={note} onChange={event=>setNote(event.target.value)}/></label><output aria-label="Sync status">{draft.status}</output><output aria-label="Ready">{String(draft.ready)}</output><output aria-label="Retained values">{JSON.stringify(value)}</output></section></main>;
 }createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'isolated-review-transports',setup(builder){
 builder.onResolve({filter:/^(?:@\/lib\/portable-operations|@\/lib\/portable-native-client|@\/lib\/pos-local-display|@\/components\/workspace-language)$|portable-device-storage$/},({path})=>({path,namespace:'fixture'}));
 builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('portable-operations')?'export const portableCheckpoint=async()=>0;':path.endsWith('portable-native-client')?'export const PORTABLE_NATIVE_READY_CHANGED="fixture-native-ready";':path.endsWith('pos-local-display')?'export const publishLocalDisplaySnapshot=()=>{};':path.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;':'export const desktopDevice=()=>undefined;export const iosPortableDevice=()=>null;export const nativePortableDevice=()=>null;export const PORTABLE_NATIVE_STORAGE_FAILED="fixture-storage-failed";export const PORTABLE_NATIVE_HOST_READY="fixture-host-ready";export const portableDevice=()=>undefined;export const portableDeviceStorage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)};'}));
}}]});
const css=(await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:resolve('app/globals.css')})).css;

async function fixture(work,{width=1024,sameGeneration=false,offline=false}={}) {
 const posts=[],errors=[];let approve;
 const approved=new Promise(resolve=>approve=resolve);
 const sourceKey=prefix+':'+(sameGeneration?'new-generation':'old-generation'),sourceRaw=JSON.stringify(record(sameGeneration?'new-generation':'old-generation'));
 const server=createServer(async(request,response)=>{
  if(request.method!=='POST'){response.setHeader('content-type',request.url==='/bundle.js'?'text/javascript':'text/html');response.end(request.url==='/bundle.js'?bundle.outputFiles[0].text:'<style>'+css+'html,body,#root{height:100%;margin:0}.fixture-shell{display:flex;flex-direction:column;height:100dvh}.fixture-entry{flex:1;min-height:0;padding:16px}input{display:block;border:1px solid #777;min-height:44px}output{display:block}</style><div id="root"></div><script src="/bundle.js"></script>');return;}
  let raw='';for await(const part of request)raw+=part;const input=JSON.parse(raw);posts.push({path:request.url,input});response.setHeader('content-type','application/json');
  if(request.url==='/api/pos/portable/operations'){await approved;response.end(JSON.stringify({recoveryApproval:{generation:'new-generation',proof:'fixture-proof'}}));return;}
  response.end(JSON.stringify({kind:'ok',version:5}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try {
  const page=await browser.newPage({viewport:{width,height:850}});page.setDefaultTimeout(6000);page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(({sourceKey,sourceRaw,offline})=>{if(!localStorage.getItem(sourceKey))localStorage.setItem(sourceKey,sourceRaw);if(offline)Object.defineProperty(navigator,'onLine',{get:()=>false});},{sourceKey,sourceRaw,offline});
  await page.goto('http://127.0.0.1:'+server.address().port);await page.getByLabel('Ready',{exact:true}).getByText('true',{exact:true}).waitFor();
  await work({page,posts,approve,sourceKey,sourceRaw});assert.deepEqual(errors,[]);
 }finally{approve();await browser.close();await new Promise(resolve=>server.close(resolve));}
}
async function review(page){await page.getByRole('button',{name:'Review this saved draft',exact:true}).click();await page.getByRole('dialog',{name:'Review saved draft',exact:true}).waitFor();}
async function waitForApproval(posts){for(let i=0;i<100&&!posts.length;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(posts[0]?.input.action,'authorizeRecovery');}

for(const width of [390,1365])test(`recovery banner stays in flow at ${width}px; only explicit Review opens a dismissible native modal`,{timeout:30000},()=>fixture(async({page,posts,sourceKey,sourceRaw})=>{
 const banner=page.locator('[data-pos-draft-recovery-banner]'),input=page.getByRole('textbox',{name:'Ticket note'});
 assert.equal(await page.getByRole('dialog',{name:'Review saved draft'}).count(),0);
 const bannerBox=await banner.boundingBox(),inputBox=await input.boundingBox();assert.ok(bannerBox&&inputBox&&inputBox.y>=bannerBox.y+bannerBox.height);
 assert.ok(bannerBox.height<=64,'The notice stays compact');assert.equal(await banner.evaluate(node=>getComputedStyle(node).position),'static');
 await input.fill('Continue typing without an overlay');assert.equal(await input.inputValue(),'Continue typing without an overlay');assert.deepEqual(posts,[]);
 await review(page);const dialog=page.getByRole('dialog',{name:'Review saved draft'});assert.equal(await dialog.evaluate(node=>node.parentElement===document.body),true);
 const dialogBox=await dialog.boundingBox();assert.ok(dialogBox&&dialogBox.x>=0&&dialogBox.x+dialogBox.width<=width&&dialogBox.y>=0&&dialogBox.y+dialogBox.height<=850,'Review fits the viewport');
 const output=resolve('artifacts/portable-lookup-review-contrast-20261210/recovery');await mkdir(output,{recursive:true});await page.screenshot({path:resolve(output,`review-${width}.png`)});
 for(let i=0;i<7;i++){await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>Boolean(document.activeElement?.closest('dialog[open]'))),true,'Native modal keeps keyboard focus within review');}
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await input.fill('Kept and editable');assert.deepEqual(posts,[]);
 await review(page);await page.getByRole('button',{name:'Keep saved for later',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(await banner.isVisible(),true);assert.deepEqual(posts,[]);
 assert.equal(await page.evaluate(key=>localStorage.getItem(key),sourceKey),sourceRaw,'Review/Keep never changes the original copy');
 await page.screenshot({path:resolve(output,`banner-${width}.png`)});
},{width}));

test('same-content RSC token arrays cannot retire a pending recovery or change the original upload identity', {timeout:30000},()=>fixture(async({page,posts,approve,sourceKey,sourceRaw})=>{
 await review(page);await page.getByRole('button',{name:'Allow draft sync',exact:true}).click();await waitForApproval(posts);
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog',{name:'Review saved draft'}).isVisible(),true,'An authorization already in progress remains visible');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>Boolean(document.activeElement?.closest('dialog[open]'))),true);
 await page.evaluate(()=>window.fixture.recreateTokens());await page.waitForTimeout(150);approve();
 await page.getByLabel('Sync status').getByText('Draft synced',{exact:true}).waitFor();
 assert.equal(posts.length,2);assert.equal(posts[0].input.kind,'draft');assert.equal(posts[0].input.id,originalId);
 assert.equal(posts[1].path,'/api/pos/portable/draft');assert.equal(posts[1].input.id,originalId);assert.deepEqual(posts[1].input.payload,payload);
 assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.evaluate(key=>localStorage.getItem(key),sourceKey),sourceRaw);
}));

for(const reason of ['retired writer','new registration'])test(`a ${reason} cannot apply a late recovery approval or send its draft`,{timeout:30000},()=>fixture(async({page,posts,approve,sourceKey,sourceRaw})=>{
 await review(page);await page.getByRole('button',{name:'Allow draft sync',exact:true}).click();await waitForApproval(posts);
 await page.evaluate(reason=>reason==='retired writer'?window.fixture.retire():window.fixture.changeGeneration(),reason);await page.waitForTimeout(150);approve();
 await page.getByRole('alert').getByText('The POS view changed while review was finishing. Your draft is kept. Open Review again.',{exact:true}).waitFor();
 assert.equal(posts.length,1,'Late authorization is never uploaded');assert.equal(await page.evaluate(key=>localStorage.getItem(key),sourceKey),sourceRaw);
 const retained=await page.evaluate(prefix=>Object.keys(localStorage).filter(key=>key.startsWith(prefix)&&!key.includes('lineage')).map(key=>JSON.parse(localStorage.getItem(key))).filter(value=>value.outbox?.head),prefix);
 assert.ok(retained.length);assert.ok(retained.every(value=>value.outbox.head.id===originalId&&!value.outbox.head.recoveryApproval));
}));

test('reloading a retained browser draft with the same proven generation and device does not invent a registration review',{timeout:30000},()=>fixture(async({page,posts})=>{
 assert.equal(await page.locator('[data-pos-draft-recovery-banner]').count(),0);await page.reload();await page.getByLabel('Ready',{exact:true}).getByText('true',{exact:true}).waitFor();
 assert.equal(await page.locator('[data-pos-draft-recovery-banner]').count(),0);assert.deepEqual(posts,[]);
},{sameGeneration:true,offline:true}));
