import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';

test('Saved tickets confirms cancellation, preserves failed tickets, and removes only acknowledged tickets',async()=>{
 const stubs={
  '@/components/workspace-language':'export function WorkspaceText({text}) {return text}',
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
