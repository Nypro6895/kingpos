import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {chromium,webkit} from 'playwright-core';
async function harness({realScheduler=false}={}){
 const bundled=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{StaffCustomerContactPrivacy,useStaffCustomerContactVisibility}from'./components/staff-customer-contact-privacy';import{StaffBookingVisit}from'./app/staff/appointments/staff-booking-visit';import{StaffCustomerFields}from'./app/staff/appointments/staff-customer-fields';import{staffCustomerContactPolicyStore}from'./lib/staff-customer-contact-policy-store';
 window.fixture={requests:[],hints:new Map(),wake:new Set(),events:[]};const f=window.fixture;f.policySnapshot=(scope='scope-a',salon='salon-a')=>staffCustomerContactPolicyStore(scope,salon).getSnapshot();
 window.fetch=async(url,options={})=>{if(String(url).includes('customer-contact-policy')){const q=new URL(url,location.href).searchParams;return await new Promise(resolve=>f.requests.push({url:String(url),cache:options.cache,signal:options.signal,resolve:policy=>resolve(new Response(JSON.stringify({salonId:q.get('salonId'),scope:q.get('expectedScope'),visible:true,revision:1,...policy}),{status:200,headers:{'Content-Type':'application/json'}}))}));}if(String(url).includes('create-appointment'))return new Response(JSON.stringify([{id:'customer',name:'Mai Nguyen',phone:'4145550182'}]));throw Error('Unexpected endpoint '+url);};
 const visit={bookingId:'booking',bookingUpdatedAt:'2026-12-15T18:00:00Z',customerName:'Mai Nguyen',customerPhone:'4145550182',customerContactVisible:true,confirmationStatus:'confirmed',status:'confirmed',lineStatus:'scheduled',noShowCount:0,noShowEligible:false,ticketId:null,publicNotes:'Keep this note.',serviceName:'Gel Manicure',price:40,startAt:'2026-12-15T19:00:00Z',endAt:'2026-12-15T19:45:00Z'};
 function Content(){const visible=useStaffCustomerContactVisibility();return <><output data-visibility>{String(visible)}</output><StaffBookingVisit appointment={visit} timezone='America/Chicago' detailsOnly/><StaffCustomerFields salonId='salon-a' disabled={false} contactVisible/></>;}function Other(){const visible=useStaffCustomerContactVisibility();return <output data-other-visibility>{String(visible)}</output>;}function App(){const[identity,setIdentity]=React.useState(['scope-a','salon-a']);const[second,setSecond]=React.useState(null);const[first,setFirst]=React.useState(true);f.identity=(scope,salon)=>setIdentity([scope,salon]);f.second=(scope,salon)=>setSecond([scope,salon]);f.first=setFirst;return <>{first&&<StaffCustomerContactPrivacy scope={identity[0]} salonId={identity[1]}><Content/></StaffCustomerContactPrivacy>}{second&&<StaffCustomerContactPrivacy scope={second[0]} salonId={second[1]}><Other/></StaffCustomerContactPrivacy>}</>;}createRoot(document.getElementById('root')).render(<App/>);`},bundle:true,platform:'browser',format:'iife',outdir:'test-build',write:false,define:{'process.env':'{}'},jsx:'automatic',plugins:[{name:'test-boundaries',setup(b){
 b.onResolve({filter:/pos-workspace-sync$/},()=>({path:'sync',namespace:'fixture'}));if(!realScheduler)b.onResolve({filter:/read-refresh-scheduler$/},()=>({path:'wake',namespace:'fixture'}));
 b.onResolve({filter:/^@\/components\/workspace-language$/},()=>({path:'language',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},args=>({resolveDir:process.cwd(),loader:'tsx',contents:args.path==='sync'?`export function subscribePosChanges(salon,cb){window.fixture.hints.set(salon,cb);return()=>window.fixture.hints.delete(salon);}`:args.path==='wake'?`export function subscribeReadRefresh(cb){window.fixture.wake.add(cb);return()=>window.fixture.wake.delete(cb);}`:`import React from'react';export const WorkspaceText=({text})=><>{text}</>;export const WorkspaceElement=({as:Tag='div',...props})=><Tag {...props}/>;export const useWorkspaceTranslation=()=>v=>v;`}));
 b.onResolve({filter:/^@\//},args=>b.resolve(resolve(args.path.replace('@/','')),{kind:args.kind,resolveDir:process.cwd()}));
 }}]});const js=bundled.outputFiles.find(f=>f.path.endsWith('.js'))?.text??bundled.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(`<meta name='viewport' content='width=device-width,initial-scale=1'><style>dialog{width:300px}input,button{min-height:44px}</style><div id='root'></div><script>${js}</script>`);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await (process.env.STAFF_CONTACT_BROWSER==='webkit'?webkit.launch({headless:true}):chromium.launch({channel:'chrome',headless:true}));const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(5000);await page.clock.install();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.fixture?.requests.length>=1,{},{timeout:5000}).catch(async e=>{const diagnostic=await page.evaluate(()=>({text:document.body.innerText,fixture:window.fixture?.requests.length}));await browser.close();server.close();throw Error(JSON.stringify({errors,diagnostic,cause:e.message}));});return{page,errors,close:async()=>{await browser.close();await new Promise(r=>server.close(r));}};
}
const allow=async page=>{await page.evaluate(()=>fixture.requests.at(-1).resolve({}));await page.waitForFunction(()=>document.querySelector('[data-visibility]')?.textContent==='true');};
test('loaded/open Details are hidden until fresh scope policy and withdrawn immediately by settings; old replies cannot restore them',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  assert.equal(await p.locator('a[href^="tel:"]').count(),0);await allow(p);assert.equal(await p.locator('a[href="tel:4145550182"]').count(),1);
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===2);assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===3);
  await p.evaluate(()=>fixture.requests[2].resolve({visible:false,revision:2}));await p.evaluate(()=>fixture.requests[1].resolve({visible:true,revision:1}));await p.waitForTimeout(30);assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  assert.match(await p.locator('dialog').textContent(),/Mai Nguyen.*Keep this note/s);assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('bounded policy lease, offline, and account/salon change cannot reuse a former contact authorization',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  await allow(p);await p.clock.fastForward(15_100);assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>fixture.requests.at(-1).resolve({}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0,'expired request cannot renew lease');
  await p.evaluate(()=>fixture.wake.forEach(cb=>cb()));await allow(p);await p.context().setOffline(true);await p.waitForTimeout(30);assert.equal(await p.locator('a[href^="tel:"]').count(),0);await p.context().setOffline(false);
  await p.evaluate(()=>fixture.identity('scope-b','salon-b'));await p.waitForFunction(()=>fixture.requests.at(-1).url.includes('scope-b'));assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>fixture.requests.at(-1).resolve({scope:'scope-a',salonId:'salon-a'}));await p.waitForTimeout(30);assert.equal(await p.locator('a[href^="tel:"]').count(),0);assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('revocation clears auto-filled customer phone and pending suggestions while preserving manually entered full-number lookup',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  await allow(p);await p.getByRole('button',{name:'Close',exact:true}).click();await p.getByLabel('Customer name',{exact:true}).fill('Mai');await p.clock.fastForward(300);await p.getByRole('option').waitFor();await p.getByRole('option').click();assert.equal(await p.getByLabel('Phone',{exact:true}).inputValue(),'4145550182');
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===2);assert.equal(await p.getByLabel('Phone',{exact:true}).inputValue(),'');await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:false,revision:2}));
  await p.getByLabel('Phone',{exact:true}).fill('4145550182');await p.clock.fastForward(300);await p.getByRole('option').waitFor();assert.doesNotMatch(await p.getByRole('listbox').textContent(),/4145550182/);await p.getByRole('option').click();assert.equal(await p.getByLabel('Phone',{exact:true}).inputValue(),'4145550182');assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('retained providers share one monotonic policy and cleanup cannot revoke the other active provider',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  await p.evaluate(()=>fixture.second('scope-a','salon-a'));await p.waitForFunction(()=>document.querySelector('[data-other-visibility]'));assert.equal(await p.evaluate(()=>fixture.requests.length),1);
  await allow(p);assert.equal(await p.locator('[data-other-visibility]').textContent(),'true');
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===2);
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===3);
  await p.evaluate(()=>fixture.requests[2].resolve({visible:false,revision:2}));await p.evaluate(()=>fixture.requests[1].resolve({visible:true,revision:1}));await p.waitForTimeout(20);
  assert.equal(await p.locator('[data-visibility]').textContent(),'false');assert.equal(await p.locator('[data-other-visibility]').textContent(),'false');
  await p.evaluate(()=>fixture.wake.forEach(cb=>cb()));await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:true,revision:1}));await p.waitForTimeout(20);assert.equal(await p.locator('[data-other-visibility]').textContent(),'false','older revision cannot grant in a later request');
  await p.evaluate(()=>fixture.wake.forEach(cb=>cb()));await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:true,revision:3}));await p.waitForFunction(()=>document.querySelector('[data-other-visibility]').textContent==='true');
  await p.evaluate(()=>fixture.first(false));await p.waitForFunction(()=>!document.querySelector('[data-visibility]'));assert.equal(await p.locator('[data-other-visibility]').textContent(),'true');assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('revocation is isolated from another active salon and account policy',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  await allow(p);await p.evaluate(()=>fixture.second('scope-b','salon-b'));await p.waitForFunction(()=>fixture.requests.length===2);await p.evaluate(()=>fixture.requests[1].resolve({}));await p.waitForFunction(()=>document.querySelector('[data-other-visibility]').textContent==='true');
  await p.evaluate(()=>fixture.hints.get('salon-a')({resource:'settings'}));await p.waitForFunction(()=>fixture.requests.length===3);assert.equal(await p.locator('[data-visibility]').textContent(),'false');assert.equal(await p.locator('[data-other-visibility]').textContent(),'true');assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});

test('native foreground withdraws a still-live lease synchronously before the coalesced refresh and first resumed frame',{timeout:30000},async()=>{
 const h=await harness({realScheduler:true}),p=h.page;try{
  await allow(p);await p.clock.pauseAt(await p.evaluate(()=>Date.now()+100));
  const immediate=await p.evaluate(()=>{window.dispatchEvent(new Event('reylumi:foreground'));window.dispatchEvent(new Event('focus'));return{allowed:fixture.policySnapshot(),reads:fixture.requests.length};});
  assert.deepEqual(immediate,{allowed:false,reads:1},'native resume must withdraw before the scheduler waits100ms');
  await p.clock.runFor(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0,'the first resumed frame cannot reveal the retained phone');assert.equal(await p.evaluate(()=>fixture.requests.length),1);
  await p.clock.runFor(80);await p.waitForFunction(()=>fixture.requests.length===2);await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:false,revision:2}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>window.dispatchEvent(new Event('reylumi:foreground')));await p.clock.runFor(100);await p.waitForFunction(()=>fixture.requests.length===3);await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:true,revision:3}));await p.waitForFunction(()=>fixture.policySnapshot());assert.equal(await p.locator('a[href="tel:4145550182"]').count(),1,'a fresh allowed result can restore the contact');assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('native background latches withdrawal despite visible WebKit documents, poll timers and late policy grants',{timeout:30000},async()=>{
 const h=await harness({realScheduler:true}),p=h.page;try{
  await allow(p);await p.clock.pauseAt(await p.evaluate(()=>Date.now()+100));
  await p.evaluate(()=>window.dispatchEvent(new Event('reylumi:foreground')));await p.clock.runFor(100);await p.waitForFunction(()=>fixture.requests.length===2);
  const immediate=await p.evaluate(()=>{window.dispatchEvent(new Event('reylumi:background'));return{visible:document.visibilityState,allowed:fixture.policySnapshot(),aborted:fixture.requests[1].signal.aborted};});assert.deepEqual(immediate,{visible:'visible',allowed:false,aborted:true});
  await p.evaluate(()=>{fixture.requests[1].resolve({visible:true,revision:1});fixture.hints.get('salon-a')({resource:'settings'});window.dispatchEvent(new Event('focus'));});await p.clock.runFor(10_100);assert.equal(await p.evaluate(()=>fixture.requests.length),2,'neither polling nor focus can authorize while native is paused');assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>window.dispatchEvent(new Event('reylumi:foreground')));assert.equal(await p.evaluate(()=>fixture.policySnapshot()),false);await p.clock.runFor(100);await p.waitForFunction(()=>fixture.requests.length===3);await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:false,revision:2}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0);assert.match(await p.locator('dialog').textContent(),/Mai Nguyen.*Keep this note/s);assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('native access rejection revokes a retained policy and an old response cannot grant a replacement scope',{timeout:30000},async()=>{
 const h=await harness(),p=h.page;try{
  await allow(p);await p.evaluate(()=>fixture.wake.forEach(cb=>cb()));await p.waitForFunction(()=>fixture.requests.length===2);
  const immediate=await p.evaluate(()=>{window.dispatchEvent(new CustomEvent('reylumi:app-local-access-changed',{detail:{scope:'scope-a',status:403}}));return{allowed:fixture.policySnapshot(),aborted:fixture.requests[1].signal.aborted};});assert.deepEqual(immediate,{allowed:false,aborted:true});
  await p.evaluate(()=>fixture.requests[1].resolve({visible:true,revision:1}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0);
  await p.evaluate(()=>fixture.identity('scope-b','salon-b'));await p.waitForFunction(()=>fixture.requests.at(-1).url.includes('scope-b'));await p.evaluate(()=>fixture.requests.at(-1).resolve({scope:'scope-a',salonId:'salon-a',visible:true,revision:1}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0);assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});

test('native cover ACK follows the committed withdrawn DOM and never acknowledges superseded or backgrounded tokens',{timeout:30000},async()=>{
 const h=await harness({realScheduler:true}),p=h.page;try{
  await allow(p);await p.getByRole('button',{name:'Close',exact:true}).click();await p.getByLabel('Customer name',{exact:true}).fill('Mai');await p.clock.fastForward(300);await p.getByRole('option').waitFor();await p.getByRole('option').click();assert.equal(await p.getByLabel('Phone',{exact:true}).inputValue(),'4145550182');await p.clock.pauseAt(await p.evaluate(()=>Date.now()+100));
  const tokenA='00000000-0000-4000-8000-000000000001',tokenB='00000000-0000-4000-8000-000000000002',tokenC='00000000-0000-4000-8000-000000000003';
  await p.evaluate(token=>{fixture.acks=[];window.webkit={messageHandlers:{reylumi:{postMessage:message=>fixture.acks.push({message,allowed:fixture.policySnapshot(),contactVisible:!!document.querySelector('a[href^="tel:"]'),autoFilledPhone:document.querySelector('input[name="phone"]')?.value,at:Date.now()})}}};fixture.resumedAt=Date.now();window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:token}}));},tokenA);
  assert.equal(await p.evaluate(()=>fixture.acks.length),0);await p.clock.runFor(1);assert.equal(await p.evaluate(()=>fixture.acks.length),0,'a single synchronous dispatch or frame is insufficient');await p.clock.runFor(59);
  const first=await p.evaluate(()=>({acks:fixture.acks,resumedAt:fixture.resumedAt,reads:fixture.requests.length}));assert.equal(first.acks.length,1);assert.deepEqual(first.acks[0].message,{action:'staff-contact-privacy-ready',token:tokenA});assert.equal(first.acks[0].allowed,false);assert.equal(first.acks[0].contactVisible,false);assert.equal(first.acks[0].autoFilledPhone,'','the auto-filled draft phone is gone before native uncovers');assert.ok(first.acks[0].at-first.resumedAt>=16);assert.equal(first.reads,1,'ACK does not await a network read or authorize contacts');
  await p.evaluate(({a,b})=>{window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:a}}));window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:b}}));},{a:tokenA,b:tokenB});await p.clock.runFor(60);assert.deepEqual(await p.evaluate(()=>fixture.acks.map(x=>x.message.token)),[tokenA,tokenB]);
  await p.evaluate(token=>{window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:token}}));window.dispatchEvent(new Event('reylumi:background'));},tokenC);await p.clock.runFor(60);assert.equal(await p.evaluate(()=>fixture.acks.length),2,'a paused document cannot remove the native cover');
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:'invalid-token'}})));await p.clock.runFor(60);assert.equal(await p.evaluate(()=>fixture.acks.length),2);assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
test('native lifecycle survives Activity provider cleanup and ACKs safe zero-provider documents without starting a read',{timeout:30000},async()=>{
 const h=await harness({realScheduler:true}),p=h.page;try{
  await allow(p);await p.clock.pauseAt(await p.evaluate(()=>Date.now()+100));await p.evaluate(()=>window.dispatchEvent(new Event('reylumi:background')));
  await p.evaluate(()=>fixture.first(false));await p.waitForFunction(()=>!document.querySelector('[data-visibility]'));
  await p.evaluate(()=>{fixture.acks=[];window.webkit={messageHandlers:{reylumi:{postMessage:message=>fixture.acks.push(message)}}};window.dispatchEvent(new CustomEvent('reylumi:foreground',{detail:{privacyToken:'00000000-0000-4000-8000-000000000001'}}));});await p.clock.runFor(60);assert.equal(await p.evaluate(()=>fixture.acks.length),1);assert.equal(await p.evaluate(()=>fixture.requests.length),1,'no provider means no policy or workspace read');
  await p.evaluate(()=>fixture.first(true));await p.waitForFunction(()=>fixture.requests.length===2);assert.equal(await p.locator('a[href^="tel:"]').count(),0);await p.evaluate(()=>fixture.requests.at(-1).resolve({visible:false,revision:2}));await p.waitForTimeout(20);assert.equal(await p.locator('a[href^="tel:"]').count(),0,'Activity reveal must independently verify the policy');assert.deepEqual(h.errors,[]);
 }finally{await h.close();}
});
