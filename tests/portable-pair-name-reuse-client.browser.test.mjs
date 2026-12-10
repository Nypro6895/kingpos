import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {launchPortableTestBrowser,portableTestBrowserEngine} from './helpers/portable-test-browser.mjs';

const PENDING='reylumi:pending-customer-pair:v2';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{PortableEntry}from'./app/pos/portable/portable-entry';
 import{pendingCustomerPair,discardPendingCustomerPair}from'./lib/portable-workstation-client';
 window.fixture={routes:[],refreshes:0,pendingCustomerPair,discardPendingCustomerPair};
 createRoot(document.getElementById('root')).render(<PortableEntry initialRole="customer"/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'pair-entry-test-boundaries',setup(builder){
 builder.onResolve({filter:/^(?:next\/navigation|@\/components\/workspace-language|@\/lib\/portable-device-storage|@\/lib\/supabase\/browser|@\/lib\/app-local-host|@\/lib\/portable-session-cache|@\/lib\/portable-session-reentry|@\/lib\/portable-browser-entry)$|^\.\/(?:portable-login-form|portable-install-help)$|\.css$/},({path})=>({path,namespace:'fixture'}));
 builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('.css')?'export default new Proxy({}, {get:(_,key)=>key});'
  :path==='next/navigation'?'export const useRouter=()=>({replace(path){window.fixture.routes.push(path)},refresh(){window.fixture.refreshes++}});'
  :path.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>value=>value;'
  :path.endsWith('portable-device-storage')?'export const desktopDevice=()=>undefined;'
  :path.endsWith('supabase/browser')?'export const createSupabaseBrowserClient=()=>null;'
  :path.endsWith('app-local-host')?'export const appLocalRequestId=()=>crypto.randomUUID();export const getAppLocalHost=()=>({isNative:false});'
  :path.endsWith('portable-session-cache')?'export const resetPortablePreparedSession=async()=>{};'
  :path.endsWith('portable-browser-entry')?'export const isPortableBrowserClient=()=>true;export const preparePortableBrowserDocument=async()=>{};'
  :path.endsWith('portable-session-reentry')?'export const PORTABLE_HANDOFF_PARAMETER="portable_handoff",PORTABLE_REENTRY_PARAMETER="portable_reentry";export const reopenPortableSession=async(path,options)=>{window.fixture.routes.push(path);window.fixture.handoff=options?.handoff};'
  :path.endsWith('portable-login-form')?'export const PortablePosLoginForm=()=>null;export const PortableTransferConfirmation=()=>{throw Error("Unexpected transfer branch in stale-pair fixture")};'
  :'export const PortableInstallHelp=()=>null;'}));
}}]});

function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};}
const connected={kind:'ready',role:'customer',entryHandoff:{nonce:'a'.repeat(64)},data:{role:'customer',current:{id:'new-key-workstation'},serverNow:Date.now()}};
async function fixture(handle,work,{fastTimeout=false}={}){
 const requests=[],errors=[];
 const server=createServer(async(req,res)=>{
  if(req.url?.startsWith('/api/pos/workstation')){
   res.setHeader('Content-Type','application/json');
   if(req.method!=='POST'){res.statusCode=401;res.end(JSON.stringify({error:'Not paired'}));return;}
   let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);requests.push(input);
   const result=await handle(input,requests.length);
   if(!result)return;res.statusCode=result.status;res.end(JSON.stringify(result.body));return;
  }
  res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript':'text/html');
  res.end(req.url==='/fixture.js'?bundle.outputFiles[0].text:'<!doctype html><html><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await launchPortableTestBrowser();const context=await browser.newContext();
  await context.addInitScript(fastTimeout=>{
   if(fastTimeout){const timeout=AbortSignal.timeout.bind(AbortSignal);AbortSignal.timeout=milliseconds=>timeout(milliseconds===15000?1000:milliseconds);}
   localStorage.setItem('fixture-saved-ticket','preserved draft');
  },fastTimeout);
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
  await page.getByLabel('Pair ID',{exact:true}).waitFor();
  await work({page,context,requests,origin});assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
async function fill(page){await page.getByLabel('Pair ID',{exact:true}).fill('Same-Pair');await page.getByLabel('4-digit passcode',{exact:true}).fill('0012');}
const connect=page=>page.getByRole('button',{name:'Connect',exact:true}).click();
const pending=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),PENDING);

test(`${portableTestBrowserEngine} stale old-ID request401 retires only that attempt; next explicit connect creates a fresh request`,{timeout:30000},async()=>{
 await fixture((input,index)=>({status:index===1?401:200,body:index===1?{error:'This pairing request is no longer valid.'}:connected}),async({page,requests})=>{
  await fill(page);await connect(page);await page.getByRole('alert').getByText('This pairing request is no longer valid.',{exact:true}).waitFor();
  assert.equal(requests.length,1,'a definitive failure never resubmits automatically');assert.equal(await pending(page),null);
  assert.equal(await page.getByLabel('Pair ID',{exact:true}).inputValue(),'Same-Pair');assert.equal(await page.getByLabel('4-digit passcode',{exact:true}).inputValue(),'0012');
  await connect(page);await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));
  assert.equal(requests.length,2);assert.equal(requests[1].roleAdmissionVersion,1);assert.equal(await page.evaluate(()=>window.fixture.handoff),'a'.repeat(64));assert.notEqual(requests[0].requestId,requests[1].requestId);assert.notEqual(requests[0].secret,requests[1].secret);
  assert.equal(requests[0].accessId,requests[1].accessId);assert.equal(requests[0].passcode,requests[1].passcode);assert.equal(await pending(page),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-saved-ticket')),'preserved draft');
 });
});

