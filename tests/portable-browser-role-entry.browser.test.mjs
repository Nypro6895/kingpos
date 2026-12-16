import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {launchPortableTestBrowser,portableTestBrowserEngine} from './helpers/portable-test-browser.mjs';

const PIN='0012',NONCE='a'.repeat(64),GEN='12345678-1234-4234-8234-123456789012';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{Activity,useEffect,useState}from'react';import{createRoot}from'react-dom/client';
 import{PortableBrowserPinGate,PortableOwnRoleExit}from'./app/pos/portable/portable-browser-pin-gate';
 import{PortableEntry}from'./app/pos/portable/portable-entry';
 import{PortablePosLoginForm}from'./app/pos/portable/portable-login-form';
 import{pendingCustomerPair,portableCustomerRoleBusy}from'./lib/portable-workstation-client';
 window.fixture={native:false,desktop:false,desktopSession:false,mounts:0,resets:0,reply:true,flushCalls:0,locks:[],flush:{saved:true,busy:false,operationBusy:false,financialPending:false},pendingCustomerPair,portableCustomerRoleBusy};
 const params=new URL(location.href).searchParams;window.fixture.native=params.has('native');window.fixture.desktop=params.has('desktop');window.fixture.desktopSession=params.has('desktopSession');
 window.addEventListener('kingpos:desktop-flush',event=>{window.fixture.flushCalls++;if(window.fixture.reply)Object.assign(event.detail,window.fixture.flush);});
 function Editor(){useEffect(()=>{window.fixture.mounts++},[]);return <section data-portable-session-editor data-portable-session-scope="salon:key" data-portable-session-generation="${GEN}"><label>Saved ticket<input defaultValue="25.00"/></label><PortableOwnRoleExit/></section>}
 function App(){const[visible,setVisible]=useState(true);window.fixture.activity=show=>setVisible(show);const view=params.get('view')??(location.pathname.includes('display')?'customer-gate':'staff-gate');return view==='staff'?<PortablePosLoginForm rememberedAccessId=""/>:view==='customer'?<PortableEntry initialRole="customer" requirePin/>:<Activity mode={visible?'visible':'hidden'}><PortableBrowserPinGate role={view==='customer-gate'?'customer':'staff'} scope={view==='customer-gate'?'station':'salon:key'} accessId="Same-Pair" expectedStaff={view==='customer-gate'?undefined:{keyId:'key',generation:'${GEN}'}} expectedCustomer={view==='customer-gate'?{workstationId:'station',generation:7}:undefined} nativeExpected={window.fixture.native||window.fixture.desktop}><Editor/></PortableBrowserPinGate></Activity>}
 createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'role-browser-adapters',setup(b){
 b.onResolve({filter:/^(?:next\/navigation|@\/components\/workspace-language|@\/components\/submit-button|@\/lib\/portable-device-storage|@\/lib\/supabase\/browser|@\/lib\/app-local-host|@\/lib\/portable-session-cache|@\/app\/pos\/portable\/actions)$|^\.\/(?:portable-fullscreen-button|touch-keyboard|portable-install-help|portable-native-mode-settings)$|\.css$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'tsx',resolveDir:process.cwd(),contents:path.endsWith('.css')?'export default new Proxy({}, {get:(_,key)=>key});'
 :path==='next/navigation'?'const router={replace(){},refresh(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);'
 :path.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;'
 :path.endsWith('submit-button')?'export const SubmitButton=props=><button {...props}/>;'
 :path.endsWith('portable-device-storage')?`const listeners=new Set();const state=()=>({locked:window.fixture.locked===true,scope:'salon:key',generation:'${GEN}',customer:{workstationId:'station',generation:7,salonId:'salon'},exitPending:false});export const desktopDevice=()=>window.fixture.desktop?{id:'desktop',...(window.fixture.desktopSession?{session:{state:async()=>state(),admit:async()=>state(),lock:async authority=>{window.fixture.locks.push(authority);window.fixture.locked=true;const next=state();for(const callback of listeners)callback(next);return next;},onState:callback=>{listeners.add(callback);return()=>listeners.delete(callback);}}}:{})}:undefined;`
 :path.endsWith('supabase/browser')?'export const createSupabaseBrowserClient=()=>null;'
 :path.endsWith('app-local-host')?'export const appLocalRequestId=()=>crypto.randomUUID();export const getAppLocalHost=()=>({get isNative(){return window.fixture.native},openOnline:async()=>{}});'
 :path.endsWith('portable-session-cache')?'export async function resetPortablePreparedSession(){window.fixture.resets++;}'
 :path.endsWith('/actions')?'export const forgetPortablePosAccessIdAction=async()=>{};export async function signInPortablePosAction(previous,form){return(await fetch("/staff",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(form))})).json();}'
 :'export const PortableFullscreenButton=()=>null;export const PortableTouchKeyboard=()=>null;export const PortableInstallHelp=()=>null;export const PortableNativeModeSettings=()=>null;'}));
}}]});

