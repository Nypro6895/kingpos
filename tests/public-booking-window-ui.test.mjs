import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createServer} from 'node:http';
import {chromium,webkit} from 'playwright-core';
import {buildPublicBookingFixture,publicFixtureSlots} from './public-booking-flow-fixture.mjs';

const now='2026-12-16T05:30:00.000Z'; // Dec 15, 23:30 in the salon; the browser uses Tokyo.
const base={state:'ready',salon:{salonId:'00000000-0000-4000-8000-000000000001',name:'Window QA salon',city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{onlineBookingWindowEnabled:true,anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',minimumLeadTimeMinutes:120,maximumAdvanceWindowDays:2,slotIntervalMinutes:15,sameDayBookingEnabled:true},currentUser:null,services:[{id:'gel',name:'Gel manicure',basePrice:40,durationMinutes:45,isAddOnOnly:false,addOnIds:[],category:'Nails',description:null}],staff:[{id:'linh',displayName:'Linh',avatarUrl:null}],staffByService:{gel:['linh']},slots:[],initialSelection:{serviceId:'gel',serviceIds:['gel'],staffId:null,staffMode:'any',date:'2026-12-15',dateExplicit:true,startAt:null,addOnSelections:[],addOnServiceIds:[],initialStep:2,source:'public_profile',lookId:null,inspiration:null}};
const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,912],[1920,1080],[900,600]];

test('actual guest client bounds initial links, native dates, drafts and returned slots only for opted-in salons',{timeout:150000},async()=>{
 const bundle=await buildPublicBookingFixture(),records=[];
 fs.mkdirSync('work/salon-setup/booking-window',{recursive:true});
 for(const [engine,launcher] of [['chromium',chromium],['webkit',webkit]]){
  const executablePath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser=await launcher.launch({headless:true,...(engine==='chromium'&&fs.existsSync(executablePath)?{executablePath}: {})});
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Tokyo'});page.setDefaultTimeout(6000);
  const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));
  let currentData=structuredClone(base),submitMode=null,creates=0;
  await page.clock.install({time:new Date(now)});
  const server=createServer(async(req,res)=>{try{
   const url=new URL(req.url,'http://127.0.0.1');
   const reply=(value,type='application/json; charset=utf-8')=>{res.writeHead(200,{'content-type':type,'cache-control':'no-store'});res.end(type.startsWith('application/json')?JSON.stringify(value):value);};
   async function input(){let body='';for await(const chunk of req)body+=chunk;return JSON.parse(body);}
   if(url.pathname==='/__fixture/slots'){
    const payload=await input();requests.push(payload);
    const slots=publicFixtureSlots(payload.selection);
    // A stale/cache response must not surface a start before notice or after the window.
    slots.push({...slots[0],startAt:'2026-12-16T07:00:00.000Z',label:'Not enough notice'},{...slots[0],startAt:'2026-12-19T05:30:00.000Z',label:'Beyond booking window'});
    return reply(slots);
   }
   if(url.pathname==='/__fixture/hints')return reply((await input()).scopes.map(s=>({key:s.key,status:'available',startAt:'2026-12-16T16:00:00Z'})));
   if(url.pathname==='/__fixture/create'){
    assert.ok(submitMode,'Date-only scenarios must never create an appointment');creates++;
    return reply(submitMode==='payment'?{ok:false,message:'Complete payment',payment:{checkout:'embedded',token:'synthetic-window-payment',amountCents:2000,totalCents:4000,currency:'usd',testMode:true,expiresAt:'2026-12-16T16:00:00Z'}}:{ok:true,bookingId:'synthetic-window-booking',manageToken:'synthetic-window-manage',confirmationStatus:'confirmed',status:'confirmed',message:'Booking confirmed'});
   }
   if(url.pathname.startsWith('/api/booking-payment/'))return reply({ok:true,bookingId:'synthetic-window-booking',manageToken:'synthetic-window-manage',confirmationStatus:'confirmed',message:'Synthetic payment completed'});
   return reply(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${bundle.css}</style></head><body style="margin:0"><div id="root"></div><script>window.fixtureData=${JSON.stringify(currentData).replaceAll('<','\\u003c')};</script></body></html>`,'text/html; charset=utf-8');
  }catch(error){errors.push(error.message);res.writeHead(500);res.end('Synthetic fixture failed');}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin=`http://127.0.0.1:${server.address().port}`;
  async function mount(data=base,{clear=true}={}){
   currentData=structuredClone(data);
   await page.clock.setSystemTime(new Date(now));
   await page.goto(origin);
   if(clear)await page.evaluate(()=>sessionStorage.clear());
   await page.addScriptTag({content:bundle.js});
   await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();
   await page.getByTestId('public-booking-slot').first().waitFor();
  }
  const date=()=>page.getByLabel('Choose another date',{exact:true});
  const days=()=>page.locator('[aria-label="Choose a date"] button');
  const next=()=>page.getByTestId('public-booking-next');
  try{
   await mount();
   assert.equal(await date().inputValue(),'2026-12-16');
   assert.equal(await date().getAttribute('min'),'2026-12-16');
   assert.equal(await date().getAttribute('max'),'2026-12-17');
   assert.equal(await days().count(),2);
   assert.equal(await page.getByRole('button',{name:'Not enough notice',exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:'Beyond booking window',exact:true}).count(),0);
   assert.equal(await next().isDisabled(),true,'No implicit selected start');
   await date().fill('2026-12-15');assert.equal(await date().inputValue(),'2026-12-16');
   await date().fill('2026-12-20');assert.equal(await date().inputValue(),'2026-12-17');
   assert.equal(await days().count(),1);
   await date().fill('2026-12-16');await page.getByTestId('public-booking-slot').first().click();
   assert.equal(await next().isDisabled(),false);
   await days().last().click();assert.equal(await next().isDisabled(),true,'Changing date clears the chosen start');
   await page.getByTestId('public-booking-slot').first().waitFor();
   if(engine==='chromium'){
    for(const [width,height] of sizes){
     await page.setViewportSize({width,height});
     const layout=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,targets:[...document.querySelectorAll('[aria-label="Choose a date"] button')].map(e=>({height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width}))}));
     assert.ok(layout.scroll<=layout.width+1,`${width}x${height} has horizontal overflow`);
     assert.ok(layout.targets.every(t=>t.width>=44&&t.height>=44),`${width}x${height} date target is under 44px`);
     records.push({engine,width,height,passed:true});
     if([[390,844],[1440,912],[844,390]].some(s=>s[0]===width&&s[1]===height))await page.screenshot({path:`work/salon-setup/booking-window/window-${width}x${height}.png`,fullPage:true});
    }
   }
   const stale={...structuredClone(base),initialSelection:{...base.initialSelection,date:'2099-12-11',startAt:'2099-12-11T16:00:00.000Z',initialStep:3},availabilityResolved:true,slots:publicFixtureSlots({serviceIds:['gel'],date:'2099-12-11'})};
   requests.length=0;await mount(stale);
   assert.equal(await date().inputValue(),'2026-12-17');
   assert.equal(await next().isDisabled(),true);
   assert.ok(requests.length>0&&requests.every(r=>r.salonId===base.salon.salonId&&r.selection.date==='2026-12-17'),'Stale initial slots require a fresh read of the clamped salon date');
   const legacy={...structuredClone(base),settings:{...base.settings,onlineBookingWindowEnabled:false},initialSelection:{...base.initialSelection,date:'2099-12-11'}};
   await mount(legacy);
   assert.equal(await date().getAttribute('max'),null);assert.equal(await date().inputValue(),'2099-12-11');assert.equal(await days().count(),7);
   await date().fill('2026-12-20');await page.getByTestId('public-booking-slot').first().click();await next().click();
   await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();
   await page.waitForFunction(()=>Object.keys(sessionStorage).some(k=>{try{const d=JSON.parse(sessionStorage.getItem(k));return d.date==='2026-12-20'&&d.selectedSlotStart&&d.step===3;}catch{return false;}}));
   await mount({...legacy,settings:{...base.settings}},{clear:false});
   assert.equal(await date().inputValue(),'2026-12-17');assert.equal(await next().isDisabled(),true,'Previously saved time is revalidated after owner enables a window');
   // A focused tab rechecks the advancing notice period, including a changed minimum date.
   const refreshedSlots=page.waitForResponse(response=>
    new URL(response.url()).pathname==='/__fixture/slots' &&
    response.request().postDataJSON()?.selection?.date==='2026-12-18');
   await page.clock.setSystemTime(new Date('2026-12-18T05:30:00.000Z'));
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.waitForFunction(()=>document.querySelector('input[type=date]').value==='2026-12-18');
   // The date input updates before the async lookup. Do not unload the WebKit
   // document while its same-origin availability request is still in flight.
   const refreshed=await refreshedSlots;
   assert.equal(refreshed.status(),200);
   assert.equal(await refreshed.finished(),null);
   assert.equal(await date().getAttribute('min'),'2026-12-18');
   assert.equal(await date().getAttribute('max'),'2026-12-19');
   for(const mode of ['payment','confirmed']){
    submitMode=mode;creates=0;
    const data=structuredClone(base);
    if(mode==='payment')data.bookingDeposit={enabled:true,mode:'fixed',value:20,checkout:'embedded',testMode:true};
    await mount(data);await page.getByTestId('public-booking-slot').first().click();await next().click();
    await page.getByLabel('Full name').fill('Synthetic Guest');await page.getByLabel('Phone',{exact:false}).fill('4145550182');
    if(mode==='payment')await page.getByLabel('Email',{exact:false}).fill('window@example.test');
    await next().click();
    if(mode==='payment')await page.getByRole('button',{name:'Complete test checkout & book',exact:true}).waitFor();
    else await page.locator('#public-booking-confirmation-title').waitFor();
    await page.clock.setSystemTime(new Date('2026-12-16T15:00:00.000Z')); // Slot remains future; it has crossed the notice boundary.
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    if(mode==='payment'){
     await page.getByRole('heading',{name:'Appointment payment',exact:true}).waitFor();
     await page.getByRole('button',{name:'Complete test checkout & book',exact:true}).click();
     await page.getByRole('heading',{name:'Payment receipt',exact:true}).waitFor();
    }else await page.locator('#public-booking-confirmation-title').waitFor();
    assert.equal(await page.getByText('Choose a time',{exact:true}).count(),0,'Accepted payment/receipt keeps its selected appointment after notice crosses');
    if(mode==='confirmed')assert.match(await page.locator('body').innerText(),/Dec 16/);
    assert.equal(creates,1);
   }
   submitMode=null;
   assert.deepEqual(errors,[]);records.push({engine,scenarios:['salon-timezone-initial','native-bounds','date-change-clear','stale-link','disabled-legacy','restored-draft','return-to-tab','accepted-payment-and-receipt-preserved'],passed:true});
  }catch(error){throw new Error(`${engine}: ${error.message}\n${await page.locator('body').innerText()}`,{cause:error});}finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 }
 fs.writeFileSync('work/salon-setup/booking-window/browser-evidence.json',JSON.stringify({actualComponent:true,syntheticTransportOnly:true,physicalDevice:false,records},null,2)+'\n');
});
