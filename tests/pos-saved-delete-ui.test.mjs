import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

test('Saved tickets confirms cancellation, preserves failed tickets, and removes only acknowledged tickets',async()=>{
 const stubs={
  '@/components/workspace-language':'export function WorkspaceText({text}) {return text};export function useWorkspaceTranslation(){return text=>text}',
  '@/components/overlay-dismissal':'export function useNativeDialogNavigation(){};export function useTransientOverlay(){}',
  '@/components/use-overlay-viewport':'export function useOverlayViewport(){}',
  '@/components/rewardlumi/visit-rewards':'export function VisitRewards(){return null}',
  '@/lib/rewardlumi-client':'export function rewardTransport(){return {}}',
  '@/components/gift-card/pos-gift-card':'export function GiftPosControl(){return null}',
  '@/lib/pos-workspace-sync':'export function subscribePosChanges(){return ()=>{}}',
  '@/lib/staff-scan':'export function validScanLines(){return true}',
  './service-relay.module.css':'export default {}',
  './actions':'export async function loadServiceRelay(){};export async function submitServiceRelay(){};export async function saveServiceRelayAtDesk(){};export async function notifyPersonalReady(){};export async function cancelPosHeldTicket(){}',
 };
 const built=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {DeskRelay} from './app/service-relay/desk-relay';
 window.calls=[];window.succeed=false;let visible=true;
 const ticket={visitId:'visit',customerName:'Test Customer',queueNumber:1,revision:3,status:'checkout',lines:[{id:'line',serviceName:'Full Set',staffName:'Test Staff',amount:40}],requestedServices:[],offers:[]};
 const load=async()=>({data:{installed:true,tickets:visible?[ticket]:[]}});
 const cancel=async input=>{window.calls.push(input);await new Promise(r=>setTimeout(r,50));if(!window.succeed)return {error:'Ticket changed. Refresh Saved tickets before deleting.'};visible=false;return {ok:true}};
 createRoot(document.getElementById('root')).render(<DeskRelay embedded salonId="salon" load={load} cancel={cancel} onOpen={async()=>{}}/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'isolated-transport',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'jsx'}));}}],loader:{'.css':'empty'}});
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try {
 const page=await browser.newPage({viewport:{width:900,height:700}});
 await page.setContent('<div id="root"></div>');await page.addScriptTag({content:built.outputFiles[0].text});
 await page.getByRole('button',{name:'Delete saved ticket Test Customer',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.calls.length),0);
 await page.getByRole('button',{name:'Keep ticket',exact:true}).click();
 assert.equal(await page.getByRole('alertdialog').count(),0);
 await page.getByRole('button',{name:'Delete saved ticket Test Customer',exact:true}).click();
 await page.getByRole('button',{name:'Delete ticket',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Ticket changed'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Delete saved ticket Test Customer',exact:true}).count(),1);
 await page.evaluate(()=>{window.succeed=true});
 await page.getByRole('button',{name:'Delete ticket',exact:true}).click();
 await page.getByText('No held tickets',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[{visitId:'visit',revision:3},{visitId:'visit',revision:3}]);
 }finally{await browser.close();}
});

test('shared draft picker preserves failed deletion, uses revision and refreshes after an overlapping old read',{timeout:30000},async()=>{
 const stubs={
  '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
  '@/components/overlay-dismissal':'export function useTransientOverlay(){}',
 };
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {SharedDraftPicker} from './app/pos/portable/shared-draft-picker';
 window.calls=[];window.changes=[];window.ok=false;window.delay=false;window.holdCancel=false;window.escapeBubbled=0;document.addEventListener('keydown',event=>{if(event.key==='Escape')window.escapeBubbled++});let visible=true;
 const row={id:'shared',revision:5,number:12,customerName:'Jamie',label:'Manicure · Staff not selected',updatedAt:'2026-12-10T20:12:00Z'};
 const load=async()=>{const rows=visible?[row]:[];if(window.delay){window.delay=false;await new Promise(resolve=>window.releaseRead=resolve)}return rows};
 const remove=async row=>{window.calls.push({id:row.id,revision:row.revision});if(!window.ok)throw Error('Draft changed');if(window.holdCancel)await new Promise(resolve=>window.releaseCancel=resolve);visible=false;return true};
 createRoot(document.getElementById('root')).render(<SharedDraftPicker timezone='America/Chicago' load={load} open={async()=>false} remove={remove} onChange={rows=>window.changes.push(rows.length)}/>);`},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'isolated-picker',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'jsx'}));}}]});
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage();await page.setContent('<div id="root"></div>');await page.addScriptTag({content:built.outputFiles[0].text});
  await page.getByRole('button',{name:'Open ticket',exact:true}).waitFor();assert.equal(await page.locator('time').innerText(),'2:12 PM');assert.match(await page.locator('[data-pos-shared-draft]').innerText(),/#12\s*Jamie/);
  await page.getByLabel('More actions for Jamie').click();await page.getByRole('button',{name:'Remove saved ticket',exact:true}).click();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.getByRole('button',{name:'Remove ticket',exact:true}).click();await page.getByRole('alert').filter({hasText:'Draft changed'}).waitFor();assert.equal(await page.locator('[data-pos-shared-draft]').count(),1);
  await page.getByRole('button',{name:'Keep ticket',exact:true}).click();await page.evaluate(()=>{window.delay=true;window.ok=true;window.holdCancel=true});await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseRead==='function');
  await page.getByLabel('More actions for Jamie').click();await page.getByRole('button',{name:'Remove saved ticket',exact:true}).click();await page.getByRole('button',{name:'Remove ticket',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseCancel==='function');await page.keyboard.press('Escape');assert.equal(await page.getByRole('alertdialog').count(),1);assert.equal(await page.evaluate(()=>window.escapeBubbled),0,'pending confirmation must not close its outer drawer');await page.evaluate(()=>window.releaseCancel());await page.waitForFunction(()=>window.calls.length===2);await page.evaluate(()=>window.releaseRead());
  await page.getByText('No saved tickets',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.calls),[{id:'shared',revision:5},{id:'shared',revision:5}]);assert.deepEqual(await page.evaluate(()=>window.changes),[1,0],'stale pre-cancel result must not be published again');
 }finally{await browser.close()}
});