async function fixture(work,{view='staff-gate',query='',handle=()=>null}={}){
 const requests=[],nonceDocuments=new Map();
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/pos/workstation'||url.pathname==='/staff'){
   let raw='';for await(const chunk of req)raw+=chunk;const input=raw?JSON.parse(raw):{action:'GET'};requests.push({path:url.pathname,...input});
   const custom=await handle(input,requests);let result=custom;
   if(!result&&input.action==='consumeEntry'){
    const old=nonceDocuments.get(input.nonce);const allowed=input.nonce===NONCE&&(!old||old===input.documentId);if(allowed)nonceDocuments.set(input.nonce,input.documentId);
    result={status:allowed?200:401,body:allowed?{authorized:true}:{error:'Handoff belongs to another document.'}};
   }
   if(!result&&input.action==='ownExit')result={status:200,body:{ok:true,role:input.role,replayed:false}};
   result??={status:401,body:{error:'Not paired'}};res.statusCode=result.status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result.body));return;
  }
  if(url.pathname==='/api/pos/portable/device'){res.setHeader('Content-Type','application/json');res.end('{"ok":true}');return;}
  res.setHeader('Content-Type',url.pathname==='/fixture.js'?'text/javascript':'text/html');res.end(url.pathname==='/fixture.js'?bundle.outputFiles[0].text:'<!doctype html><html><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
 });await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{browser=await launchPortableTestBrowser();const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.addInitScript(()=>{localStorage.setItem('fixture-ticket','preserved');});
  await page.goto(origin+'/?view='+view+query);await work({page,context,origin,requests});assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
}
async function credentials(page){await page.getByLabel('Pair ID',{exact:true}).fill('Same-Pair');await page.getByLabel('4-digit passcode',{exact:true}).fill(PIN);}
const staffChallenge={error:null,admission:{kind:'transfer_required',role:'staff',expectedGeneration:GEN,deviceLabel:'Previous POS'}};
const customerChallenge={kind:'transfer_required',role:'customer',expectedConnection:'old-connection',expectedWorkstation:'station',expectedGeneration:7};
const ready=role=>({kind:'ready',role,entryHandoff:{nonce:NONCE}});

