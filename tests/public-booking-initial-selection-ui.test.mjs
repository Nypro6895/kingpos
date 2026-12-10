import {isolatedNextLink} from './helpers/isolated-client-boundaries.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium,webkit} from 'playwright-core';

test('real generic booking stays empty while explicit selection, staff and ordinary/auth drafts survive the phone choice',{timeout:120000},async()=>{
  const salon='00000000-0000-4000-8000-000000000200';
  const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{PublicBookingClient,writeStoredBookingDraft}from'./app/book/[salonId]/public-booking-client';import{BookingAppChoice}from'./app/book/[salonId]/booking-app-choice';
  const kind=new URLSearchParams(location.search).get('case'),date=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
  const service=(id,name)=>({id,name,basePrice:40,durationMinutes:30,addOnIds:[],isAddOnOnly:false,category:'Nails',description:null});
  const initial={serviceId:null,serviceIds:[],staffId:kind==='generic-specific'?'anna':null,staffMode:kind==='generic-specific'?'specific':'any',date,dateExplicit:false,startAt:null,addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',lookId:null,inspiration:null};
  if(kind==='explicit-single'){initial.serviceId='mani';initial.serviceIds=['mani'];}
  if(kind==='explicit-multi'){initial.serviceIds=['full','mani'];}
  if(kind==='inspiration')initial.inspiration={id:'public-look',status:'ready',title:'Saved inspiration',caption:'Synthetic public inspiration',message:null,imageUrl:null};
  const data={state:'ready',salon:{salonId:'${salon}',name:'Synthetic salon',city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'UTC',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:null,services:[service('full','Full Set'),service('mani','Manicure')],staff:[{id:'anna',displayName:'Anna',avatarUrl:null}],staffByService:{full:['anna'],mani:['anna']},slots:[],initialSelection:initial};
  window.makeSlots=selection=>{let time=Date.parse(selection.date+'T14:00:00Z');const lines=selection.serviceIds.map((id,index)=>{const s=data.services.find(item=>item.id===id),start=time;time+=s.durationMinutes*60000;return{serviceId:id,serviceName:s.name,staffId:'anna',staffName:'Anna',unitPrice:s.basePrice,durationMinutes:s.durationMinutes,cleanupBufferMinutes:0,displayOrder:index,lineType:'service',parentServiceId:null,startAt:new Date(start).toISOString(),endAt:new Date(time).toISOString()}});return[{date:selection.date,startAt:lines[0].startAt,endAt:lines.at(-1).endAt,label:'2:00 PM',lines}]};
  if(kind==='auth-handoff'){
    writeStoredBookingDraft(data,{selectedServiceIds:['mani'],selectedAddOnSelections:[],staffMode:'specific',staffId:'anna',lineStaffByKey:{'service:mani':'anna'},date,selectedSlotStart:'',notes:'',step:0,identityMode:'choice',inspirationRemoved:false},true);
    data.currentUser={id:'signed-user',displayName:'Synthetic User',firstName:'Synthetic',lastName:'User',email:'synthetic@example.test',phone:'4145550100'};
  }
  createRoot(document.getElementById('root')).render(<><BookingAppChoice/><PublicBookingClient data={data}/></>);`;
  const client=path.resolve('app/book/[salonId]/public-booking-client.tsx');
  const built=await build({stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[isolatedNextLink(),{name:'synthetic-read-boundaries',setup(b){
    b.onResolve({filter:/explore-account-actions$/},()=>({path:'account',namespace:'stub'}));
    b.onResolve({filter:/public-booking-(?:availability|submit)-client$|app\/book\/actions$|next\/navigation$/},args=>({path:args.path,namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='account'?'export const useExploreAuthenticated=()=>false;':args.path==='next/navigation'?'export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>"/book/${salon}";export const useRouter=()=>({replace(){},refresh(){}});':'export async function loadPublicBookingSlotsAction(input){return window.makeSlots(input.selection)}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,status:"available"}))}export async function createPublicBookingAction(){throw Error("Fixture forbids booking writes")}'}));
    b.onLoad({filter:/public-booking-client\.tsx$/},args=>args.path===client?{contents:fs.readFileSync(args.path,'utf8')+'\nexport {writeStoredBookingDraft};',loader:'tsx',resolveDir:path.dirname(args.path)}:undefined);
  }}]});
  const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
  const records=[];
  for(const engine of ['chromium','webkit']){
    const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}):webkit.launch({headless:true}));
    try{for(const kind of ['generic-any','generic-specific','explicit-single','explicit-multi','inspiration','ordinary-draft','auth-handoff']){
      const page=await browser.newPage({userAgent:'Mozilla/5.0 (iPhone) Safari',viewport:{width:390,height:844}});page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial}'+css+'</style><div id="root"></div>'}));
      async function mount(reload=false){if(reload)await page.reload();else await page.goto('https://reylumi.com/book/'+salon+'?case='+kind);await page.addScriptTag({content:js});const choice=page.getByRole('dialog',{name:'Open this booking',exact:true});await choice.waitFor();await choice.getByRole('button',{name:'Continue in browser',exact:true}).click();assert.equal(await choice.count(),0);}
      try{
        await mount();
        const full=page.getByRole('checkbox',{name:'Full Set',exact:true}),mani=page.getByRole('checkbox',{name:'Manicure',exact:true}),next=page.getByTestId('public-booking-next');
        await page.getByRole('heading',{name:'Choose services',exact:true}).waitFor();
        if(kind==='explicit-single'||kind==='auth-handoff'){assert.equal(await full.isChecked(),false);assert.equal(await mani.isChecked(),true);assert.equal(await next.isDisabled(),false);}
        else if(kind==='explicit-multi'){assert.equal(await full.isChecked(),true);assert.equal(await mani.isChecked(),true);assert.equal(await next.isDisabled(),false);}
        else{assert.equal(await full.isChecked(),false,engine+'/'+kind+' must not implicitly select the first catalog service');assert.equal(await mani.isChecked(),false);assert.equal(await next.isDisabled(),true);}
        if(kind==='inspiration'){await mani.check();await next.click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();assert.equal(await next.isDisabled(),true);await page.getByTestId('public-booking-slot').first().click();await next.click();await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();await page.getByText('Booked look & notes',{exact:true}).click();assert.equal(await page.getByText('Saved inspiration',{exact:true}).isVisible(),true);}
        if(kind==='generic-any'||kind==='generic-specific'||kind==='ordinary-draft'){
          await mani.check();assert.equal(await full.isChecked(),false);assert.equal(await next.isDisabled(),false);await next.click();
          if(kind==='generic-specific'){await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();await page.getByRole('navigation',{name:'Booking progress'}).getByRole('button',{name:'Time & staff',exact:true}).click();}
          await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();
          if(kind==='generic-any')assert.equal(await page.getByRole('radio',{name:/Any available/}).first().isChecked(),true);
          else if(kind==='generic-specific')assert.equal(await page.getByRole('radio',{name:/Anna/}).first().isChecked(),true);
          else{
            await page.getByRole('radio',{name:/Anna/}).first().check();
            await page.waitForFunction(()=>Object.keys(sessionStorage).some(key=>{try{const d=JSON.parse(sessionStorage.getItem(key));return d?.selectedServiceIds?.join(',')==='mani'&&(d.staffId==='anna'||Object.values(d.lineStaffByKey??{}).includes('anna'));}catch{return false}}));
            await mount(true);await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();assert.equal(await page.getByRole('radio',{name:/Anna/}).first().isChecked(),true);
            await page.getByRole('button',{name:'Back to previous step',exact:true}).click();await page.getByRole('heading',{name:'Choose services',exact:true}).waitFor();assert.equal(await full.isChecked(),false);assert.equal(await mani.isChecked(),true);
          }
        }
        if(kind==='auth-handoff'){assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.endsWith('.auth'))),false,'Auth draft is consumed once');await next.click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();await page.getByRole('navigation',{name:'Booking progress'}).getByRole('button',{name:'Time & staff',exact:true}).click();await page.getByRole('heading',{name:'Choose time & staff',exact:true}).waitFor();assert.equal(await page.getByRole('radio',{name:/Anna/}).first().isChecked(),true);}
        assert.deepEqual(errors,[]);records.push({engine,kind,passed:true});
      }catch(error){throw new Error(engine+'/'+kind+': '+error.message+'\n'+await page.locator('body').innerText(),{cause:error})}finally{await page.close()}
    }}finally{await browser.close()}
  }
  fs.mkdirSync('artifacts/booking-empty-client-20261201',{recursive:true});fs.writeFileSync('artifacts/booking-empty-client-20261201/browser-results.json',JSON.stringify({actualClient:true,actualPhoneChoice:true,actualDraftWriterReader:true,syntheticReadBoundaries:true,bookingWrites:0,physicalDevice:false,records},null,2)+'\n');
});
