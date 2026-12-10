import test from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {chromium,webkit} from 'playwright-core';import {readFileSync,mkdirSync} from 'node:fs';
test('shared picker saves IDs, POS toggles extras, Settings fields remain visible on desktop and phone',{timeout:90000},async()=>{
 const fixture=`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{ServicesManager}from'./app/services/services-manager';import{ServiceCatalog}from'./app/pos/service-catalog';import{setPortableServiceAddOns}from'./lib/portable-service-preference';import{Field}from'./app/settings/direct-settings-ui';import{PosRapidMobileBridge}from'./app/pos/pos-rapid-mobile-bridge';
 window.calls=[];window.orders=[];const item={salon_id:'salon',description:'',is_active:true,online_booking_enabled:true,addOnServiceIds:[],bookingStaffIds:['anna'],readiness:{ready:true,needsSetup:false,reasons:[],bookingStaffCount:0,eligibleBookingStaffCount:0}};
 const services=[{...item,id:'pedi',bookingStaffIds:['offline'],addOnServiceIds:['gel'],add_on_service_ids:['gel'],name:'Spa pedi',category:'Pedicure',base_price:40,duration_minutes:45},{...item,id:'gel',booking_parent_service_id:'pedi',name:'Gel polish',category:'Add-ons',base_price:15,duration_minutes:10}];
 services.push({...item,id:'wax',name:'Eyebrow wax',category:'Waxing',base_price:10,duration_minutes:10},{...item,id:'loop',name:'Circular service',category:'Services',base_price:5,duration_minutes:5,addOnServiceIds:['pedi']});
 const data={canManage:true,salonId:'salon',addOnLinks:[],staff:[{id:'offline',displayName:'Offline Anna',bookingReady:false,isActive:true,onlineBookingEnabled:false},{id:'anna',displayName:'Anna',isActive:true,onlineBookingEnabled:true,bookingReady:true}],services};
 function App(){const[show,setShow]=useState(true);window.rapidPreferences={showAddOns:show,showServices:true};return <><div className="settings-hub settings-style" id="fields"><Field label="Display name" name="display_name"/><Field label="Email" name="email" type="email"/></div><div id="catalog"><button onClick={()=>{setPortableServiceAddOns(!show);setShow(!show)}}>Toggle add-ons</button><ServiceCatalog compact selectedId="pedi" services={services} preferences={{serviceCategoriesEnabled:false,serviceCategoryColors:{},showAddOns:show}} onSelect={()=>{}}/></div><ServicesManager data={data} expectedSalonId="salon" embedded initialServiceId={new URLSearchParams(location.search).get("service")}/><div id="rapid"><PosRapidMobileBridge services={services} staff={[]}/><div data-pos-rapid-engine><div data-pos-receipt-line><span data-pos-receipt-line-service>Receipt service</span><span data-pos-receipt-line-staff>Anna</span><span data-pos-receipt-line-price>$40</span></div></div></div></>};createRoot(document.getElementById('root')).render(<App/>);`;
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
    '@/app/services/actions':`export async function createServiceBookingStaffAction(){return{ok:false,error:'Not expected'}}export async function uploadServiceImageAction(){return{ok:false,error:"Not expected"}}export async function saveServiceConfigsAction(configs,salon,order){window.calls.push(configs);window.orders.push(order);return{ok:true,serviceIds:configs.map(x=>x.serviceId),message:'Service saved.'}}export const createServiceAction=async()=>({ok:true,serviceIds:['new']});`,
  };

 const built=await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,jsx:'automatic',outdir:'fixture',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const css=['components/settings-style.css','app/settings/settings-hub.css','app/services/services.css','app/pos/adaptive-pos-workspace.css'].map(p=>readFileSync(p,'utf8')).join('\n')+'\n'+(built.outputFiles.find(p=>p.path.endsWith('.css'))?.text??'');
 const browser=process.env.TEST_WEBKIT ? await webkit.launch({headless:true}) : await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH,headless:true});
 try{const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route("https://fixture.test/**",route=>route.fulfill({contentType:"text/html",body:`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{font-family:Arial;margin:0}#fields{max-width:900px}#fields label{display:grid;gap:8px;margin-bottom:16px}${css}</style></head><body><div id="root"></div></body></html>`}));await page.goto("https://fixture.test/settings?section=salon-salon-services&service=pedi");
 await page.addScriptTag({content:built.outputFiles.find(x=>x.path.endsWith('.js')).text});
 const chosenDetail = page.getByRole("region", { name: "Service details" });
 const addOnsFold = chosenDetail.locator("summary").filter({ hasText: /^Add-ons/ });
 await chosenDetail.getByText("Select a staff member who accepts online bookings so customers can book this service.").waitFor();
 await addOnsFold.click();
 const picker = chosenDetail.locator(".service-addon-picker");
 const single = picker.getByRole("tab", { name: "Choose one add-on" });
 const multiple = picker.getByRole("tab", { name: "Choose multiple add-ons" });
 assert.equal(await single.getAttribute("aria-selected"), "true");
 await single.press("ArrowRight");
 assert.equal(await multiple.getAttribute("aria-selected"), "true");
 assert.equal(await picker.getByRole("searchbox").count(), 1);
 assert.equal(await picker.getByRole("checkbox", { name: /Spa pedi/ }).count(), 0);
 assert.equal(await picker.getByRole("checkbox", { name: /Circular service/ }).isDisabled(), true);
 assert.equal(await picker.getByRole("checkbox", { name: /Gel polish/ }).isChecked(), true);

 const serviceCategory = chosenDetail.getByRole("combobox", { name: "Category", exact: true });
 await serviceCategory.selectOption({ label: "Add-ons" });
 await serviceCategory.selectOption({ label: "Pedicure" });
 await addOnsFold.click();
 await multiple.click();
 assert.equal(await picker.getByRole("checkbox", { name: /Gel polish/ }).isChecked(), true, "previewing a category change does not drop existing add-on links");
 await picker.getByRole("checkbox", { name: /Eyebrow wax/ }).check();
 assert.equal(await page.getByRole('button',{name:'Save',exact:true}).count(),1,'the detail shows a single Save');await page.getByRole('button',{name:'Save',exact:true}).click();await page.waitForFunction(()=>window.calls.length===1);
 const [saved]=await page.evaluate(()=>window.calls[0]);assert.deepEqual(saved.addOnServiceIds,['gel','wax']);assert.equal(saved.bookingAddOns,undefined,'no inline clones submitted');
 const settings = page.locator("main.services-compact");
 const details = settings.getByRole("region", { name: "Service details" });
 const settingsCatalog = settings.getByRole("region", { name: "Salon services" });
 await settingsCatalog.waitFor();
 assert.equal(await details.isVisible(), true, "Windows retains catalog beside Service details");
 await page.setViewportSize({ width: 390, height: 844 });
 assert.equal(await settingsCatalog.isVisible(), false, "phone detail uses the full available width");
 await details.getByRole("button", { name: "Back to services" }).click();
 await settingsCatalog.waitFor();
 assert.equal(new URL(page.url()).searchParams.has("service"), false, "closing an exact link leaves a reloadable catalog URL");
 const openService = settingsCatalog.getByRole("button", { name: "Edit Spa pedi" });
 await openService.click();
 assert.equal(new URL(page.url()).searchParams.get("service"), "pedi");
 const name = details.getByRole("textbox", { name: "Name", exact: true });
 await name.fill("Draft name");
 await page.goBack();
 await settingsCatalog.waitFor();
 assert.equal(await details.isVisible(), false, "browser Back returns to the phone catalog");
 await settingsCatalog.getByRole("button", { name: "Edit Draft name" }).click();
 assert.equal(await name.inputValue(), "Draft name", "Back preserves the service draft");
 await details.getByRole("button", { name: "Cancel", exact: true }).click();
 await openService.waitFor();
 assert.equal(await page.evaluate(() => window.calls.length), 1, "Back and Cancel never save");
 await settings.getByRole("button", { name: "Preview booking" }).click();
 const preview = settings.getByRole("dialog", { name: "Booking preview" });
 await preview.getByText("Eyebrow wax", { exact: true }).waitFor();
 assert.equal(await preview.getByText("Spa pedi", { exact: true }).count(), 0, "no eligible staff keeps the service out of preview");
 assert.equal(await preview.getByText("Gel polish", { exact: true }).count(), 0, "a ready parent-owned add-on is not a standalone booking");
 await preview.getByRole("button", { name: "Close preview" }).click();

 const search = settings.getByRole("searchbox", { name: "Search services" });
 await search.fill("Spa");
 await settings.getByRole("button", { name: "Arrange categories & services" }).click();
 assert.equal(await settings.getByRole("button", { name: "Drag Gel polish" }).count(), 0, "the arranger omits the child excluded by the save transaction");
 await settings.getByRole("button", { name: "Drag Eyebrow wax" }).waitFor();
 await settings.getByRole("button", { name: "Close arranging" }).click();
 assert.equal(await search.inputValue(), "Spa", "arranging restores the previous search");

 await settings.getByRole("button", { name: "Select to move category…" }).click();
 await settings.getByRole("checkbox", { name: "Select all visible services" }).check();
 await search.fill("Eyebrow");
 await settings.getByText("selected outside these results").waitFor();
 await settings.getByRole("combobox", { name: "Destination category" }).selectOption({ label: "Waxing" });
 await settings.getByRole("button", { name: "Review move" }).click();
 assert.match(await settings.locator(".service-bulk-review ul").innerText(), /Spa pedi/);
 assert.equal(await page.evaluate(() => window.calls.length), 1, "previewing a move does not write it");
 await settings.getByRole("button", { name: "Save move" }).click();
 await page.waitForFunction(() => window.calls.length === 2);
 const move = await page.evaluate(() => ({ configs: window.calls[1], order: window.orders[1] }));
 assert.deepEqual(move.configs.map(config => [config.serviceId, config.category]), [["pedi", "Waxing"]]);
 assert.deepEqual(move.order.expected.map(row => row.serviceId).sort(), ["loop", "pedi", "wax"]);
 assert.deepEqual(move.order.next.map(row => row.serviceId).sort(), ["loop", "pedi", "wax"]);

 await search.fill("");
 await openService.click();
 await name.fill("Unrelated service draft");
 await details.getByRole("button", { name: "Back to services" }).click();
 async function arrangePedicure() {
   await settings.getByRole("button", { name: "Arrange categories & services" }).click();
   await settings.getByRole("button", { name: "Move Pedicure down" }).click();
 }
 await arrangePedicure();
 await settings.locator(".services-save-bar").getByRole("button", { name: "Cancel", exact: true }).click();
 await settingsCatalog.getByRole("button", { name: "Edit Unrelated service draft" }).waitFor();
 assert.equal(await page.evaluate(() => window.calls.length), 2, "cancelling arrangement retains unrelated drafts without writing");
 await arrangePedicure();
 await settings.getByRole("button", { name: "Save order", exact: true }).click();
 await page.waitForFunction(() => window.calls.length === 3);
 assert.deepEqual(await page.evaluate(() => window.calls[2]), [], "pure order save has no unrelated service configs");
 await settingsCatalog.getByRole("button", { name: "Edit Unrelated service draft" }).waitFor();

 await settings.getByRole("button", { name: "Arrange categories & services" }).click();
 await settings.locator('[data-order-service="pedi"] summary').click();
 await settings.getByRole("combobox", { name: "Category for Spa pedi", exact: true }).selectOption({ label: "Waxing" });
 await settings.getByRole("button", { name: "Save order", exact: true }).click();
 await page.waitForFunction(() => window.calls.length === 4);
 const arrangedMove = await page.evaluate(() => ({ configs: window.calls[3], order: window.orders[3] }));
 assert.deepEqual(arrangedMove.configs.map(config => [config.serviceId, config.category, config.name]), [["pedi", "Waxing", "Spa pedi"]], "arranged category and positions save together without the same item's unrelated name draft");
 assert.equal(arrangedMove.order.next.find(row => row.serviceId === "pedi").category, "Waxing");
 await settingsCatalog.getByRole("button", { name: "Edit Unrelated service draft" }).waitFor();
 const catalog=page.locator('#catalog');assert.equal(await catalog.getByRole('button',{name:/Gel polish/}).count(),1);await catalog.getByText('Toggle add-ons').click();assert.equal(await catalog.getByRole('button',{name:/Gel polish/}).count(),0);assert.equal(await catalog.getByRole('button',{name:/Spa pedi/}).count(),1);await catalog.getByText('Toggle add-ons').click();assert.equal(await catalog.getByRole('button',{name:/Gel polish/}).count(),1);
 mkdirSync('artifacts/services-addons-settings-20261128',{recursive:true});
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});const field=page.getByLabel('Display name',{exact:true});await field.fill('Anna');assert.equal(await field.inputValue(),'Anna');const style=await field.evaluate(e=>{const s=getComputedStyle(e);return{border:s.borderTopWidth,align:s.textAlign,height:e.getBoundingClientRect().height,font:s.fontSize}});assert.equal(style.border,'1px');assert.equal(style.align,'left');assert.ok(style.height>=44);assert.equal(style.font,'16px');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:'artifacts/services-addons-settings-20261128/fields-'+width+'.png',fullPage:true});}
 await page.locator('[data-pos-rapid-total]').click();await page.getByRole('dialog').getByRole('button',{name:'Receipt service',exact:true}).click();
 const rapid=page.getByRole('dialog');assert.equal(await rapid.getByRole('button',{name:/Gel polish/}).count(),0,'replacement picker retains the shipped main-service-only behavior');assert.equal(await rapid.getByRole('button',{name:/Spa pedi/}).count(),1);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
