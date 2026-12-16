import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const fixtureSource=`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{SchedulePicker}from'./components/booking-ui/schedule-picker';
window.f={counts:[],pending:[],confirm:0};window.loader=(month,options)=>{f.counts.push({month,signal:options?.signal});return new Promise(resolve=>f.pending.push(resolve));};
function App(){const[open,setOpen]=useState(false),[date,setDate]=useState('2026-12-16');window.setDate=setDate;return<><details onToggle={event=>setOpen(event.currentTarget.open)}><summary>Calendar</summary><SchedulePicker key={date} enabled={open} date={date} range='day' status='' loadCounts={window.loader} onChange={selection=>setDate(selection.date)}/></details><button onClick={()=>f.confirm++}>Confirm appointment</button></>};createRoot(document.getElementById('root')).render(<App/>);`;
async function assets(before){return build({stdin:{contents:fixtureSource,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'boundaries',setup(api){
  api.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'fixture'}));
  api.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',loader:'tsx'}));
  if(before)api.onLoad({filter:/[\\/]components[\\/]booking-ui[\\/]schedule-picker.tsx$/},()=>({contents:execFileSync('git',['show','5e27933:components/booking-ui/schedule-picker.tsx'],{encoding:'utf8'}),loader:'tsx'}));
}}]});}
async function pageFor(browser,before=false){const output=await assets(before),script=output.outputFiles.find(file=>file.path.endsWith('.js')).text,css=output.outputFiles.find(file=>file.path.endsWith('.css')).text;
  const server=createServer((request,response)=>{response.setHeader('Content-Type','text/html');response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div><script>'+script+'</script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.getByText('Calendar',{exact:true}).waitFor();
  return{page,errors,close:async()=>{await page.close();await new Promise(resolve=>server.close(resolve));}};
}
test('actual closed Calendar no longer starts the advisory read that previously occupied the mutation queue',{timeout:30000},async()=>{
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  try{for(const before of[true,false]){const h=await pageFor(browser,before);try{await h.page.waitForTimeout(80);assert.equal(await h.page.evaluate(()=>f.counts.length),before?1:0);await h.page.getByRole('button',{name:'Confirm appointment',exact:true}).click();assert.equal(await h.page.evaluate(()=>f.confirm),1);assert.deepEqual(h.errors,[]);}finally{await h.close();}}}finally{await browser.close();}
});
test('opening reads only the selected month; closing aborts old counts and reopening cannot paint a late old reply',{timeout:30000},async()=>{
  const browser=await chromium.launch({headless:true,channel:'msedge'}),h=await pageFor(browser);
  try{const p=h.page;await p.getByText('Calendar',{exact:true}).click();await p.waitForFunction(()=>f.counts.length===1);assert.equal(await p.evaluate(()=>f.counts[0].month),'2026-12');
    await p.getByText('Calendar',{exact:true}).click();await p.waitForFunction(()=>f.counts[0].signal.aborted);
    await p.evaluate(()=>{f.pending[0]({counts:{'2026-12-16':7}});setDate('2027-01-04');});await p.waitForTimeout(40);assert.equal(await p.evaluate(()=>f.counts.length),1);
    await p.getByText('Calendar',{exact:true}).click();await p.waitForFunction(()=>f.counts.length===2);assert.equal(await p.evaluate(()=>f.counts[1].month),'2027-01');
    await p.evaluate(()=>f.pending[1]({counts:{'2027-01-04':3}}));await p.getByLabel('3 bookings',{exact:true}).waitFor();assert.equal(await p.getByLabel('7 bookings',{exact:true}).count(),0);assert.deepEqual(h.errors,[]);
  }finally{await h.close();await browser.close();}
});

const scope='v3:'+'a'.repeat(64),fixture=globalThis.monthCountsFixture={};
async function moduleFor(entry,mocks){const result=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'boundaries',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts'}));}}]});const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;}
const common={
  'server-only':'',
  'next/headers':`export const headers=async()=>new Headers(globalThis.monthCountsFixture.unavailable?{'x-reylumi-auth-unavailable':'1'}:{});`,
  '@/lib/current-context':`export const getCurrentBusinessContext=async()=>{const f=globalThis.monthCountsFixture;f.contextCalls++;return{user:f.user?{id:'owner'}:null,currentSalon:{id:'salon'}}};export const isSalonManageContext=()=>globalThis.monthCountsFixture.manage;`,
  '@/lib/experience-context':`export const getExperienceContext=()=>({scope:globalThis.monthCountsFixture.scope});`,
  '@/app/bookings/actions':`export const readBookingMonthCounts=async month=>{const f=globalThis.monthCountsFixture;f.countCalls.push(month);return f.result;};`,
};
const route=await moduleFor('app/api/bookings/month-counts/route.ts',common);
const reset=()=>Object.assign(fixture,{scope,user:true,manage:true,contextCalls:0,countCalls:[],result:{counts:{'2026-12-16':3}},unavailable:false});
const request=query=>new Request('https://fixture.invalid/api/bookings/month-counts?'+query);
test('monthly GET rejects malformed/duplicate requests, changed scope and absent identity before the original booking reader',async()=>{
  for(const query of['','month=2026-13&scope=x','month=2026-12&month=2027-01&scope=x','month=2026-12&scope=x&scope=y']){reset();assert.equal((await route.GET(request(query))).status,400);assert.equal(fixture.contextCalls,0);}
  reset();assert.equal((await route.GET(request('month=2026-12&scope=old-scope'))).status,409);assert.equal(fixture.countCalls.length,0);
  for(const field of['user','manage']){reset();fixture[field]=false;assert.equal((await route.GET(request('month=2026-12&scope='+scope))).status,401);assert.equal(fixture.countCalls.length,0);}
});
test('monthly GET delegates to the original view-permission/timezone/bounded reader and emits only a private scoped count response',async()=>{
  reset();let response=await route.GET(request('month=2026-12&scope='+scope));assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('vary'),'Cookie');assert.deepEqual(await response.json(),{counts:{'2026-12-16':3},scope});assert.deepEqual(fixture.countCalls,['2026-12']);
  reset();fixture.result={error:'Missing required permission: booking.view'};response=await route.GET(request('month=2026-12&scope='+scope));assert.equal(response.status,503);assert.equal('counts' in await response.json(),false);assert.equal(fixture.countCalls.length,1);
});
const client=await moduleFor('lib/booking-month-counts-client.ts',{
  '@/app/bookings/actions':common['@/app/bookings/actions'],
  '@/lib/app-local-host':`export const getAppLocalHost=()=>({isNative:globalThis.monthCountsFixture.native});`,
  '@/lib/bounded-get':`export const fetchBoundedGet=async(url,options)=>{const f=globalThis.monthCountsFixture;f.fetches.push({url,method:options.method??'GET',signal:options.signal});return Response.json(f.reply??{counts:{'2026-12-16':3},scope:f.scope});};`,
});
test('web count hints use independent GET while native keeps its pinned reader and foreign-scope replies remain rejected',async()=>{
  reset();fixture.native=false;fixture.fetches=[];fixture.reply=null;assert.deepEqual(await client.loadBookingMonthCounts('2026-12',scope),{counts:{'2026-12-16':3}});assert.equal(fixture.fetches[0].method,'GET');assert.equal(fixture.countCalls.length,0);
  fixture.reply={counts:{'2026-12-16':3},scope:'foreign'};await assert.rejects(client.loadBookingMonthCounts('2026-12',scope),/changed/);
  fixture.native=true;assert.deepEqual(await client.loadBookingMonthCounts('2026-12',scope),fixture.result);assert.deepEqual(fixture.countCalls,['2026-12']);
});
