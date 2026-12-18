import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {build, buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import ts from 'typescript';

const browserPath=process.env.TEST_BROWSER_PATH??['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(existsSync);
const options={skip:!browserPath,timeout:30_000},scope='v3:'+'a'.repeat(64),nextScope='v3:'+'b'.repeat(64);
function load(entry){const m={exports:{}};new Function('module','exports',buildSync({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs'}).outputFiles[0].text)(m,m.exports);return m.exports;}
const {getTodayPrioritySections,retainedTodayFrame}=load('lib/today-priority.ts');
const permissions={canViewBookings:true,canViewDashboard:true,canViewReports:true,canViewStaffFinancials:true,canViewTickets:true};
function dashboard(extra={}){return {date:'2026-12-08',timezone:'America/Chicago',salonId:'salon',salonName:'Synthetic QA',generatedAt:'2026-12-08T18:00:00Z',dayView:{currentDate:'2026-12-08',isCurrentDate:true},permissions,noAccess:false,pendingSections:{sections:['staff','bookings','waiting','financials','extras'],metrics:['staff','customers','waiting','sales'],details:true},summary:Object.fromEntries(['staff','customers','waiting','sales'].map(key=>[key,{value:'--',detail:'Loading…'}])),rightNow:{upcomingBookings:[],waitingClients:[],scheduleHref:'/pos/book'},performance:{statistics:null,bookingStatus:null},attention:[],loadErrors:[],team:[],quickAccesses:{},...extra};}

test('Today starts bookings and waiting before optional sections; failures cannot starve optional work',()=>{
  const shell=dashboard();assert.deepEqual(getTodayPrioritySections(shell),['bookings','waiting']);
  assert.deepEqual(getTodayPrioritySections(dashboard({pendingSections:{sections:['staff','financials','extras']}})),['bookings','waiting','staff','financials','extras']);
  assert.deepEqual(getTodayPrioritySections(dashboard({noAccess:true})),[]);
});
test('retained complete frame paints without changing timestamp, but never crosses date, salon or permissions',()=>{
  const shell=dashboard(),full=dashboard({pendingSections:{sections:[]},generatedAt:'2026-12-08T17:00:00Z'});
  assert.equal(retainedTodayFrame(undefined,full),full);assert.equal(retainedTodayFrame(shell,full),full);
  for(const different of [{date:'2026-12-07'},{salonId:'different'},{timezone:'UTC'},{permissions:{...permissions,canViewReports:false}},{noAccess:true}])assert.equal(retainedTodayFrame({...shell,...different},full).generatedAt,shell.generatedAt);
});
test('server bootstrap and background Today plan use the exact existing shell phase',()=>{
  const bootstrap=readFileSync('lib/app-local-bootstrap-server.ts','utf8'),plan=readFileSync('lib/app-local-prefetch-plan.ts','utf8');
  assert.match(bootstrap,/const args = \{[^\n]+phase:"shell"/);
  assert.match(plan,/read\("\/staff\/today", "page.owner-today", \{phase:"shell"\}\)/);
});

function definition(source,name){const ast=ts.createSourceFile('source.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);return ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(ast);}
let browser,server,base;
before(async()=>{
  if(!browserPath)return;
  const source=readFileSync('app/staff/today/today-dashboard-view.tsx','utf8');
  const rightNow=['sectionPending','formatTime','TodayReadStatus','RightNowPanel'].map(name=>definition(source,name)).join('\n');
  const bundle=await build({stdin:{loader:'tsx',resolveDir:resolve('.'),contents:`
    import React,{useState}from'react';import{createRoot}from'react-dom/client';
    import{AppLocalTodayClient}from'./app/staff/today/today-progressive-client';
    import{seedAppLocalResource,resetAppLocalResources,refreshAppLocalResource,useAppLocalResource}from'./lib/app-local-resource';
    import{readPriorityScheduler}from'./lib/read-priority-scheduler';
    const dashboard=${dashboard.toString()},permissions=${JSON.stringify(permissions)};
    const h=window.h={reads:[],pending:new Map(),holds:new Set(),fail:new Set(),saved:new Map(),commands:[],serial:0};
    window.__reylumiAppLocalContext={generation:'synthetic-generation',scopeEpoch:1};
    const full=()=>({dashboard:dashboard({pendingSections:{sections:[],metrics:[],details:false},generatedAt:new Date(Date.now()-20_000).toISOString()}),isOwner:true});
    const dataFor=(phase)=>({dashboard:dashboard({generatedAt:new Date().toISOString(),pendingSections:{sections:phase==='shell'?['bookings','waiting','staff','financials','extras']:[],metrics:[],details:phase==='shell'},rightNow:{scheduleHref:'/pos/book',waitingClients:[],upcomingBookings:phase==='bookings'?[{id:'new-booking'}]:[]}}),isOwner:true});
    window.host={isNative:true,read(name,args={},o={}){const phase=args.phase??'full',id=++h.serial,row={id,phase,scope:o.scope,start:performance.now()};h.reads.push(row);return new Promise((resolve,reject)=>{const done=()=>{if(h.fail.has(phase))return reject(new Error('Synthetic failure'));resolve({schemaVersion:1,status:200,scope:o.scope,etag:'e'+id,updatedAt:Date.now(),data:phase==='full'?full():dataFor(phase)});};if(h.holds.has(phase)||phase==='full'&&h.holds.has('financials'))h.pending.set(id,{...row,resolve:done});else done();});},cache(op,args){return Promise.resolve(op==='get'?h.saved.get(JSON.stringify([args.scope,args.args]))??null:null);},command(){h.commands.push({});throw Error('No writes');}};
    window.release=phase=>{for(const[id,row]of h.pending)if(row.phase===phase){h.pending.delete(id);row.resolve();}};
    window.seedFull=(scope,age=1000)=>seedAppLocalResource(scope,'page.owner-today',{}, {schemaVersion:1,status:200,scope,etag:'full',updatedAt:Date.now()-age,data:full(),offline:false});
    window.saveFull=scope=>h.saved.set(JSON.stringify([scope,{}]),{data:full(),updatedAt:Date.now()-20_000,revision:'old'});
    window.saveBooking=(scope,extra={})=>{const data=dataFor('bookings');data.dashboard={...data.dashboard,...extra,generatedAt:new Date(Date.now()-20_000).toISOString(),rightNow:{...data.dashboard.rightNow,upcomingBookings:[{id:'saved-booking'}]}};h.saved.set(JSON.stringify([scope,{date:'2026-12-08',phase:'bookings'}]),{data,updatedAt:Date.now()-20_000,revision:'saved-booking'});};
    window.refreshBooking=scope=>refreshAppLocalResource(scope,'page.owner-today',{date:'2026-12-08',phase:'bookings'});
    window.seedOlderBooking=scope=>{const data=dataFor('bookings');data.dashboard.generatedAt=new Date(Date.now()-60_000).toISOString();data.dashboard.rightNow.upcomingBookings=[{id:'late-old-booking'}];seedAppLocalResource(scope,'page.owner-today',{date:'2026-12-08',phase:'bookings'},{schemaVersion:1,status:200,scope,etag:'late',updatedAt:Date.now()+100,data,offline:false});};
    const WorkspaceText=({text})=>text,ScheduleTextLink=()=>null,PendingPanel=({title})=><p>{title+' pending'}</p>,EmptyLine=({label})=><p>{label}</p>,RightNowSection=({children,title})=><section><h2>{title}</h2>{children}</section>,WaitingClientRow=()=>null,UpcomingBookingRow=({booking})=><p>{booking.id}</p>,CompactEmptyState=({title,detail})=><p>{title+' '+detail}</p>,classNames=()=>'';
    ${rightNow}
    function LegacyToday({scope}){const state=useAppLocalResource(scope,'page.owner-today',{}, {initialOnly:true});return state.data?<pre data-dashboard>{JSON.stringify(state.data.dashboard)}</pre>:<p>Opening…</p>;}
    function App(){const[cfg,set]=useState({scope:null,panel:false,legacy:false});window.configure=next=>set(old=>({...old,...next}));window.reset=resetAppLocalResources;return cfg.scope?<>{cfg.legacy?<LegacyToday scope={cfg.scope}/>:<AppLocalTodayClient scope={cfg.scope} salonId='salon'/>}{cfg.panel?<div data-actual-right-now><RightNowPanel dashboard={dashboard({pendingSections:{sections:[]}})} sectionReads={{bookings:{refreshing:true,error:false},waiting:{refreshing:false,error:true}}}/></div>:null}</>:null;}
    createRoot(document.getElementById('root')).render(<App/>);window.fixtureReady=true;
  `},bundle:true,write:false,format:'iife',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'today-read-boundaries',setup(b){
    b.onResolve({filter:/(app-local-host|experience-persistent-cache|experience-scope|today-dashboard-view|inline-financial-history|use-live-experience-refresh|use-experience-resource|fetch-live-experience-resource)$/},a=>({path:a.path.split('/').at(-1),namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'tsx',resolveDir:resolve('.'),contents:{
      'app-local-host':'export const getAppLocalHost=()=>window.host;',
      'experience-persistent-cache':'export const getExperienceOfflineGrant=()=>null;export const isExperienceSnapshotAuthorized=()=>false;export const readExperienceSnapshot=async()=>null;export const writeExperienceSnapshot=async()=>{};export const removeExperienceSnapshot=async()=>{};export const redactStaffContactSnapshots=async()=>{};',
      'experience-scope':'export const useExperienceScope=()=>({validate:async()=>true});',
      'today-dashboard-view':"export function TodayDashboardView({dashboard,sectionReads}){if(dashboard.rightNow.upcomingBookings.some(b=>b.id==='new-booking'))window.h.bookingVisibleAt??=performance.now();return <><pre data-dashboard>{JSON.stringify(dashboard)}</pre><pre data-status>{JSON.stringify(sectionReads)}</pre></>;}",
      'inline-financial-history':'export const FinancialHistoryProvider=({children})=>children;',
      'use-live-experience-refresh':'export const useLiveExperienceRefresh=()=>{};',
      'use-experience-resource':'export const useExperienceResource=()=>({});',
      'fetch-live-experience-resource':'export const fetchLiveExperienceResource=()=>{};',
    }[a.path]}));
  }}]});
  server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'application/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;browser=await chromium.launch({executablePath:browserPath,headless:true});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
async function fixture(t,setup){const page=await browser.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('Today fixture pageerror:',e.message);});t.after(async()=>{try{assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>h.commands.length),0);}finally{await page.close();}});await page.goto(base);await page.waitForFunction(()=>window.fixtureReady,undefined,{timeout:5000});if(setup)await setup(page);await page.evaluate(scope=>window.configure({scope}),scope);return page;}
const rendered=page=>page.locator('[data-dashboard]').waitFor();

test('native cold shell paints bookings while slow finance is still pending; full request is absent',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(()=>h.holds.add('financials')));await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'),undefined,{timeout:5000}).catch(async error=>{console.log(await page.evaluate(()=>({reads:h.reads,body:document.body.textContent})));throw error;});
  const rows=await page.evaluate(()=>h.reads);assert.deepEqual(rows.slice(0,3).map(row=>row.phase),['shell','bookings','waiting']);assert.equal(rows.some(row=>row.phase==='full'),false);
  await page.waitForFunction(()=>[...h.pending.values()].some(row=>row.phase==='financials'));assert.ok(await page.locator('[data-dashboard]').textContent().then(value=>JSON.parse(value).pendingSections.sections.includes('financials')));
  console.log('Today controlled host: booking visible without waiting for held financial response.');
});
test('warm online complete cache reuses its sections without a full or duplicate phase read',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(scope=>window.seedFull(scope),scope));await rendered(page);await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(()=>h.reads.map(row=>row.phase)),['shell']);
});
test('saved empty full view paints immediately and remains explicitly checking until live booking arrives',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(scope=>{window.saveFull(scope);h.holds.add('shell');h.holds.add('bookings');},scope));await rendered(page);await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-status]').textContent).bookings?.refreshing);
  assert.match(await page.locator('body').textContent(),/checking the current business day/);await page.evaluate(()=>window.release('shell'));await page.waitForFunction(()=>[...h.pending.values()].some(row=>row.phase==='bookings'));await page.evaluate(()=>window.release('bookings'));await page.waitForFunction(()=>document.querySelector('[data-dashboard]').textContent.includes('new-booking'));
});
test('critical failure does not prevent other sections; failure state does not invent an empty success',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(()=>h.fail.add('bookings')));await page.waitForFunction(()=>h.reads.some(row=>row.phase==='extras'));await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-status]').textContent).bookings?.error);assert.match(await page.locator('body').textContent(),/Bookings could not update/);
});
test('actual RightNow view suppresses definitive empty messages while rechecking or failed',options,async t=>{
  const page=await fixture(t);await page.evaluate(()=>window.configure({panel:true}));const text=await page.locator('[data-actual-right-now]').textContent();assert.match(text,/Checking appointments/);assert.match(text,/Waiting clients could not be checked/);assert.doesNotMatch(text,/No appointments recorded|No clients waiting/);
});
test('late old-scope section cannot repopulate new workspace after reset',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(()=>h.holds.add('bookings')));await page.waitForFunction(()=>[...h.pending.values()].some(row=>row.phase==='bookings'));await page.evaluate(({oldScope,newScope})=>{window.reset(oldScope);window.configure({scope:newScope});h.holds.delete('bookings');},{oldScope:scope,newScope:nextScope});await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'));await page.evaluate(()=>window.release('bookings'));await page.waitForTimeout(80);assert.equal(await page.locator('[data-dashboard]').count(),1);assert.ok((await page.evaluate(()=>h.reads)).some(row=>row.scope===nextScope));
});
test('same-day saved section paints before a newer shell response and live replacement',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(scope=>{window.saveBooking(scope);h.holds.add('bookings');},scope));await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('saved-booking'));assert.equal(await page.evaluate(()=>JSON.parse(document.querySelector('[data-status]').textContent).bookings.offline),true);await page.evaluate(()=>window.release('bookings'));await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'));
});
test('a saved section from another date cannot replace the selected business day',options,async t=>{
  const page=await fixture(t,page=>page.evaluate(scope=>{window.saveBooking(scope,{date:'2026-12-07'});h.holds.add('bookings');},scope));await page.waitForFunction(()=>[...h.pending.values()].some(row=>row.phase==='bookings'));assert.doesNotMatch(await page.locator('[data-dashboard]').textContent(),/saved-booking/);await page.evaluate(()=>window.release('bookings'));await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'));
});
test('a later-delivered older section cannot overwrite already visible live booking data',options,async t=>{
  const page=await fixture(t);await page.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'));await page.evaluate(scope=>window.seedOlderBooking(scope),scope);await page.waitForTimeout(80);const current=await page.locator('[data-dashboard]').textContent();assert.match(current,/new-booking/);assert.doesNotMatch(current,/late-old-booking/);
});
test('controlled comparison: former full-first waits for held finance; priority client exposes booking first',options,async t=>{
  const baseline=await fixture(t,page=>page.evaluate(()=>{h.holds.add('financials');window.configure({legacy:true});}));await baseline.waitForFunction(()=>h.reads.some(row=>row.phase==='full'));await baseline.waitForTimeout(200);assert.equal(await baseline.locator('[data-dashboard]').count(),0);await baseline.evaluate(()=>window.release('full'));await rendered(baseline);
  const improved=await fixture(t,page=>page.evaluate(()=>h.holds.add('financials')));await improved.waitForFunction(()=>document.querySelector('[data-dashboard]')?.textContent.includes('new-booking'));const ms=await improved.evaluate(()=>h.bookingVisibleAt-h.reads.find(row=>row.phase==='shell').start);assert.ok(Number.isFinite(ms));console.log('Controlled Today first booking after shell start: '+ms.toFixed(1)+'ms; former full-first remained blocked through a 200ms held financial response. Synthetic transport only.');
});