test(`${portableTestBrowserEngine} a new browser document holds children and requires PIN despite persistent session`,{timeout:30000},async()=>fixture(async({page,context,origin,requests})=>{
 await page.getByRole('button',{name:'Connect',exact:true}).waitFor();assert.equal(await page.getByLabel('Saved ticket').count(),0);assert.equal(await page.evaluate(()=>window.fixture.mounts),0);assert.equal(requests.length,0);
 await context.addCookies([{name:'portable-auth',value:'persistent-cookie',url:origin}]);await page.goto(origin+'/?view=customer-gate');await page.getByRole('button',{name:'Connect',exact:true}).waitFor();assert.equal(requests.length,0,'PIN gate never auto-resumes Customer by cookie');assert.equal(await page.getByLabel('Saved ticket').count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
}));

test(`${portableTestBrowserEngine} a one-use handoff admits one document and Activity/background/BFCache do not exit it`,{timeout:30000},async()=>fixture(async({page,context,origin,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();assert.equal(requests.filter(x=>x.action==='consumeEntry').length,1);assert.equal(new URL(page.url()).searchParams.has('portable_handoff'),false);
 await page.evaluate(()=>{document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));window.fixture.activity(false);});await page.waitForTimeout(40);await page.evaluate(()=>window.fixture.activity(true));await page.getByLabel('Saved ticket').waitFor();assert.equal(requests.filter(x=>x.action==='ownExit').length,0);
 const other=await context.newPage();await other.goto(origin+'/?view=staff-gate&portable_handoff='+NONCE);await other.getByRole('button',{name:'Connect',exact:true}).waitFor();assert.equal(await other.getByLabel('Saved ticket').count(),0);assert.equal(requests.filter(x=>x.action==='consumeEntry').length,2);assert.notEqual(requests[0].documentId,requests[1].documentId);assert.equal(await page.getByLabel('Saved ticket').count(),1);
},{query:'&portable_handoff='+NONCE}));

test(`${portableTestBrowserEngine} a reload is a new PIN document and pagehide retains operation and ordinary dirty fences`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();await page.evaluate(()=>{window.fixture.flush.operationBusy=true;window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false}));});await page.waitForTimeout(50);assert.equal(requests.filter(x=>x.action==='ownExit').length,0);
 await page.evaluate(()=>{window.fixture.flush.operationBusy=false;window.fixture.flush.busy=true;window.fixture.flush.financialPending=false;window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false}));});await page.waitForTimeout(50);assert.equal(requests.filter(x=>x.action==='ownExit').length,0,'manual dirty-exit permission must not loosen automatic pagehide');
 await page.reload();await page.getByRole('button',{name:'Connect',exact:true}).waitFor();assert.equal(await page.getByLabel('Saved ticket').count(),0);assert.equal(requests.filter(x=>x.action==='consumeEntry').length,1);
},{query:'&portable_handoff='+NONCE}));

