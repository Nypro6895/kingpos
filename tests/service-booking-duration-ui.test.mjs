import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {existsSync,readFileSync,mkdirSync} from 'node:fs';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import {releaseIsolatedActions} from './helpers/release-isolated-actions.mjs';

// Real customer components with transport/provider boundaries isolated. Numeric
// scheduling snapshots remain present; only their duration labels are hidden.
const fixture=`import React from 'react';import{createRoot}from'react-dom/client';
import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
import{ServiceMenu}from'./app/salon-profile/service-menu';
import{WebsiteServices}from'./app/salon-profile/salon-website-home';
import{GuestManageClient}from'./app/booking/manage/[token]/guest-manage-client';
const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const hidden={id:'hidden',name:'Private duration service',category:'NAILS',basePrice:40,durationMinutes:45,showDurationOnBooking:false,addOnIds:['extra'],isAddOnOnly:false};
const visible={...hidden,id:'visible',name:'Visible duration service',basePrice:25,durationMinutes:25,showDurationOnBooking:true,addOnIds:[]};
const legacy={...visible,id:'legacy',name:'Existing service',durationMinutes:35};delete legacy.showDurationOnBooking;
const extra={...hidden,id:'extra',name:'Private duration option',basePrice:10,durationMinutes:10,isAddOnOnly:true,addOnIds:[]};
window.makeSlot=(selection={})=>{const startAt=day+'T15:00:00.000Z';const selected=[hidden,...(selection.addOnSelections?.length?[extra]:[])];let cursor=+new Date(startAt);const lines=selected.map((service,index)=>{const begin=cursor;cursor+=service.durationMinutes*60000;return{serviceId:service.id,serviceName:service.name,staffId:'kim',staffName:'Kim',startAt:new Date(begin).toISOString(),endAt:new Date(cursor).toISOString(),durationMinutes:service.durationMinutes,unitPrice:service.basePrice,showDurationOnBooking:service.showDurationOnBooking,isAddOn:index>0,parentServiceId:index>0?'hidden':null}});return{startAt,endAt:new Date(cursor).toISOString(),label:'3:00 PM',lines}};
const slot=window.makeSlot();window.calls=[];
const data={state:'ready',salon:{salonId:'salon',name:'Synthetic salon',logoUrl:null,publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'UTC',onlineBookingWindowEnabled:true,maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:15,sameDayBookingEnabled:true},currentUser:null,services:[hidden,visible,legacy,extra],staff:[{id:'kim',displayName:'Kim',avatarUrl:null}],staffByService:{hidden:['kim'],visible:['kim'],legacy:['kim'],extra:['kim']},slots:[slot],availabilityResolved:true,looks:[],initialSelection:{serviceId:'hidden',serviceIds:['hidden'],staffId:'kim',staffMode:'specific',date:day,dateExplicit:true,addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
const manage={ok:true,slots:[],booking:{booking:{id:'booking',salonId:'salon',startAt:slot.startAt,endAt:slot.endAt,timezone:'UTC',status:'confirmed',canChange:true},customer:{name:'Synthetic guest',phone:'4145550101',email:null},salon:{name:'Synthetic salon'},lines:slot.lines}};
const mode=location.hash;
createRoot(document.getElementById('root')).render(mode==='#profile'?<ServiceMenu services={[hidden,visible,legacy]} canBook={true} bookingHref={id=>'/book/salon?serviceId='+id}/>:mode==='#website'?<WebsiteServices services={[hidden,visible,legacy]} posts={[]} canBook={true} onBook={()=>{}} salonId='salon'/>:mode==='#manage'?<GuestManageClient data={manage} token={'a'.repeat(64)} currentUser={null} claimIntent={false}/>:<PublicBookingClient data={data} embedded={mode==='#embedded'}/>);`;

