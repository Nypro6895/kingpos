import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync,mkdirSync}from'node:fs';import{build}from'esbuild';import{chromium,webkit}from'playwright-core';
test('separate add-on groups search existing options and create grouped drafts without losing selections or committing early',{timeout:120000},async()=>{
const fixture=`import React from 'react';import{createRoot}from'react-dom/client';import{ServicesManager}from'./app/services/services-manager';window.saves=[];window.serviceCalls=[];
const base={salon_id:'salon-a',base_price:10,duration_minutes:10,description:'',is_active:true,online_booking_enabled:true,addOnServiceIds:[],bookingStaffIds:['anna'],readiness:{ready:true,needsSetup:false,reasons:[],bookingStaffCount:1,eligibleBookingStaffCount:1}};
const services=[{...base,id:'pedi',name:'Spa pedi',category:'Pedicure',addOnServiceIds:['gel','massage']},{...base,id:'gel',name:'Gel polish',category:'Add-ons',booking_add_on_group:'one'},{...base,id:'french',name:'French polish',category:'Add-ons',booking_add_on_group:'one'},{...base,id:'massage',name:'Massage',category:'Add-ons',booking_add_on_group:'many'},{...base,id:'paraffin',name:'Paraffin',category:'Add-ons',booking_add_on_group:'many'},{...base,id:'wax',name:'Wax',category:'Waxing'}];
createRoot(document.getElementById('root')).render(<ServicesManager expectedSalonId="salon-a" data={{canManage:true,canManageStaff:false,services,staff:[{id:'anna',displayName:'Anna',isActive:true,onlineBookingEnabled:true,bookingReady:true}],addOnLinks:[]}} initialServiceId="pedi"/>);`;
  const stubs={
    "@/app/pos/portable/portable-workspace-state":`export const usePortableWorkspaceState=()=>({preferences:window.rapidPreferences});export const mergePortableStaff=staff=>staff;`,
    '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
    '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
    '@/components/workspace-toolbar':`import React from 'react';export const WorkspaceToolbar=({children})=><div>{children}</div>;export const toolbarStyles={};`,
    '@/components/compact-filters':`import React from 'react';export const CompactFilters=({children})=><div>{children}</div>;`,
    '@/app/settings/delete-unused-action':`export async function deleteUnusedRecordAction(){return{ok:false,message:'Not used by this fixture'}}`,
    '@/app/settings/delete-unused-button':`export const DeleteUnusedButton=()=>null;`,
    'next/navigation':`export const usePathname=()=>'/services';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){window.refreshed=true},replace(){}});`,
    '@/app/services/actions':`export async function uploadServiceImageAction(form,salon){window.uploaded={salon,type:form.get("image").type};return{ok:true,path:"00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000081.webp"}}export async function saveServiceConfigsAction(configs,salon){window.saves.push({configs,salon});return{ok:false,message:'Simulated save failure'}}export async function createServiceAction(draft,salon){window.serviceCalls.push({draft,salon});return{ok:false,message:'Captured service'}}export async function createServiceBookingStaffAction(name,salon){window.staffCalls.push({name,salon});if(window.failStaff)return{ok:false,error:'Staff creation unavailable'};return{ok:true,staff:{id:'new-staff',displayName:name.trim(),isActive:true,onlineBookingEnabled:true,bookingReady:true,avatarPath:null,avatarUrl:null}};}`,

  };


 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,define:{"process.env.NEXT_PUBLIC_SUPABASE_URL":JSON.stringify("")},jsx:'automatic',outdir:'fixture',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const css=['app/services/services.css','components/settings-style.css','app/settings/direct-settings.css'].map(p=>readFileSync(p,'utf8')).join('\n');

 mkdirSync('artifacts/addon-two-groups-20261129',{recursive:true});
 for(const engine of ['chromium','webkit']){const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true}):webkit.launch({headless:true}));try{for(const width of [390,820,1440]){
 const page=await browser.newPage({viewport:{width,height:1000}});page.setDefaultTimeout(7000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);await page.addScriptTag({content:built.outputFiles.find(p=>p.path.endsWith('.js')).text});
 const one=page.getByRole('group',{name:'Choose one add-on',exact:true}),many=page.getByRole('group',{name:'Choose multiple add-ons',exact:true});await one.waitFor();await many.waitFor();
 assert.equal(await one.getByRole('checkbox',{name:/Gel polish/}).isChecked(),true);assert.equal(await many.getByRole('checkbox',{name:/Massage/}).isChecked(),true);
 assert.equal(await one.getByRole('checkbox',{name:/Massage/}).count(),0);assert.equal(await many.getByRole('checkbox',{name:/Gel polish/}).count(),0);
 await one.getByRole('searchbox').fill('FRENCH');assert.equal(await one.getByRole('checkbox').count(),1);await one.getByRole('checkbox',{name:/French polish/}).check();
 await many.getByRole('searchbox').fill('Paraffin');await many.getByRole('checkbox',{name:/Paraffin/}).check();
 await one.getByRole('searchbox').fill('');assert.equal(await one.getByRole('checkbox',{name:/Gel polish/}).isChecked(),true);assert.equal(await one.getByRole('checkbox',{name:/French polish/}).isChecked(),true,'owner can offer several options; customer chooses one');
 await one.getByRole('searchbox').fill('Chrome finish');await one.getByRole('button',{name:'+ Create new add-on',exact:true}).click();assert.equal(await one.getByLabel('New add-on name',{exact:true}).inputValue(),'Chrome finish');
 await one.getByLabel('Additional price',{exact:true}).fill('8');await one.getByLabel('Extra minutes',{exact:true}).fill('0');await one.getByRole('button',{name:'Add to service',exact:true}).click();await one.getByRole('alert').waitFor();
 await one.getByLabel('Extra minutes',{exact:true}).fill('10');await one.getByRole('button',{name:'Add to service',exact:true}).click();await one.getByRole('button',{name:'Remove new add-on Chrome finish',exact:true}).waitFor();
 await many.getByRole('searchbox').fill('Hot stone');await many.getByRole('button',{name:'+ Create new add-on',exact:true}).click();await many.getByLabel('Additional price',{exact:true}).fill('12');await many.getByLabel('Extra minutes',{exact:true}).fill('15');await many.getByRole('button',{name:'Add to service',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.saves.length+window.serviceCalls.length),0,'all creation stays a parent draft until Save');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:`artifacts/addon-two-groups-20261129/${engine}-${width}-groups.png`,fullPage:true});
 await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.waitForFunction(()=>window.saves.length===1);
 const saved=await page.evaluate(()=>window.saves[0]);assert.equal(saved.salon,'salon-a');assert.deepEqual(saved.configs[0].addOnServiceIds,['gel','massage','french','paraffin']);assert.deepEqual(saved.configs[0].newAddOns,[{name:'Chrome finish',basePrice:8,durationMinutes:10,group:'one'},{name:'Hot stone',basePrice:12,durationMinutes:15,group:'many'}]);
 assert.equal(await many.getByRole('button',{name:'Remove new add-on Hot stone',exact:true}).count(),1,'failed save retains grouped drafts');assert.deepEqual(errors,[]);await page.close();
 }}finally{await browser.close();}}
});
