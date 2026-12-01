// Actual component, synthetic actions/data only; no booking or provider requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {writeFileSync} from 'node:fs';

test('native109 split policy controls primary staff groups while extras inherit their own parent',{timeout:90000},async()=>{
 const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
 const q=new URLSearchParams(location.search),split=q.get('split')==='true',extras=q.get('extras')==='true';window.submissions=[];
 const service=(id,name,basePrice,durationMinutes,extra=false)=>({id,name,basePrice,durationMinutes,isAddOnOnly:extra,addOnIds:id==='mani'?['art']:id==='pedi'?['mask']:[],addOnGroup:extra?'one':null,category:'Nails',description:null});
 const data={state:'ready',salon:{salonId:'fixture',name:'Fixture salon',city:'Milwaukee',state:'WI',publicProfileEnabled:true},settings:{anyProfessionalEnabled:false,splitStaffAppointmentEnabled:split,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'UTC',maximumAdvanceWindowDays:36500,minimumLeadTimeMinutes:0,slotIntervalMinutes:5,sameDayBookingEnabled:true},currentUser:{id:'user',firstName:'Jane',lastName:'Doe',displayName:'Jane Doe',email:'jane@example.test',phone:'4145550123'},services:[service('mani','Manicure',30,30),service('pedi','Pedicure',40,40),service('art','Nail art',5,5,true),service('mask','Cooling mask',5,5,true)],staff:[{id:'alpha',displayName:'Alpha',avatarUrl:null},{id:'beta',displayName:'Beta',avatarUrl:null}],staffByService:{mani:['alpha','beta'],pedi:['alpha','beta'],art:['alpha','beta'],mask:['alpha','beta']},slots:[],initialSelection:{serviceId:'mani',serviceIds:['mani','pedi'],staffId:null,staffMode:'specific',date:'2099-10-02',addOnSelections:extras?[{parentServiceId:'mani',serviceId:'art'},{parentServiceId:'pedi',serviceId:'mask'}]:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
 window.makeSlots=selection=>{const services=selection.serviceIds.flatMap(id=>[data.services.find(s=>s.id===id),...(selection.addOnSelections??[]).filter(a=>a.parentServiceId===id).map(a=>data.services.find(s=>s.id===a.serviceId))]);let time=Date.parse(selection.date+'T14:00:00Z');const lines=services.map((s,i)=>{const start=time;time+=s.durationMinutes*60000;const staffId=selection.staffMode==='split'?selection.lineStaffIds[i]:selection.staffId;return{serviceId:s.id,serviceName:s.name,staffId,staffName:staffId==='beta'?'Beta':'Alpha',unitPrice:s.basePrice,durationMinutes:s.durationMinutes,cleanupBufferMinutes:0,lineType:s.isAddOnOnly?'add_on':'service',startAt:new Date(start).toISOString(),endAt:new Date(time).toISOString()}});return[{date:selection.date,startAt:lines[0].startAt,endAt:lines.at(-1).endAt,label:'2:00 PM',lines}]};
 createRoot(document.getElementById('root')).render(<PublicBookingClient data={data}/>);`;
 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'synthetic-boundaries',setup(b){
  b.onResolve({filter:/public-booking-(?:availability|submit)-client$|next\/navigation$|explore-account-actions$/},a=>({path:a.path,namespace:'stub'}));
  b.onLoad({filter:/.*/,namespace:'stub'},a=>({resolveDir:process.cwd(),loader:'js',contents:a.path.endsWith('explore-account-actions')?'export const useExploreAuthenticated=()=>false;':a.path==='next/navigation'?'export const useRouter=()=>({replace(){},refresh(){}});export const useSearchParams=()=>new URLSearchParams();export const usePathname=()=>"/book/fixture";':`export async function loadPublicBookingSlotsAction(input){return window.makeSlots(input.selection)}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,status:'available',startAt:'2099-10-02T14:00:00Z'}))}export async function createPublicBookingAction(input){window.submissions.push(input);return{ok:true,bookingId:'fictional',status:'confirmed',confirmationStatus:'confirmed',message:'Your appointment is confirmed.',manageUrl:'/booking/manage/fictional'}}`}));
 }}]});
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js)}else{res.setHeader('Content-Type','text/html');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/fixture.js"></script>`)}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const cases=[];
 try{for(const split of [false,true])for(const extras of [false,true]){
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto(origin+'/?'+new URLSearchParams({split:String(split),extras:String(extras)}));
  await page.getByTestId('public-booking-next').click();
  try{await page.getByRole('heading',{name:'Choose staff',exact:true}).waitFor({timeout:5000});}catch(error){writeFileSync('artifacts/search-combined-native-20261130/booking-policy-debug.json',JSON.stringify({split,extras,errors,body:await page.locator('body').innerText()},null,2));throw error;}
  assert.equal(await page.locator('fieldset').count(),split?2:1);
  assert.equal(await page.getByRole('radio',{name:/Nail art|Cooling mask/}).count(),0);
  if(split){await page.getByRole('radio',{name:'Manicure: Alpha',exact:true}).check();await page.getByRole('radio',{name:'Pedicure: Beta',exact:true}).check();}
  else await page.getByRole('radio',{name:'Manicure + Pedicure: Alpha',exact:true}).check();
  await page.getByTestId('public-booking-next').click();await page.getByTestId('public-booking-slot').first().click();await page.getByTestId('public-booking-next').click();
  await page.getByRole('heading',{name:'Review & confirm',exact:true}).waitFor();await page.getByTestId('public-booking-next').click();await page.waitForFunction(()=>window.submissions.length===1);
  const payload=await page.evaluate(()=>window.submissions[0]);assert.deepEqual(payload.serviceIds,['mani','pedi']);assert.equal(payload.staffMode,split?'split':'specific');assert.equal(payload.addOnSelections.length,extras?2:0);
  if(split)assert.deepEqual(payload.lineStaffIds,extras?['alpha','alpha','beta','beta']:['alpha','beta']);else assert.equal(payload.staffId,'alpha');
  cases.push({split,extras,staffMode:payload.staffMode,staffId:payload.staffId,lineStaffIds:payload.lineStaffIds,addOnCount:payload.addOnSelections.length});
  assert.deepEqual(errors,[]);await page.close();
 }writeFileSync('artifacts/search-combined-native-20261130/booking-policy-cases.json',JSON.stringify(cases,null,2));}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
