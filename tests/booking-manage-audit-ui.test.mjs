import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium,webkit} from 'playwright-core';
import {readFileSync,mkdirSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {releaseIsolatedActions} from './helpers/release-isolated-actions.mjs';

async function bundle(){
 const contents=`import React,{useEffect,useRef}from'react';import{createRoot}from'react-dom/client';import{GuestManageClient}from'./app/booking/manage/[token]/guest-manage-client';import{BookingDetailActions}from'./app/my-bookings/[bookingId]/booking-detail-actions';import{HistoryDetailsDrawer}from'./app/activity/history-details-drawer';
 window.calls=[];window.nav=[];window.fail=false;
 const startAt='2099-10-02T15:00:00Z',endAt='2099-10-02T15:45:00Z';
 const line={serviceId:'full',serviceName:'Full Set',staffId:'anna',staffName:'Anna',durationMinutes:45,unitPrice:40,startAt,endAt};
 window.slot={startAt,endAt,label:'10:00 AM',lines:[line]};
 const booking={id:'booking',salon_id:'salon',status:'confirmed',start_at:startAt,end_at:endAt,salon_timezone_snapshot:'America/Chicago',salon:{displayName:'King Nails Spa LLC',phone:'4145550100',email:'salon@example.test',addressLine1:'8333 W Appleton Ave, Suite 10',city:'Milwaukee',state:'WI'},lines:[],payment_status:null};
 const data={ok:true,slots:[],booking:{booking:{salonId:'salon',status:'confirmed',canChange:true,startAt,endAt,timezone:'America/Chicago',publicNotes:'Sample booking note'},lines:[line],salon:{name:'King Nails Spa LLC',addressLine1:'8333 W Appleton Ave, Suite 10',city:'Milwaukee',state:'WI',phone:'4145550100'},customer:{name:'Jamie Sample',phone:'4145550100',email:'jamie@example.test'}}};
 function App(){const dialog=useRef(null);useEffect(()=>{if(window.scenario==='nested')dialog.current.showModal()},[]);
 const actions=<BookingDetailActions embedded={window.scenario==='nested'} booking={booking} canChange canBookAgain={false} canViewSalon onChanged={()=>window.calls.push('changed')}/>;
 return window.scenario==='history'?<HistoryDetailsDrawer activity={{type:'booking',id:'activity',bookingId:'booking',occurredAt:startAt,currency:'USD',status:'confirmed',salon:{id:'salon',name:'King Nails Spa LLC',location:'Milwaukee, WI'},services:[]}} initialDetails={{booking,receipt:null}} onClose={()=>{}}/>:window.scenario==='guest'?<GuestManageClient data={data} token='fixture-token' currentUser={null} claimIntent={false}/>:window.scenario==='nested'?<dialog ref={dialog} style={{width:'min(640px,95vw)',maxHeight:'90dvh',padding:16,overflow:'auto'}}><h1>Booking details</h1>{actions}</dialog>:<main style={{padding:16,maxWidth:720,margin:'auto'}}><h1>Booking details</h1>{actions}</main>;
 }createRoot(document.getElementById('root')).render(<App/>);`;
 const built=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[releaseIsolatedActions,{name:'offline',setup(b){
 b.onResolve({filter:/^next\/navigation$|^next\/link$|history-link-control$|booking-reward-pending$|^@\/app\/(book\/actions|my-bookings\/actions)$/},a=>({path:a.path,namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({resolveDir:process.cwd(),loader:'tsx',contents:a.path.endsWith('history-link-control')?'export const HistoryLinkControl=()=>null;':a.path.endsWith('booking-reward-pending')?'export const BookingRewardPending=()=>null;':a.path==='next/navigation'?`export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>'/my-bookings';export const useRouter=()=>({replace:p=>window.nav.push(p),refresh(){}});`:a.path==='next/link'?`import React from'react';export default function Link({prefetch,...p}){return <a {...p}/>}`:`
 const pause=()=>new Promise(r=>setTimeout(r,80));
 export async function loadGuestManageSlotsAction(){await pause();return [window.slot]}
 export async function loadCustomerRescheduleSlotsAction(){await pause();return {ok:true,data:{date:'2099-10-02',slots:[window.slot]}}}
 export async function rescheduleGuestBookingAction(p){window.calls.push(p);return {ok:!window.fail,message:window.fail?'Time unavailable':'Appointment updated',status:'confirmed'}}
 export const rescheduleCustomerBookingAction=rescheduleGuestBookingAction;
 export async function cancelGuestBookingAction(p){window.calls.push(p);return {ok:!window.fail,message:window.fail?'Please retry':'Appointment cancelled'}}
 export const cancelCustomerBookingAction=cancelGuestBookingAction;
 export async function claimGuestBookingAction(){throw Error('Not part of UI audit')}
 `}));
 }}]});
 const globals=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 return {js:built.outputFiles.find(f=>f.path.endsWith('.js')).text,css:globals+built.outputFiles.find(f=>f.path.endsWith('.css')).text};
}

test('customer manage, reschedule and cancel remain usable in standalone and nested dialogs on Chromium/WebKit',{timeout:120000},async()=>{
 const built=await bundle();mkdirSync('artifacts/booking-audit-20261130/manage',{recursive:true});
 for(const engine of ['chromium','webkit']){
 const browser=await(engine==='chromium'?chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH}):webkit.launch({headless:true}));
 try{for(const [width,height]of [[320,568],[390,844],[844,390],[1440,1000]])for(const scenario of ['guest','customer','nested','history']){
 const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(5000);
 await page.route('**/*',r=>r.abort());
 await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${built.css}</style></head><body><div id="root"></div></body></html>`);
 await page.addScriptTag({content:`window.scenario=${JSON.stringify(scenario)};const v=new EventTarget();Object.assign(v,{height:innerHeight,width:innerWidth,offsetTop:0,offsetLeft:0,scale:1});Object.defineProperty(window,"visualViewport",{configurable:true,value:v});`});await page.addScriptTag({content:built.js});
 if(scenario==='guest'){const address=page.getByRole('link',{name:/8333 W Appleton/});const box=await address.boundingBox();assert.ok(box.height<=22,'manage address uses one line');assert.ok(Math.abs(box.x+box.width/2-width/2)<2,'manage address centered');}
 const reschedule=page.getByRole('button',{name:'Reschedule',exact:true});await reschedule.click();
 const editor=scenario==='guest'?page.getByRole('region',{name:'Reschedule appointment'}):page.getByRole('dialog',{name:'Reschedule appointment',exact:true});
 const slot=editor.getByRole('button',{name:'10:00 AM',exact:true});await slot.waitFor();await slot.click();
 const confirm=editor.getByRole('button',{name:scenario==='guest'?'Save new time':'Confirm reschedule',exact:true});
 if(scenario!=='guest'){
  await editor.getByRole('button',{name:'Keep current time',exact:true}).focus();await page.keyboard.press('Tab');
  assert.equal(await confirm.evaluate(e=>e===document.activeElement),true,'newly enabled confirm remains in the keyboard tab order');
 }
 const input=editor.locator('input[type=date]');assert.equal(await input.evaluate(e=>getComputedStyle(e).fontSize),'16px','no iOS input zoom');
 assert.ok((await confirm.boundingBox()).height>=44);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.screenshot({path:`artifacts/booking-audit-20261130/manage/${engine}-${width}-${scenario}-reschedule.png`,fullPage:true});
 await page.evaluate(()=>window.fail=true);await confirm.click();await page.getByText(scenario==='guest'?'Time unavailable':'Time unavailable',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.length),1);
 if(scenario==='guest'){await slot.click();await page.evaluate(()=>window.fail=false);await confirm.click();await page.getByText('Appointment updated',{exact:true}).waitFor();await page.getByRole('button',{name:'Cancel',exact:true}).click();}
 else {await editor.getByRole('button',{name:'Close reschedule',exact:true}).click();await page.getByRole('button',{name:'Cancel appointment',exact:true}).click();}
 const cancel=scenario==='guest'?page.getByRole('region',{name:'Cancel appointment',exact:true}):page.getByRole('dialog',{name:'Cancel this appointment?',exact:true});
 const reason=cancel.locator('textarea');await reason.fill('Synthetic cancellation reason');assert.equal(await reason.evaluate(e=>getComputedStyle(e).fontSize),'16px');
 if(scenario!=='guest'&&height>500){
  await page.evaluate(()=>{const v=window.visualViewport;Object.assign(v,{height:360,offsetTop:60});v.dispatchEvent(new Event('resize'));window.dispatchEvent(new Event('resize'));});
  await reason.focus();await page.waitForTimeout(80);
  const box=await reason.boundingBox();assert.ok(box.y>=60&&box.y+box.height<=420,JSON.stringify({scenario,engine,width,box}));
 }
 await page.screenshot({path:`artifacts/booking-audit-20261130/manage/${engine}-${width}-${scenario}-cancel.png`,fullPage:true});
 const keep=cancel.getByRole('button',{name:scenario==='guest'?'Keep booking':'Keep appointment',exact:true});await keep.scrollIntoViewIfNeeded();await keep.click();assert.equal(await page.evaluate(()=>window.calls.length),scenario==='guest'?2:1,'dismissal sends no cancellation');
 assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close()}
 }
});
