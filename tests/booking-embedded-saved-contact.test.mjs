import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const token='b'.repeat(64),id='00000000-0000-4000-8000-000000000123',output='artifacts/booking-success-layout';
const matrix=[[390,844],[320,900],[360,900],[375,812],[414,896],[430,932],[900,320],[900,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,900],[1366,900],[1440,900],[1920,1080]];

test('real booking success preserves web and embedded viewport/state matrices',{timeout:300000},async()=>{
 const contents=`import React from'react';import{createRoot}from'react-dom/client';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
 const q=new URLSearchParams(location.search),scenario=q.get('scenario')??'confirmed',embedded=q.get('surface')==='embedded';window.calls={create:[],replace:[],bridge:[],rewards:0};window.addEventListener('reylumi:rewards-changed',()=>window.calls.rewards++);
 if(scenario==='native'){window.__reylumiAppLocalContext={version:1,nonce:'fixture-nonce',scopeEpoch:1,generation:'fixture-generation'};window.__reylumiAppLocalTransport={request:async request=>{window.calls.bridge.push(request);return null}};}
 const serviceName=scenario==='long-service'?'Advanced sculpted almond manicure with intricate hand-painted floral nail art and a detailed custom chrome finish':'Manicure';
 const line={serviceId:'mani',serviceName,staffId:'anna',staffName:'Anna',unitPrice:40,durationMinutes:30,cleanupBufferMinutes:0,displayOrder:0,lineType:'service',parentServiceId:null,startAt:'2099-10-03T14:00:00Z',endAt:'2099-10-03T14:30:00Z'};window.fixtureSlots=[{date:'2099-10-03',startAt:line.startAt,endAt:line.endAt,label:'9:00 AM',lines:[line]}];const signed=scenario==='linked'||scenario==='unlinked';
 const data={state:'ready',availabilityResolved:true,bookingPolicy:'Please arrive 10 minutes early. Contact the salon for appointment changes.',salon:{salonId:'00000000-0000-4000-8000-000000000200',name:'Fixture Salon',phone:'4145550100',addressLine1:'123 Fixture Street',city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:false,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:signed?{id:'00000000-0000-4000-8000-000000000300',displayName:'Account Customer',firstName:'Account',lastName:'Customer',email:'account@example.invalid',phone:'+14145550100'}:null,services:[{id:'mani',name:serviceName,basePrice:40,durationMinutes:30,addOnIds:[],isAddOnOnly:false,category:'Nails',description:null}],staff:[{id:'anna',displayName:'Anna',avatarUrl:null}],staffByService:{mani:['anna']},slots:window.fixtureSlots,initialSelection:{serviceId:'mani',serviceIds:['mani'],staffId:'anna',staffMode:'specific',date:'2099-10-03',dateExplicit:true,startAt:line.startAt,addOnSelections:[],addOnServiceIds:[],initialStep:3,source:'public_profile',lookId:null,inspiration:null}};
 window.fixtureResult={ok:true,bookingId:'${id}',manageToken:'${token}',accountLinked:scenario==='linked',confirmationStatus:scenario==='pending'?'pending':'confirmed',status:'confirmed',message:'Booking request submitted.',savedContact:{name:'Saved Canonical Customer',email:'saved.canonical@example.invalid',phone:'+14145550123'}};
 if(scenario==='legacy-confirmed')delete window.fixtureResult.confirmationStatus;if(scenario==='missing-contact')delete window.fixtureResult.savedContact;
 if(scenario==='test-receipt')window.fixtureResult.receipt={amountCents:2000,refundedCents:0,testMode:true};if(scenario==='refunded-receipt')window.fixtureResult.receipt={amountCents:2000,refundedCents:500,url:'https://pay.stripe.com/receipts/fixture'};
 if(scenario==='payment'){data.bookingDeposit={enabled:true,mode:'fixed',value:20,checkout:'embedded',testMode:true};window.fixtureResult={ok:false,code:'payment_required',message:'Test checkout — no money will be charged.',payment:{token:'00000000-0000-4000-8000-000000000400',checkout:'embedded',account:'test',amountCents:2000,testMode:true}};}
 createRoot(document.getElementById('root')).render(<PublicBookingClient embedded={embedded} data={data}/>);`;
 const stubs={
  'next/navigation':'export const usePathname=()=>"/book/fixture";export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({replace(path){window.calls.replace.push(path)},refresh(){}});',
  '@/lib/public-booking-availability-client':'export const loadPublicBookingSlotsAction=async()=>window.fixtureSlots;export const loadPublicBookingAvailabilityHintsAction=async input=>input.scopes.map(s=>({key:s.key,status:"available"}));',
  '@/lib/public-booking-submit-client':'export const createPublicBookingAction=async input=>{window.calls.create.push(input);return window.fixtureResult};',
  '@/components/security-challenge':'export const SecurityChallenge=()=>null;',
  '@/components/overlay-dismissal':'export const useNativeDialogNavigation=()=>{};export const useTransientOverlay=()=>{};',
  '@/components/rewardlumi/booking-reward-pending':'export const BookingRewardPending=()=>null;',
 };
 const built=await build({stdin:{contents,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[isolatedNextLink(),{name:'fixture',setup(b){b.onResolve({filter:/^@\/|^next\//},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],resolveDir:process.cwd()}));}}]});
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
 // Actual globals and CSS modules, without fixture typography/layout overrides.
 const css=(await postcss([tailwind({base:process.cwd()})]).process(await readFile('app/globals.css','utf8'),{from:process.cwd()+'/app/globals.css'})).css+'\n'+built.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js)}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css)}else if(req.url?.startsWith('/api/')){console.log('FIXTURE_API',req.url);res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"Unexpected fixture API request"}')}else res.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});await mkdir(output,{recursive:true});const records=[],failures=[];
 async function runCase(surface,scenario,width=390,height=844){
  const page=await browser.newPage({viewport:{width,height}}),errors=[],requests=[],record={surface,scenario,width,height};page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.pathname==='/api/membership/salon-badges')await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({badges:[]})});else if(url.origin!==origin){requests.push(url.href);await route.abort()}else await route.continue()});
  try{
   await page.goto(`${origin}/?surface=${surface}&scenario=${scenario}`);const signed=scenario==='linked'||scenario==='unlinked';
   if(surface==='embedded'&&signed){
    const edit=page.getByRole('button',{name:'Edit',exact:true}),editBox=await edit.boundingBox();assert.ok(editBox.width>=44&&editBox.height>=44,'account Edit has a complete touch target');
    await edit.click();const done=page.getByRole('button',{name:'Done',exact:true}),doneBox=await done.boundingBox();assert.ok(doneBox.width>=44&&doneBox.height>=44,'account Done has a complete touch target');
    assert.equal(await page.getByLabel('Full name',{exact:false}).inputValue(),'Account Customer');assert.equal(await page.getByLabel('Phone',{exact:false}).inputValue(),'+14145550100');await done.click();assert.equal(await page.getByRole('button',{name:'Edit',exact:true}).count(),1,'Done returns to the account summary');
   }
   if(!signed){await page.getByLabel('Full name',{exact:false}).fill('Typed Customer');await page.getByLabel('Phone',{exact:false}).fill('4145550999');await page.getByLabel('Email',{exact:false}).fill('typed@example.invalid')}
   assert.equal(await page.getByRole('link',{name:'Find my booking',exact:true}).getAttribute('href'),'/booking/recover');await page.getByTestId('public-booking-next').click();
   if(scenario==='payment'){
    await page.getByRole('heading',{name:'Appointment payment',exact:true}).waitFor();assert.equal(await page.getByTestId('booking-success').count(),0);assert.equal(await page.locator('[data-booking-complete=true]').count(),0);assert.equal(await page.getByRole('button',{name:'Complete test checkout & book',exact:true}).count(),1);assert.match(await page.locator('body').innerText(),/Test checkout — no money will be charged/);assert.equal(await page.getByTestId('post-booking-account').count(),0);
   }else{
    await page.getByTestId('booking-success').waitFor();assert.equal(await page.locator('h1').count(),1);assert.equal(await page.locator('h1').innerText(),scenario==='pending'?'Request received':'Booking confirmed');assert.equal(await page.locator('#public-booking-confirmation-title').evaluate(e=>document.activeElement===e),true);
    for(const text of ['No online payment required.','Your appointment is confirmed.','Awaiting salon confirmation.'])assert.equal(await page.getByText(text,{exact:true}).count(),0);
    assert.equal(await page.getByRole('heading',{name:'Review & confirm',exact:true}).count(),0);assert.equal(await page.locator('#public-booking-email,#public-booking-phone,#public-booking-firstName,#public-booking-lastName,textarea[aria-label="Appointment note"]').count(),0);assert.equal(await page.getByRole('button',{name:/Add more|Remove look|Confirm booking|Request appointment/}).count(),0);
    const success=page.getByTestId('booking-success'),manage=page.getByTestId('booking-success-manage'),details=success.locator('details');assert.match(await success.innerText(),/Estimated total\s+\$40(?:\.00)?/);assert.match(await success.innerText(),/Anna · 30 min/);assert.ok((await manage.boundingBox()).height>=44);assert.equal(await manage.getAttribute('href'),scenario==='linked'?`/my-bookings?details=${id}`:`${origin}/booking/manage/${token}`);
    const manageStyle=await manage.evaluate(e=>({color:getComputedStyle(e).color,background:getComputedStyle(e).backgroundColor,border:getComputedStyle(e).borderTopWidth}));
    assert.equal(manageStyle.color,scenario==='linked'?'rgb(255, 255, 255)':'rgb(0, 143, 138)');
    if(scenario!=='linked'){assert.equal(manageStyle.background,'rgba(0, 0, 0, 0)');assert.equal(manageStyle.border,'0px')}
    assert.equal(await details.getAttribute('open'),null);await details.locator('summary').click();const contact=page.getByLabel('Saved appointment contact',{exact:true});await contact.waitFor({state:'visible'});
    if(scenario==='missing-contact')assert.match(await contact.textContent(),/Your contact details are saved with this appointment/);else{assert.match(await contact.textContent(),/saved.canonical@example.invalid/);assert.doesNotMatch(await contact.textContent(),/typed@example.invalid|4145550999/)}
    assert.match(await details.innerText(),/123 Fixture Street, Milwaukee, WI/);assert.match(await details.innerText(),/Please arrive 10 minutes early/);assert.equal(await contact.getByRole('link',{name:'Contact salon to correct these details'}).getAttribute('href'),'tel:4145550100');await details.locator('summary').click();assert.equal(await details.getAttribute('open'),null);
    const account=page.getByTestId('post-booking-account');
    if(scenario==='linked'){
     assert.equal(await account.count(),0);assert.equal(await page.getByText('Saved to your account.',{exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.calls.replace.length),surface==='web'?1:0);if(surface==='web')assert.match(await page.evaluate(()=>window.calls.replace[0]),new RegExp('/my-bookings\\?created='+id));
    }else if(scenario==='unlinked'){
     assert.equal(await account.count(),0);assert.equal(await page.getByText('Saved to your account.',{exact:true}).count(),0);assert.equal(await page.getByRole('link',{name:'Retry saving to my account'}).getAttribute('href'),`/booking/manage/${token}?claim=1`);assert.equal(await page.evaluate(()=>window.calls.replace.length),0);
    }else{
     await account.waitFor();assert.equal(await page.getByRole('heading',{name:'Save to your account (optional)',exact:true}).count(),1);assert.ok(await manage.evaluate(e=>Boolean(e.compareDocumentPosition(document.querySelector('[data-testid="post-booking-account"]'))&Node.DOCUMENT_POSITION_FOLLOWING)));assert.ok((await manage.boundingBox()).y<(await account.boundingBox()).y);const create=page.getByRole('button',{name:'Create account',exact:true});assert.ok((await create.boundingBox()).height>=44);assert.equal(await create.evaluate(e=>getComputedStyle(e).color),'rgb(255, 255, 255)');assert.equal(await account.getByRole('button',{name:'Skip',exact:true}).evaluate(e=>getComputedStyle(e).color),'rgb(0, 143, 138)');
     if(scenario==='native'){
      assert.equal(await account.locator('input').count(),0);await create.click();await page.waitForFunction(()=>window.calls.bridge.some(r=>r.kind==='online'));const online=await page.evaluate(()=>window.calls.bridge.filter(r=>r.kind==='online'));assert.equal(online.length,1);assert.equal(online[0].name,'open');assert.deepEqual(online[0].args,{path:`/booking/manage/${token}?account=1`});await page.getByRole('button',{name:'Already have an account? Sign in',exact:true}).click();await page.waitForFunction(()=>window.calls.bridge.filter(r=>r.kind==='online').length===2);assert.equal(await page.evaluate(()=>window.calls.bridge.filter(r=>r.kind==='online')[1].args.path),`/login?next=${encodeURIComponent(`/booking/manage/${token}?claim=1`)}`);
     }else assert.equal(await account.locator('input').count(),1);
    }
    if(scenario==='pending')assert.match(await success.innerText(),/The salon will confirm your appointment/);
    if(scenario==='test-receipt'){const receipt=page.getByLabel('Test booking receipt');assert.match(await receipt.innerText(),/No money charged/);assert.match(await receipt.innerText(),/Test amount \$20\.00/)}
    if(scenario==='refunded-receipt'){const receipt=page.getByLabel('Booking payment receipt');assert.match(await receipt.innerText(),/Refunded \$5\.00 · Net paid \$15\.00/);assert.equal(await receipt.getByRole('link').getAttribute('href'),'https://pay.stripe.com/receipts/fixture')}
    assert.equal(await page.getByRole('link',{name:'Find my booking',exact:true}).count(),1);
   }
   assert.equal(await page.evaluate(()=>window.calls.create.length),1);if(!signed){const submitted=await page.evaluate(()=>window.calls.create[0]);assert.equal(submitted.customerEmail,'typed@example.invalid');assert.equal(submitted.customerPhone,'4145550999');assert.equal(submitted.customerFirstName,'Typed')}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);await page.evaluate(()=>window.scrollTo(0,0));const path=`${output}/${surface}-${scenario}-${width}x${height}.png`;await page.screenshot({path,fullPage:true});if(scenario==='confirmed'&&width===390)await page.screenshot({path:`${output}/${surface}-390.png`,fullPage:true});records.push({...record,passed:true,screenshot:path,consoleErrors:0,externalRequests:0});if(scenario==='confirmed'&&width===390)console.log(`FIRST_SCREENSHOT ${path}`);
  }catch(error){failures.push({...record,error:error.stack});await page.screenshot({path:`${output}/FAILED-${surface}-${scenario}-${width}x${height}.png`,fullPage:true}).catch(()=>{});throw error}finally{await page.close()}
 }
 try{
  for(const surface of ['web','embedded'])await runCase(surface,'confirmed');
  for(const[width,height]of matrix.slice(1))for(const surface of ['web','embedded'])await runCase(surface,'confirmed',width,height);
  for(const scenario of ['pending','legacy-confirmed','linked','unlinked','missing-contact','long-service','native','payment','test-receipt','refunded-receipt'])for(const surface of ['web','embedded'])await runCase(surface,scenario);
 }finally{
  await writeFile(`${output}/results.json`,JSON.stringify({passed:failures.length===0,realBookingClient:true,actualAppGlobals:true,matrixViews:records.filter(r=>r.scenario==='confirmed').length,stateViews:records.filter(r=>r.scenario!=='confirmed').length,records,failures,limits:['Booking writes and availability are deterministic local fixtures. No auth provider or backend calls.','Native checks exercise actual openOnline adapter with a captured fixture transport, not a physical device.','Chromium viewport coverage is not Safari or physical iOS acceptance.']},null,2));await browser.close();await new Promise(r=>server.close(r));
 }
});
