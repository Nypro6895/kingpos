import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {createServer} from 'node:http';
import {launchPortableTestBrowser,portableTestBrowserEngine} from './helpers/portable-test-browser.mjs';

const generation='00000000-0000-4000-8000-000000000011';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useEffect}from'react';import{createRoot}from'react-dom/client';
 import{PortableBrowserPinGate}from'./app/pos/portable/portable-browser-pin-gate';
 import{PairedCustomerDisplay}from'./app/pos/customer-display/paired-customer-display';
 import{CustomerDisplayClient}from'./app/pos/customer-display/customer-display-client';
 import{DeviceInputSettingsButton}from'./app/pos/portable/device-settings-panel';
 window.fixture={native:new URL(location.href).searchParams.has('native'),desktop:new URL(location.href).searchParams.has('desktop'),customerBusy:false,flush:{saved:true,busy:false,operationBusy:false},reopened:[],permission:'interactive',commands:[]};
 if(window.fixture.desktop)window.kingposDesktop={version:1,storage:{get:key=>localStorage.getItem(key),set:(key,value)=>localStorage.setItem(key,value),remove:key=>localStorage.removeItem(key)}};
 const settings={appDownloadUrl:'',customerBackgroundImageUrl:null,customerLeftAdImageUrl:null,customerRightAdImageUrl:null,customerLeftAdText:'',customerRightAdText:'',customerPromoTitle:'Welcome',customerPromoBody:'',customerShowBarcode:false,customerShowCustomerName:true,customerShowReceiptStatus:true,customerShowSalonName:true,customerShowServiceName:true,customerShowStaffName:true,salonLogoUrl:null,salonName:'Fixture Salon',tipSuggestions:[10,15,20]};window.fixture.settings=settings;
 const session={role:'customer',current:{id:'station',generation:7,label:'Pair A'},settings,serviceCatalog:[],snapshot:null};
 function Editor(){useEffect(()=>{const flush=event=>Object.assign(event.detail,window.fixture.flush);window.addEventListener('kingpos:desktop-flush',flush);return()=>window.removeEventListener('kingpos:desktop-flush',flush);},[]);return <div data-portable-session-editor data-portable-session-scope="salon:key" data-portable-session-generation="${generation}"><label>Saved ticket<input defaultValue="preserved"/></label><DeviceInputSettingsButton/></div>}
 const params=new URL(location.href).searchParams;
 createRoot(document.getElementById('root')).render(params.has('legacy')?<CustomerDisplayClient token="legacy-display" settings={settings} serviceCatalog={[]}/>:<PortableBrowserPinGate role={params.has('pos')?'staff':'customer'} scope={params.has('pos')?'salon:key':'station'} expectedStaff={params.has('pos')?{keyId:'key',generation:'${generation}'}:undefined} expectedCustomer={params.has('pos')?undefined:{workstationId:'station',generation:7}} nativeExpected={window.fixture.native||window.fixture.desktop}>{params.has('pos')?<Editor/>:<PairedCustomerDisplay session={session}/>}</PortableBrowserPinGate>);
