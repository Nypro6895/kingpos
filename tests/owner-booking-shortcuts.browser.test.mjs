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
 const old={id:'past-booking',salon_id:ids.salon,customer_id:ids.mai,staff_id:ids.linh,customer:fixture.options.customers[0],normalizedStatus:'completed',status:'completed',confirmation_status:'confirmed',payment_status:'not_required',updated_at:'2099-12-11T14:00:00Z',durationMinutes:60,subtotal:40,assignedStaffNames:['Linh'],events:[],deposit_paid_cents:0,start_at:'2099-12-11T15:00:00Z',end_at:'2099-12-11T16:00:00Z',serviceNames:['Gel manicure'],lines:[{id:'line',service_id:ids.gel,service_name_snapshot:'Gel manicure',assignedStaffName:'Linh',line_total:40,assigned_staff_id:ids.linh,line_status:'completed',quantity:1,display_order:0,line_type:'service',parent_booking_line_id:null}]};
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{OwnerDayCalendar}from'./app/bookings/owner-day-calendar';import{OwnerBookAgain,OwnerCalendarViewChoice}from'./app/bookings/owner-book-again';import{OwnerBookingPaymentLink}from'./app/bookings/owner-booking-payment-link';
 const fixture=${JSON.stringify(fixture)},old=${JSON.stringify(old)};window.qa={readCalls:0,payment:'error'};
 const read=async()=>{window.qa.readCalls++;if(window.qa.payment==='delay')await new Promise(resolve=>window.qa.resolvePayment=resolve);if(window.qa.payment==='error')return{ok:false,message:'This appointment has no active payment link.'};return{ok:true,checkoutUrl:'https://checkout.example.test/a-very-long-safe-payment-link?session=synthetic',message:'Ready'};};
 function ViewChoice(){const[staffView,setStaffView]=React.useState(true);return <OwnerCalendarViewChoice staffView={staffView} onChange={value=>{window.qa.view=value;setStaffView(value);}}/>;}
 createRoot(document.getElementById('root')).render(<><ViewChoice/><OwnerDayCalendar bookings={[old]} options={fixture.options} date='2099-12-11' timezone='America/Chicago' intervalMinutes={15} canCreate={true} onCreate={prefill=>window.qa.prefill=prefill}/><OwnerBookAgain booking={old} options={fixture.options} date='2099-12-11' onRepeat={prefill=>window.qa.repeat=prefill}/><OwnerBookingPaymentLink bookingId='past-booking' read={read}/></>);
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'qa-boundaries',setup(b){
  b.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;'}));
  b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'navigation'}));b.onLoad({filter:/.*/,namespace:'navigation'},()=>({contents:"export const usePathname=()=>'/bookings';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){window.qa.refreshes=(window.qa.refreshes||0)+1}});"}));
  b.onResolve({filter:/experience-scope$/},()=>({path:'scope',namespace:'scope'}));b.onLoad({filter:/.*/,namespace:'scope'},()=>({contents:"export const useExperienceScope=()=>({context:{scope:'owner:salon',viewerId:'owner'}});"}));
  b.onResolve({filter:/\/bookings\/actions$|^\.\/actions$/},()=>({path:'actions',namespace:'actions'}));b.onLoad({filter:/.*/,namespace:'actions'},()=>({contents:'export const readOwnerAppointmentPaymentLinkAction=async()=>({ok:false,message:"Unused boundary"});export const runBookingStatusAction=async()=>{throw Error("Unexpected mutation")};export const createBookingPosTicketAction=runBookingStatusAction;export const saveBookingEditAction=runBookingStatusAction;export const saveOwnerWorkspaceBookingAction=runBookingStatusAction;'}));
 }}]});
 const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?js:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial}*{box-sizing:border-box}</style><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.deepEqual(errors,[],'Fixture boots the actual calendar without browser errors');
  await page.getByRole('combobox',{name:'Calendar professional'}).selectOption(ids.linh);
  await page.getByRole('button',{name:'New appointment 2099-12-11 10:00 AM, Linh',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.qa.prefill),{startLocal:'2099-12-11T10:00',staffId:ids.linh});
  const originalUrl=page.url();await page.getByRole('button',{name:/Mai Nguyen.*9:00 AM/}).click();await page.locator('[data-calendar-inline-booking="past-booking"] [data-booking-inline-details]').waitFor();assert.equal(page.url(),originalUrl,'Booked slot opens locally without route navigation');assert.equal(await page.evaluate(()=>window.qa.refreshes||0),0,'Reading the loaded appointment does not refresh the workspace');await page.getByRole('button',{name:'Close appointment details',exact:true}).click();
  await page.getByRole('button',{name:'Book again',exact:true}).click();const repeat=await page.evaluate(()=>window.qa.repeat);assert.equal(repeat.customerId,ids.mai);assert.equal(repeat.lines.length,1);assert.equal('startLocal'in repeat,false);
  await page.getByRole('combobox',{name:'Calendar professional'}).selectOption('all');
  for(const[width,height]of[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]]){
   await page.setViewportSize({width,height});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`body fits ${width}`);
   const dimensions=await page.evaluate(()=>Array.from(document.querySelectorAll('button,select')).filter(element=>element.getClientRects().length).map(element=>element.getBoundingClientRect()).map(rect=>({width:rect.width,height:rect.height})));
   assert.ok(dimensions.every(rect=>rect.width>=44&&rect.height>=44),`all touch controls fit ${width}`);
   await page.getByRole('button',{name:'Schedule view',exact:true}).click();await page.getByRole('button',{name:'List',exact:true}).waitFor();
   const panel=await page.getByRole('group',{name:'Schedule view',exact:true}).evaluate(element=>{const rect=element.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,controls:[...element.querySelectorAll('button')].map(button=>{const box=button.getBoundingClientRect();return{width:box.width,height:box.height};})};});
   assert.ok(panel.left>=0&&panel.top>=0&&panel.right<=width&&panel.bottom<=height,`view menu fits ${width}x${height}`);
   assert.ok(panel.controls.every(rect=>rect.width>=44&&rect.height>=44),`view menu touch controls fit ${width}`);
   await page.keyboard.press('Escape');await page.getByRole('button',{name:'List',exact:true}).waitFor({state:'hidden'});
  }
  await exerciseViewMenu(page);
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Next professionals',exact:true}).click();assert.ok(await page.getByText('Tracy',{exact:true}).count()||await page.getByText('Professional 0',{exact:true}).count());
  await page.getByRole('button',{name:'Payment link',exact:true}).click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').textContent(),/no active payment link/);assert.equal(await page.getByRole('textbox',{name:'Secure payment link'}).count(),0);
  await page.evaluate(()=>window.qa.payment='delay');await page.getByRole('button',{name:'Retry payment link',exact:true}).click();await page.getByRole('button',{name:'Loading payment link…',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Loading payment link…',exact:true}).isDisabled(),true);
  await page.evaluate(()=>{window.qa.payment='ready';window.qa.resolvePayment();});await page.getByRole('textbox',{name:'Secure payment link'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Secure payment link'}).getAttribute('readonly'),'');assert.match(await page.getByRole('link',{name:'Open payment link'}).getAttribute('href'),/^https:/);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Not available');}},configurable:true}));await page.getByRole('button',{name:'Copy link',exact:true}).click();await page.getByText('Select and copy the payment link.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.qa.readCalls),2);assert.deepEqual(errors,[]);
  // Safari 16 has dialog support but no Popover API. Exercise the existing fallback.
  const fallback=await browser.newPage({viewport:{width:320,height:568},hasTouch:true});const fallbackErrors=[];fallback.on('pageerror',error=>fallbackErrors.push(error.message));
  await fallback.addInitScript(()=>{delete HTMLElement.prototype.popover;delete HTMLElement.prototype.showPopover;delete HTMLElement.prototype.hidePopover;});
  await fallback.goto('http://127.0.0.1:'+server.address().port);await exerciseViewMenu(fallback);
  assert.equal(await fallback.locator('[data-compact-dialog][aria-label="Schedule view"]').count(),1);assert.deepEqual(fallbackErrors,[]);await fallback.close();
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});

async function exerciseViewMenu(page){
 const trigger=page.getByRole('button',{name:'Schedule view',exact:true});const list=page.getByRole('button',{name:'List',exact:true});const professional=page.getByRole('button',{name:'Day by professional',exact:true});
 await trigger.click();await professional.waitFor();assert.equal(await professional.getAttribute('aria-pressed'),'true');assert.equal(await list.getAttribute('aria-pressed'),'false');
 await list.click();await list.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.view),false);
 await trigger.click();await list.waitFor();assert.equal(await list.getAttribute('aria-pressed'),'true');assert.equal(await professional.getAttribute('aria-pressed'),'false');
 await professional.click();await professional.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.view),true);
 await trigger.click();await list.waitFor();await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});assert.equal(await trigger.evaluate(element=>element===document.activeElement),true);
 await trigger.click();await list.waitFor();await page.mouse.click(page.viewportSize().width-2,2);await list.waitFor({state:'hidden'});
 await trigger.click();await list.waitFor();await page.getByRole('button',{name:'Close Schedule view',exact:true}).click();await list.waitFor({state:'hidden'});
}