async function bundle(){
 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env':'{}'},plugins:[isolatedNextLink(),releaseIsolatedActions,{name:'duration-test-transport',setup(b){
  b.onResolve({filter:/explore-account-actions$/},()=>({path:'account',namespace:'duration-stub'}));
  b.onResolve({filter:/public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/},args=>({path:args.path,namespace:'duration-stub'}));
  b.onLoad({filter:/.*/,namespace:'duration-stub'},args=>({contents:args.path==='account'?'export const useExploreAuthenticated=()=>false;':args.path==='next/navigation'?"export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>'/book/salon';export const useRouter=()=>({replace(){},refresh(){}});":`export async function loadPublicBookingSlotsAction(input){return [window.makeSlot(input.selection)]}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,startAt:window.makeSlot().startAt}))}export async function createPublicBookingAction(input){window.calls.push(input);return {ok:true,bookingId:'booking',status:'confirmed',confirmationStatus:'confirmed',message:'Confirmed',manageToken:'a'.repeat(64)}}`}));
 }}]});
 const globals=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 return{js:built.outputFiles.find(f=>f.path.endsWith('.js')).text,css:globals+'\n'+(built.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'')};
}
const executablePath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
const durationLabel=/\b\d+\s*(?:min|hr)\b/i;
const viewports=[{width:320,height:768},{width:360,height:800},{width:375,height:812},{width:390,height:844},{width:414,height:896},{width:430,height:932},{width:844,height:390},{width:768,height:1024},{width:820,height:1180},{width:1024,height:768},{width:1180,height:820},{width:1024,height:1366},{width:1366,height:1024},{width:1280,height:800},{width:1366,height:768},{width:1440,height:900},{width:1920,height:1080}];
test('actual customer views hide private durations, preserve visible/legacy labels and retain booking times/prices', {skip:!existsSync(executablePath),timeout:120000},async()=>{
 const built=await bundle(),browser=await chromium.launch({executablePath,headless:true});
 mkdirSync('qa-evidence/service-booking-duration',{recursive:true});
 async function load(page,hash=''){
  await page.goto('about:blank'+hash);await page.setContent('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+built.css+'body{margin:0;font-family:Arial}</style></head><body><div id="root"></div></body></html>');
  await page.addScriptTag({content:built.js});
 }
 async function responsive(page,surface){
  const original=page.viewportSize();
  for(const viewport of viewports){await page.setViewportSize(viewport);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,surface+' stays inside '+viewport.width);}
  await page.setViewportSize(original);
 }
 try{
  for(const width of [1440,390]){
   const page=await browser.newPage({viewport:{width,height:900}});page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await load(page);const hidden=page.locator('[data-booking-service="hidden"]');await hidden.waitFor();
   assert.doesNotMatch(await hidden.innerText(),durationLabel);assert.match(await page.locator('[data-booking-service="visible"]').innerText(),/25 min/);assert.match(await page.locator('[data-booking-service="legacy"]').innerText(),/35 min/);
   const footer=page.locator('footer').filter({has:page.getByTestId('public-booking-next')});assert.doesNotMatch(await footer.innerText(),durationLabel);assert.match(await footer.innerText(),/40/);
   if(width===1440)await responsive(page,'Service selection');
   await page.getByRole('button',{name:/Options/}).click();const dialog=page.getByRole('dialog');assert.doesNotMatch(await dialog.innerText(),/Adds 10 min/);await dialog.getByRole('checkbox',{name:/Private duration option/}).check();await dialog.getByRole('button',{name:'Done',exact:true}).click();assert.match(await footer.innerText(),/50/);assert.doesNotMatch(await footer.innerText(),durationLabel);
   await page.getByTestId('public-booking-next').click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();await page.getByTestId('public-booking-slot').first().click();assert.doesNotMatch(await page.getByTestId('public-booking-content').innerText(),durationLabel);assert.match(await page.getByTestId('public-booking-content').innerText(),/3:00.*3:55/);
   if(width===1440)await responsive(page,'Staff/time selection');
   await page.getByTestId('public-booking-next').click();await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();assert.doesNotMatch(await page.getByTestId('public-booking-content').innerText(),durationLabel);
   if(width===1440)await responsive(page,'Review');
   await page.locator('#public-booking-fullName').fill('Synthetic guest');await page.locator('#public-booking-phone').fill('4145550101');
   await page.getByTestId('public-booking-next').click();await page.getByTestId('booking-success').waitFor();assert.doesNotMatch(await page.getByTestId('booking-success').innerText(),durationLabel);assert.match(await page.getByTestId('booking-success').innerText(),/3:00.*3:55/);assert.match(await page.getByTestId('booking-success').innerText(),/50/);assert.equal(await page.evaluate(()=>window.calls.length),1);
   if(width===1440)await responsive(page,'Confirmation');
   await page.screenshot({path:'qa-evidence/service-booking-duration/confirmed-'+width+'.png',fullPage:true});
   for(const hash of ['#profile','#website']){
    await load(page,hash);await page.getByText('Private duration service',{exact:true}).waitFor();const hiddenRow=hash==='#profile'?page.locator('li').filter({has:page.getByText('Private duration service',{exact:true})}):page.locator('article').filter({has:page.getByText('Private duration service',{exact:true})});assert.doesNotMatch(await hiddenRow.innerText(),durationLabel);assert.match(await page.locator('#root').innerText(),/25 min/);assert.match(await page.locator('#root').innerText(),/35 min/);
    if(width===1440)await responsive(page,hash.slice(1));
    await page.screenshot({path:'qa-evidence/service-booking-duration/'+hash.slice(1)+'-'+width+'.png',fullPage:true});
   }
   await load(page,'#manage');await page.getByRole('heading',{name:'Booking details',exact:true}).waitFor();assert.doesNotMatch(await page.getByTestId('manage-booking-root').innerText(),durationLabel);assert.match(await page.getByTestId('manage-booking-root').innerText(),/3:00.*3:45/);assert.match(await page.getByTestId('manage-booking-root').innerText(),/40/);
   if(width===1440)await responsive(page,'Token receipt');
   await page.setViewportSize({width,height:900});await page.screenshot({path:'qa-evidence/service-booking-duration/manage-'+width+'.png',fullPage:true});
   await load(page,'#embedded');await page.locator('[data-booking-service="hidden"]').waitFor();assert.doesNotMatch(await page.locator('footer').filter({has:page.getByTestId('public-booking-next')}).innerText(),durationLabel);
   if(width===1440)await responsive(page,'Embedded service selection');
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();}
});