test(`${portableTestBrowserEngine} 503 and an actual aborted fetch preserve the retry UUID and secret until success`,{timeout:30000},async()=>{
 await fixture((input,index)=>index===1?{status:503,body:{error:'Result is unknown.'}}:index===2?null:{status:200,body:connected},async({page,requests})=>{
  await fill(page);await connect(page);await page.getByRole('alert').getByText('Result is unknown.',{exact:true}).waitFor();const first=await pending(page);
  await connect(page);await page.getByRole('alert').filter({hasNotText:'Result is unknown.'}).waitFor();const afterTimeout=await pending(page);
  assert.equal(requests.length,2);assert.deepEqual(afterTimeout,first);assert.equal(requests[1].requestId,first.requestId);assert.equal(requests[1].secret,first.secret);
  await connect(page);await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));
  assert.equal(requests[2].requestId,first.requestId);assert.equal(requests[2].secret,first.secret);assert.equal(await pending(page),null);
  assert.deepEqual(Object.keys(first).sort(),['code','requestId','secret']);
 },{fastTimeout:true});
});

for(const status of [401,200])test(`${portableTestBrowserEngine} late ${status} cleanup preserves a newer attempt from another tab`,{timeout:30000},async()=>{
 const started=deferred(),response=deferred();
 await fixture(async()=>{started.resolve();return response.promise;},async({page,context,origin,requests})=>{
  await fill(page);await connect(page);await started.promise;
  const other=await context.newPage();await other.goto(origin);await other.waitForFunction(()=>Boolean(window.fixture));
  const newer=await other.evaluate(()=>window.fixture.pendingCustomerPair('different-new-id'));
  assert.notEqual(newer.requestId,requests[0].requestId);response.resolve({status,body:status===401?{error:'This pairing request is no longer valid.'}:connected});
  if(status===401)await page.getByRole('alert').waitFor();else await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));
  assert.deepEqual(await pending(page),newer);assert.deepEqual(await pending(other),newer);assert.equal(requests.length,1);
 });
});

test(`${portableTestBrowserEngine} cleanup storage failure cannot turn an acknowledged pairing into a failed sign-in`,{timeout:30000},async()=>{
 const started=deferred(),response=deferred();
 await fixture(async()=>{started.resolve();return response.promise;},async({page})=>{
  await fill(page);await connect(page);await started.promise;
  await page.evaluate(key=>{const remove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(name){if(name===key)throw Error('Storage unavailable');return remove.call(this,name);};},PENDING);
  response.resolve({status:200,body:connected});await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));
  assert.equal(await page.getByRole('alert').count(),0);
 });
});

test(`${portableTestBrowserEngine} rejected completed receipt cannot loop when storage removal fails but replacement is available`,{timeout:30000},async()=>{
 await fixture((input,index)=>({status:index===1?401:200,body:index===1?{error:'Enter the PIN again for a fresh sign-in.'}:connected}),async({page,requests})=>{
  await page.evaluate(key=>{const remove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(name){if(name===key)throw Error('Removal unavailable');return remove.call(this,name);};},PENDING);
  await fill(page);await connect(page);await page.getByRole('alert').getByText('Enter the PIN again for a fresh sign-in.',{exact:true}).waitFor();assert.equal(requests.length,1);const stale=await pending(page);assert.equal(stale.requestId,requests[0].requestId);
  await connect(page);await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));assert.equal(requests.length,2);assert.notEqual(requests[1].requestId,requests[0].requestId);assert.notEqual(requests[1].secret,requests[0].secret);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-saved-ticket')),'preserved draft');
 });
});
