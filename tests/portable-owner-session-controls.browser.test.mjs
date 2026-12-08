import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useEffect} from 'react';import{createRoot}from'react-dom/client';
 import{PortableWorkspaceWindow}from'./app/pos/portable/portable-workspace-window';
 import{PortableWorkspaceTabs}from'./app/pos/portable/portable-workspace-tabs';
 import{PortableFloatingNav}from'./app/pos/portable/portable-floating-nav';
 import{PORTABLE_POS_ROUTE_LINKS}from'./lib/pos-portable-routes';
 window.fixture={mounted:false};
 function Desk(){useEffect(()=>{window.fixture.mounted=true;const flush=e=>Object.assign(e.detail,{saved:true,busy:false,operationBusy:false});window.addEventListener('kingpos:desktop-flush',flush);return()=>{window.fixture.mounted=false;window.removeEventListener('kingpos:desktop-flush',flush)}},[]);return <p>Portable desk active</p>}
 createRoot(document.getElementById('root')).render(new URL(location.href).searchParams.has('nav')?<><PortableWorkspaceTabs localPanels items={PORTABLE_POS_ROUTE_LINKS} salonId="salon" salonName="Fixture salon" salonLogoUrl={null} salonTimezone="America/Chicago"/><PortableFloatingNav items={PORTABLE_POS_ROUTE_LINKS} salonName="Fixture salon"/></>:<PortableWorkspaceWindow><Desk/></PortableWorkspaceWindow>);
`},bundle:true,write:false,loader:{".css":"empty"},format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'client-adapters',setup(b){
 b.onResolve({filter:/^next\/(?:image|link|navigation)$|^@\/components\/(?:workspace-language|salon-member-badge|overlay-dismissal)$|^(?:@\/app\/pos\/portable\/|\.\/)?(?:portable-workspace-state|portable-sync-indicator|desktop-tools|workstation-devices|paired-workstation-bridge|portable-install-help|device-input-settings|portable-booking-notifications|portable-fullscreen-button)$|^@\/app\/pos\/pos-workspace-realtime-refresh$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'jsx',resolveDir:process.cwd(),contents:
  path==='next/navigation'?`const router={prefetch(){}};export const useRouter=()=>router;export const usePathname=()=>'/pos/portable';`:
  path==='next/link'?`import React from'react';export const useLinkStatus=()=>({pending:false});export default React.forwardRef(({prefetch,...props},ref)=><a {...props} ref={ref}/>);`:
  path==='next/image'?`import React from'react';export default function Image({fill,priority,...props}){return <img {...props}/>}`:
  path.endsWith('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;`:
  path.endsWith('salon-member-badge')?`export const SalonName=({name})=>name;`:
  path.endsWith('overlay-dismissal')?`export const useTransientOverlay=()=>{};`:
  path.endsWith('portable-workspace-state')?`export const usePortableWorkspaceState=()=>({scope:'salon:key',enrollmentGeneration:new URL(location.href).searchParams.get('generation')??'g1',offlineEnabled:false});`:
  `export const PortableSyncIndicator=()=>null,DesktopTools=()=>null,WorkstationDevices=()=>null,PairedWorkstationBridge=()=>null,PortableInstallHelp=()=>null,DeviceInputSettingsButton=()=>null,PortableBookingNotifications=()=>null,PortableFullscreenButton=()=>null,PosWorkspaceRealtimeRefresh=()=>null;`
 }));
}}]});

async function fixture(work){
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{await work(browser,`http://127.0.0.1:${server.address().port}`);}finally{await browser.close();await new Promise(r=>server.close(r));}
}

test('Portable header and floating navigation retain routes without logout or ID-management controls',{timeout:30000},async()=>fixture(async(browser,url)=>{
 const page=await browser.newPage({viewport:{width:1194,height:834}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url+'?nav=1');await page.getByRole('navigation',{name:'POS workspace'}).waitFor();
 assert.equal(await page.getByRole('navigation',{name:'POS workspace'}).getByRole('link').count(),5);
 const menu=page.getByRole('button',{name:'Open portable navigation'});await menu.waitFor();await menu.focus();await page.keyboard.press('Enter');
 await page.getByRole('menu',{name:'Portable navigation for Fixture salon'}).waitFor();
 assert.equal(await page.getByRole('menu').getByRole('menuitem').count(),5);
 assert.equal(await page.locator('form').count(),0);
 assert.equal(await page.getByRole('button',{name:/lock|sign out|log out|create.*id|change.*passcode|delete.*id/i}).count(),0);
 assert.equal(await page.locator('[data-portable-floating-nav-lock]').count(),0);
 assert.deepEqual(errors,[]);
}));

test('Portable duplicate window cannot take over a session; revoked generation cannot block the new session',{timeout:30000},async()=>fixture(async(browser,url)=>{
 const context=await browser.newContext(),a=await context.newPage(),b=await context.newPage(),next=await context.newPage();context.setDefaultTimeout(7000);
 await a.goto(url);await a.getByText('Portable desk active').waitFor();
 await b.goto(url);await b.getByText('POS is open in another window of this session.',{exact:false}).waitFor();
 assert.equal(await b.getByRole('button',{name:'Use POS here'}).count(),0);
 assert.equal(await b.getByText('ID is already in use',{exact:false}).count(),0,'local writer contention is not a foreign ID session');
 await b.evaluate(()=>{const channel=new BroadcastChannel('kingpos:window-handoff:portable-pos:salon:key:g1');channel.postMessage({kind:'takeover',requestId:crypto.randomUUID(),expiresAt:Date.now()+1000});channel.close();});
 await b.getByRole('button',{name:'Check again'}).click();await b.getByText('POS is open in another window of this session.',{exact:false}).waitFor();
 assert.equal(await a.evaluate(()=>window.fixture.mounted),true,'a Portable window ignores takeover messages');
 await next.goto(url+'?generation=g2');await next.getByText('Portable desk active').waitFor();
 assert.equal(await a.evaluate(()=>window.fixture.mounted),true,'new generation does not steal or mutate old saved work');
 await a.close();await b.getByRole('button',{name:'Check again'}).click();await b.getByText('Portable desk active').waitFor();
}));
