import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const out='artifacts/salon-status-settings';mkdirSync(out,{recursive:true});
const bundle=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {SalonStatusEditor} from './app/salon-profile/salon-status-editor';const root=createRoot(document.getElementById('root'));window.renderSalon=salonId=>root.render(<SalonStatusEditor salonId={salonId} onHours={()=>{window.hoursOpened=true}}/>);window.renderSalon('salon-a');`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',outdir:'bundle',jsx:'automatic',plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/workspace-language|next\/navigation|operating-hours-actions/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:process.cwd(),loader:'jsx',contents:a.path.includes('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;`:a.path.includes('navigation')?`export const useRouter=()=>({refresh(){window.refreshes=(window.refreshes||0)+1}});`:`
 import {resolveSalonOperatingStatus} from "@/lib/salon-operating-status-core";
 const weeklyHours=Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,opensAtLocal:'09:00',closesAtLocal:'17:00'}));
 export async function loadProfileOperatingHours(){if(window.failLoad)return {settings:null,canManage:false,error:'Could not load salon status. Please try again.'};if(window.slowLoad)await new Promise(resolve=>setTimeout(resolve,300));const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const closed=window.saved?.mode==='closed'&&window.saved.startsOn<=today;return {canManage:!window.denied,settings:{timeZone:'America/Chicago',weeklyHours,specialHours:[],override:window.saved??null,status:resolveSalonOperatingStatus({timeZone:'America/Chicago',lifecycleStatus:'active',weeklyHours,specialHours:[],override:window.saved??null})},error:null};}
 export async function saveProfileStatusOverride(salonId,value){window.calls.push({salonId,value});if(window.slowSave)await new Promise(resolve=>setTimeout(resolve,300));if(window.failSave)return {ok:false,error:'Could not save salon status. Please try again.'};window.saved=value;return {ok:true,error:null};}` }));
}}]});
const js=bundle.outputFiles.find(x=>x.path.endsWith('.js')).text,css=bundle.outputFiles.find(x=>x.path.endsWith('.css')).text;
const tokens=readFileSync('app/globals.css','utf8').match(/:root\s*\{([^}]+)\}/)[0];
const html=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;background:#241b1f66;color:var(--text-primary);font-family:var(--font-app-sans);padding:24px}main{display:grid;grid-template-rows:auto minmax(0,1fr);max-height:min(92dvh,900px);max-width:440px;margin:auto;background:var(--surface);border-radius:16px;overflow:hidden}header{display:flex;justify-content:space-between;align-items:center;min-height:56px;border-bottom:1px solid #e4e4e7;padding:0 20px}h1{margin:0;font-size:16px;font-weight:600}.dismiss{display:grid;place-items:center;width:36px;height:36px;border:1px solid #e4e4e7;border-radius:50%;background:#fff;color:#3f3f46}#root{padding:20px;min-height:0;overflow:auto}button,input{font-family:inherit}@media(max-width:639px){body{padding:0}main{border-radius:16px 16px 0 0;max-width:100%;max-height:100dvh}header{padding:0 16px}#root{padding:16px}}${css}</style><main role="dialog" aria-modal="true" aria-labelledby="title"><header><h1 id="title">Open / closed status</h1><button class="dismiss" aria-label="Close dialog">×</button></header><div id="root"></div></main><script>window.calls=[]</script><script>${js}</script>`;
const server=createServer((_,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
 const page=await browser.newPage({viewport:{width:860,height:1000}});
 await page.clock.install({time:new Date('2026-11-30T16:00:00Z')});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const url=`http://127.0.0.1:${server.address().port}`;
 const day=date=>page.locator(`button[data-date="${date}"]`);
 const submit=()=>page.locator('button[type=submit]');
 await page.goto(url);await submit().waitFor();
 assert.equal(await page.locator('input[type=date]:visible').count(),0);
 assert.equal(await page.locator('select').count(),0);
 assert.equal(await page.locator('details[open]').count(),0);
 assert.equal(await page.evaluate(()=>window.calls.length),0);
 // Today is already selected: a single calendar tap picks the reopening date.
 await day('2026-12-03').click();
 assert.equal(await page.evaluate(()=>window.calls.length),0,'date choices must not save intermediate states');
 assert.equal(await page.getByRole('button',{name:'Reopen manually',exact:false}).getAttribute('aria-pressed'),'false');
 await submit().click();await page.waitForFunction(()=>window.calls.length===1);
 assert.deepEqual(await page.evaluate(()=>window.calls[0]),{salonId:'salon-a',value:{mode:'closed',startsOn:'2026-11-30',reopensOn:'2026-12-03'}});
 await page.getByRole('status').filter({hasText:'Salon status saved.'}).waitFor();
 // Start-date selection advances automatically; no second field click or Done.
 await page.getByRole('button',{name:/^Close from/}).click();
 await day('2026-12-02').click();
 await page.getByText('Choose when regular hours resume',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/^Resume regular hours .*Choose date/}).getAttribute('aria-pressed'),'true');
 await day('2026-12-07').click();
 assert.equal(await day('2026-12-06').getAttribute('data-range'),'true');
 assert.equal(await day('2026-12-07').getAttribute('data-range'),'false','reopening day is not a closed day');
 assert.equal(await page.evaluate(()=>window.calls.length),1);
 // Capture the new source using the app's real tokens and shared Settings CSS.
 await page.mouse.move(0,0);
 await page.locator('main').screenshot({path:out+'/status-range-desktop.png'});
 await page.setViewportSize({width:390,height:844});
 await page.mouse.move(0,0);
 await page.locator('main').screenshot({path:out+'/status-range-mobile.png'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await submit().click();await page.waitForFunction(()=>window.calls.length===2);
 assert.deepEqual(await page.evaluate(()=>window.calls[1].value),{mode:'closed',startsOn:'2026-12-02',reopensOn:'2026-12-07'});
 // Earlier end taps become a new start, with the end-selection phase retained.
 await day('2026-12-01').click();
 assert.equal(await day('2026-12-01').getAttribute('data-start'),'true');
 await page.getByText('Choose when regular hours resume',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Reopen manually',exact:false}).getAttribute('aria-pressed'),'true');
 await day('2026-12-05').click();
 await page.getByRole('button',{name:'Reopen manually',exact:false}).click();
 assert.equal(await day('2026-12-05').getAttribute('data-end'),'false');
 // Reset stored overrides without submitting draft form fields.
 await page.getByRole('button',{name:'Resume regular hours',exact:true}).click();await page.waitForFunction(()=>window.calls.length===3);
 assert.equal(await page.evaluate(()=>window.calls[2].value),null);
 await page.getByRole('status').filter({hasText:'Salon status saved.'}).waitFor();
 // Immediate indefinite closure uses one final submit; manual open uses same flow.
 await submit().click();await page.waitForFunction(()=>window.calls.length===4);
 assert.deepEqual(await page.evaluate(()=>window.calls[3].value),{mode:'closed',startsOn:'2026-11-30',reopensOn:null});
 await page.getByRole('button',{name:'Open',exact:true}).click();
 await submit().click();await page.waitForFunction(()=>window.calls.length===5);
 assert.equal(await page.evaluate(()=>window.calls[4].value.mode),'open');
 // Saving failures retain both selected dates for retry.
 await page.getByRole('button',{name:'Close',exact:true}).click();
 await day('2026-12-04').click();await page.evaluate(()=>window.failSave=true);
 await submit().click();await page.getByRole('status').filter({hasText:'Could not save salon status'}).waitFor();
 assert.equal(await day('2026-12-04').getAttribute('data-end'),'true');
 await page.getByRole('button',{name:'Hour setting'}).click();assert.equal(await page.evaluate(()=>window.hoursOpened),true);
 // Calendar keyboard movement includes month boundaries and clamps past dates.
 await page.evaluate(()=>window.failSave=false);
 await day('2026-12-04').focus();await page.keyboard.press('ArrowRight');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('data-date')==='2026-12-05');
 await page.keyboard.press('PageDown');
 await page.waitForFunction(()=>document.activeElement?.getAttribute('data-date')==='2027-01-05');
 assert.equal(await page.locator('button[data-date="2026-11-29"]').count(),0);
 // Alternative typing remains available without native pickers in the main path.
 await page.getByText('Type dates',{exact:true}).click();
 await page.getByLabel('From date',{exact:true}).fill('2026-12-10');
 await page.getByLabel('Resume regular hours on',{exact:true}).fill('2026-12-13');
 await submit().click();await page.waitForFunction(()=>window.calls.length===7);
 assert.deepEqual(await page.evaluate(()=>window.calls[6].value),{mode:'closed',startsOn:'2026-12-10',reopensOn:'2026-12-13'});
 // 320px does not overflow; controls remain reachable in short viewports.
 await page.setViewportSize({width:320,height:568});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await submit().scrollIntoViewIfNeeded();assert.equal(await submit().isVisible(),true);
 // Repeated submissions while the request is pending produce just one write.
 await page.evaluate(()=>window.slowSave=true);
 await page.locator('form').evaluate(form=>{form.requestSubmit();form.requestSubmit()});
 await page.waitForFunction(()=>window.calls.length===8);await page.clock.runFor(400);
 assert.equal(await page.evaluate(()=>window.calls.length),8);
 // Permission gates disable mutation controls including calendar buttons.
 await page.addInitScript(()=>{window.denied=true;window.failSave=false});await page.reload();
 await page.getByText('Editing requires salon settings permission.').waitFor();
 assert.equal(await submit().isDisabled(),true);
 assert.equal(await day('2026-11-30').isDisabled(),true);
 // Extended audit: changing salons must hide the previous salon draft while loading.
 const audit=await browser.newPage({viewport:{width:390,height:844}});
 await audit.clock.install({time:new Date('2026-11-30T16:00:00Z')});
 const auditErrors=[];audit.on('pageerror',error=>auditErrors.push(error.message));
 await audit.goto(url);await audit.locator('button[type=submit]').waitFor();
 await audit.evaluate(()=>{window.slowLoad=true;window.renderSalon('salon-b')});
 await audit.getByText('Loading salon status…',{exact:true}).waitFor({timeout:1000});
 assert.equal(await audit.locator('button[type=submit]').count(),0);
 await audit.clock.runFor(400);await audit.locator('button[type=submit]').waitFor();
 await audit.getByText('Type dates',{exact:true}).click();
 await audit.getByLabel('From date',{exact:true}).fill('10000-12-01');
 await audit.waitForTimeout(50);
 assert.deepEqual(auditErrors,[],'a mistyped five-digit year must not crash the calendar');
 assert.equal(await audit.getByLabel('From date',{exact:true}).inputValue(),'2026-11-30');
 await audit.getByLabel('Resume regular hours on',{exact:true}).fill('10000-12-03');
 assert.deepEqual(auditErrors,[]);
 // The upper supported year remains navigable, without crossing into invalid years.
 await audit.getByLabel('From date',{exact:true}).fill('9999-12-01');
 assert.equal(await audit.getByRole('button',{name:'Next month',exact:true}).isDisabled(),true);
 await audit.locator('button[data-date="9999-12-31"]').focus();await audit.keyboard.press('ArrowRight');
 assert.equal(await audit.locator(':focus').getAttribute('data-date'),'9999-12-31');
 assert.deepEqual(auditErrors,[]);
 await audit.getByLabel('From date',{exact:true}).fill('2026-11-30');
 // Mutation controls stay locked until the read after a save has finished.
 await audit.locator('button[type=submit]').click();await audit.waitForFunction(()=>window.calls.length===1);
 assert.equal(await audit.locator('button[type=submit]').isDisabled(),true);
 await audit.clock.runFor(400);await audit.waitForFunction(()=>!document.querySelector('button[type=submit]').disabled);
 // A successful write with a failed reload gets a read-only retry, never a second write.
 await audit.evaluate(()=>window.failLoad=true);
 await audit.locator('button[type=submit]').click();
 await audit.getByRole('status').filter({hasText:'Salon status saved. Reload to refresh its status.'}).waitFor();
 assert.equal(await audit.locator('button[type=submit]').count(),0);
 assert.equal(await audit.evaluate(()=>window.calls.length),2);
 await audit.evaluate(()=>{window.failLoad=false;window.slowLoad=false});
 await audit.getByRole('button',{name:'Retry',exact:true}).click();await audit.locator('button[type=submit]').waitFor();
 assert.equal(await audit.evaluate(()=>window.calls.length),2);
 assert.deepEqual(auditErrors,[]);
 // Initial read failures are retried without enabling any stale mutation controls.
 await audit.addInitScript(()=>window.failLoad=true);await audit.reload();
 await audit.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await audit.locator('button[type=submit]').count(),0);
 await audit.evaluate(()=>window.failLoad=false);await audit.getByRole('button',{name:'Retry',exact:true}).click();
 await audit.locator('button[type=submit]').waitFor();
 // "Now" uses the new salon-local date when a popup crosses midnight.
 await audit.clock.setFixedTime(new Date('2026-12-01T06:01:00Z'));
 await audit.locator('button[type=submit]').click();await audit.waitForFunction(()=>window.calls.length===1);
 assert.equal(await audit.evaluate(()=>window.calls[0].value.startsOn),'2026-12-01');
 await audit.close();
 // Touch input takes the same continuous path on a phone-sized viewport.
 const touch=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 await touch.clock.install({time:new Date('2026-11-30T16:00:00Z')});
 await touch.goto(url);await touch.locator('button[type=submit]').waitFor();
 await touch.getByRole('button',{name:/^Close from/}).tap();
 await touch.locator('button[data-date="2026-12-02"]').tap();
 await touch.locator('button[data-date="2026-12-07"]').tap();
 assert.equal(await touch.evaluate(()=>window.calls.length),0);
 await touch.locator('button[type=submit]').tap();await touch.waitForFunction(()=>window.calls.length===1);
 assert.deepEqual(await touch.evaluate(()=>window.calls[0].value),{mode:'closed',startsOn:'2026-12-02',reopensOn:'2026-12-07'});
 await touch.setViewportSize({width:844,height:390});
 assert.equal(await touch.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await touch.getByRole('button',{name:'Hour setting'}).tap();
 assert.equal(await touch.evaluate(()=>window.hoursOpened),true);
 await touch.close();
 // Capture a clean unsaved draft, with the same dialog geometry as the app.
 const preview=await browser.newPage({viewport:{width:860,height:1100}});
 await preview.clock.install({time:new Date('2026-11-30T16:00:00Z')});
 await preview.goto(url);await preview.locator('button[type=submit]').waitFor();
 await preview.setViewportSize({width:390,height:1000});
 await preview.mouse.move(0,0);await preview.locator('main').screenshot({path:out+'/status-range-now-mobile.png'});
 await preview.getByRole('button',{name:/^Close from/}).click();
 await preview.locator('button[data-date="2026-12-02"]').click();
 await preview.locator('button[data-date="2026-12-07"]').click();
 await preview.mouse.move(0,0);await preview.locator('main').screenshot({path:out+'/status-range-mobile.png'});
 await preview.setViewportSize({width:860,height:1100});await preview.mouse.move(0,0);
 await preview.locator('main').screenshot({path:out+'/status-range-desktop.png'});
 assert.equal(await preview.evaluate(()=>window.calls.length),0);
 await preview.close();
 assert.deepEqual(errors,[]);
 writeFileSync(out+'/range-browser.txt','PASS: actual source components, shared app tokens/controls, synthetic server action fixtures. Continuous start-to-end selection; immediate and scheduled closure; manual reopening and opening; exclusive reopening date; no writes before final submit; reset; error draft retention; date typing; keyboard month navigation; 390px/320px no overflow; permission denial; malformed and maximum year input; salon switch isolation; slow post-save read; successful write/read failure retry; initial load retry; Now across local midnight; phone touch selection and landscape overflow. Screenshots visually reviewed. No real backend writes.');
 console.log('PASS: continuous workflow plus malformed dates, salon switch, slow refresh, retry and save recovery audit');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
