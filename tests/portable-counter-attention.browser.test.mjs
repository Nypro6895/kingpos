import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import fs from 'node:fs';
import {launchPortableTestBrowser} from './helpers/portable-test-browser.mjs';

const scope='salon:key',at='2026-12-20T16:00:00Z';
const row=(id,kind='request')=>({id,eventId:kind==='request'?null:id,bookingId:'booking-'+id,kind,at,startAt:at,updatedAt:at,customerName:kind==='request'?'Maya':'Linh',serviceNames:['Manicure'],staffNames:['Tracy'],actionable:kind==='request',viewed:false});
let server,browser,bundle;
let state={page:null,older:null,malformed:false,mode:'ok',calls:[],confirmed:[],committed:new Set()};
const states=new Map();
async function start(){
 if(server)return;
 bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';
 import{PortableBookingNotifications}from'./app/pos/portable/portable-booking-notifications';
 import*as ops from'./lib/portable-operations';import{registerOperationAuthority}from'./lib/portable-operation-generation';
 import{portableDraftStates,PORTABLE_DRAFT_STATE_CHANGED}from'./lib/portable-draft-status';
 registerOperationAuthority('${scope}','generation','device');window.ops=ops;window.setDraft=value=>{portableDraftStates.set('${scope}',value);window.dispatchEvent(new Event(PORTABLE_DRAFT_STATE_CHANGED));};window.settingsOpened=0;window.addEventListener('kingpos:open-device-settings',()=>window.settingsOpened++);
 window.fixtureManage=async input=>{const response=await fetch('/fixture-confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});return response.json();};
 const params=new URL(location.href).searchParams;function App(){const[tab,setTab]=useState('POS');return <><div style={{position:'fixed',top:8,right:8}}><PortableBookingNotifications salonId='salon' timezone='America/Chicago' canConfirm={!params.has('readonly')} canViewAppointments={!params.has('nobook')} scope='${scope}' syncEnabled={!params.has('nosync')} identity={JSON.stringify(['${scope}','generation','device'])}/></div><main><button onClick={()=>setTab('Report')}>Report</button><output>{tab}</output></main></>;}createRoot(document.getElementById('root')).render(<App/>);
 `},bundle:true,write:false,outdir:'fixture',platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'counter-boundaries',setup(b){
  b.onResolve({filter:/^next\/link$|^@\/components\/(workspace-language|overlay-dismissal)$|^@\/lib\/pos-workspace-sync$|^\.\/actions$/},args=>({path:args.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:process.cwd(),contents:path==='next/link'?`import React from'react';export default function Link({href,...props}){return React.createElement('a',{href,...props});}`:path.endsWith('workspace-language')?`import {translateVietnamese} from './lib/vietnamese-dictionary';const vi=new URL(location.href).searchParams.has('vi');const translate=value=>translateVietnamese(value,vi);export const WorkspaceText=({text})=>translate(text);export const useWorkspaceTranslation=()=>translate;export const useWorkspaceLocale=()=>vi?'vi-VN':'en-US';`:path.endsWith('overlay-dismissal')?`export const useNativeDialogNavigation=()=>{};export const useTransientOverlay=()=>{};`:path.endsWith('pos-workspace-sync')?`import{useEffect}from'react';export function usePosResourceRefresh(s,r,refresh,{enabled=true}={}){useEffect(()=>{window.counterRefresh=refresh;if(enabled)void refresh();},[refresh,enabled]);}`:`export const portableManageBooking=input=>window.fixtureManage(input);`}));
 }}]});
 server=createServer(async(req,res)=>{
  const state=states.get(req.headers['x-counter-fixture']);
  const url=new URL(req.url,'http://fixture.invalid');
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles.find(f=>f.path.endsWith('.js')).text);return;}
  if(url.pathname==='/app.css'){res.setHeader('Content-Type','text/css');res.end(bundle.outputFiles.find(f=>f.path.endsWith('.css')).text);return;}
  if(url.pathname==='/api/pos/portable/attention'){
   state.identities.push(req.headers['x-reylumi-portable-identity']);
   res.setHeader('Content-Type','application/json');
   if(req.method==='POST'){let text='';for await(const part of req)text+=part;if(state.viewError){res.statusCode=503;res.end(JSON.stringify({error:state.viewError,code:'retryable'}));return;}const finish=()=>{for(const id of JSON.parse(text).ids){const item=state.page.items.find(x=>x.eventId===id);if(item&&!item.viewed){item.viewed=true;state.page.unreadCount--;state.page.attentionCount--;}}res.end('{"ok":true}');};if(state.deferView){state.deferView=false;state.releaseView=finish;state.viewDeferred();return;}finish();return;}
   state.attentionReads=(state.attentionReads||0)+1;const snapshot=JSON.stringify(state.malformed?{ok:false,error:'unavailable'}:url.searchParams.has('before')?state.older:state.page);if(state.deferRead){state.deferRead=false;state.releaseRead=()=>res.end(snapshot);state.readDeferred();return;}res.end(snapshot);return;
  }
  if(url.pathname==='/fixture-confirm'){let text='';for await(const part of req)text+=part;const input=JSON.parse(text);state.confirmed.push(input);res.setHeader('Content-Type','application/json');if(state.confirmError){res.end(JSON.stringify({ok:false,error:state.confirmError}));return;}state.page.items=state.page.items.filter(x=>x.bookingId!==input.bookingId);state.page.attentionCount--;state.page.requestCount--;state.page.items.unshift({...row('self-confirmed','confirmed'),bookingId:input.bookingId});state.page.attentionCount++;state.page.unreadCount++;res.end(JSON.stringify({ok:true,data:{id:input.bookingId,status:'confirmed',updatedAt:at}}));return;}
  if(url.pathname==='/api/pos/portable/operations'){
   let text='';for await(const part of req)text+=part;const input=JSON.parse(text);state.calls.push(input);res.setHeader('Content-Type','application/json');
   if(input.action==='authorizeRecovery'){res.end(JSON.stringify({recoveryApproval:{generation:'generation',proof:'fixture-proof'}}));return;}
   if(state.mode==='auth'){res.statusCode=401;res.end('{}');return;}
   if(state.mode==='permission'){res.statusCode=403;res.end('{}');return;}
   if(state.mode==='configuration'){res.end(JSON.stringify({kind:'blocked',code:'configuration',message:'Offline staff check-in is unavailable until the server configuration is restored.'}));return;}
   if(state.mode==='lost'){state.committed.add(input.id);state.mode='ok';res.statusCode=503;res.end('{}');return;}
   state.committed.add(input.id);res.end(JSON.stringify({kind:'ok',data:{ticketId:input.id}}));return;
  }
  if(url.pathname.startsWith('/api/')){res.statusCode=404;res.end('{}');return;}
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><link rel="stylesheet" href="/app.css"><style>*{box-sizing:border-box}body{margin:0;font:14px Arial;color:#18181b;--text-primary:#18181b;--text-secondary:#52525b}button,a{font:inherit}main{padding:80px 12px}.sr-only{position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await launchPortableTestBrowser();
}
after(async()=>{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));});
async function fixture(work,query=''){
 await start();state={page:{items:[row('request'),row('event','changed')],attentionCount:2,requestCount:1,unreadCount:1,cursor:null},older:null,malformed:false,mode:'ok',calls:[],confirmed:[],committed:new Set(),identities:[]};
 const fixtureId=String(states.size+1);states.set(fixtureId,state);
 const context=await browser.newContext({viewport:{width:1024,height:768},extraHTTPHeaders:{'x-counter-fixture':fixtureId}}),errors=[],external=[];
 await context.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')return route.continue();external.push(route.request().url());return route.abort();});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 try{await page.goto('http://127.0.0.1:'+server.address().port+'/pos/portable'+query);await work({page,context});assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.ok(state.identities.every(value=>value===JSON.stringify(['salon:key','generation','device'])));}finally{await context.close();}
}

async function waitOperations(page,predicate){for(let n=0;n<100;n++){const rows=await page.evaluate(()=>window.ops.listPortableOperations('salon:key'));if(predicate(rows))return rows;await page.waitForTimeout(50);}throw Error('Saved operation did not reach the expected state');}

test('one counter bell separates viewed updates, unresolved requests and retained auth failures across tabs',{timeout:60000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();state.mode='auth';
 await page.evaluate(()=>window.ops.savePortableOperation('salon:key','receipt',{customerName:'Sam',total:25,lines:[{serviceLabel:'Manicure',total:25}]}));
 const bell=page.getByRole('button',{name:'POS notifications, 3 needing attention'});await bell.waitFor();await bell.click();
 await page.getByText('Appointments 2',{exact:true}).waitFor();
 await page.getByText('Sync 1',{exact:true}).waitFor();
 await page.getByRole('heading',{name:'Needs confirmation',exact:true}).waitFor();await page.getByRole('heading',{name:'Updates',exact:true}).waitFor();await page.getByRole('heading',{name:'Saved changes'}).waitFor();
 assert.equal(await page.getByText('Viewing an update does not confirm an appointment.',{exact:false}).count(),0);
 assert.equal(await page.getByRole('link',{name:'View appointment',exact:true}).count(),2,'View remains distinct from Confirm and Mark viewed');
 await page.getByText('Sign in with the original POS ID to upload this saved work.',{exact:false}).waitFor();
 await page.getByRole('button',{name:'Mark viewed',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();
 await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor();assert.equal(state.confirmed.length,1);assert.equal(state.confirmed[0].payload.updatedAt,at);
 await page.getByText('Appointments 0',{exact:true}).waitFor();
 await page.getByText('Sync 1',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Open sign-in settings',exact:true}).click();assert.equal(await page.evaluate(()=>window.settingsOpened),1);
 await page.getByRole('button',{name:'Close POS notifications'}).click();await page.getByRole('button',{name:'Report',exact:true}).click();await page.getByText('Report',{exact:true}).last().waitFor();
 await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).click();state.mode='ok';await page.getByRole('button',{name:'Try again',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 0 needing attention'}).waitFor();
 await waitOperations(page,rows=>rows[0]?.state==='synced');assert.equal(state.committed.size,1);
}));

test('uncertain upload retries exactly the same saved operation; draft conflicts are included and never silently overwritten',{timeout:60000},async()=>fixture(async({page})=>{
 state.mode='lost';const saved=await page.evaluate(()=>window.ops.savePortableOperation('salon:key','receipt',{customerName:'Maya',total:40}));
 await waitOperations(page,rows=>rows[0]?.errorCode==='retryable');
 await page.getByRole('button',{name:'POS notifications, 3 needing attention'}).click();await page.getByText('Upload not confirmed. This saved change will retry.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Cancel ticket',exact:true}).count(),0);
 await page.getByRole('button',{name:'Try again',exact:true}).click();await waitOperations(page,rows=>rows[0]?.state==='synced');
 assert.deepEqual(state.calls.map(x=>x.id),[saved.id,saved.id]);assert.equal(state.committed.size,1);assert.deepEqual(state.calls[0].payload,state.calls[1].payload);
 await page.evaluate(()=>window.setDraft({pending:true,attention:true,code:'conflict',message:'This receipt changed on another screen. Review the current receipt.'}));await page.getByRole('link',{name:'Review draft in POS'}).waitFor();assert.equal(await page.getByRole('button',{name:'Retry draft',exact:true}).count(),0);
 await page.getByRole('button',{name:'Close POS notifications'}).click();await page.getByRole('button',{name:'Report',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 3 needing attention'}).waitFor();
}));

test('invalid successful API payload preserves last appointments and reports a retryable error without a crash',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();state.malformed=true;await page.evaluate(()=>window.counterRefresh());await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();await page.getByText('Unable to connect right now. Please try again when you are online.',{exact:true}).waitFor();await page.getByText('Maya',{exact:true}).waitFor();
}));

test('rejected confirmation stays visible after successful background reads until an explicit new action',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();state.confirmError='Appointment changed on another device. Reload and try again.';
 await page.getByRole('button',{name:'Confirm',exact:true}).click();const alert=page.getByRole('alert').filter({hasText:state.confirmError});await alert.waitFor();
 await page.evaluate(async()=>{await window.counterRefresh();await new Promise(requestAnimationFrame);});await alert.waitFor();assert.equal(state.page.items.find(item=>item.kind==='request').actionable,true);
 state.confirmError=null;await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor();assert.equal(await alert.count(),0);assert.equal(state.confirmed.length,2);
}));

test('failed viewed write remains actionable after a successful read and clears only on explicit retry',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();state.viewError='Could not save viewed appointments.';
 await page.getByRole('button',{name:'Mark viewed',exact:true}).click();const alert=page.getByRole('alert').filter({hasText:state.viewError});await alert.waitFor();
 await page.evaluate(async()=>{await window.counterRefresh();await new Promise(requestAnimationFrame);});await alert.waitFor();assert.equal(state.page.items.find(item=>item.kind==='changed').viewed,false);
 state.viewError=null;await alert.getByRole('button',{name:'Retry',exact:true}).click();await alert.waitFor({state:'hidden'});assert.equal(state.page.items.find(item=>item.kind==='changed').viewed,false);
 await page.getByRole('button',{name:'Mark viewed',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor();assert.equal(state.page.items.find(item=>item.kind==='changed').viewed,true);
}));

test('a feed read started before Mark viewed cannot restore its unread badge after the write succeeds',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();await page.evaluate(()=>window.counterRefresh());
 const deferred=new Promise(resolve=>state.readDeferred=resolve);state.deferRead=true;await page.evaluate(()=>{window.stalledCounterRead=window.counterRefresh();});await deferred;
 try{await page.getByRole('button',{name:'Mark viewed',exact:true}).click();await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor();state.releaseRead();await page.evaluate(()=>window.stalledCounterRead);await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor({timeout:2000});assert.equal(await page.getByRole('button',{name:'Mark viewed',exact:true}).count(),0);}finally{state.releaseRead?.();}
}));

test('a feed refresh during a pending viewed write waits for its outcome instead of reading stale state',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();await page.evaluate(()=>window.counterRefresh());
 const deferred=new Promise(resolve=>state.viewDeferred=resolve);state.deferView=true;await page.getByRole('button',{name:'Mark viewed',exact:true}).click();await deferred;
 try{const reads=state.attentionReads;await page.evaluate(()=>window.counterRefresh());assert.equal(state.attentionReads,reads);state.releaseView();await page.getByRole('button',{name:'POS notifications, 1 needing attention'}).waitFor();}finally{state.releaseView?.();}
}));

test('restored permission and server configuration can retry the same retained item without changing its identity',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();
 for(const mode of ['permission','configuration']){
  state.mode=mode;const saved=await page.evaluate(()=>window.ops.savePortableOperation('salon:key','receipt',{customerName:'Restored access',total:25}));
  await waitOperations(page,rows=>rows.find(row=>row.id===saved.id)?.errorCode===mode);
  const close=page.getByRole('button',{name:'Close POS notifications'});if(await close.isVisible())await close.click();await page.getByRole('button',{name:'POS notifications, 3 needing attention'}).click();
  const retry=page.getByRole('button',{name:'Try again',exact:true});assert.equal(await retry.isEnabled(),true);state.mode='ok';await retry.click();
  await waitOperations(page,rows=>rows.find(row=>row.id===saved.id)?.state==='synced');
  const attempts=state.calls.filter(row=>row.id===saved.id);assert.equal(attempts.length,2);assert.deepEqual(attempts[0].payload,attempts[1].payload);
 }
}));

test('prior registration requires explicit recovery and keeps original operation identity and payload',{timeout:30000},async()=>fixture(async({page,context})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();await context.setOffline(true);
 const saved=await page.evaluate(()=>window.ops.savePortableOperation('salon:key','receipt',{customerName:'Retained customer',total:35}));
 await page.evaluate(async id=>{const database=await new Promise((resolve,reject)=>{const r=indexedDB.open('kingpos-portable-operations',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});await new Promise((resolve,reject)=>{const tx=database.transaction('operations','readwrite'),store=tx.objectStore('operations'),r=store.getAll();r.onsuccess=()=>{const item=r.result.find(row=>row.id===id);store.put({...item,enrollmentGeneration:'old-generation'});};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});database.close();},saved.id);
 await context.setOffline(false);await waitOperations(page,rows=>rows[0]?.errorCode==='recovery');assert.equal(state.calls.length,0);
 await page.getByRole('button',{name:'POS notifications, 3 needing attention'}).click();await page.getByRole('button',{name:'Review saved work',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Recover saved work',exact:true});await dialog.waitFor();await dialog.getByText('Retained customer',{exact:false}).waitFor();await dialog.getByRole('button',{name:'Keep saved without uploading'}).click();assert.equal(state.calls.length,0);
 await page.getByRole('button',{name:'Review saved work',exact:true}).click();await dialog.getByRole('button',{name:'Authorize upload of this item'}).click();await waitOperations(page,rows=>rows[0]?.state==='synced');
 assert.deepEqual(state.calls.map(x=>x.id),[saved.id,saved.id]);assert.equal(state.calls[0].action,'authorizeRecovery');assert.deepEqual(state.calls[0].payload,state.calls[1].payload);assert.equal(state.committed.size,1);
}));

test('read-only booking devices cannot confirm; pagination and exact appointment links keep current context',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).waitFor();state.page.cursor={at,id:'event'};state.older={items:[row('older','cancelled')],attentionCount:3,requestCount:1,unreadCount:2,cursor:null};state.page.attentionCount=3;state.page.unreadCount=2;
 await page.evaluate(()=>window.counterRefresh());await page.getByRole('button',{name:'POS notifications, 3 needing attention'}).click();assert.equal(await page.getByRole('button',{name:'Confirm',exact:true}).isDisabled(),true);
 assert.match(await page.getByRole('link',{name:'View appointment'}).first().getAttribute('href'),/date=2026-12-20&bookingId=booking-request/);
 await page.getByRole('button',{name:'Older appointment updates'}).click();await page.getByText('Appointment cancelled',{exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'View appointment'}).count(),3);assert.equal(state.confirmed.length,0);
},'?readonly'));

test('booking-only devices without local sync still detect offline and disable confirmation',{timeout:30000},async()=>fixture(async({page,context})=>{
 await page.getByRole('button',{name:'POS notifications, 2 needing attention'}).click();await context.setOffline(true);
 assert.equal(await page.getByText('Sync 0',{exact:true}).count(),0);
 await page.getByText('Offline. Showing the last appointment update. Connect before responding.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Confirm',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('heading',{name:'Data on this device'}).count(),0);
},'?nosync'));

test('appointment details keep names, staff and salon-local time ahead of services in Vietnamese',{timeout:30000},async()=>fixture(async({page})=>{
 const bell=page.getByRole('button',{name:'Thông báo POS, 2 mục cần xử lý'});await bell.waitFor();
 Object.assign(state.page.items[0],{customerName:'Summer',staffNames:['Tracy',' Mai '],startAt:'2026-12-21T01:30:00Z'});
 state.page.items[1].staffNames=['  '];
 await page.evaluate(()=>window.counterRefresh());await bell.click();
 await page.getByText('Lịch hẹn 2',{exact:true}).waitFor();await page.getByText('Đồng bộ 0',{exact:true}).waitFor();
 const first=page.getByRole('listitem').first();
 assert.equal(await first.locator('strong').textContent(),'Summer');
 assert.match(await first.locator('time').innerText(),/19:30.*20.*12.*2026/);
 assert.match(await first.innerText(),/(Thợ|Nhân viên)\s+Tracy, Mai\s+Manicure/);
 assert.match(await first.getByRole('link').getAttribute('href'),/date=2026-12-20&bookingId=booking-request/);
 assert.equal(await page.getByRole('listitem').nth(1).locator('bdi').textContent(),'Chưa phân công');
},'?vi'));

test('sync-only devices do not fetch or disclose appointments',{timeout:30000},async()=>fixture(async({page})=>{
 await page.getByRole('button',{name:'POS notifications, 0 needing attention'}).click();
 await page.getByText('Appointment access is not available for this POS ID.',{exact:true}).waitFor();
 assert.equal(state.attentionReads??0,0);assert.equal(await page.getByText('Appointments 0',{exact:true}).count(),0);
 assert.equal(await page.getByRole('link',{name:'View appointment'}).count(),0);
},'?nobook'));

for (const vi of [false,true]) test('counter panel stays within each required viewport with 44px controls ('+(vi?'VI':'EN')+')',{timeout:60000},async()=>fixture(async({page})=>{
 const dir='qa/runtime/notification-clarity-20261225/'+(vi?'vi':'en');fs.mkdirSync(dir,{recursive:true});
 const bell=page.getByRole('button',{name:vi?'Thông báo POS, 2 mục cần xử lý':'POS notifications, 2 needing attention'});
 await bell.waitFor();
 Object.assign(state.page.items[1],{customerName:'Nguyễn Thị Ánh Dương',staffNames:['Mai','Tracy','Nguyễn Thanh Thảo'],serviceNames:['Manicure','Pedicure','NailArt'.repeat(8)]});
 await page.evaluate(()=>window.counterRefresh());await bell.click();
 const sizes=[[320,568],[360,740],[375,812],[390,844],[414,896],[430,932],[568,320],[740,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[900,650],[1280,800],[1366,768],[1440,900],[1920,1080]];
 const results=[];
 for(const[width,height]of sizes){await page.setViewportSize({width,height});const geometry=await page.getByRole('region',{name:vi?'Thông báo POS':'POS notifications',exact:true}).evaluate(panel=>{const r=panel.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,overflow:panel.scrollWidth>panel.clientWidth,small:[...panel.querySelectorAll('button,a')].filter(n=>n.getClientRects().length).map(n=>({name:n.textContent.trim(),width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})).filter(n=>n.height<43.9||n.width<43.9)}});assert.ok(geometry.left>=0&&geometry.right<=width&&geometry.top>=0&&geometry.bottom<=height,JSON.stringify({width,height,geometry}));assert.equal(geometry.overflow,false);assert.deepEqual(geometry.small,[]);results.push({width,height,...geometry});if(width===320||width===390||width===568||width===1024)await page.screenshot({path:dir+'/counter-bell-'+width+'x'+height+'.png'});}
 fs.writeFileSync(dir+'/counter-bell-viewports.json',JSON.stringify({scope:'Actual counter components with fixture-only transport; Chromium does not establish physical Windows/iOS acceptance',results},null,2));
},vi?'?vi':''));
