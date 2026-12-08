import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useEffect}from'react';import{createRoot}from'react-dom/client';
 import{PortableEntry}from'./app/pos/portable/portable-entry';
 import{PortablePairSessionGuard}from'./app/pos/portable/portable-pair-session-guard';
 window.fixture={native:new URL(location.href).searchParams.has('guard'),status:200,commands:[],opened:[],routes:[],refreshes:0,flush:{saved:true,busy:false,operationBusy:false},mounts:0,signins:[],retired:[]};
 window.addEventListener('kingpos:desktop-flush',event=>Object.assign(event.detail,window.fixture.flush));window.addEventListener('kingpos:pair-writer-retired',event=>window.fixture.retired.push(event.detail));
 function Ticket(){useEffect(()=>{window.fixture.mounts++},[]);return <label>Unsubmitted ticket<input aria-label="Unsubmitted ticket" defaultValue="25.00"/></label>}
 createRoot(document.getElementById('root')).render(window.fixture.native?<PortablePairSessionGuard scope="salon:key" generation="generation"><Ticket/></PortablePairSessionGuard>:<PortableEntry initialRole={new URL(location.href).searchParams.has('pos')?'staff':'customer'}/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'isolated-client-adapters',setup(b){
 b.onResolve({filter:/^(?:next\/navigation|@\/components\/workspace-language|@\/lib\/portable-device-storage|@\/lib\/supabase\/browser|@\/lib\/app-local-host|@\/app\/pos\/portable\/actions)$|^\.\/(?:portable-fullscreen-button|touch-keyboard|portable-install-help|portable-native-mode-settings)$|^@\/components\/overlay-dismissal$|\.css$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('.css')?'export default new Proxy({}, {get:(_,key)=>key});':path==='next/navigation'?`const router={replace(path){window.fixture.routes.push(path)},refresh(){window.fixture.refreshes++}};export const useRouter=()=>router;`:path.endsWith('overlay-dismissal')?`export const useOverlayPortalHost=()=>document.body;export const useNativeDialogNavigation=()=>{};`:path.endsWith('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;`:path.endsWith('portable-device-storage')?`export const desktopDevice=()=>undefined;`:path.endsWith('supabase/browser')?`export const createSupabaseBrowserClient=()=>null;`:path.endsWith('app-local-host')?`export const appLocalRequestId=()=>crypto.randomUUID();export const getAppLocalHost=()=>({get isNative(){return window.fixture.native},async command(name,input){window.fixture.commands.push({name,input});if(window.fixture.status>=400)throw Object.assign(Error('Fixture admission failure'),{status:window.fixture.status});return{role:'staff',current:{id:'station'},serverNow:Date.now()}},async openOnline(path){window.fixture.opened.push(path)}});`:path.endsWith('/actions')?`export const forgetPortablePosAccessIdAction=async()=>{};export async function signInPortablePosAction(previous,form){window.fixture.signins.push(Object.fromEntries(form.entries()));return{error:null}};`:`export const PortableFullscreenButton=()=>null;export const PortableTouchKeyboard=()=>null;export const PortableInstallHelp=()=>null;export const PortableNativeModeSettings=()=>null;`}));
}}]});

async function fixture(work,query=''){
 const requests=[];let failPair=true;
 const server=createServer(async(req,res)=>{
  if(req.url?.startsWith('/api/pos/workstation')){
   res.setHeader('Content-Type','application/json');
   if(req.method!=='POST'){res.statusCode=401;res.end(JSON.stringify({error:'Not yet paired'}));return;}
   let raw='';for await(const part of req)raw+=part;const input=JSON.parse(raw);requests.push(input);
   if(input.action==='pairCredentials'&&failPair){failPair=false;res.statusCode=503;res.end(JSON.stringify({error:'Temporary pairing response failure'}));return;}
   res.end(JSON.stringify({role:'customer',current:{id:'station'},serverNow:Date.now()}));return;
  }
  if(req.url==='/api/pos/portable/device'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true}));return;}
  res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{const page=await browser.newPage({viewport:{width:768,height:1024}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>localStorage.setItem('fixture-queued-ticket',JSON.stringify({id:'original-operation-id',total:25})));await page.goto(`http://127.0.0.1:${server.address().port}${query}`);await work(page,requests);assert.deepEqual(errors,[]);}finally{await browser.close();await new Promise(r=>server.close(r));}
}

