import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {ownerEditorFixtureData,fixtureIds as ids} from './owner-appointment-editor-fixture.mjs';
const browserPath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('actual Owner calendar, repeat and recovered payment link work across the full viewport matrix',{skip:!existsSync(browserPath),timeout:90000},async()=>{
 const fixture=ownerEditorFixtureData({date:'2099-12-11'});fixture.options.staff.push(...Array.from({length:10},(_,index)=>({...fixture.options.staff[0],id:'extra-'+index,display_name:'Professional '+index})));
 const old={id:'past-booking',salon_id:ids.salon,customer_id:ids.mai,staff_id:ids.linh,customer:fixture.options.customers[0],normalizedStatus:'completed',start_at:'2099-12-11T15:00:00Z',end_at:'2099-12-11T16:00:00Z',serviceNames:['Gel manicure'],lines:[{id:'line',service_id:ids.gel,service_name_snapshot:'Gel manicure',assigned_staff_id:ids.linh,line_status:'completed',quantity:1,display_order:0,line_type:'service',parent_booking_line_id:null}]};
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{OwnerDayCalendar}from'./app/bookings/owner-day-calendar';import{OwnerBookAgain,OwnerCalendarViewChoice}from'./app/bookings/owner-book-again';import{OwnerBookingPaymentLink}from'./app/bookings/owner-booking-payment-link';
 const fixture=${JSON.stringify(fixture)},old=${JSON.stringify(old)};window.qa={readCalls:0,payment:'error'};
 const read=async()=>{window.qa.readCalls++;if(window.qa.payment==='delay')await new Promise(resolve=>window.qa.resolvePayment=resolve);if(window.qa.payment==='error')return{ok:false,message:'This appointment has no active payment link.'};return{ok:true,checkoutUrl:'https://checkout.example.test/a-very-long-safe-payment-link?session=synthetic',message:'Ready'};};
 createRoot(document.getElementById('root')).render(<><OwnerCalendarViewChoice staffView={true} onChange={value=>window.qa.view=value}/><OwnerDayCalendar bookings={[old]} options={fixture.options} date='2099-12-11' timezone='America/Chicago' intervalMinutes={15} canCreate={true} onOpen={booking=>window.qa.opened=booking.id} onCreate={prefill=>window.qa.prefill=prefill}/><OwnerBookAgain booking={old} options={fixture.options} date='2099-12-11' onRepeat={prefill=>window.qa.repeat=prefill}/><OwnerBookingPaymentLink bookingId='past-booking' read={read}/></>);
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'qa-boundaries',setup(b){
  b.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;'}));
  b.onResolve({filter:/\/bookings\/actions$|^\.\/actions$/},()=>({path:'actions',namespace:'actions'}));b.onLoad({filter:/.*/,namespace:'actions'},()=>({contents:'export const readOwnerAppointmentPaymentLinkAction=async()=>({ok:false,message:"Unused boundary"});'}));
 }}]});
 const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?js:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial}*{box-sizing:border-box}</style><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);
  await page.getByRole('combobox',{name:'Calendar professional'}).selectOption(ids.linh);
  await page.getByRole('button',{name:'New appointment 2099-12-11 10:00 AM, Linh',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.qa.prefill),{startLocal:'2099-12-11T10:00',staffId:ids.linh});
  await page.getByRole('button',{name:/Mai Nguyen.*9:00 AM/}).click();assert.equal(await page.evaluate(()=>window.qa.opened),'past-booking');
  await page.getByRole('button',{name:'Book again',exact:true}).click();const repeat=await page.evaluate(()=>window.qa.repeat);assert.equal(repeat.customerId,ids.mai);assert.equal(repeat.lines.length,1);assert.equal('startLocal'in repeat,false);
  await page.getByRole('combobox',{name:'Calendar professional'}).selectOption('all');
  for(const[width,height]of[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]]){
   await page.setViewportSize({width,height});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`body fits ${width}`);
   const dimensions=await page.evaluate(()=>Array.from(document.querySelectorAll('button,select')).map(element=>element.getBoundingClientRect()).map(rect=>({width:rect.width,height:rect.height})));
   assert.ok(dimensions.every(rect=>rect.width>=44&&rect.height>=44),`all touch controls fit ${width}`);
  }
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Next professionals',exact:true}).click();assert.ok(await page.getByText('Tracy',{exact:true}).count()||await page.getByText('Professional 0',{exact:true}).count());
  await page.getByRole('button',{name:'Payment link',exact:true}).click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/no active payment link/);assert.equal(await page.getByRole('textbox',{name:'Secure payment link'}).count(),0);
  await page.evaluate(()=>window.qa.payment='delay');await page.getByRole('button',{name:'Retry payment link',exact:true}).click();await page.getByRole('button',{name:'Loading payment link…',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Loading payment link…',exact:true}).isDisabled(),true);
  await page.evaluate(()=>{window.qa.payment='ready';window.qa.resolvePayment();});await page.getByRole('textbox',{name:'Secure payment link'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Secure payment link'}).getAttribute('readonly'),'');assert.match(await page.getByRole('link',{name:'Open payment link'}).getAttribute('href'),/^https:/);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Not available');}},configurable:true}));await page.getByRole('button',{name:'Copy link',exact:true}).click();await page.getByText('Select and copy the payment link.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qa.readCalls),2);assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
