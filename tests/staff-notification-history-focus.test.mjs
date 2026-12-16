import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,writeFileSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const evidence='artifacts/staff-notification-history-focus';
const stubs={
 'next/navigation':`export const useSearchParams=()=>new URLSearchParams(location.search);`,
 'next/link':`import React from 'react';export default({children,...p})=><a {...p}>{children}</a>;`,
 '@/components/workspace-language':`import React from 'react';export const WorkspaceText=({text})=>text;export const WorkspaceElement=({as='div',children,...p})=>React.createElement(as,p,children);`,
 '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
 '@/components/customer-name':`export const CustomerName=({name,fallback})=>name||fallback;`,
 '@/app/service-relay/staff-relay':`export const StaffRelay=()=>null;`,
 './staff-greeting':`export const StaffGreeting=()=> 'My Work';`,
 './staff-load-retry':`export const StaffLoadRetry=()=>null;`,
 './staff-profile-settings-drawer':`export const StaffProfileSettingsDrawer=()=>null;`,
 './staff-tickets':`export const StaffTickets=()=>null;`,
 './staff-pay-analysis':`export const StaffMyPay=()=>null;export const StaffMyAnalysis=()=>null;`,
};
const fixture=String.raw`
import React from 'react';import {createRoot} from 'react-dom/client';
import {StaffMyWorkView} from './app/staff/my-work/staff-my-work-view';
import {FinancialHistoryProvider,InlineFinancialHistory,useFinancialHistoryContext} from './app/payroll/inline-financial-history';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
window.calls=[];window.scrollCalls=[];
const scroll=Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView=function(options){window.scrollCalls.push({id:this.id,event:this.dataset?.inputEvent});return scroll.call(this,options);};
// Contact policy is a separate scoped read, outside the financial-history request count.
window.fetch=(url,options={})=>{if(String(url).includes('/api/staff/customer-contact-policy')){const q=new URL(url,location.href).searchParams;return Promise.resolve(new Response(JSON.stringify({salonId:q.get('salonId'),scope:q.get('expectedScope'),visible:false,revision:1}),{headers:{'Content-Type':'application/json'}}));}return new Promise(resolve=>{
 const call={url:String(url),aborted:false,resolve};window.calls.push(call);
 options.signal?.addEventListener('abort',()=>call.aborted=true,{once:true});
});};
window.resolveRead=(index,data,status=200)=>window.calls[index].resolve(new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}}));
function Claim(){const context=useFinancialHistoryContext();return <div data-claim-object><InlineFinancialHistory changes={context.changes}/></div>;}
const root=createRoot(document.getElementById('root'));
window.mount=options=>{
 const o={view:'mywork',event:id(1),salon:id(10),scope:'person-a:staff-a',placement:'before',surface:'today',...options};
 const query=new URLSearchParams(o.event?{inputEvent:o.event,eventDate:'2026-12-08'}:{});
 history.replaceState(null,'','/staff/my-work?'+query+'#input-history');
 const resource={salonId:o.salon,staff:{id:id(9),display_name:'Fixture Staff'},today:'2026-12-09',workTickets:[],excludedTicketCount:0,workStatus:'working',workStatusLabel:'Working',salonTimezone:'America/Chicago',greetingHistory:null,staffDisplayName:'Fixture Staff',staffAvatarUrl:null,payrollData:null,analysisData:null,generatedAt:'2026-12-09T20:00:00Z'};
 const content=o.view==='mywork'?<StaffMyWorkView resource={resource} params={{}} scope={o.scope} historyQuery={'?'+query}/>:<FinancialHistoryProvider salonId={o.salon} surface={o.surface} start='2026-12-09' end='2026-12-09' scope={o.scope} query={'?'+query} initialChanges={o.seed} focusPlacement={o.placement}>
 <section data-current-totals style={{minHeight:1200}}>Current totals: $100.00 · 2026-12-09</section>{o.view==='claim'&&<Claim/>}</FinancialHistoryProvider>;
 root.render(content);
};
window.mount({});window.ready=true;
`;

