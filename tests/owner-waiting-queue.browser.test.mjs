import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import fs from 'node:fs';

const browserPath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('Owner Waiting actual component: states, duplicate selection and responsive dialog',{skip:!fs.existsSync(browserPath),timeout:90000},async()=>{
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{OwnerWaitingQueue}from'./app/pos/owner-waiting-queue';
 window.qa={mode:'loading',blocked:false,chooseCalls:0,rows:[{id:'visit-1',customerId:'customer-1',salonId:'salon',customerName:'Maya A very long customer name for a narrow phone screen',customerPhone:'3125550101',appointmentId:'booking-1',appointmentStartAt:'2026-12-10T16:00:00Z',assignedStaffId:'staff',assignedStaffName:'Alice',checkedInAt:'2026-12-10T16:00:00Z',serviceLabel:'Manicure and pedicure with a detailed service description',requestedServices:[],source:'appointment',status:'waiting',ticketId:null}]};
 const load=async()=>{const q=window.qa;q.loadCalls=(q.loadCalls||0)+1;if(q.mode==='loading')await new Promise(resolve=>q.resolveLoad=resolve);if(q.mode==='error')throw Error('Waiting could not be refreshed. Reconnect and try again.');return{ok:true,ownerScope:'owner:salon:user',timezone:'America/Chicago',data:q.mode==='empty'?[]:q.rows};};
 const choose=async()=>{const q=window.qa;if(q.blocked)throw Error('Save or reset the current ticket before opening a waiting customer. Your entries have been kept.');q.chooseCalls++;await new Promise(resolve=>q.resolveChoose=resolve);};
 createRoot(document.getElementById('root')).render(<OwnerWaitingQueue salonId='salon' ownerScope='owner:salon:user' load={load} onChoose={choose}/>);
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'qa-boundaries',setup(b){
  b.onResolve({filter:/pos-workspace-sync$/},()=>({path:'sync',namespace:'qa'}));
  b.onResolve({filter:/overlay-dismissal$/},()=>({path:'overlay',namespace:'qa'}));
  b.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'qa'}));
  b.onResolve({filter:/service-relay\/actions$/},()=>({path:'assignments',namespace:'qa'}));
  b.onLoad({filter:/.*/,namespace:'qa'},args=>({contents:args.path==='sync'?'export const subscribePosChanges=(_,fn)=>{window.qaWake=fn;return()=>{}};':args.path==='overlay'?'export const useNativeDialogNavigation=()=>{};export const useTransientOverlay=()=>{};':args.path==='assignments'?'export const loadAppointmentVisitStaff=async()=>({error:"Assignment fixture unavailable"});export const reassignAppointmentVisitStaff=async()=>({error:"Assignment fixture unavailable"});':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;'}));
 }}]});
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?js:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial}*{box-sizing:border-box}</style><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.clock.install();
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.getByRole('button',{name:'Open waiting list',exact:true}).click();
  await page.getByText('Loading waiting customers…',{exact:true}).waitFor();
  await page.evaluate(()=>{window.qa.mode='empty';window.qa.resolveLoad();});
  await page.getByText('No customers waiting',{exact:true}).waitFor();
  await page.evaluate(()=>window.qa.mode='ready');await page.clock.fastForward(15001);
  await page.getByRole('button',{name:/Maya.*Open/}).waitFor();
  await page.getByText('Customers appear after check-in. Appointments have priority over walk-ins.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qa.chooseCalls),0,'refresh never selects a customer or touches the current ticket');
  await page.getByRole('button',{name:'Close Waiting',exact:true}).click();
  await page.evaluate(()=>window.qa.rows.push({...window.qa.rows[0],id:'visit-2',customerName:'Ava',customerId:'customer-2'}));
  await page.clock.fastForward(15001);await page.getByRole('button',{name:'Open waiting list, 2 waiting',exact:true}).waitFor();
  await page.getByRole('button',{name:'Open waiting list, 2 waiting',exact:true}).click();await page.getByRole('button',{name:/Ava.*Open/}).waitFor();
  await page.evaluate(()=>window.qa.rows.pop());await page.clock.fastForward(15001);await page.getByRole('button',{name:/Ava.*Open/}).waitFor({state:'detached'});
  await page.evaluate(()=>window.qa.mode='error');await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/Reconnect/);
  await page.evaluate(()=>window.qa.mode='ready');await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByRole('button',{name:/Maya.*Open/}).waitFor();
  for(const [width,height]of [[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]]){
   await page.setViewportSize({width,height});const dialog=await page.getByRole('dialog').boundingBox();
   assert.ok(dialog.x>=-1&&dialog.y>=-1&&dialog.x+dialog.width<=width+1&&dialog.y+dialog.height<=height+1,`dialog fits ${width}x${height}`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`no page horizontal overflow ${width}`);
   assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,`no dialog horizontal overflow ${width}`);
   for(const button of await page.getByRole('dialog').getByRole('button').all()){const box=await button.boundingBox();assert.ok(box.height>=44&&box.width>=44,`touch button at ${width}`);}
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>window.qa.blocked=true);await page.getByRole('button',{name:/Maya.*Open/}).click();
  assert.match(await page.getByRole('alert').textContent(),/entries have been kept/);assert.equal(await page.evaluate(()=>window.qa.chooseCalls),0);
  await page.evaluate(()=>window.qa.blocked=false);await page.getByRole('button',{name:/Maya.*Open/}).click();
  await page.getByRole('button',{name:/Maya.*Opening/}).waitFor();assert.equal(await page.evaluate(()=>window.qa.chooseCalls),1);
  assert.equal(await page.getByRole('button',{name:/Maya.*Opening/}).isDisabled(),true);
  await page.evaluate(()=>window.qa.resolveChoose());await page.getByRole('dialog').waitFor({state:'detached'});
  await page.getByRole('button',{name:/Open waiting list/}).click();await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
