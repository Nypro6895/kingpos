import { build } from 'esbuild';
import { chromium, webkit } from 'playwright-core';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import assert from 'node:assert/strict';
const stubs = {
  '@/components/workspace-language': 'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;',
  '@/components/overlay-dismissal': 'export const useTransientOverlay=()=>{};export const useNativeOverlayDismissal=()=>{};',
  'next/navigation': 'export const useRouter=()=>({refresh(){window.refreshed=true}});',
  '@/app/booking-setup/actions': 'export const cancelStaffTimeBlockAction=async()=>{throw Error("not in scope")};export const createStaffTimeBlockAction=cancelStaffTimeBlockAction;export async function saveStaffWeeklyAvailabilityAction(input){window.savedRules=input;return {ok:true}}',
};
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';import{createRoot}from'react-dom/client';import{StaffBookingSettings}from'./app/staff/appointments/staff-booking-settings-client';
window.fetch=async()=>({json:async()=>({ok:true,online:true,notifications:true})});
createRoot(document.getElementById('root')).render(<StaffBookingSettings salonId="qa-salon" staff={{id:'qa-staff',displayName:'QA staff',jobTitle:null,onlineBookingEnabled:true}} assignedServices={[{id:'qa-service',name:'QA service',category:'Nails',durationMinutes:30,onlineBookable:true}]} availabilityRules={[1,2,3,4,5].map(day_of_week=>({id:String(day_of_week),staff_id:'qa-staff',is_active:true,rule_type:'working',day_of_week,starts_at_local:'09:00',ends_at_local:'17:00'}))} salonBookingStatus={{state:'open',onlineBookingOpen:true}} timeBlocks={[]} timezone="America/Chicago" variant="toolbar"/>);
`},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'audit-stubs',setup(b){b.onResolve({filter:/.*/},a=>stubs[a.path]?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({loader:'tsx',contents:stubs[a.path],resolveDir:process.cwd()}));}}]});
const css=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css+'\n'+readFileSync('app/staff/appointments/staff-appointments.css','utf8')+'\n'+readFileSync('components/settings-style.css','utf8');
const out=process.env.AUDIT_ARTIFACT_DIR||'artifacts/layout-buttons-audit';mkdirSync(out,{recursive:true});
const engine=process.env.AUDIT_BROWSER_ENGINE==='webkit'?'webkit':'chromium';
const suffix=engine==='webkit'?'-webkit':'';
const browser=await(engine==='webkit'?webkit.launch({headless:true}):chromium.launch({channel:'chrome',headless:true})),results=[];
try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());
 await page.setContent('<html lang="en-US"><style>'+css+'body{margin:0;font-family:Arial}</style><div id="root" class="staff-appointments-root" data-staff-appointments-surface="staff"></div></html>');
 await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
 await page.getByRole('button',{name:'Settings',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Booking settings',exact:true});await dialog.waitFor();
 for(const width of [320,390,820,1440]){
  await page.setViewportSize({width,height:844});await dialog.screenshot({path:`${out}/staff-booking-${width}${suffix}.png`});
  results.push({width,controls:await dialog.locator('button,input').evaluateAll(els=>els.filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return{name:e.getAttribute('aria-label')||e.textContent.trim(),width:r.width,height:r.height}}))});
  const controls=results.at(-1).controls;
  for(const control of controls.filter(c=>/Remove .* interval|Close booking settings|Save hours|add interval/.test(c.name)))assert.ok(control.width>=44&&control.height>=44,`${engine}/${width}: ${control.name} must have a 44px target`);
  if(width===320)for(const control of controls.filter(c=>/Mon (start|end) 1/.test(c.name)))assert.ok(control.width>=110,'native time text needs room at 320px');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }
 // Exercise editing and Save only against the in-memory synthetic action.
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'add interval',exact:true}).first().click();
 await page.getByRole('button',{name:'Remove Mon interval 2',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.savedRules),undefined,'editing intervals must not autosave');
 await page.getByLabel('Mon start 1',{exact:true}).fill('18:00');
 await page.getByRole('button',{name:'Save hours',exact:true}).click();
 await page.getByText('Check Mon: each end time must follow its start, without overlapping intervals.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.savedRules),undefined,'invalid time must not call save');
 await page.getByLabel('Mon start 1',{exact:true}).fill('10:00');
 await page.getByRole('button',{name:'Save hours',exact:true}).click();
 await page.waitForFunction(()=>window.savedRules?.rules?.some(r=>r.dayOfWeek===1&&r.startsAtLocal==='10:00'));
 assert.equal(await page.evaluate(()=>window.savedRules.rules.length),5);
 await dialog.getByRole('button',{name:'Close booking settings',exact:true}).click();await dialog.waitFor({state:'hidden'});
 writeFileSync(`${out}/staff-booking-evidence${suffix}.json`,JSON.stringify({engine,source:'Actual StaffBookingSettings with synthetic data and stubbed preferences/save action',results,checks:['open','44px targets','320px native time width','add/remove without autosave','reject invalid range','edit','save captured five rules','close'],productionWrites:0},null,2));
 console.log(`${engine}: Staff settings fixture open/edit/save/close passed; screenshots at 320/390/820/1440`);
}finally{await browser.close();}