test(`${portableTestBrowserEngine} unknown handoff consume keeps its nonce and explicit recheck uses the same document proof`,{timeout:30000},async()=>{
 let consumes=0;await fixture(async({page,requests})=>{
  await page.getByRole('button',{name:'Check sign-in again',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('portable_handoff'),NONCE);assert.equal(await page.getByLabel('Saved ticket').count(),0);assert.equal(await page.getByRole('button',{name:'Connect',exact:true}).count(),1,'PIN remains available');assert.equal(requests.length,1,'Unknown consume never resubmits automatically');
  await page.getByRole('button',{name:'Check sign-in again',exact:true}).click();await page.getByLabel('Saved ticket').waitFor();const checks=requests.filter(x=>x.action==='consumeEntry');assert.equal(checks.length,2);assert.equal(checks[0].nonce,checks[1].nonce);assert.equal(checks[0].documentId,checks[1].documentId);assert.equal(new URL(page.url()).searchParams.has('portable_handoff'),false);assert.equal(requests.some(x=>x.action==='pairCredentials'||x.path==='/staff'),false);
 },{query:'&portable_handoff='+NONCE,handle:input=>input.action==='consumeEntry'&&++consumes===1?{status:503,body:{error:'Sign-in result unknown.'}}:null});
});

test(`${portableTestBrowserEngine} Staff PIN first challenges; cancel clears PIN and confirmation reuses exact attempt`,{timeout:30000},async()=>{
 let calls=0;await fixture(async({page,requests})=>{
  await credentials(page);await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('alertdialog',{name:'Transfer POS to this device?',exact:true}).waitFor();assert.equal(requests.filter(x=>x.path==='/staff').length,1);assert.equal(await page.getByLabel('Saved ticket').count(),0);
  await page.getByRole('button',{name:'Go back',exact:true}).click();assert.equal(await page.getByLabel('4-digit passcode',{exact:true}).inputValue(),'');await credentials(page);await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('button',{name:'Transfer here',exact:true}).click();await page.getByLabel('Saved ticket').waitFor();
  const forms=requests.filter(x=>x.path==='/staff');assert.notEqual(forms[0].transfer_request_id,forms[1].transfer_request_id);assert.equal(forms[1].transfer_request_id,forms[2].transfer_request_id);assert.equal(forms[2].transfer_confirm,'yes');assert.equal(forms[2].transfer_expected_generation,GEN);assert.equal(forms[2].passcode,PIN);assert.equal(requests.filter(x=>x.action==='consumeEntry').length,1);
  assert.equal(await page.evaluate(pin=>Object.values(localStorage).some(v=>v.includes(pin)),PIN),false);
 },{view:'staff',handle:input=>input.access_id?{status:200,body:++calls===3?{error:null,admission:ready('staff')}:staffChallenge}:null});
});

test(`${portableTestBrowserEngine} Customer confirmation keeps original proof even when another tab replaces pending attempt`,{timeout:30000},async()=>fixture(async({page,context,origin,requests})=>{
 await credentials(page);await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('alertdialog',{name:'Transfer customer screen to this device?',exact:true}).waitFor();const first=requests.find(x=>x.action==='pairCredentials');assert.equal(first.roleAdmissionVersion,1);assert.equal(first.transferConfirm,undefined);
 const other=await context.newPage();await other.goto(origin+'/?view=customer');await other.waitForFunction(()=>Boolean(window.fixture));const newer=await other.evaluate(()=>window.fixture.pendingCustomerPair('other-pair'));
 await page.getByRole('button',{name:'Transfer here',exact:true}).click();await page.getByLabel('Saved ticket').waitFor();const forms=requests.filter(x=>x.action==='pairCredentials');assert.equal(forms.length,2);assert.equal(forms[1].requestId,first.requestId);assert.equal(forms[1].secret,first.secret);assert.equal(forms[1].transferExpectedConnection,'old-connection');assert.equal(forms[1].transferExpectedWorkstation,'station');assert.equal(forms[1].transferExpectedGeneration,7);assert.equal(forms[1].transferConfirm,true);
 assert.equal(await other.evaluate(()=>JSON.parse(localStorage.getItem('reylumi:pending-customer-pair:v2')).requestId),newer.requestId);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
},{view:'customer',handle:input=>input.action==='pairCredentials'?{status:200,body:input.transferConfirm?ready('customer'):customerChallenge}:null}));

test(`${portableTestBrowserEngine} unknown Customer transfer result retries the original request and confirmation`,{timeout:30000},async()=>{
 let confirmed=0;await fixture(async({page,requests})=>{
  await credentials(page);await page.getByRole('button',{name:'Connect',exact:true}).click();await page.getByRole('button',{name:'Transfer here',exact:true}).click();await page.getByRole('alert').getByText('Unknown transfer result.',{exact:true}).waitFor();await page.getByRole('button',{name:'Transfer here',exact:true}).click();await page.getByLabel('Saved ticket').waitFor();const forms=requests.filter(x=>x.action==='pairCredentials');assert.equal(forms.length,3);assert.equal(forms[0].requestId,forms[1].requestId);assert.equal(forms[1].requestId,forms[2].requestId);assert.equal(forms[1].secret,forms[2].secret);assert.equal(forms[2].transferConfirm,true);
 },{view:'customer',handle:input=>input.action==='pairCredentials'?input.transferConfirm?++confirmed===1?{status:503,body:{error:'Unknown transfer result.'}}:{status:200,body:ready('customer')}:{status:200,body:customerChallenge}:null});
});

test(`${portableTestBrowserEngine} explicit own exit checkpoints and unknown retry keeps the same authority receipt`,{timeout:30000},async()=>{
 let exits=0;await fixture(async({page,requests})=>{
  await page.getByLabel('Saved ticket').waitFor();await page.evaluate(()=>{window.fixture.flush.saved=false;});await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(requests.filter(x=>x.action==='ownExit').length,0);
  await page.evaluate(()=>{window.fixture.flush.saved=true;});await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('alert').getByText('Sign-out could not be confirmed. Reconnect and try again.',{exact:true}).waitFor();await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('button',{name:'Connect',exact:true}).waitFor();const own=requests.filter(x=>x.action==='ownExit');assert.equal(own.length,2);assert.equal(own[0].requestId,own[1].requestId);assert.equal(own[0].documentId,own[1].documentId);assert.deepEqual(own[0].expectedStaff,{keyId:'key',generation:GEN});assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
 },{query:'&portable_handoff='+NONCE,handle:input=>input.action==='ownExit'&&++exits===1?{status:503,body:{error:'Unknown exit result'}}:null});
});

test(`${portableTestBrowserEngine} pending own exit blocks editor interaction and confirmed late operation prevents navigation`,{timeout:30000},async()=>{
 let release,started;const held=new Promise(done=>release=done),called=new Promise(done=>started=done);
 await fixture(async({page,requests})=>{
  await page.getByLabel('Saved ticket').waitFor();await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await called;await page.locator('[data-portable-browser-role-body][inert]').waitFor();
  const input=page.getByLabel('Saved ticket');await input.click({force:true});await page.keyboard.type('99');assert.equal(await input.inputValue(),'25.00','Inert session prevents starting another editor action while exit is unknown');
  await page.evaluate(()=>{window.fixture.flush.operationBusy=true;});release({status:200,body:{ok:true,role:'staff'}});await page.getByRole('alert').getByText('This session is signed out. Keep this screen open until the current operation and saved work finish.',{exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/');assert.equal(await input.count(),1);assert.equal(requests.filter(x=>x.action==='ownExit').length,1);
 },{query:'&portable_handoff='+NONCE,handle:input=>{if(input.action==='ownExit'){started();return held;}return null;}});
});

test(`${portableTestBrowserEngine} explicit own exit keeps a modern dirty receipt with no financial selection and returns to PIN`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:false,financialPending:false};});
 await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('button',{name:'Connect',exact:true}).waitFor();
 const exits=requests.filter(input=>input.action==='ownExit');assert.equal(exits.length,1);assert.deepEqual(exits[0].expectedStaff,{keyId:'key',generation:GEN});
 assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
},{query:'&portable_handoff='+NONCE}));

