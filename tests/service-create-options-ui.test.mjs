import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync,mkdirSync}from'node:fs';import{build}from'esbuild';import{chromium,webkit}from'playwright-core';
test('create service selects categories and existing/new booking staff before the first save',{timeout:60000},async()=>{
 const fixture=`
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { ServicesManager } from './app/services/services-manager';
  import { SettingContent } from './app/settings/setting-content';

  window.serviceCalls = [];
  window.staffCalls = [];
  window.failStaff = true;
  const ready = { ready: true, needsSetup: false, reasons: [], bookingStaffCount: 1, eligibleBookingStaffCount: 1 };
  const service = { base_price: 40, duration_minutes: 45, description: '', is_active: true, online_booking_enabled: true,
    addOnServiceIds: [], bookingStaffIds: ['anna'], readiness: ready };
  const data = {
    salonId: 'salon-a', canManage: true, canManageStaff: true, addOnLinks: [],
    staff: [
      { id: 'anna', displayName: 'Anna', isActive: true, onlineBookingEnabled: true, bookingReady: true },
      { id: 'off', displayName: 'Offline staff', isActive: true, onlineBookingEnabled: false, bookingReady: false },
    ],
    services: [
      { ...service, id: 'pedi', name: 'Spa pedi', category: 'Pedicure' },
      { ...service, id: 'mani', name: 'Basic manicure', category: 'Manicure' },
    ],
  };
  const root = createRoot(document.getElementById('root'));
  window.addSavedService = draft => data.services.push({ ...service, id: 'saved-new-service', name: draft.name, category: draft.category });
  window.render = (canManageStaff = true, visible = true, initialServiceId = null) => root.render(<>
    <SettingContent active={visible}>
      <ServicesManager data={{ ...data, canManageStaff }} initialServiceId={initialServiceId} embedded onSaved={async () => window.render(canManageStaff, visible, initialServiceId)} />
    </SettingContent>
    {!visible && <h1>Other settings</h1>}
  </>);
  window.render();
 `;
  const stubs={
    "@/app/pos/portable/portable-workspace-state":`export const usePortableWorkspaceState=()=>({preferences:window.rapidPreferences});export const mergePortableStaff=staff=>staff;`,
    '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
    '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
    '@/components/workspace-toolbar':`import React from 'react';export const WorkspaceToolbar=({children})=><div>{children}</div>;export const toolbarStyles={};`,
    '@/components/compact-filters':`import React from 'react';export const CompactFilters=({children})=><div>{children}</div>;export const dismissCompactFilters=()=>{};`,
    '@/app/settings/delete-unused-button':`export const DeleteUnusedButton=()=>null;`,
    '@/app/settings/delete-unused-action':`export const deleteUnusedRecordAction=async()=>{throw Error('unexpected deletion')};`,
    '@/lib/services-catalog-runtime':`export const invalidateServicesCatalogForMutation=()=>{};`,
    'next/navigation':`export const usePathname=()=>'/services';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){window.refreshed=true},replace(){}});`,
    '@/app/services/actions':`export async function uploadServiceImageAction(form,salon){window.uploaded={salon,type:form.get("image").type};return{ok:true,path:"00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000081.webp"}}export async function saveServiceConfigsAction(){throw Error('unexpected update')}export async function createServiceAction(draft,salon){window.serviceCalls.push({draft,salon});if(window.succeedService){window.addSavedService(draft);return{ok:true,message:'Service created.',serviceIds:['saved-new-service']}}return{ok:false,message:'Captured service'}}export async function createServiceBookingStaffAction(name,salon){window.staffCalls.push({name,salon});if(window.failStaff)return{ok:false,error:'Staff creation unavailable'};return{ok:true,staff:{id:'new-staff',displayName:name.trim(),isActive:true,onlineBookingEnabled:true,bookingReady:true,avatarPath:null,avatarUrl:null}};}`,

  };


 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,define:{"process.env.NEXT_PUBLIC_SUPABASE_URL":JSON.stringify("")},jsx:'automatic',outdir:'fixture',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const css=['app/services/services.css','components/settings-style.css','app/settings/direct-settings.css'].map(p=>readFileSync(p,'utf8')).join('\n')+'\n'+(built.outputFiles.find(p=>p.path.endsWith('.css'))?.text??'');
 const browser=process.env.TEST_WEBKIT?await webkit.launch({headless:true}):await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true});
 try{const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.setDefaultTimeout(6000);page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font-family:Arial}${css}</style></head><body><div id="root"></div></body></html>`);await page.addScriptTag({content:built.outputFiles.find(p=>p.path.endsWith('.js')).text});await page.getByRole('button',{name:'New service',exact:true}).click();const drawer=page.getByRole('region',{name:'New service',exact:true});
 const category=drawer.getByLabel('Category',{exact:true});await category.waitFor();assert.equal(await category.locator('option').allTextContents().then(options=>options.includes('Pedicure')),true);await category.selectOption({label:'Pedicure'});assert.equal(await page.evaluate(()=>window.serviceCalls.length),0);
 const draftName = drawer.getByLabel('Name', { exact: true });
 await draftName.fill('Deluxe pedi');
 await page.evaluate(() => window.render(true, false));
 await page.getByRole('heading', { name: 'Other settings', exact: true }).waitFor();
 await drawer.waitFor({ state: 'hidden' });
 await page.evaluate(() => window.render());
 await drawer.waitFor();
 assert.equal(await draftName.inputValue(), 'Deluxe pedi', 'a new service draft survives switching Settings sections');
 assert.equal(await category.inputValue(), 'category:Pedicure');
 assert.equal(await page.evaluate(() => window.serviceCalls.length), 0, 'opening another settings section never saves the draft');
 page.once('dialog', async dialog => {
   assert.equal(dialog.message(), 'Discard this new service draft?');
   await dialog.dismiss();
 });
 await drawer.getByRole('button', { name: 'Close new service drawer' }).click();
 assert.equal(await draftName.inputValue(), 'Deluxe pedi');
 page.once('dialog', async dialog => {
   assert.equal(dialog.message(), 'Discard this new service draft?');
   await dialog.dismiss();
 });
 await draftName.press('Escape');
 assert.equal(await draftName.inputValue(), 'Deluxe pedi');
 await page.evaluate(() => window.render(true, true, 'pedi'));
 await page.getByRole('heading', { name: 'Spa pedi', exact: true }).waitFor();
 await drawer.waitFor({ state: 'hidden' });
 await page.getByRole('button', { name: 'Back to services', exact: true }).click();
 await page.getByRole('button', { name: 'Resume new service', exact: true }).click();
 assert.equal(await draftName.inputValue(), 'Deluxe pedi', 'an exact arriving service opens without discarding the new draft');

 mkdirSync('qa-evidence/settings-services-entry', { recursive: true });
 await drawer.screenshot({ path: 'qa-evidence/settings-services-entry/retained-new-service.png' });
 assert.equal(await drawer.getByLabel('Upload service photo').count(),0);await drawer.locator('summary').filter({hasText:'Description & photo'}).click();await drawer.getByRole('switch',{name:'Show service photo'}).check();await drawer.getByLabel('Upload service photo').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNPsAAAAASUVORK5CYII=','base64')});await page.waitForFunction(()=>window.uploaded);await drawer.getByRole('checkbox',{name:'Starting price (+)',exact:true}).check();await category.selectOption({label:'+ Create new category'});const newCategory=drawer.getByLabel('New category name');await newCategory.fill('Specialty');await drawer.getByRole('button',{name:'Cancel new category'}).click();assert.equal(await category.inputValue(),'category:Pedicure');await category.selectOption({label:'+ Create new category'});await newCategory.fill('Specialty');
 const online=drawer.getByRole('switch',{name:'Enable online booking for new service'});assert.equal(await drawer.getByRole('region',{name:'Booking staff'}).count(),0);await online.click();await drawer.locator('summary').filter({hasText:/^Staff/}).click();const staff=drawer.getByRole('region',{name:'Booking staff'});await staff.getByRole('checkbox',{name:/Anna/}).check();assert.equal(await staff.getByRole('checkbox',{name:/Offline staff/}).isDisabled(),true);await online.click();await online.click();assert.equal(await staff.getByRole('checkbox',{name:/Anna/}).isChecked(),true);
 await staff.getByRole('button',{name:'+ Create staff',exact:true}).click();await staff.getByLabel('Staff display name').fill('Mia');await staff.getByRole('button',{name:'Create and select staff'}).click();await staff.getByRole('alert').waitFor();assert.equal(await drawer.getByLabel('Name',{exact:true}).inputValue(),'Deluxe pedi');assert.equal(await page.evaluate(()=>window.serviceCalls.length),0);
 await page.evaluate(()=>window.failStaff=false);await staff.getByRole('button',{name:'Create and select staff'}).click();await staff.getByRole('checkbox',{name:/Mia/}).waitFor();assert.equal(await staff.getByRole('checkbox',{name:/Mia/}).isChecked(),true);assert.equal(await page.evaluate(()=>window.serviceCalls.length),0);assert.deepEqual(await page.evaluate(()=>window.staffCalls.at(-1)),{name:'Mia',salon:'salon-a'});
 mkdirSync('artifacts/service-create-options-20261128',{recursive:true});for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.waitForFunction(width=>innerWidth===width,width);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await drawer.screenshot({path:'artifacts/service-create-options-20261128/create-'+width+'.png'});}
 await drawer.getByRole('button',{name:'Create service',exact:true}).click();await page.waitForFunction(()=>window.serviceCalls.length===1);const saved=await page.evaluate(()=>window.serviceCalls[0]);assert.equal(saved.draft.name,'Deluxe pedi');assert.equal(saved.draft.category,'Specialty');assert.equal(saved.draft.imageEnabled,true);assert.equal(saved.draft.priceIsStarting,true);assert.match(saved.draft.imagePath,/webp$/);assert.equal((await page.evaluate(()=>window.uploaded)).salon,'salon-a');assert.equal(saved.draft.onlineBookingEnabled,true);assert.deepEqual(saved.draft.bookingStaffIds,['anna','new-staff']);assert.equal(saved.salon,'salon-a');await drawer.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('button',{name:'New service',exact:true}).click();await drawer.getByRole('switch',{name:'Enable online booking for new service'}).click();await drawer.locator('summary').filter({hasText:/^Staff/}).click();assert.equal(await drawer.getByRole('checkbox',{name:/Mia/}).count(),1,'staff created before service save remains available after reopening');await page.evaluate(()=>window.render(false));await page.waitForFunction(()=>!document.querySelector('.service-create-staff button'));assert.equal(await drawer.getByRole('button',{name:'+ Create staff',exact:true}).count(),0);assert.deepEqual(errors,[]);
 await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
 await page.getByRole('button', { name: 'New service', exact: true }).click();
 assert.equal(await draftName.inputValue(), '', 'explicit Cancel clears the new-service draft');
 await drawer.getByRole('button', { name: 'Cancel', exact: true }).click();
 await page.evaluate(() => window.render(false, true, 'pedi'));
 await page.getByRole('heading', { name: 'Spa pedi', exact: true }).waitFor();
 await page.evaluate(() => window.render(false, true, 'mani'));
 await page.getByRole('heading', { name: 'Basic manicure', exact: true }).waitFor();
 assert.equal(await page.getByRole('button', { name: 'Close Spa pedi', exact: true }).count(), 0, 'a new exact-service link switches the open editor in place');
 await page.evaluate(() => window.render(false, true, null));
 await page.getByRole('region', { name: 'Service details' }).waitFor({ state: 'hidden' });
 await page.evaluate(() => window.render(false, true, 'mani'));
 await page.getByRole('heading', { name: 'Basic manicure', exact: true }).waitFor();
 await page.evaluate(() => window.render(false, true, 'removed-service'));
 await page.getByText('This service is no longer available in this salon.', { exact: true }).waitFor();
 assert.equal(await page.evaluate(() => window.serviceCalls.length), 1, 'opening service links does not mutate the fixture');
 await page.evaluate(() => { window.succeedService = true; window.render(false, true, null); });
 await page.getByRole('button', { name: 'New service', exact: true }).click();
 await draftName.fill('Saved service');
 await drawer.getByRole('button', { name: 'Create service', exact: true }).click();
 await page.getByRole('heading', { name: 'Saved service', exact: true }).waitFor();
 await drawer.waitFor({ state: 'hidden' });
 assert.equal(await page.evaluate(() => window.serviceCalls.length), 2);

 assert.deepEqual(errors, []);
 }finally{await browser.close();}
});