`},bundle:true,write:false,outdir:'fixture-ui',format:'iife',platform:'browser',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},plugins:[{name:'settings-ui-boundaries',setup(b){
 b.onResolve({filter:/^next\/(navigation|image|link)$|^@\/components\/(workspace-language|gift-card\/pos-gift-card|rewardlumi\/visit-rewards)$|^@\/lib\/(supabase\/browser|app-local-host|portable-session-cache|portable-session-reentry|portable-workstation-client)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path:module})=>({loader:'tsx',resolveDir:process.cwd(),contents:module==='next/navigation'?`export const usePathname=()=>location.pathname;const router={push(){},replace(){},refresh(){},back(){}};export const useRouter=()=>router;export const useSearchParams=()=>new URLSearchParams(location.search);`
 :module==='next/image'?'export default function Image({priority,unoptimized,fill,...props}){return <img {...props}/>;}'
 :module==='next/link'?'export const useLinkStatus=()=>({pending:false});export default function Link({prefetch,...props}){return <a {...props}/>;}'
 :module.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>value=>value;export const workspaceDialogText=value=>value;export const useWorkspaceLocale=()=>"en-US";'
 :module.endsWith('gift-card/pos-gift-card')?'export const GiftCustomerControl=()=>null;export const GiftDialog=()=>null;'
 :module.endsWith('rewardlumi/visit-rewards')?'export const VisitRewards=()=>null;'
 :module.endsWith('supabase/browser')?'export const createSupabaseBrowserClient=()=>null;'
 :module.endsWith('app-local-host')?'export const appLocalRequestId=()=>crypto.randomUUID();export const getAppLocalHost=()=>({get isNative(){return window.fixture.native},openOnline:async()=>{}});'
 :module.endsWith('portable-session-cache')?'export const resetPortablePreparedSession=async()=>{};'
 :module.endsWith('portable-session-reentry')?'export const PORTABLE_REENTRY_PARAMETER="portable_reentry",PORTABLE_HANDOFF_PARAMETER="portable_handoff";export const reopenPortableSession=async path=>{window.fixture.reopened.push(path)};'
 :`export const portableCustomerRoleBusy=()=>window.fixture.customerBusy;export const pendingCustomerPair=async()=>({});export const discardPendingCustomerPair=async()=>{};export async function workstationRequest(input){const response=await fetch('/api/pos/workstation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error),{status:response.status});return data;}export function createPairedDisplayTransport(id,lost,permission){window.fixture.setPermission=(allowed,state)=>permission(allowed,state);return{subscribe(receive,status){queueMicrotask(()=>{receive(null);status('connected');permission(true)});return()=>{}},tip:async()=>true,customer:async()=>true,dismiss(){},command:async(name,input)=>{window.fixture.commands.push({name,input});return name==='settings'?window.fixture.settings:{ok:true,data:null}},subscribeBenefits:()=>()=>{},getScopeKey:()=>id}}` }));
 b.onLoad({filter:/\.tsx?$/},({path:file})=>{const source=fs.readFileSync(file,'utf8');if(!/^\s*['"]use server['"]/.test(source))return;const names=[...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(match=>match[1]);return{loader:'js',contents:names.map(name=>`export async function ${name}(){return{ok:false,error:'Fixture has no backend'}}`).join('\n')};});
}}]});
const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text;
const globals=(await postcss([tailwind()]).process(fs.readFileSync('app/globals.css','utf8'),{from:path.resolve('app/globals.css')})).css;
const css=globals+'\n'+bundle.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
const output='artifacts/portable-id-name-reuse-20261208/customer-settings-browser';fs.mkdirSync(output,{recursive:true});
const screenshot=(page,name)=>page.screenshot({path:output+'/'+portableTestBrowserEngine+'-'+name+'.png'});

async function fixture(work,{viewport={width:1024,height:768},query='',userAgent,standalone=false,ownExitStatus=200}={}){
 const requests=[],errors=[];let exitStatus=ownExitStatus;
 const server=createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/pos/workstation'){let raw='';for await(const chunk of req)raw+=chunk;const input=JSON.parse(raw);requests.push(input);res.setHeader('Content-Type','application/json');res.statusCode=input.action==='ownExit'?exitStatus:200;res.end(JSON.stringify(input.action==='ownExit'?(exitStatus===200?{ok:true,role:input.role}:{error:'Uncertain sign-out'}):{authorized:true}));return;}
  if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);return;}
  if(url.pathname==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);return;}
  const asset=path.resolve('public','.'+url.pathname);if(asset.startsWith(path.resolve('public')+path.sep)&&fs.existsSync(asset)&&fs.statSync(asset).isFile()){res.end(fs.readFileSync(asset));return;}
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
 });await new Promise(done=>server.listen(0,'127.0.0.1',done));let browser;
 try{browser=await launchPortableTestBrowser();const context=await browser.newContext({viewport,...(userAgent?{userAgent}:{})});await context.addInitScript(standalone=>{if(standalone)Object.defineProperty(navigator,'standalone',{value:true});localStorage.setItem('fixture-preserved-draft','untouched');},standalone);const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port+'/pos/portable/display?portable_handoff='+'a'.repeat(64)+query);await work({page,requests,setExitStatus:value=>exitStatus=value});assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
}
const settings=page=>page.getByRole('dialog',{name:'Settings',exact:true});

test(`${portableTestBrowserEngine} paired Customer has exactly one Settings gear; healthy state and own-exit exist only inside the dialog`,{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByLabel('Phone',{exact:true}).waitFor();await page.getByLabel('Phone',{exact:true}).pressSequentially('123');const typed=await page.getByLabel('Phone',{exact:true}).inputValue();
 assert.equal(await page.getByRole('button',{name:'Settings',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'Appearance',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Sign out this screen',exact:true}).count(),0);assert.equal(await page.getByText('Pair A',{exact:true}).count(),0);assert.equal(await page.getByText('Interactive',{exact:true}).count(),0);
 await screenshot(page,'customer-front');await page.getByRole('button',{name:'Settings',exact:true}).click();await settings(page).getByText('Pair A',{exact:true}).waitFor();await settings(page).getByText('Interactive',{exact:true}).waitFor();await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).waitFor();await screenshot(page,'customer-settings');await settings(page).getByRole('button',{name:'Close settings',exact:true}).click();assert.equal(await page.getByLabel('Phone',{exact:true}).inputValue(),typed);assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-preserved-draft')),'untouched');
}));

test(`${portableTestBrowserEngine} narrow reconnecting, view-only and another-window screens retain an operable Settings exit`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByLabel('Phone',{exact:true}).waitFor();for(const reason of ['reconnecting','view-only','another-window']){await page.evaluate(reason=>window.fixture.setPermission(false,reason),reason);await page.getByRole('button',{name:'Settings',exact:true}).click();await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).waitFor();const exit=await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).boundingBox();assert.ok(exit.height>=44,JSON.stringify({exit,computed:await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).evaluate(n=>({min:getComputedStyle(n).minHeight,html:n.outerHTML,parent:n.parentElement.parentElement.parentElement.outerHTML}))}));if(reason==='view-only')await screenshot(page,'narrow-view-only-settings');assert.equal(await settings(page).evaluate(node=>node.closest('[inert]')===null),true);await settings(page).getByRole('button',{name:'Close settings',exact:true}).click();}assert.equal(requests.filter(input=>input.action==='ownExit').length,0);
},{viewport:{width:390,height:844}}));

