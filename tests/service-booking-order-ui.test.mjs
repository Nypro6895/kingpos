import {releaseIsolatedActions} from "./helpers/release-isolated-actions.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync} from 'node:fs';

const fixture=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{ServicesManager}from'./app/services/services-manager';import{PublicBookingClient}from'./app/book/[salonId]/public-booking-client';
const service=(id,name,category,price,time,categoryOrder,order)=>({id,salon_id:'salon',name,category,base_price:price,duration_minutes:time,description:null,is_active:true,online_booking_enabled:true,booking_category_order:categoryOrder,booking_service_order:order,addOnServiceIds:[],bookingStaffIds:['kim'],bookingAddOns:[],readiness:{ready:true,needsSetup:false,reasons:[],bookingStaffCount:1,eligibleBookingStaffCount:1}});
const initial=[service('mani','Manicure','NAILS',25,25,0,0),service('full','Full Set','NAILS',40,45,0,1),service('fill','Fill-in','NAILS',35,40,0,2),service('express','Express Pedicure','PEDICURE',25,25,1,0),service('deluxe','Deluxe Pedicure','PEDICURE',45,45,1,1),{...service('retired','Retired service','NAILS',10,10,0,3),is_active:false,online_booking_enabled:false}];
window.calls=[];window.failSave=false;window.setCatalog=null;
function App(){const[services,setServices]=useState(initial),[view,setView]=useState('settings');window.setCatalog=setServices;
window.save=async(configs,expected,order)=>{window.calls.push({configs,expected,order});if(window.failSave)return{ok:false,message:'Order changed in another session. Reload before saving.'};setServices(current=>current.map(s=>{const c=configs.find(c=>c.serviceId===s.id),o=order?.next.find(o=>o.serviceId===s.id);return{...s,...(c?{name:c.name,category:c.category,base_price:c.basePrice,duration_minutes:c.durationMinutes,is_active:c.isActive,online_booking_enabled:c.onlineBookingEnabled,bookingStaffIds:c.bookingStaffIds,bookingAddOns:c.bookingAddOns}:{}),...(o?{booking_category_order:o.categoryOrder,booking_service_order:o.serviceOrder}:{} )};}));return{ok:true,serviceIds:configs.map(c=>c.serviceId),message:'Services and booking order saved.'};};
const booking={state:'ready',salon:{salonId:'salon',name:'King Nails',logoUrl:null,publicProfileEnabled:true},settings:{anyProfessionalEnabled:true,splitStaffAppointmentEnabled:true,guestBookingEnabled:true,confirmationMode:'instant_booking',timezoneIana:'America/Chicago',maximumAdvanceWindowDays:60,minimumLeadTimeMinutes:0,slotIntervalMinutes:15,sameDayBookingEnabled:true},currentUser:null,services:services.filter(s=>s.is_active&&s.online_booking_enabled).map(s=>({id:s.id,name:s.name,category:s.category,basePrice:s.base_price,durationMinutes:s.duration_minutes,description:s.description,isAddOnOnly:false,addOnIds:[],booking_category_order:s.booking_category_order,booking_service_order:s.booking_service_order})),staff:[{id:'kim',displayName:'Kim',avatarUrl:null}],staffByService:Object.fromEntries(services.map(s=>[s.id,['kim']])),slots:[],initialSelection:{serviceId:null,serviceIds:[],staffId:null,staffMode:'any',date:'2099-12-08',addOnSelections:[],addOnServiceIds:[],initialStep:0,source:'public_profile',inspiration:null}};
return <><nav className='qa-nav'><strong>Settings → Services · Local QA</strong><button onClick={()=>setView('settings')}>Settings Services</button><button onClick={()=>setView('booking')}>Customer Booking</button></nav>{view==='settings'?<ServicesManager data={{canManage:!window.readonly,services,staff:[{id:'kim',displayName:'Kim',isActive:true,onlineBookingEnabled:true,bookingReady:true}],addOnLinks:[]}} embedded expectedSalonId='salon' initialServiceId={null} onSaved={async()=>{}}/>:<PublicBookingClient data={booking}/>}</>}
createRoot(document.getElementById('root')).render(<App/>);`;

async function bundle(){
 const stubs={
  '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
  '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
  '@/app/settings/delete-unused-button':`export const DeleteUnusedButton=()=>null;`,
  'next/navigation':`export const useSearchParams=()=>'';export const usePathname=()=>'/book/salon';export const useRouter=()=>({refresh(){},replace(){}});`,
  '@/app/services/actions':`export const saveServiceConfigsAction=(...args)=>window.save(...args);export const createServiceAction=async()=>({ok:true,serviceIds:['new']});export const uploadServiceImageAction=async()=>{throw Error('Unexpected upload in ordering QA')};export const createServiceBookingStaffAction=async()=>{throw Error('Unexpected staff mutation in ordering QA')};`,
  '@/components/explore-account-actions':`export const useExploreAuthenticated=()=>false;`,
  '@/lib/public-booking-availability-client':`export async function loadPublicBookingSlotsAction(){return []}export async function loadPublicBookingAvailabilityHintsAction(input){return input.scopes.map(s=>({key:s.key,status:'unavailable'}))}`,
  '@/lib/public-booking-submit-client':`export async function createPublicBookingAction(){throw Error('No live booking in UI fixture')}`,
  '@/app/book/actions':`export async function createPublicBookingAction(){throw Error('No live booking in UI fixture')}`,
 };
 const output=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{"process.env":"{}"},plugins:[releaseIsolatedActions,{name:'offline-qa',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 return {js:output.outputFiles.find(f=>f.path.endsWith('.js')).text,css:output.outputFiles.find(f=>f.path.endsWith('.css'))?.text??''};
}
const evidenceDir=process.env.SERVICE_ORDER_QA_OUTPUT??'qa-evidence/service-order';
const css=()=>readFileSync('app/services/services.css','utf8');
const headingNames=page=>page.locator('.services-category__title strong, .services-category-card strong').allTextContents();
const names=(page,key)=>page.locator('[data-order-category="'+key+'"] .service-row__name strong').allTextContents();

test('existing Services supports category/service moves, drag, cancel, failed/successful save, filters and matching Booking order on desktop/iPhone', {skip:!process.env.TEST_BROWSER_PATH,timeout:120000},async()=>{
 const built=await bundle();const globalCss=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true});
 mkdirSync(evidenceDir+'/screenshots',{recursive:true});
 try{for(const mobile of [false,true]){
  const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1050},isMobile:mobile,hasTouch:mobile});page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#f7f7f7;font:14px Arial}*{box-sizing:border-box}button{font:inherit;cursor:pointer}.qa-nav{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:12px;background:#fff;border-bottom:1px solid #ddd}.qa-nav button{min-height:44px;border:0;background:none;color:#0f766e}.services-page{max-width:1280px;margin:16px auto;background:#fff}.qa-filters{position:relative}.qa-filters[open]{z-index:20;background:#fff}.services-page__actions{display:flex;align-items:center}.qa-nav strong{margin-right:auto}${globalCss}${css()}${built.css}</style></head><body><div id="root"></div></body></html>`);
  await page.addScriptTag({content:built.js});
  assert.deepEqual(await headingNames(page),['NAILS','PEDICURE']);
  await page.getByRole('button',{name:'Reorder',exact:true}).click();
  await page.getByRole('button',{name:'Move PEDICURE up',exact:true}).click();
  assert.deepEqual(await headingNames(page),['PEDICURE','NAILS']);
  await page.getByText('Preview booking',{exact:true}).click();
  assert.equal(await page.getByRole('dialog').isVisible(),true);assert.equal(await page.getByRole('dialog').getByText('Retired service',{exact:true}).count(),0);
  await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
  await page.locator('.services-save-bar').getByRole('button',{name:'Cancel',exact:true}).click();
  assert.deepEqual(await headingNames(page),['NAILS','PEDICURE']);assert.equal(await page.locator('.services-save-bar').count(),0);
  await page.getByRole('button',{name:'Reorder',exact:true}).click();
  await page.getByRole('button',{name:'Move PEDICURE up',exact:true}).click();
  await page.getByLabel('Move Full Set',{exact:true}).click();await page.locator('.services-move-menu[open]').getByRole('button',{name:'Move up',exact:true}).click();
  assert.deepEqual((await names(page,'NAILS')).slice(0,3),['Full Set','Manicure','Fill-in']);
  await page.getByLabel('Move Fill-in',{exact:true}).click();await page.getByLabel('Category for Fill-in').selectOption('PEDICURE');
  assert.deepEqual(await names(page,'PEDICURE'),['Express Pedicure','Deluxe Pedicure','Fill-in']);
  await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'Save all changes',exact:true}).click();
  await page.getByText('Order changed in another session. Reload before saving.').first().waitFor();
  assert.equal(await page.locator('.services-save-bar').count(),1);assert.deepEqual(await names(page,'PEDICURE'),['Express Pedicure','Deluxe Pedicure','Fill-in']);
  await page.evaluate(()=>window.failSave=false);await page.getByRole('button',{name:'Save all changes',exact:true}).click();
  await page.getByText('Services and booking order saved.').waitFor();
  assert.equal(await page.locator('.services-save-bar').count(),0);
  const call=await page.evaluate(()=>window.calls.at(-1));assert.equal(call.order.expected.length,6);assert.equal(call.order.next.length,6);assert.equal(call.configs.find(c=>c.serviceId==='fill').category,'PEDICURE');
  assert.deepEqual(await headingNames(page),['PEDICURE','NAILS']);
  await page.getByRole('button',{name:'Reorder',exact:true}).click();
  await page.getByLabel('Move Express Pedicure',{exact:true}).click();await page.getByLabel('Category for Express Pedicure').selectOption('NAILS');
  assert.deepEqual(await headingNames(page),['PEDICURE','NAILS'],'moving a service cannot reorder its destination category');
  await page.locator('.services-save-bar').getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('button',{name:'Reorder',exact:true}).click();
  await page.getByPlaceholder('Search services',{exact:true}).fill('Manicure');assert.equal(await page.getByLabel('Drag Manicure',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();assert.equal(await page.getByLabel('Drag Manicure',{exact:true}).count(),1);
  if(!mobile){const handle=page.getByLabel('Drag Full Set',{exact:true}),target=page.locator('[data-order-service="mani"]');const a=await handle.boundingBox(),b=await target.boundingBox();await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:6});await page.mouse.up();assert.deepEqual((await names(page,'NAILS')).slice(0,2),['Manicure','Full Set']);await page.locator('.services-save-bar').getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('button',{name:'Reorder',exact:true}).click();}
  await page.screenshot({path:evidenceDir+'/screenshots/'+(mobile?'iphone':'desktop')+'-settings.png',fullPage:true});
  if(mobile){await page.getByLabel('Move Full Set',{exact:true}).click();await page.screenshot({path:'qa-evidence/service-order/screenshots/iphone-move-menu.png',fullPage:true});await page.locator('.services-move-menu[open]').getByRole('button',{name:'Close',exact:true}).click();}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal overflow');
  await page.getByRole('button',{name:'Customer Booking',exact:true}).click();
  assert.deepEqual(await page.getByTestId('public-booking-content').locator('h2').allTextContents(),['PEDICURE','NAILS']);
  assert.deepEqual(await page.locator('[aria-label="PEDICURE"] strong').allTextContents(),['Express Pedicure','Deluxe Pedicure','Fill-in']);
  assert.equal(await page.getByRole('checkbox',{name:'Retired service',exact:true}).count(),0);
  await page.getByRole('checkbox',{name:'Express Pedicure',exact:true}).check();await page.getByRole('checkbox',{name:'Full Set',exact:true}).check();
  await page.locator('[aria-label="Service categories"]').getByRole('button',{name:'NAILS',exact:true}).click();assert.equal(await page.getByRole('checkbox',{name:'Full Set',exact:true}).isChecked(),true);
  await page.locator('[aria-label="Service categories"]').getByRole('button',{name:'All',exact:true}).click();assert.equal(await page.getByRole('checkbox',{name:'Express Pedicure',exact:true}).isChecked(),true);
  await page.screenshot({path:evidenceDir+'/screenshots/'+(mobile?'iphone':'desktop')+'-booking.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.getByRole('button',{name:'Next: Choose staff',exact:true}).click();await page.getByText('Choose staff',{exact:true}).last().waitFor();
  await page.getByRole('button',{name:'Settings Services',exact:true}).click();
  await page.locator('.services-category-card').filter({hasText:'NAILS'}).click();
  const active=page.getByRole('switch',{name:'Set Manicure active state',exact:true}),online=page.getByRole('switch',{name:'Enable online booking for Manicure',exact:true});
  await active.click();assert.equal(await online.getAttribute('aria-checked'),'false');assert.equal(await online.isDisabled(),true);
  await page.locator('.services-save-bar').getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await active.getAttribute('aria-checked'),'true');assert.equal(await online.getAttribute('aria-checked'),'true');
  await page.getByLabel('Edit Manicure',{exact:true}).click();const editor=page.locator('[data-order-service="mani"] .service-editor');
  await editor.getByLabel('Name:',{exact:true}).fill('Classic Manicure');
  await page.locator('[data-order-service="mani"] .service-editor__actions').getByRole('button',{name:'Save changes',exact:true}).click();
  await page.getByText('Services and booking order saved.').waitFor();const configCall=await page.evaluate(()=>window.calls.at(-1));assert.equal(configCall.order,undefined);assert.equal(configCall.configs[0].name,'Classic Manicure');
  assert.deepEqual(await headingNames(page),['NAILS']);
  if(mobile){await page.getByLabel('Close Classic Manicure',{exact:true}).click();for(const size of [{width:320,height:768},{width:844,height:390}]){await page.setViewportSize(size);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'small/landscape Services has no overflow');}await page.setViewportSize({width:390,height:844});}
  await page.evaluate(()=>{window.readonly=true;window.setCatalog(s=>[...s]);});
  await page.getByText('You have read-only access to the service catalog.').waitFor();assert.equal(await page.getByRole('button',{name:'Reorder',exact:true}).count(),0);for(const control of await page.getByRole('switch').all())assert.equal(await control.isDisabled(),true);
  assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();}
});
