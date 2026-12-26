import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{chromium,webkit}from'playwright-core';import{mkdirSync,readFileSync}from'node:fs';import{resolve}from'node:path';import postcss from'postcss';import tailwind from'@tailwindcss/postcss';import sharp from'sharp';
test('polished booking progresses through services, time and staff, review and confirmation on Chromium/WebKit',{timeout:process.env.BOOKING_ALL_VIEWPORTS ? 480000 : 120000},async()=>{
  const sizes=process.env.BOOKING_ALL_VIEWPORTS ? [[320,568],[360,800],[375,812],[390,844],[414,896],[430,932],[768,1024],[820,1180],[1024,1366],[568,320],[800,360],[812,375],[844,390],[896,414],[932,430],[1024,768],[1180,820],[1366,1024],[900,650],[1280,800],[1366,768],[1440,960],[1920,1080]] : [[320,568],[390,844],[430,932],[844,390],[768,1024],[1440,1000]];
  const contents=`import React from 'react';import{createRoot}from'react-dom/client';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
    const service=(id,name,basePrice,durationMinutes,group)=>({id,name,basePrice,durationMinutes,addOnGroup:group,isAddOnOnly:!!group,addOnIds:group?[]:['gel','french','massage','paraffin'],category:'Pedicure',description:"Details for "+name,imageEnabled:id==="pedi",imagePath:"00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000081.webp",priceIsStarting:id==="pedi"});
    const data={state:'ready',bookingDeposit:window.paymentMode?{enabled:true,mode:'fixed',value:10,checkout:'embedded',testMode:true}:null,salon:{salonId:'salon',name:'Fixture salon',addressLine1:'8333 West Appleton Avenue, Suite 10',city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:null,
    services:[service('pedi','Spa pedi',40,45),service('wax','Eyebrow wax',10,15),service('gel','Gel polish',15,15,'one'),service('french','French polish',10,10,'one'),service('massage','Extra massage',10,10,'many'),service('paraffin','Paraffin',12,10,'many')],staff:[{id:'anna',displayName:'Anna',avatarUrl:null},{id:'lea',displayName:'Lea',avatarUrl:null}],staffByService:{pedi:['anna','lea'],gel:['anna'],french:['anna'],massage:['anna'],paraffin:['anna']},slots:[],initialSelection:{serviceId:'pedi',serviceIds:['pedi'],staffId:null,staffMode:'any',date:'2099-10-02',addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
    createRoot(document.getElementById('root')).render(<PublicBookingClient data={data}/>);`;
  const result=await build({stdin:{contents,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,define:{"process.env.NEXT_PUBLIC_SUPABASE_URL":JSON.stringify("https://fixture.supabase.test")},outdir:'fixture',jsx:'automatic',plugins:[isolatedNextLink(),{name:'fixture',setup(b){
    b.onResolve({filter:/explore-account-actions$/},()=>({path:'account',namespace:'stub'}));
    b.onResolve({filter:/app\/book\/actions$|public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/},args=>({path:args.path,namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='account'?'export const useExploreAuthenticated=()=>false;':args.path==='next/navigation'?'export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>"/book/salon";export const useRouter=()=>({replace(){}});':`export async function loadPublicBookingSlotsAction(input){return [15,16,17,18,19,20].map(hour=>{const date=input.selection.date,startAt=date+'T'+String(hour).padStart(2,'0')+':00:00.000Z',mid=date+'T'+String(hour).padStart(2,'0')+':45:00.000Z',hasGel=input.selection.addOnSelections?.some(a=>a.serviceId==='gel'),endAt=hasGel?new Date(Date.parse(mid)+900000).toISOString():mid;return{date,startAt,endAt,label:new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Chicago'}).format(new Date(startAt)),lines:[{serviceId:'pedi',serviceName:'Spa pedi',staffId:'anna',staffName:'Anna',unitPrice:40,durationMinutes:45,cleanupBufferMinutes:0,displayOrder:0,lineType:'service',parentServiceId:null,startAt,endAt:mid},...hasGel?[{serviceId:'gel',serviceName:'Gel polish',staffId:'anna',staffName:'Anna',unitPrice:15,durationMinutes:15,cleanupBufferMinutes:0,displayOrder:1,lineType:'add_on',parentServiceId:'pedi',startAt:mid,endAt}]:[]]}})}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,status:'available',startAt:'2099-10-02T15:00:00.000Z'}))}export async function createPublicBookingAction(input){window.bookingInput=input;if(window.policyChanged){window.policyChanged=false;return{ok:false,code:'review_changed',currentDeposit:{enabled:true,mode:'fixed',value:12,checkout:'embedded',testMode:true},message:'Please review the new deposit.'}}if(window.paymentMode)return{ok:true,payment:{testMode:true,amountCents:JSON.parse(JSON.parse(input.review)[4])[2],checkout:'embedded',token:'fixture-payment'}};return{ok:true,bookingId:'fixture-booking',status:'confirmed',confirmationStatus:'confirmed',message:'Your appointment is confirmed.',accountLinked:false,manageUrl:'/booking/manage/fixture'}}` }));
  }}]});
  const css=result.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
  const script=result.outputFiles.find(f=>f.path.endsWith('.js')).text;


 const globals=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:resolve('app/globals.css')})).css;
 const photo=await sharp({create:{width:480,height:480,channels:3,background:'#e5c5a5'}}).webp().toBuffer();mkdirSync('artifacts/booking-compact-all-20261130/screenshots',{recursive:true});
 for(const engine of ['chromium','webkit']){const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true}):webkit.launch({headless:true}));try{for(const paymentMode of [false,true])for(const [width,height] of sizes){
 const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error') errors.push(m.text())});await page.route('https://fixture.supabase.test/**',route=>route.fulfill({contentType:'image/webp',body:photo}));await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globals}${css}</style></head><body><div id="root"></div></body></html>`);await page.addScriptTag({content:'window.paymentMode='+JSON.stringify(paymentMode)});await page.addScriptTag({content:script});
 async function capture(stage){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,stage+' horizontal overflow');const button=page.getByTestId('public-booking-next');if(await button.count()){const box=await button.boundingBox();assert.ok(box.height>=44,stage+' primary touch target');assert.ok(box.y+box.height<=height+1,stage+' footer visible');}if(!process.env.BOOKING_ALL_VIEWPORTS||stage==='review')await page.screenshot({path:`artifacts/booking-compact-all-20261130/screenshots/${engine}-${width}x${height}-${paymentMode?"payment-":""}${stage}.png`,fullPage:true});}
 await page.getByRole('heading',{name:'Choose services',exact:true}).waitFor();await capture('services');
 const address=page.getByRole('link',{name:/8333 West/});
 const ab=await address.boundingBox(),sb=await page.getByTestId('public-booking-shell').boundingBox();
 assert.ok(Math.abs(ab.x+ab.width/2-(sb.x+sb.width/2))<2,'address centered');
 assert.ok(ab.height<=22,'single line address');
 assert.equal(await page.getByRole('group',{name:'Service categories',exact:true}).count(),0);
 await page.getByRole('button',{name:'Filter service categories',exact:true}).click();
 await page.getByRole('button',{name:'All services',exact:true}).click();
 const pedi=page.getByRole('checkbox',{name:'Spa pedi',exact:true});
 await page.getByRole('button',{name:'Show description for Spa pedi',exact:true}).click();
 await page.getByRole('button',{name:'Show description for Eyebrow wax',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Show description for Spa pedi',exact:true}).getAttribute('aria-expanded'),'false');
 assert.equal(await pedi.isChecked(),true,'disclosure preserves selection');
 await capture('description');
 await page.getByRole('button',{name:/^Options/}).first().click();
 await page.getByRole('radio',{name:'Gel polish',exact:true}).check();
 await page.getByRole('button',{name:'Done',exact:true}).click();
 await page.getByTestId('public-booking-next').click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();
 assert.equal(await page.locator('fieldset').count(),1,'add-on does not create a staff group');
 assert.equal(await page.getByRole('radio',{name:/Gel polish:/}).count(),0,'add-on has no staff picker');
await page.getByRole('radio',{name:'Spa pedi: Anna',exact:true}).check();await capture('staff');
 assert.equal(await page.getByTestId('public-booking-next').isDisabled(),true,'a start time requires an explicit choice');await page.getByTestId('public-booking-slot').first().click();await capture('time');
 await page.getByTestId('public-booking-next').click();await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();
 await page.getByLabel('Full name',{exact:false}).fill('Jamie Sample');await page.getByLabel('Phone',{exact:false}).fill('4145550100');await page.getByLabel('Email',{exact:false}).fill('jamie@example.test');
 assert.equal(await page.getByLabel('Full name',{exact:false}).evaluate(e=>getComputedStyle(e).fontSize),'16px','avoids iOS input zoom');const emailBox=await page.getByLabel('Email',{exact:false}).boundingBox(),footerBox=await page.getByTestId('public-booking-next').boundingBox();assert.ok(emailBox.y+emailBox.height<footerBox.y,'focused email stays above the primary button');await capture('review');
 if(width===390&&paymentMode){
   await page.evaluate(()=>{window.policyChanged=true});
   await page.getByTestId('public-booking-next').click();
   await page.getByText('Please review the new deposit.').waitFor();
   await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();
   assert.equal(await page.getByTestId('public-booking-next').isDisabled(),true);
   const originalKey=await page.evaluate(()=>window.bookingInput.idempotencyKey);
   await page.getByTestId('public-booking-slot').first().click();
   await page.getByTestId('public-booking-next').click();
   await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();
   assert.equal(await page.getByLabel('Email',{exact:false}).inputValue(),'jamie@example.test');
   await page.getByText(/Due now: \$12/).waitFor();
   await page.evaluate(key=>{window.priorKey=key},originalKey);
 }
 await page.getByTestId('public-booking-next').click();if(paymentMode){await page.getByRole('heading',{name:'Appointment payment',exact:true}).waitFor();await page.getByRole('button',{name:'Complete test checkout & book',exact:true}).waitFor();await capture('payment');if(width===390)assert.equal(await page.evaluate(()=>window.priorKey!==window.bookingInput.idempotencyKey),true);}else{await page.locator('#public-booking-confirmation-title').waitFor();await capture('confirmation');}assert.deepEqual(await page.evaluate(()=>({serviceIds:window.bookingInput.serviceIds,staffId:window.bookingInput.staffId,staffMode:window.bookingInput.staffMode,phone:window.bookingInput.customerPhone,addons:window.bookingInput.addOnSelections})),{serviceIds:['pedi'],staffId:'anna',staffMode:'specific',phone:'4145550100',addons:[{parentServiceId:'pedi',serviceId:'gel'}]},'UI preserves submission values');assert.equal(await page.evaluate(()=>JSON.parse(window.bookingInput.review)[5].length),2);assert.deepEqual(errors,[]);if(process.env.BOOKING_ALL_VIEWPORTS)console.log(engine,width,height,paymentMode?'payment':'confirmation');await page.close();
 }}finally{await browser.close();}}
});
