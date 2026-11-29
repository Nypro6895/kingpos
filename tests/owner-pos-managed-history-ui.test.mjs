import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import ts from 'typescript';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright-core';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const source=readFileSync('app/bookings/booking-workspace-client.tsx','utf8');
const ast=ts.createSourceFile('booking.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function declaration(name){let found;function visit(n){if(ts.isFunctionDeclaration(n)&&n.name?.text===name)found=n.getText(ast);ts.forEachChild(n,visit);}visit(ast);assert.ok(found,`production ${name} handler exists`);return found;}
const nav=`import{useSyncExternalStore,useMemo}from'react';
const listeners=new Set();let committed=location.pathname+location.search;
const subscribe=f=>{listeners.add(f);return()=>listeners.delete(f)};
const snapshot=()=>committed;const notify=()=>{committed=location.pathname+location.search;listeners.forEach(f=>f())};
const push=history.pushState.bind(history),replace=history.replaceState.bind(history);
history.pushState=(...args)=>{push(...args);notify()};history.replaceState=(...args)=>{replace(...args);notify()};
window.addEventListener('popstate',notify);
export function usePathname(){return useSyncExternalStore(subscribe,()=>new URL(committed,location.origin).pathname)}
export function useSearchParams(){const href=useSyncExternalStore(subscribe,snapshot);return useMemo(()=>new URL(href,location.origin).searchParams,[href])}
export const useRouter=()=>({push(href){history.pushState(null,'',href);notify()},replace(href){history.replaceState(null,'',href);notify()},refresh(){}});`;
const view=`import React,{useRef}from'react';import{useRouter,usePathname,useSearchParams}from'next/navigation';
${declaration('buildUrl')}
export function OwnerLiveBookingWorkspace(props){const router=useRouter(),pathname=usePathname(),searchParams=useSearchParams(),navigation=useRef(null),setTimeline=()=>{};
${declaration('goDay')}
return <main><h1 data-pos-context-title>{props.filters.date}</h1><p>{props.bookings.length} booked</p><button onClick={()=>goDay('2026-11-29')}>Today</button><button onClick={()=>goDay('2026-11-30')}>Next day</button><button onClick={()=>router.replace(pathname+'?date=2026-12-01')}>Calendar selection</button><button onClick={()=>router.replace(pathname+'?date=2026-12-01&bookingId=detail')}>Open detail</button></main>}
export function OwnerLiveReports(props){const router=useRouter(),pathname=usePathname();return <main><output>{props.selectedDate}</output><button onClick={()=>router.push(pathname+'?date=2026-11-30')}>Report next date</button></main>}
export function OwnerLiveTickets(props){const router=useRouter(),pathname=usePathname();return <main><output>{props.selectedDate}</output><button onClick={()=>router.replace(pathname+'?date=2026-11-30&q=QA')}>Ticket filter</button></main>}`;
const resources=`import{useMemo}from'react';
export function useAppLocalResource(scope,name,args){return useMemo(()=>{const date=new URLSearchParams(args.query).get('date')||'2026-11-29';window.reads.push({scope,name,query:args.query});const props={filters:{date},bookings:date==='2026-11-29'?[]:[{id:'synthetic'}],selectedDate:date,today:'2026-11-29'};return{data:{view:name==='owner.bookings'?'bookings':name==='owner.reports'?'reports':'tickets',props},updatedAt:1,loading:false,refresh:async()=>{}}},[scope,name,args.query])}
export const seedAppLocalResource=()=>{};export const invalidateAppLocalResource=async()=>{};`;
const stubs={
 'next/navigation':nav,
 '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;',
 './owner-pos-tabs':`import React from'react';export const OwnerPosTabs=({active})=><nav aria-label="POS tabs"><a data-owner-tab="pos" href="/pos">POS</a><a data-owner-tab="book" href="/pos/book?date=2026-11-29">Bookings</a><a data-owner-tab="report" href="/pos/report?date=2026-11-29">Reports</a><a data-owner-tab="ticket" href="/pos/ticket?date=2026-11-29">Tickets</a></nav>;`,
 './pos-tab-placeholder':`export const PosTabPlaceholder=()=>null;`,
 '@/lib/experience-offline-client':`export const hasPreparedExperiencePath=async()=>false;`,
 './owner-local-workspace':`export const OwnerLocalWorkspace=({children})=>children;export const useOwnerLocalWorkspace=()=>null;export const saveOwnerLocalSnapshot=async()=>{};`,
 '@/lib/app-local-resource':resources,
 '@/app/bookings/owner-live-booking-workspace':view,
 '@/app/reports/owner-live-reports':view,
 '@/app/pos-tickets/owner-live-tickets':view,
 '@/app/pos/portable/check-in/portable-check-in-client':`export const PortableCheckInClient=()=>null;`,
 '@/app/pos/owner-check-in-actions':`export const ownerSubmitAttendance=async()=>{throw Error('no writes')};`,
 '@/lib/app-local-host':`export const getAppLocalHost=()=>({read:async()=>{throw Error('unexpected read')}});`,
 '@/lib/pos-workspace-sync':`export const usePosResourceRefresh=()=>{};`,
 '@/lib/portable-staff-roster':`export const mergeStaffRoster=x=>x;`,
 '@/components/lumi-loading-status':`export const LumiLoadingStatus=()=>null;`,
};

// Exercise the actual live Booking read wrapper and shared cache. The dormant
// RSC fallback receives a newer Today snapshot, as a completed Next route does.
delete stubs['@/app/bookings/owner-live-booking-workspace'];
stubs['./booking-workspace-client']=view.replace('export function OwnerLiveBookingWorkspace','export function BookingWorkspaceClient');
stubs['@/app/bookings/booking-workspace-client']=stubs['./booking-workspace-client']+';export const BookingWorkspacePending=()=>null;';
stubs['@/components/experience-scope']='export const useExperienceScope=()=>({context:{scope:"owner:synthetic"}});';
stubs['@/lib/use-persistent-read-view']='export const usePersistentReadView=()=>{};';
stubs['@/lib/fetch-workspace-resource']='export const fetchWorkspaceResource=()=>async()=>{throw Error("No background network in history fixture")};';
stubs['./experience-persistent-cache']='export const EXPERIENCE_OFFLINE_AUTHORIZATION_EVENT="qa-auth";export const isExperienceSnapshotContextAuthorized=()=>true;export const readExperienceSnapshot=async()=>null;export const writeExperienceSnapshot=async()=>{};';
stubs['./experience-native-readmodels']='export const subscribeExperienceNativeReadModel=()=>()=>{};';
stubs['@/lib/app-local-resource']=resources.replace('updatedAt:1','updatedAt:Date.now()');

if(process.env.TEST_OLD_OWNER_LOCATION)stubs['@/lib/use-owner-workspace-location']=`import{useSyncExternalStore}from'react';export const OWNER_LOCATION_EVENT='reylumi:owner-location';const sub=f=>{window.addEventListener('popstate',f);window.addEventListener(OWNER_LOCATION_EVENT,f);return()=>{window.removeEventListener('popstate',f);window.removeEventListener(OWNER_LOCATION_EVENT,f)}};export const useOwnerWorkspaceLocation=()=>useSyncExternalStore(sub,()=>location.pathname+location.search,()=>null);`;
const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import{experienceResourceCache}from'./lib/experience-resource-cache';import{ownerLocalReadArgs}from'./lib/owner-local-workspace';import React,{useEffect,useState}from'react';import{useSearchParams}from'next/navigation';import{OwnerLiveBookingWorkspace}from'./app/bookings/owner-live-booking-workspace';import{createRoot}from'react-dom/client';import{OwnerWorkspaceFrame}from'./app/pos/owner-workspace-frame';import{OwnerLocalPanelsOutlet}from'./app/pos/owner-local-panels';
function RscFallback(){const day=useSearchParams().get('date');const[at,setAt]=useState(()=>Date.now());useEffect(()=>{if(day==='2026-11-29')setAt(Date.now())},[day]);return <OwnerLiveBookingWorkspace salonId="salon" snapshotAt={at} filters={{date:'2026-11-29'}} bookings={[]} requests={[]} options={{timeBlocks:[]}} timezone="UTC" canManageBookings={false}/>};
window.seedHistorySnapshot=(valid=false)=>{const target=valid?location.pathname+location.search:'/pos/book?date=2026-11-30&view=day&tab=calendar';const query=String(ownerLocalReadArgs(target).query??'');experienceResourceCache.seed({scope:'owner:synthetic',key:'owner-bookings?'+query},{filters:{date:valid?'2026-11-29':'2026-11-29'},bookings:valid?[{id:'one'},{id:'two'}]:[],requests:[],options:{timeBlocks:[]},timezone:'UTC',canManageBookings:false},{freshForMs:30000,retainForMs:1800000},Date.now())};window.reads=[];window.mounts=0;function Checkout(){useEffect(()=>{window.mounts++},[]);return <><input aria-label="Current ticket draft" defaultValue="Saved draft 125"/><a data-owner-tab="book" href="/pos/book?date=2026-11-29">Bookings</a></>};
createRoot(document.getElementById('root')).render(<OwnerWorkspaceFrame owner={{scope:'owner:synthetic',ownerScope:'synthetic',salonId:'salon'}} checkout={<Checkout/>} localPanels={<OwnerLocalPanelsOutlet scope="owner:synthetic" salonId="salon"/>}><RscFallback/></OwnerWorkspaceFrame>);`},bundle:true,write:false,jsx:'automatic',format:'iife',outdir:'fixture',plugins:[{name:'isolated-host',setup(b){b.onResolve({filter:/.*/},a=>stubs[a.path]?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
const css=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css+'\n'+readFileSync('app/bookings/booking-workspace.css','utf8');

for(const engine of ['chromium','webkit'])test(`${engine}: real Booking read wrapper and cache keep History data isolated from the hidden RSC fallback`,{timeout:30000},async()=>{
 const browser=await(engine==='webkit'?webkit.launch({headless:true}):chromium.launch({channel:'chrome',headless:true}));
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.setDefaultTimeout(4000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}));
  await page.goto('http://qa.local/pos/book?date=2026-11-29');await page.addStyleTag({content:css});await page.addScriptTag({content:built.outputFiles.find(f=>f.path.endsWith('.js')).text});
  const heading=page.getByRole('heading',{level:1});await heading.filter({hasText:'2026-11-29'}).waitFor();
  await page.getByRole('button',{name:'Next day',exact:true}).click();await heading.filter({hasText:'2026-11-30'}).waitFor({timeout:3000});await page.getByText('1 booked',{exact:true}).filter({visible:true}).waitFor();
  await page.getByRole('button',{name:'Today',exact:true}).click();await heading.filter({hasText:'2026-11-29'}).waitFor();await page.getByText('0 booked',{exact:true}).filter({visible:true}).waitFor();
  await page.getByRole('button',{name:'Calendar selection',exact:true}).click();await heading.filter({hasText:'2026-12-01'}).waitFor();
  const historyLength=await page.evaluate(()=>history.length);await page.getByRole('button',{name:'Open detail',exact:true}).click();await page.waitForURL(/bookingId=detail/);assert.equal(await page.evaluate(()=>history.length),historyLength,'replace must not add a history entry');
  await page.evaluate(()=>window.seedHistorySnapshot());await page.goBack();await heading.filter({hasText:'2026-11-30'}).waitFor();await page.goForward();await heading.filter({hasText:'2026-12-01'}).waitFor();
  for(const [tab,action]of[['Reports','Report next date'],['Tickets','Ticket filter']]){await page.getByRole('link',{name:tab,exact:true}).click();await page.getByText('2026-11-29',{exact:true}).filter({visible:true}).waitFor();await page.getByRole('button',{name:action,exact:true}).click();await page.getByText('2026-11-30',{exact:true}).filter({visible:true}).waitFor();}
  await page.getByRole('link',{name:'POS',exact:true}).click();await page.getByRole('textbox',{name:'Current ticket draft',exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'Current ticket draft',exact:true}).inputValue(),'Saved draft 125');
  assert.equal(await page.evaluate(()=>window.mounts),1,'checkout DOM and its writer lifetime must survive all navigation');
  await page.getByRole('link',{name:'Bookings',exact:true}).click();
  for(const width of[320,390,820,1440]){await page.setViewportSize({width,height:844});assert.ok(await heading.isVisible(),`date heading visible at ${width}px`);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
  await page.evaluate(()=>window.seedHistorySnapshot(true));await page.getByText('2 booked',{exact:true}).filter({visible:true}).waitFor();
  assert.deepEqual(errors,[]);mkdirSync('artifacts/pos-managed-history',{recursive:true});writeFileSync(`artifacts/pos-managed-history/navigation-${engine}.json`,JSON.stringify({engine,reads:await page.evaluate(()=>window.reads),checkoutMounts:1,checks:['production goDay/buildUrl','Today/Next','calendar replace','detail replace','Back/Forward','Reports query','Tickets query','local tabs','draft retained','date visible 320/390/820/1440']},null,2));
 }finally{await browser.close();}
});