test(`${portableTestBrowserEngine} Customer own-exit busy guard and unknown-result retry stay inside actual Settings`,{timeout:30000},async()=>fixture(async({page,requests,setExitStatus})=>{
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.evaluate(()=>{window.fixture.customerBusy=true;});await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).click();await settings(page).getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();assert.equal(requests.filter(input=>input.action==='ownExit').length,0);
 await page.evaluate(()=>{window.fixture.customerBusy=false;});await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).click();await settings(page).getByRole('alert').getByText('Sign-out could not be confirmed. Reconnect and try again.',{exact:true}).waitFor();setExitStatus(200);await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).click();await page.waitForFunction(()=>window.fixture.reopened.includes('/pos/portable/display'));const exits=requests.filter(input=>input.action==='ownExit');assert.equal(exits.length,2);assert.equal(exits[0].requestId,exits[1].requestId);assert.deepEqual(exits[0].expectedCustomer,{workstationId:'station',generation:7});assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-preserved-draft')),'untouched');
},{ownExitStatus:503}));

test(`${portableTestBrowserEngine} POS save and busy safeguards still run from the existing Settings dialog`,{timeout:30000},async()=>fixture(async({page,requests})=>{
 await page.getByRole('button',{name:'Device settings',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Device settings',exact:true});await page.evaluate(()=>{window.fixture.flush.saved=false;});await dialog.getByRole('button',{name:'Sign out this POS',exact:true}).click();await dialog.getByRole('alert').getByText('Saved work could not be confirmed. Keep this screen open and try again.',{exact:true}).waitFor();await page.evaluate(()=>{window.fixture.flush.saved=true;window.fixture.flush.operationBusy=true;});await dialog.getByRole('button',{name:'Sign out this POS',exact:true}).click();await dialog.getByRole('alert').getByText('An operation is finishing. Keep this screen open.',{exact:true}).waitFor();assert.equal(requests.filter(input=>input.action==='ownExit').length,0);assert.equal(await page.getByLabel('Saved ticket').inputValue(),'preserved');
},{query:'&pos=1'}));

for(const standalone of [false,true])test(`${portableTestBrowserEngine} iPad ${standalone?'Home Screen':'Safari'} has Settings guidance and no DOM fullscreen button`,{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'Settings',exact:true}).click();await settings(page).locator('[data-portable-display-mode-settings]').waitFor();await settings(page).getByText(standalone?"Opened from Home Screen. Safari's toolbar is already hidden.":'In Safari, tap Share, then Add to Home Screen. If Open as Web App is shown, turn it on. Open the new icon, then choose POS or Customer and sign in.',{exact:true}).waitFor();assert.equal(await page.locator('[data-customer-display-fullscreen-button]').count(),0);const exit=await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).boundingBox();assert.ok(exit.y>=0&&exit.y+exit.height<=768,JSON.stringify(exit));await screenshot(page,standalone?'ipad-homescreen-settings':'ipad-safari-settings');await settings(page).locator('[data-portable-display-mode-settings]').scrollIntoViewIfNeeded();await screenshot(page,standalone?'ipad-homescreen-guide':'ipad-safari-guide');
},{userAgent:'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',standalone}));

test(`${portableTestBrowserEngine} unpaired legacy display keeps Appearance and never receives Portable own-exit`,{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'Appearance',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Appearance',exact:true});await dialog.waitFor();assert.equal(await dialog.getByRole('button',{name:'Sign out this screen',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Settings',exact:true}).count(),0);
},{query:'&legacy=1'}));

if(portableTestBrowserEngine==='chromium')test('supported browser fullscreen includes the external Settings gear and keeps its dialog usable',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'Enter full view',exact:true}).click();await page.waitForFunction(()=>document.fullscreenElement?.hasAttribute('data-portable-customer-shell'));await page.getByRole('button',{name:'Settings',exact:true}).click();await settings(page).getByRole('button',{name:'Sign out this screen',exact:true}).waitFor();await screenshot(page,'fullscreen-settings');await settings(page).getByRole('button',{name:'Close settings',exact:true}).click();await page.getByRole('button',{name:'Exit full view',exact:true}).click();await page.waitForFunction(()=>!document.fullscreenElement);
}));