test('Customer uses ID and four-digit PIN; failed response retry keeps request identity and never persists PIN',{timeout:30000},async()=>fixture(async(page,requests)=>{
 const id=page.getByLabel('Pair ID',{exact:true}),pin=page.getByLabel('4-digit passcode',{exact:true});await id.waitFor();
 assert.equal(await page.locator('form input').count(),2);assert.equal(await page.getByLabel('Device name',{exact:true}).count(),0);assert.equal(await page.getByLabel('8-digit code',{exact:false}).count(),0);
 await id.fill('Front-Counter');await pin.fill('0123');await page.getByRole('button',{name:'Connect this screen',exact:true}).click();await page.getByRole('alert').getByText('Temporary pairing response failure',{exact:true}).waitFor();
 assert.equal(requests.length,1);assert.equal(requests[0].passcode,'0123');assert.equal(requests[0].action,'pairCredentials');assert.equal(requests[0].accessId,'Front-Counter');
 const pending=await page.evaluate(()=>JSON.parse(localStorage.getItem('reylumi:pending-customer-pair:v2')));assert.deepEqual(Object.keys(pending).sort(),['code','requestId','secret']);assert.equal(pending.code,'front-counter');assert.match(pending.requestId,/^[a-f0-9-]{36}$/);assert.match(pending.secret,/^[a-f0-9]{64}$/);assert.equal(requests[0].requestId,pending.requestId);assert.equal(requests[0].secret,pending.secret);
 await page.getByRole('button',{name:'Connect this screen',exact:true}).click();await page.waitForFunction(()=>window.fixture.routes.includes('/pos/portable/display'));
 assert.equal(requests.length,2);assert.equal(requests[1].requestId,requests[0].requestId);assert.equal(requests[1].secret,requests[0].secret);assert.equal(requests[1].passcode,'0123');assert.equal(await page.evaluate(()=>localStorage.getItem('reylumi:pending-customer-pair:v2')),null);
 const remaining=await page.evaluate(()=>Object.entries(localStorage).map(([key,value])=>({key,value})));assert.deepEqual(remaining.map(x=>x.key).sort(),['fixture-queued-ticket','reylumi:portable-role:v1']);assert.equal(JSON.parse(remaining.find(x=>x.key==='fixture-queued-ticket').value).id,'original-operation-id');
}));

test('actual POS login omits device-name input and submits a leading-zero four-digit passcode',{timeout:30000},async()=>fixture(async page=>{
 await page.getByLabel('Pair ID',{exact:true}).waitFor();assert.equal(await page.getByLabel('Device name',{exact:true}).count(),0);assert.equal(await page.locator('input[name=device_label]').count(),0);const pin=page.getByLabel('4-digit passcode',{exact:true});assert.equal(await pin.getAttribute('inputmode'),'numeric');assert.equal(await pin.getAttribute('pattern'),'[0-9]{4}');
 await page.getByLabel('Pair ID',{exact:true}).fill('front-counter');await pin.fill('0012');await page.getByRole('button',{name:'Open POS',exact:true}).click();await page.waitForFunction(()=>window.fixture.signins.length===1);const input=await page.evaluate(()=>window.fixture.signins[0]);assert.equal(input.passcode,'0012');assert.equal(input.access_id,'front-counter');assert.equal(Object.hasOwn(input,'device_label'),false);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-queued-ticket')),JSON.stringify({id:'original-operation-id',total:25}));
},'/?pos=1'));

