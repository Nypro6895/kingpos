import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import sharp from 'sharp';
import assert from 'node:assert/strict';

// Use the actual profile dialog, header, editor and CSS. Only external data and
// translation/identity services are fixtures; no authenticated writes or mail.
const out='artifacts/salon-status-compact';mkdirSync(out,{recursive:true});
const view=readFileSync('app/salon-profile/salon-profile-view.tsx','utf8');
const modal=view.slice(view.indexOf('const subscribeToModalMount'),view.indexOf('\nfunction ProfileEditor'));
const trigger=view.match(/statusTools=\{capabilities.canEditProfile \? (.*?) : null\}/)[1];
assert.ok(!trigger.includes('>Status<'));
assert.ok(!view.includes('text="Status"'));
assert.ok(!trigger.includes('bg-white'));
const fixture=`
import React,{useEffect,useRef,useState,useSyncExternalStore,useId} from 'react';import NextImage from 'next/image';
import {createRoot} from 'react-dom/client';import {createPortal} from 'react-dom';
import {WorkspaceText,useWorkspaceTranslation} from '@/components/workspace-language';
import {SalonStatusEditor} from './app/salon-profile/salon-status-editor';
import {SalonWebsiteHeader} from './app/salon-profile/salon-website-header';
${modal}
function App(){const [statusEditorOpen,setStatusEditorOpen]=useState(false),[salon,setSalon]=useState('salon-a');window.renderSalon=setSalon;const __vt=useWorkspaceTranslation();return <>
<SalonWebsiteHeader profile={{name:'King Nails Spa LLC',salonId:salon,city:'Milwaukee',state:'WI',operatingStatus:{kind:'open',isOpen:true,label:'Open now',detail:'Closes at 7 PM'}}} layout="balanced" tabs={[{id:'discover',label:'Overview'},{id:'gallery',label:'Gallery'},{id:'services',label:'Services'}]} extraTabs={[]} selectedTab="discover" onTab={()=>{}} onTabKeyDown={()=>{}} priceHint="Nails $25–$40" canBook={false} canFollow={false} following={false} followPending={false} canShare={false} onBook={()=>{}} onFollow={()=>{}} onShare={()=>{}} onHours={()=>{window.hoursInfoOpened=true}} statusTools={${trigger}}/>
{statusEditorOpen?<Modal panelClassName="salon-status-modal" title="Temporary closure" onClose={()=>setStatusEditorOpen(false)}><SalonStatusEditor salonId={salon} onHours={()=>{window.hoursOpened=true;setStatusEditorOpen(false)}}/></Modal>:null}</>}
createRoot(document.getElementById('root')).render(<App/>);`;
const result=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',outdir:'bundle',jsx:'automatic',plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/workspace-language|next\/navigation|next\/image|operating-hours-actions|salon-member-badge/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:process.cwd(),loader:'jsx',contents:a.path.includes('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;`:a.path.includes('next/image')?`export default function Image({unoptimized,...props}){return <img {...props}/>}`:a.path.includes('salon-member-badge')?`export const SalonName=({name})=>name;`:a.path.includes('navigation')?`export const useRouter=()=>({refresh(){window.refreshes=(window.refreshes||0)+1}});`:`
 import {resolveSalonOperatingStatus} from '@/lib/salon-operating-status-core';
 const weeklyHours=Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,opensAtLocal:'09:00',closesAtLocal:'19:00'}));
 export async function loadProfileOperatingHours(){if(window.slowLoad)await new Promise(r=>setTimeout(r,250));if(window.failLoad)return {settings:null,canManage:false,error:'Could not load salon status. Please try again.'};return {canManage:!window.denied,settings:{timeZone:'America/Chicago',weeklyHours,specialHours:[],override:window.saved??null,status:resolveSalonOperatingStatus({timeZone:'America/Chicago',lifecycleStatus:'active',weeklyHours,specialHours:[],override:window.saved??null})}};}
 export async function saveProfileStatusOverride(salonId,value){window.calls.push({salonId,value});if(window.slowSave)await new Promise(r=>setTimeout(r,250));if(window.failSave)return {ok:false,error:'Could not save salon status. Please try again.'};window.saved=value;return {ok:true};}` }));
}}]});
const globalCss=await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'});
const js=result.outputFiles.find(x=>x.path.endsWith('.js')).text,css=result.outputFiles.find(x=>x.path.endsWith('.css')).text;
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globalCss.css}\n${css}\nbody{font-family:Arial,sans-serif;background:#fbf8f3}#root{padding:20px;max-width:600px;margin:auto}</style><div id="root"></div><script>window.calls=[]</script><script>${js}</script>`;
const server=createServer((req,res)=>{if(req.url==='/icons/salon-status-edit.png'){res.setHeader('Content-Type','image/png');return res.end(readFileSync('public/icons/salon-status-edit.png'))}res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await page.clock.install({time:new Date('2026-12-02T16:00:00Z')});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const url=`http://127.0.0.1:${server.address().port}`;
 const open=async()=>{await page.getByRole('button',{name:'Edit temporary closure',exact:true}).click();await page.getByRole('button',{name:'Operation hours',exact:true}).waitFor()};
 const submit=()=>page.locator('button[type=submit]');
 const day=date=>page.locator(`button[data-date="${date}"]`);
 const reset=async()=>{await page.reload();await open()};
 const screenshot=async name=>{await page.mouse.move(0,0);await page.getByRole('dialog').screenshot({path:`${out}/${name}.png`})};
 await page.goto(url);
 assert.equal(await page.getByRole('button',{name:'Status',exact:true}).count(),0);
 assert.equal(await page.locator('.salon-status-edit-trigger').count(),1);
 assert.equal(await page.locator('.salon-status-edit-trigger').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
 await page.screenshot({path:out+'/profile-mobile.png'});
 const png=await sharp('public/icons/salon-status-edit.png').raw().toBuffer({resolveWithObject:true});
 assert.equal(png.info.channels,4);assert.equal(png.data[3],0,'PNG corners must have zero alpha');
 await open();assert.equal(await page.locator('.salon-status-calendar').count(),0);
 assert.equal(await page.locator('.salon-status-footer button').count(),1);
 assert.equal(await page.locator('.salon-status-editor > :last-child button').textContent(),'Operation hours');
 assert.equal(await page.getByRole('checkbox',{name:'Reopen manually'}).isChecked(),false);
 assert.ok((await page.locator('.salon-status-modal').boundingBox()).height<380,'initial dialog stays compact');
 await screenshot('close-now-mobile');
 // No ambiguous empty end date silently becomes an indefinite closure.
 await submit().click();assert.equal(await page.evaluate(()=>window.calls.length),0);
 await page.getByRole('status').filter({hasText:'Choose a reopening date'}).waitFor();
 await day('2026-12-05').click();await submit().click();
 await page.getByText('Closed temporarily',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls[0].value),{mode:'closed',startsOn:'2026-12-02',reopensOn:'2026-12-05'});
 await page.getByRole('button',{name:'Return to regular hours'}).click();await submit().waitFor();
 assert.equal(await page.evaluate(()=>window.calls[1].value),null);
 // One continuous calendar advances from start to end without Done or second picker.
 await page.getByRole('button',{name:'From date',exact:true}).click();await day('2026-12-04').click();
 assert.equal(await page.getByRole('button',{name:'Reopen date',exact:true}).getAttribute('aria-pressed'),'true');
 await day('2026-12-07').click();
 await day('2026-12-07').focus();await page.keyboard.press('ArrowRight');await page.clock.runFor(50);
 assert.equal(await page.locator(':focus').getAttribute('data-date'),'2026-12-08');
 await page.keyboard.press('PageDown');await page.clock.runFor(50);
 await page.waitForFunction(()=>document.activeElement?.getAttribute('data-date')==='2027-01-08');
 await page.getByRole('button',{name:'Previous month',exact:true}).click();
 assert.equal(await day('2026-12-06').getAttribute('data-range'),'true');
 assert.equal(await day('2026-12-07').getAttribute('data-range'),'false');
 assert.equal(await page.evaluate(()=>window.calls.length),2);
 await screenshot('range-mobile');await submit().click();
 await page.getByText('Closure scheduled',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls[2].value),{mode:'closed',startsOn:'2026-12-04',reopensOn:'2026-12-07'});
 await page.getByRole('button',{name:'Edit closure'}).click();
 await page.getByRole('button',{name:'From date',exact:true}).click();await day('2026-12-02').click();
 await page.getByRole('checkbox',{name:'Reopen manually'}).check();
 assert.equal(await page.locator('.salon-status-calendar').count(),0);
 await submit().click();await page.getByText('Closed temporarily',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls[3].value),{mode:'closed',startsOn:'2026-12-02',reopensOn:null});
 await screenshot('manual-summary-mobile');
 // Focus trap, Escape, restored trigger focus and footer hours navigation use actual Modal.
 await page.getByRole('button',{name:'Operation hours',exact:true}).focus();await page.keyboard.press('Tab');
 assert.equal(await page.locator(':focus').getAttribute('aria-label'),'Close');
 await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
 assert.equal(await page.locator(':focus').getAttribute('aria-label'),'Edit temporary closure');
 await open();await page.getByRole('button',{name:'Operation hours',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.hoursOpened),true);assert.equal(await page.getByRole('dialog').count(),0);
 await reset();await page.getByRole('checkbox',{name:'Reopen manually'}).check();
 await page.evaluate(()=>window.failSave=true);await submit().click();
 await page.getByRole('status').filter({hasText:'Could not save'}).waitFor();
 assert.equal(await page.getByRole('checkbox',{name:'Reopen manually'}).isChecked(),true);
 await page.evaluate(()=>{window.failSave=false;window.slowSave=true;window.slowLoad=true});
 await page.locator('form').evaluate(f=>{f.requestSubmit();f.requestSubmit()});
 await page.waitForFunction(()=>window.calls.length===2);assert.equal(await submit().isDisabled(),true);
 await page.clock.runFor(600);await page.getByText('Closed temporarily',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.calls.length),2);
 // Successful write then failed refresh must not expose a second write.
 await page.evaluate(()=>window.failLoad=true);await page.getByRole('button',{name:'Return to regular hours'}).click();
 await page.clock.runFor(600);await page.getByText('Salon status saved. Reload to refresh its status.').waitFor();
 assert.equal(await submit().count(),0);
 await page.evaluate(()=>{window.failLoad=false;window.slowLoad=false});
 await page.getByRole('button',{name:'Retry',exact:true}).click();await submit().waitFor();
 assert.equal(await page.evaluate(()=>window.calls.length),3);
 // Switching salons discards the old editor draft/permissions during read.
 await page.evaluate(()=>{window.slowLoad=true;window.renderSalon('salon-b')});
 await page.getByText('Loading salon status…',{exact:true}).waitFor();assert.equal(await submit().count(),0);
 await page.clock.runFor(300);await submit().waitFor();
 await reset();await page.evaluate(()=>window.denied=true);
 await page.keyboard.press('Escape');await open();
 await page.getByText('Editing requires salon settings permission.').waitFor();assert.equal(await submit().isDisabled(),true);
 await reset();await page.getByRole('checkbox',{name:'Reopen manually'}).check();
 await page.clock.setFixedTime(new Date('2026-12-03T06:01:00Z'));await submit().click();
 await page.waitForFunction(()=>window.calls.length===1);assert.equal(await page.evaluate(()=>window.calls[0].value.startsOn),'2026-12-03');
 // Layout and touch path on narrow, landscape and desktop viewports.
 await reset();await page.getByRole('button',{name:'From date',exact:true}).tap();
 await day('2026-12-04').tap();await day('2026-12-07').tap();
 for(const size of [{width:320,height:568},{width:844,height:390},{width:1024,height:900}]){
   await page.setViewportSize(size);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.getByRole('button',{name:'Operation hours',exact:true}).scrollIntoViewIfNeeded();
   assert.equal(await page.getByRole('button',{name:'Operation hours',exact:true}).isVisible(),true);
 }
 await screenshot('range-desktop');assert.deepEqual(errors,[]);
 writeFileSync(out+'/browser.txt','PASS: real Modal/header/editor/calendar and compiled app CSS; transparent PNG and single trigger; compact initial state; continuous date selection with one final save; indefinite closure; summary/reset; footer hours link; focus trap/Escape/focus restoration; permission denial; failed-save draft retention; duplicate submit suppression; post-write recovery; salon switch isolation; Now across midnight; phone touch; 320px, landscape and desktop overflow/reachability. Synthetic server actions only; no live backend writes.');
 console.log('PASS: compact closure UI and regression cases; screenshots in '+out);
}finally{await browser.close();await new Promise(r=>server.close(r))}
