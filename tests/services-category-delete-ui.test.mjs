import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync,mkdirSync}from'node:fs';import{build}from'esbuild';import{chromium,webkit}from'playwright-core';

test('category-first catalog supports select-all, booked-service warning, cancel, retry and confirmed bulk deletion in a synthetic fixture',{timeout:90000},async()=>{
 const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import{ServicesManager}from'./app/services/services-manager';window.deletionCalls=[];window.failDelete=false;
const base={salon_id:'salon-a',description:'',base_price:20,duration_minutes:30,is_active:true,online_booking_enabled:false,addOnServiceIds:[],bookingStaffIds:[],readiness:{ready:false,needsSetup:false,reasons:[],bookingStaffCount:0,eligibleBookingStaffCount:0}};
const services=[{...base,id:'nails-1',name:'Full set',category:'Nails'},{...base,id:'nails-2',name:'Fill',category:'Nails'},{...base,id:'wax',name:'Eyebrow wax',category:'Waxing'},{...base,id:'other',name:'Other service',category:null}];
const root=createRoot(document.getElementById('root'));window.render=(canManage=true)=>root.render(<ServicesManager expectedSalonId="salon-a" data={{salonId:'salon-a',canManage,canManageStaff:false,services,staff:[],addOnLinks:[]}} initialServiceId={null}/>);window.render();`;
  const stubs={
    "@/app/pos/portable/portable-workspace-state":`export const usePortableWorkspaceState=()=>({preferences:window.rapidPreferences});export const mergePortableStaff=staff=>staff;`,
    '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
    '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
    '@/components/workspace-toolbar':`import React from 'react';export const WorkspaceToolbar=({children})=><div>{children}</div>;export const toolbarStyles={};`,
    '@/components/compact-filters':`import React from 'react';export const CompactFilters=({children})=><div>{children}</div>;`,
    '@/app/settings/delete-unused-action':`export async function deleteUnusedRecordAction(kind,ids,salon,confirmed){window.deletionCalls.push({kind,ids,salon,confirmed});return confirmed?(window.failDelete?{ok:false,message:'Please retry deletion'}:{ok:true,serviceIds:ids}):{ok:false,requiresConfirmation:true,bookingCount:2,message:'Confirm deletion'}}`,
    '@/app/settings/delete-unused-button':`export const DeleteUnusedButton=()=>null;`,
    'next/navigation':`export const usePathname=()=>'/services';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){window.refreshed=true},replace(){}});`,
    '@/app/services/actions':`export async function uploadServiceImageAction(form,salon){window.uploaded={salon,type:form.get("image").type};return{ok:true,path:"00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000081.webp"}}export async function saveServiceConfigsAction(){throw Error('unexpected update')}export async function createServiceAction(draft,salon){window.serviceCalls.push({draft,salon});return{ok:false,message:'Captured service'}}export async function createServiceBookingStaffAction(name,salon){window.staffCalls.push({name,salon});if(window.failStaff)return{ok:false,error:'Staff creation unavailable'};return{ok:true,staff:{id:'new-staff',displayName:name.trim(),isActive:true,onlineBookingEnabled:true,bookingReady:true,avatarPath:null,avatarUrl:null}};}`,

  };


 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,define:{"process.env.NEXT_PUBLIC_SUPABASE_URL":JSON.stringify("")},jsx:'automatic',outdir:'fixture',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const css=['app/services/services.css','components/settings-style.css','app/settings/direct-settings.css'].map(p=>readFileSync(p,'utf8')).join('\n');

 mkdirSync('artifacts/services-category-delete-20261129',{recursive:true});
 for(const engine of ['chromium','webkit']){
 const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true}):webkit.launch({headless:true}));
 try{for(const width of [390,820,1440]){
 const page=await browser.newPage({viewport:{width,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
 await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);
 await page.addScriptTag({content:built.outputFiles.find(p=>p.path.endsWith('.js')).text});
 await page.getByRole('button',{name:/Nails 2 services/}).waitFor();assert.equal(await page.locator('.service-row').count(),0,'categories are shown before services');
 await page.getByRole('button',{name:/Uncategorized 1 service/}).waitFor();
 await page.screenshot({path:`artifacts/services-category-delete-20261129/${engine}-${width}-categories.png`,fullPage:true});
 await page.getByRole('button',{name:/Nails 2 services/}).click();assert.equal(await page.locator('.service-row').count(),2);
 await page.getByRole('button',{name:'Select services',exact:true}).click();
 await page.getByRole('checkbox',{name:'Select all visible services',exact:true}).check();
 assert.equal(await page.getByRole('checkbox',{name:'Select Full set',exact:true}).isChecked(),true);assert.equal(await page.getByRole('checkbox',{name:'Select Fill',exact:true}).isChecked(),true);
 await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();const confirmation=page.getByRole('alertdialog',{name:'Confirm service deletion'});await confirmation.waitFor();
 assert.match(await confirmation.innerText(),/2 bookings use these services/);assert.equal(await page.locator('.service-row').count(),2,'preview cannot remove rows');
 await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await confirmation.count(),0);assert.equal(await page.evaluate(()=>window.deletionCalls.some(c=>c.confirmed)),false);
 await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await confirmation.waitFor();
 await page.getByRole('checkbox',{name:'Select Fill',exact:true}).uncheck();assert.equal(await confirmation.count(),0,'changing the selection invalidates the earlier deletion confirmation');
 await page.getByRole('checkbox',{name:'Select Fill',exact:true}).check();await page.getByRole('button',{name:'Delete selected (2)',exact:true}).click();await confirmation.waitFor();
 await page.screenshot({path:`artifacts/services-category-delete-20261129/${engine}-${width}-confirm.png`,fullPage:true});
 await page.evaluate(()=>window.failDelete=true);await confirmation.getByRole('button',{name:'Confirm delete',exact:true}).click();await page.getByRole('alert').filter({hasText:'Please retry deletion'}).waitFor();assert.equal(await page.locator('.service-row').count(),2);
 await page.evaluate(()=>window.failDelete=false);await confirmation.getByRole('button',{name:'Confirm delete',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.service-row').length===0);
 assert.deepEqual(await page.evaluate(()=>window.deletionCalls.at(-1)),{kind:'services',ids:['nails-1','nails-2'],salon:'salon-a',confirmed:true});
 await page.getByRole('button',{name:'Back to categories',exact:true}).click();assert.equal(await page.getByRole('button',{name:/Nails 2 services/}).count(),0);assert.equal(await page.getByRole('button',{name:/Waxing 1 service/}).count(),1);
 await page.getByRole('button',{name:/Waxing 1 service/}).click();await page.evaluate(()=>window.render(false));await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Select services'));
 assert.equal(await page.getByRole('button',{name:'Select services',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Delete service',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();}
 }
});
