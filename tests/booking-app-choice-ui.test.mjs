import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium,webkit} from 'playwright-core';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
const id='00000000-0000-4000-8000-000000000200';
const route=`https://reylumi.com/book/${id}?serviceId=${id}&date=2026-12-10`;
const safari='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const output=process.env.BOOKING_LINK_QA_OUTPUT || 'artifacts/booking-phone-links';
function deviceHints({touches,standalone}){
 Object.defineProperty(navigator,'maxTouchPoints',{value:touches});
 Object.defineProperty(navigator,'standalone',{value:standalone});
}
test('phone app choice preserves browser inputs, does not auto-launch, and hides on native/desktop/fallback',{timeout:60000},async()=>{
 const result=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{BookingAppChoice}from'./app/book/[salonId]/booking-app-choice';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
 const data={state:'ready',salon:{salonId:'${id}',name:'Fixture salon',publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:null,services:[{id:'pedi',name:'Spa pedi',basePrice:40,durationMinutes:45,addOnIds:[],isAddOnOnly:false,category:'Pedicure',description:null}],staff:[{id:'anna',displayName:'Anna',avatarUrl:null}],staffByService:{pedi:['anna']},slots:[],initialSelection:{serviceId:'pedi',serviceIds:['pedi'],staffId:null,staffMode:'any',date:'2099-10-02',addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
 createRoot(document.getElementById('root')).render(<><BookingAppChoice/><PublicBookingClient data={data}/></>);`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[isolatedNextLink(),{name:'fixture',setup(b){
 b.onResolve({filter:/explore-account-actions$/},()=>({path:'account',namespace:'stub'}));
 b.onResolve({filter:/app\/book\/actions$|public-booking-availability-client$|public-booking-submit-client$|next\/navigation$/},args=>({path:args.path,namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='account'?'export const useExploreAuthenticated=()=>false;':args.path==='next/navigation'?'export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>"/book/${id}";export const useRouter=()=>({replace(){}});':'export async function loadPublicBookingSlotsAction(){return []}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,status:"unavailable"}))}export async function createPublicBookingAction(){throw Error("Not used in fixture")}' }));
 }}]});
 const css=result.outputFiles.find(f=>f.path.endsWith('.css')).text,script=result.outputFiles.find(f=>f.path.endsWith('.js')).text;
 mkdirSync(output,{recursive:true});
 for(const engine of ['chromium','webkit']){
  const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true}):webkit.launch({headless:true}));
  try{
   const phones=[[320,568],[390,844],[844,390]];
   for(const [platform,ua,viewports] of [['ios','Mozilla/5.0 (iPhone) Safari',phones],['android','Mozilla/5.0 (Linux; Android 15) Chrome',phones],['ios',safari,[[820,1180],[1180,820]]]])for(const [width,height] of viewports){
    const page=await browser.newPage({userAgent:ua,viewport:{width,height}});const errors=[];page.on('pageerror',e=>errors.push(e.message));let requests=0;
    await page.addInitScript(deviceHints,{touches:5,standalone:false});
    await page.route('**/*',async r=>{if(r.request().isNavigationRequest()) requests++;await r.fulfill({contentType:'text/html',body:`<html><head><style>body{margin:0;font-family:Arial}main{padding:16px}${css}</style></head><body><div id="root"></div></body></html>`})});
    await page.goto(route);await page.addScriptTag({content:script});
    const choice=page.getByRole('dialog',{name:'Open this booking'});await choice.waitFor();
    assert.equal(requests,1,'no installed app probing or automatic redirect');
    const link=page.getByRole('link',{name:'Open in Reylumi'});
    if(platform==='ios') assert.equal(await link.getAttribute('href'),route.replace('https://reylumi.com/','reylumi-booking://'));
    else assert.match(await link.getAttribute('href'),/^intent:\/\/book\//);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    const bounds=await link.boundingBox();assert.ok(bounds.height>=44);
    assert.equal(await page.getByRole('checkbox',{name:'Spa pedi',exact:true}).isChecked(),true);
    // Prevent OS handoff in this browser fixture; assert only the explicit user gesture path.
    await link.evaluate(el=>el.addEventListener('click',e=>e.preventDefault()));await link.click();
    await page.getByRole('status').waitFor();
    await page.screenshot({path:join(output,`${engine}-${platform}-${width}.png`),fullPage:true});
    await page.getByRole('button',{name:'Continue in browser'}).click();
    assert.equal(await choice.count(),0);assert.equal(await page.getByRole('checkbox',{name:'Spa pedi',exact:true}).isChecked(),true);
    const footer=await page.getByTestId('public-booking-next').boundingBox();assert.ok(footer.y+footer.height<=height+1,'booking footer stays inside viewport after the choice closes');assert.equal(page.url(),route);assert.deepEqual(errors,[]);await page.close();
   }
   for(const [ua,suffix,touches=5,standalone=false] of [['iPhone ReylumiIOS/1.0',''],['Android ReylumiAndroid/1.0',''],['Windows Chrome',''],['iPhone Safari','&openIn=browser'],
    [safari,'',0],[safari,'',1],[safari,'',5,true],[safari,'&openIn=browser'],[safari+' ReylumiIOS/1.0','']]){
    const page=await browser.newPage({userAgent:ua});
    await page.addInitScript(deviceHints,{touches,standalone});
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto(route+suffix);await page.addScriptTag({content:script});await page.getByRole('heading',{name:'Choose services'}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await page.close();
   }
  }finally{await browser.close()}
 }
});