function change(event=id(1),salon=id(10),actor='Fixture operator'){
 return {id:event,salon_id:salon,staff_id:id(9),staff_snapshot:{id:id(9),displayName:'Fixture Staff'},source_table:'ticket',source_id:id(50),ticket_id:id(50),ticket_number:'1042',event_action:'updated',period_start:'2026-12-08',period_end:'2026-12-08',before_values:{status:'closed',service_total:40,tip_amount:5},after_values:{status:'closed',service_total:60,tip_amount:7},actor_id:null,actor_name:actor,note:'Fixture correction',created_at:'2026-12-09T15:00:00Z',business_timezone:'America/Chicago'};
}
async function serve(){
 const bundle=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',platform:'browser',format:'iife',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'read-only-ui-boundaries',setup(b){
  b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
 const html='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>';
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript':req.url==='/fixture.css'?'text/css':'text/html');res.end(req.url==='/fixture.js'?js:req.url==='/fixture.css'?'body{margin:0;font:14px Arial;background:white;color:#18181b}main{padding:16px}section[aria-label="Today\'s personal results"]{margin-top:24px}'+css:html);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
}

test('actual Staff My Work selected history stays first and independent of Today reads',{timeout:60000},async t=>{
 mkdirSync(evidence,{recursive:true});const fixture=await serve();const browser=await chromium.launch({channel:process.env.TEST_BROWSER_PATH?undefined:'chrome',executablePath:process.env.TEST_BROWSER_PATH,headless:true,args:['--no-proxy-server']});
 const results=[];
 const open=async()=>{
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(5000);page.errors=[];
  page.on('pageerror',e=>page.errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(fixture.url)?route.continue():route.abort());
  await page.goto(fixture.url);await page.waitForFunction(()=>window.ready&&window.calls.length===2);return page;
 };
 const index=async(page,event)=>page.evaluate(event=>window.calls.findIndex(c=>event?new URL(c.url,location.origin).searchParams.get('inputEvent')===event:!new URL(c.url,location.origin).searchParams.has('inputEvent')),event);
 const resolve=async(page,i,data,status=200)=>page.evaluate(({i,data,status})=>window.resolveRead(i,data,status),{i,data,status});
 const clean=async(page,name)=>{assert.deepEqual(page.errors,[],name);results.push({name,passed:true});await page.close();};
 try{
  await t.test('exact prior-day read starts immediately, appears before Today, and survives a later base failure',async()=>{
   const page=await open(),base=await index(page),focus=await index(page,id(1));assert.ok(base>=0&&focus>=0);
   await page.locator('#input-history').getByText('Loading this record…',{exact:true}).waitFor();
   await resolve(page,focus,{rows:[change()]});await page.locator('#input-history [data-input-event]').waitFor();
   assert.match(await page.locator('#input-history').innerText(),/2026-12-08/);
   assert.match(await page.locator('#input-history').innerText(),/\$40\.00.*→.*\$60\.00/s);
   assert.equal(await page.evaluate(()=>Boolean(document.querySelector('#input-history').compareDocumentPosition(document.querySelector('[aria-label="Today\'s personal results"]'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
   const box=await page.locator('#input-history').boundingBox();assert.ok(box.y>=0&&box.y+box.height<844,'selected details are visible on first mobile viewport');
   assert.match(await page.locator('[aria-label="Today\'s personal results"]').innerText(),/\$0\.00/,'Today totals are not replaced by the prior-day record');
   await resolve(page,base,{error:'Synthetic Today read unavailable'},503);
   await page.getByText('Ticket edit history could not load.').waitFor();
   assert.equal(await page.locator('#input-history [data-input-event]').count(),1,'base failure does not mask successful selected read');
   assert.equal(await page.evaluate(()=>window.calls.length),2,'base updates do not restart the in-flight selected request');
   await page.screenshot({path:evidence+'/my-work-mobile-selected.png'});
   await page.setViewportSize({width:1440,height:900});await page.screenshot({path:evidence+'/my-work-desktop-selected.png'});
   await clean(page,'prior-day-first/base-error');
  });
  await t.test('base may finish first while focus remains visible and pending',async()=>{
   const page=await open();await resolve(page,await index(page),{rows:[]});
   await page.locator('#input-history').getByText('Loading this record…',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.calls.length),2);
   await resolve(page,await index(page,id(1)),{rows:[change()]});await page.locator('#input-history [data-input-event]').waitFor();await clean(page,'base-first');
  });
  await t.test('account/salon switch aborts older reads and never paints late private rows',async()=>{
   const page=await open(),oldBase=await index(page),oldFocus=await index(page,id(1));
   await page.evaluate(({event,salon})=>window.mount({event,salon,scope:'person-b:staff-b'}),{event:id(2),salon:id(11)});
   await page.waitForFunction(()=>window.calls.length===4);
   assert.equal(await page.evaluate(i=>window.calls[i].aborted,oldFocus),true);
   await resolve(page,oldFocus,{rows:[change(id(1),id(10),'OLD PRIVATE ACTOR')]});await resolve(page,oldBase,{rows:[change(id(1),id(10),'OLD PRIVATE ACTOR')]});
   const focus=await index(page,id(2));await resolve(page,focus,{rows:[change(id(2),id(11),'Current fixture actor')]});
   await page.locator('#input-history').getByText(/Current fixture actor/).waitFor();
   assert.equal(await page.getByText(/OLD PRIVATE ACTOR/).count(),0);
   assert.equal(await page.locator('[data-input-event="'+id(1)+'"]').count(),0);await clean(page,'account-switch-late-response');
  });
  await t.test('existing inline claimant removes duplicate fallback and remains the final scroll target',async()=>{
   const page=await open();await page.evaluate(row=>{window.scrollCalls=[];window.mount({view:'claim',seed:[row],surface:'payroll'});},{...change(),period_start:'2026-12-09',period_end:'2026-12-09'});
   await page.locator('[data-claim-object] [data-input-event]').waitFor();
   await page.waitForFunction(()=>!document.querySelector('[data-focused-input-object]'));
   assert.equal(await page.locator('[data-input-event]').count(),1);
   assert.equal(await page.evaluate(()=>window.scrollCalls.at(-1)?.event),id(1),'claimed real object scrolls after temporary focus anchor');
   const box=await page.locator('[data-claim-object] [data-input-event]').boundingBox();assert.ok(box.y>=0&&box.y<844);
   await clean(page,'seeded-claim-dedup-scroll');
  });
  await t.test('scope-only account change rejects late rows even with identical salon and event',async()=>{
   const page=await open(),oldBase=await index(page),oldFocus=await index(page,id(1));
   await page.evaluate(()=>window.mount({scope:'another-person-same-salon'}));await page.waitForFunction(()=>window.calls.length===4);
   assert.equal(await page.evaluate(i=>window.calls[i].aborted,oldFocus),true);
   await resolve(page,oldFocus,{rows:[change(id(1),id(10),'OLD SAME-SALON PRIVATE ACTOR')]});await resolve(page,oldBase,{rows:[]});
   const current=await page.evaluate(()=>window.calls.findLastIndex(c=>new URL(c.url,location.origin).searchParams.has('inputEvent')));
   await resolve(page,current,{rows:[change(id(1),id(10),'Current scope actor')]});
   await page.locator('#input-history').getByText(/Current scope actor/).waitFor();assert.equal(await page.getByText(/OLD SAME-SALON PRIVATE ACTOR/).count(),0);await clean(page,'scope-only-change');
  });
  await t.test('focus error uses existing Retry; success does not await retried base',async()=>{
   const page=await open();await resolve(page,await index(page,id(1)),{error:'Unavailable'},403);
   await page.locator('#input-history').getByRole('button',{name:'Retry',exact:true}).click();
   await page.waitForFunction(()=>window.calls.filter(c=>new URL(c.url,location.origin).searchParams.has('inputEvent')).length===2);
   const newest=await page.evaluate(()=>window.calls.findLastIndex(c=>new URL(c.url,location.origin).searchParams.has('inputEvent')));
   await resolve(page,newest,{rows:[change()]});await page.locator('#input-history [data-input-event]').waitFor();await clean(page,'retry-focus-independent');
  });
  await t.test('wrong-salon selected response never exposes its record',async()=>{
   const page=await open();await resolve(page,await index(page,id(1)),{rows:[change(id(1),id(11),'OTHER SALON PRIVATE ACTOR')]});
   await page.locator('#input-history').getByText('This record is unavailable in this view.').waitFor();
   assert.equal(await page.getByText(/OTHER SALON PRIVATE ACTOR/).count(),0);
   assert.equal(await page.locator('[data-input-event]').count(),0);await clean(page,'wrong-salon-response-hidden');
  });
  await t.test('ordinary My Work without a selected event keeps Today and makes no focused read',async()=>{
   const page=await open(),base=await index(page),focus=await index(page,id(1));await page.evaluate(()=>window.mount({event:null}));await page.waitForFunction(()=>!document.querySelector('#input-history'));
   assert.equal(await page.evaluate(()=>window.calls.length),2,'the unchanged Today read is reused; no extra focused fetch');
   await resolve(page,base,{rows:[]});await resolve(page,focus,{rows:[change(id(1),id(10),'ABANDONED FOCUS ACTOR')]});assert.equal(await page.evaluate(()=>window.calls.length),2);
   assert.equal(await page.getByText(/ABANDONED FOCUS ACTOR/).count(),0);
   assert.match(await page.locator('[aria-label="Today\'s personal results"]').innerText(),/\$0\.00/);await clean(page,'ordinary-no-focus-unchanged');
  });
  await t.test('default after placement keeps its original base-first behavior',async()=>{
   const page=await open();await page.evaluate(()=>window.mount({view:'provider',scope:'default-after',placement:undefined}));
   await page.waitForFunction(()=>window.calls.length===3);
   assert.equal(await page.locator('#input-history').count(),0);
   const base=await page.evaluate(()=>window.calls.findLastIndex(c=>!new URL(c.url,location.origin).searchParams.has('inputEvent')));
   await resolve(page,base,{rows:[]});await page.waitForFunction(()=>window.calls.length===4);
   await resolve(page,3,{rows:[change()]});await page.locator('[data-focused-input-object]').waitFor();
   assert.equal(await page.evaluate(()=>Boolean(document.querySelector('[data-current-totals]').compareDocumentPosition(document.querySelector('[data-focused-input-object]'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);await clean(page,'default-after-unchanged');
  });
  writeFileSync(evidence+'/react-results.json',JSON.stringify({scope:'Actual FinancialHistoryProvider, InlineFinancialHistory and StaffMyWorkView/metrics; unrelated action/profile/pay branches stubbed; synthetic local network only; Chromium',results},null,2)+'\n');
 }finally{await browser.close();await fixture.close();}
});