test(`${portableTestBrowserEngine} explicit own exit blocks staged Gift or Rewards without ending admission`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:false,financialPending:true};});
 await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();
 await page.getByRole('alert').getByText('Finish or remove the pending gift card or reward request before signing out. Your work is kept.',{exact:true}).waitFor();
 assert.equal(requests.filter(input=>input.action==='ownExit').length,0);assert.equal(await page.getByLabel('Saved ticket').inputValue(),'25.00');
 await page.evaluate(()=>{window.fixture.flush.financialPending=false;});await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('button',{name:'Connect',exact:true}).waitFor();
 assert.equal(requests.filter(input=>input.action==='ownExit').length,1);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
},{query:'&portable_handoff='+NONCE}));

test(`${portableTestBrowserEngine} dirty legacy checkpoints without financial state keep the conservative exit fence`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:false};});
 await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await page.getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();
 assert.equal(requests.filter(input=>input.action==='ownExit').length,0);assert.equal(await page.getByLabel('Saved ticket').inputValue(),'25.00');
},{query:'&portable_handoff='+NONCE}));

test(`${portableTestBrowserEngine} explicit own exit still blocks operations, storage failure and a missing editor checkpoint`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();const exit=page.getByRole('button',{name:'Sign out this POS',exact:true});
 await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:true};});await exit.click();await page.getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.fixture.flush={saved:false,busy:true,operationBusy:false,financialPending:false};});await exit.click();await page.getByRole('alert').getByText('Saved work could not be confirmed. Keep this screen open and try again.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:false,financialPending:false};window.fixture.reply=false;});await exit.click();await page.getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();
 assert.equal(requests.filter(input=>input.action==='ownExit').length,0);assert.equal(await page.getByLabel('Saved ticket').inputValue(),'25.00');assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');
},{query:'&portable_handoff='+NONCE}));