for(const denial of [401,409])test(`session guard tolerates503 and fences${denial} without unmounting or losing saved work`,{timeout:30000},async()=>fixture(async page=>{
 const ticket=page.getByLabel('Unsubmitted ticket',{exact:true});await ticket.waitFor();await ticket.fill('Unsubmitted original values');await page.evaluate(()=>{window.originalInput=document.querySelector('input');window.fixture.status=503;window.dispatchEvent(new Event('focus'))});await page.waitForFunction(()=>window.fixture.commands.length>=2);
 assert.equal(await page.getByRole('alertdialog',{name:'Pair signed out'}).count(),0);assert.equal(await ticket.evaluate(e=>e.closest('[inert]')!==null),false);assert.deepEqual(await page.evaluate(()=>window.fixture.commands[0].input.input),{action:'staffAdmission',scope:'salon:key',generation:'generation'});await ticket.fill('Kept after 503');
 await page.evaluate(status=>{window.fixture.status=status;window.dispatchEvent(new Event('focus'))},denial);await page.getByRole('alertdialog',{name:'Pair signed out'}).waitFor();assert.equal(await ticket.evaluate(e=>e.closest('[inert]')!==null),true);assert.equal(await ticket.inputValue(),'Kept after 503');assert.equal(await page.evaluate(()=>window.originalInput===document.querySelector('input')),true);assert.equal(await page.evaluate(()=>window.fixture.mounts),1);
 await ticket.evaluate(e=>e.blur());const box=await ticket.boundingBox();assert.ok(box);await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await page.keyboard.type('Must be blocked');assert.equal(await ticket.evaluate(e=>document.activeElement===e),false,'inert content cannot gain user focus');assert.equal(await ticket.inputValue(),'Kept after 503');
 const button=page.getByRole('button',{name:'Sign in again',exact:true});for(const flush of [{saved:true,busy:true,operationBusy:false},{saved:true,busy:false,operationBusy:true}]){await page.evaluate(value=>window.fixture.flush=value,flush);await button.click();await page.getByRole('alertdialog').getByText('An operation is finishing.',{exact:false}).waitFor();assert.deepEqual(await page.evaluate(()=>window.fixture.opened),[]);}
 await page.evaluate(()=>window.fixture.flush={saved:true,busy:false,operationBusy:false});await button.click();await page.waitForFunction(()=>window.fixture.opened.length===1);const opened=await page.evaluate(()=>window.fixture.opened);assert.equal(opened.length,1);assert.match(opened[0],/^\/pos\/portable\?portable_reentry=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);assert.equal(await ticket.inputValue(),'Kept after 503');assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-queued-ticket')),JSON.stringify({id:'original-operation-id',total:25}));
},'/?guard=1'));


test('revoked pair retires its writer only after in-flight work settles; local storage failure has an explicit exit',{timeout:30000},async()=>fixture(async page=>{
 await page.getByLabel('Unsubmitted ticket').waitFor();await page.evaluate(()=>{window.fixture.flush={saved:false,busy:true,operationBusy:false};window.fixture.status=401;window.dispatchEvent(new Event('focus'));});
 await page.getByRole('alertdialog',{name:'Pair signed out'}).waitFor();assert.equal(await page.evaluate(()=>window.fixture.retired.length),0);
 await page.evaluate(()=>window.fixture.flush.busy=false);await page.waitForFunction(()=>window.fixture.retired.length===1);assert.deepEqual(await page.evaluate(()=>window.fixture.retired[0]),{ownershipScope:'salon:key:generation',saved:false});
 await page.getByRole('button',{name:'Sign in again',exact:true}).click();await page.getByText('Device storage is unavailable.',{exact:false}).waitFor();assert.deepEqual(await page.evaluate(()=>window.fixture.opened),[]);
 await page.getByRole('button',{name:'Accept loss & go to sign in'}).click();await page.waitForFunction(()=>window.fixture.opened.length===1);assert.equal(await page.evaluate(()=>window.fixture.mounts),1);assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture-queued-ticket')).id),'original-operation-id');
},'/?guard=1'));
