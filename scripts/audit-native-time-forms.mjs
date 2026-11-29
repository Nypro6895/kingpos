import {build} from 'esbuild';
import ts from 'typescript';
import {chromium,webkit} from 'playwright-core';
import postcss from 'postcss';import tailwind from '@tailwindcss/postcss';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
const out='artifacts/verified-layout-forms/time-forms';mkdirSync(out,{recursive:true});
const source=readFileSync('app/booking-setup/booking-setup-editors.tsx','utf8');
const sf=ts.createSourceFile('editor.tsx',source,99,true,4);
const interval=sf.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='IntervalEditor').getText(sf);
const hours={timeZone:'America/Chicago',weeklyHours:[0,1,2,3,4,5,6].map(dayOfWeek=>({dayOfWeek,opensAtLocal:'09:00',closesAtLocal:'17:00',sortOrder:0}))};
const stubs={
  '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;',
  'next/navigation':'export const useRouter=()=>({refresh(){}});',
  './direct-settings-actions':`export async function saveDirectHours(id,value){window.savedHours=value;return {ok:true}}`,
  './settings-child-pages':'export const useSettingsChildNavigation=()=>null;export const SettingsChildPage=({children})=><div>{children}</div>;',
  './operating-hours-actions':`export async function loadProfileOperatingHours(){return {canManage:true,settings:${JSON.stringify(hours)}}}export async function saveProfileOperatingHours(id,value){window.savedHours=value;return {ok:true}}`,
};
const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{OpeningHoursEditor}from'./app/settings/opening-hours-editor';import{OperatingHoursQuick}from'./app/salon-profile/operating-hours-quick';
import{WorkspaceText,useWorkspaceTranslation}from'@/components/workspace-language';
${interval}
function Availability(){const[rows,setRows]=useState([{startsAt:'09:00',endsAt:'17:00'}]);return <div className="availability-compact availability-inline-editor"><IntervalEditor disabled={false} intervals={rows} label="Monday" onAdd={()=>setRows([...rows,{startsAt:'10:00',endsAt:'18:00'}])} onRemove={i=>setRows(rows.filter((_,n)=>i!==n))} onUpdate={(i,next)=>setRows(rows.map((r,n)=>n===i?{...r,...next}:r))}/></div>}
function App(){const kind=new URLSearchParams(location.search).get('kind');if(kind==='profile')return <div className="profile-host"><OperatingHoursQuick salonId="qa-salon"/></div>;if(kind==='availability')return <Availability/>;return <div className="settings-hub compact-settings"><div className="settings-inline-editor"><div className="settings-child-pages" data-settings-child-open="hours"><div className="settings-child-body"><OpeningHoursEditor data={{kind:'salon-profile',salonId:'qa-salon',hours:${JSON.stringify(hours)}}} onSaved={async()=>{}}/></div></div></div></div>};createRoot(document.getElementById('root')).render(<App/>);
`},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'safe-hours-fixture',setup(b){b.onResolve({filter:/.*/},a=>stubs[a.path]?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
const global=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
const css=global+'\n'+built.outputFiles.filter(x=>x.path.endsWith('.css')).map(x=>x.text).join('\n')+'\n'+['app/settings/settings-hub.css','app/settings/settings-controls.css','app/settings/compact-settings.css','app/settings/settings-child-pages.css','app/settings/settings-compact-children.css','app/settings/opening-hours-editor.css','app/booking-setup/booking-setup.css'].map(x=>readFileSync(x,'utf8')).join('\n')+'\nbody{margin:0;font-family:Arial}.profile-host{padding:16px}';
const results=[];
for(const [engine,launch]of[['chromium',()=>chromium.launch({channel:'chrome',headless:true})],['webkit',()=>webkit.launch({headless:true})]]){
 const browser=await launch();try{for(const kind of ['opening','profile','availability'])for(const width of [320,390,820]){
  const page=await browser.newPage({viewport:{width,height:1000},locale:'en-US'}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="root"></div>'}));
  await page.goto('https://hours-fixture.test/?kind='+kind);await page.addScriptTag({content:built.outputFiles.find(x=>x.path.endsWith('.js')).text});
  if(kind==='opening')await page.locator('.opening-hours-day>summary').first().click();
  await page.locator('input[type=time]').first().waitFor({state:'visible'});
  const geometry=await page.locator('input[type=time],button').evaluateAll(els=>els.filter(e=>e.getClientRects().length).map(e=>({type:e.getAttribute('type'),label:e.getAttribute('aria-label')||e.textContent.trim(),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height,font:getComputedStyle(e).fontSize})));
  const time=page.locator('input[type=time]').first();await time.focus();await time.fill('10:00');
  const focusRetained=await time.evaluate(e=>document.activeElement===e);
  if(process.env.AUDIT_REVISION==='after'){
   assert(focusRetained,`${kind}/${engine}/${width}: editing must retain the same time input`);
   for(const control of geometry.filter(x=>x.type==='button'))assert(control.w>=44&&control.h>=44,`${kind}: small ${control.label}`);
   assert.equal(await page.evaluate(()=>window.savedHours),undefined,'editing must not autosave');
   if(kind==='opening'){
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.locator('.opening-hours-day>summary').first().click();
    assert.equal(await time.inputValue(),'09:00','Cancel restores the saved weekly hours');
    await time.fill('10:00');await page.getByRole('button',{name:'Save opening hours',exact:true}).click();
    await page.waitForFunction(()=>window.savedHours?.weeklyHours?.[0]?.opensAtLocal==='10:00');
   }else if(kind==='profile'){
    await page.getByRole('button',{name:'add interval',exact:true}).first().click();
    await page.getByRole('button',{name:'Remove Sun interval 2',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.savedHours),undefined);
    await page.getByRole('button',{name:'Save hours',exact:true}).click();
    await page.waitForFunction(()=>window.savedHours?.weeklyHours?.[0]?.opensAtLocal==='10:00');
   }else{
    await page.getByRole('button',{name:'Add interval',exact:false}).click();
    await page.getByLabel('Monday start',{exact:true}).nth(1).fill('11:00');
    await page.getByRole('button',{name:'Remove monday interval 1',exact:true}).click();
    assert.equal(await page.getByLabel('Monday start',{exact:true}).inputValue(),'11:00');
    assert.equal(await page.getByLabel('Monday end',{exact:true}).inputValue(),'18:00');
   }
   if(kind!=='availability'){
    const saved=await page.evaluate(()=>window.savedHours);
    assert.equal(saved.weeklyHours.length,7);assert.equal(saved.timeZone,'America/Chicago');
    assert.deepEqual(saved.weeklyHours.slice(1),hours.weeklyHours.slice(1),'other days are unchanged');
   }
  }
  await page.screenshot({path:`${out}/${process.env.AUDIT_REVISION||'before'}-${kind}-${engine}-${width}.png`,fullPage:true});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  results.push({engine,kind,width,geometry,focusRetained,overflow,errors});await page.close();
 }}finally{await browser.close();}
}
writeFileSync(`${out}/${process.env.AUDIT_REVISION||'before'}.json`,JSON.stringify(results,null,2));
console.log(JSON.stringify(results.map(r=>({engine:r.engine,kind:r.kind,width:r.width,times:r.geometry.filter(x=>x.type==='time').slice(0,2),smallButtons:r.geometry.filter(x=>x.type==='button'&&(x.w<44||x.h<44)).length,focusRetained:r.focusRetained,overflow:r.overflow,errors:r.errors})),null,2));