for(const failure of ['storage','missing-reply','financial-selection','legacy-unknown-financial'])test(`${portableTestBrowserEngine} confirmed own exit retains the editor after a late ${failure} checkpoint`,{timeout:30000},async()=>{
 let release,started;const held=new Promise(done=>release=done),called=new Promise(done=>started=done);
 await fixture(async({page,requests})=>{
  await page.getByLabel('Saved ticket').waitFor();await page.getByRole('button',{name:'Sign out this POS',exact:true}).click();await called;
  await page.evaluate(failure=>{if(failure==='storage')window.fixture.flush.saved=false;else if(failure==='missing-reply')window.fixture.reply=false;else{window.fixture.flush.busy=true;if(failure==='financial-selection')window.fixture.flush.financialPending=true;else delete window.fixture.flush.financialPending;}},failure);
  release({status:200,body:{ok:true,role:'staff'}});await page.getByRole('alert').getByText(failure==='financial-selection'?'Finish or remove the pending gift card or reward request before signing out. Your work is kept.':'This session is signed out. Keep this screen open until the current operation and saved work finish.',{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/');assert.equal(await page.getByLabel('Saved ticket').count(),1);assert.equal(requests.filter(input=>input.action==='ownExit').length,1);
 },{query:'&portable_handoff='+NONCE,handle:input=>{if(input.action==='ownExit'){started();return held;}return null;}});
});

test(`${portableTestBrowserEngine} explicit Windows own exit checkpoints dirty work before the exact-generation native lock`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();const exit=page.getByRole('button',{name:'Sign out this POS',exact:true});
 await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:true};});await exit.click();await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.fixture.locks.length),0);
 await page.evaluate(()=>{window.fixture.flush={saved:false,busy:true,operationBusy:false,financialPending:false};});await exit.click();await page.getByRole('alert').getByText('Saved work could not be confirmed. Keep this screen open and try again.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.fixture.locks.length),0);
 await page.evaluate(()=>{window.fixture.flush={saved:true,busy:true,operationBusy:false,financialPending:false};window.fixture.reply=false;});await exit.click();await page.getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.fixture.locks.length),0);
 await page.evaluate(()=>{window.fixture.reply=true;window.fixture.flush.financialPending=true;});await exit.click();await page.getByRole('alert').getByText('Finish or remove the pending gift card or reward request before signing out. Your work is kept.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.fixture.locks.length),0);
 await page.evaluate(()=>{window.fixture.flush.financialPending=false;});await exit.click();await page.getByRole('button',{name:'Connect',exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.fixture.locks),[{scope:'salon:key',generation:GEN}]);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-ticket')),'preserved');assert.equal(requests.filter(input=>input.action==='ownExit').length,0);
},{query:'&desktop=1&desktopSession=1'}));

for(const platform of ['native','desktop'])test(`${portableTestBrowserEngine} ${platform} durable boot bypasses browser PIN and own-exit UI`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Saved ticket').waitFor();assert.equal(await page.getByRole('button',{name:'Sign out this POS',exact:true}).count(),0);assert.equal(requests.length,0);await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false})));await page.waitForTimeout(30);assert.equal(requests.length,0);
},{query:'&'+platform+'=1'}));
