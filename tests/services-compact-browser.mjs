import test from 'node:test';
import nodeAssert from 'node:assert/strict';
import {build} from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {chromium} from 'playwright-core';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
import sharp from 'sharp';
import {fixture} from '../qa-evidence/services-compact/fixture.mjs';

const output='qa-evidence/services-compact';
let assertionCount=0;
const assert=new Proxy(nodeAssert,{get(target,key){const value=target[key];return typeof value==='function'?(...args)=>{assertionCount++;return value(...args);}:value;}});
const browserPath=process.env.TEST_BROWSER_PATH ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const stubs={
 '@/components/workspace-language':`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>s=>s;`,
 '@/components/contextual-support':`export const ContextualSupport=()=>null;`,
 'next/navigation':`export const usePathname=()=>'/settings/services';export const useSearchParams=()=>new URLSearchParams();export const useRouter=()=>({refresh(){},replace(){}});`,
 '@/app/services/actions':`export const saveServiceConfigsAction=(...a)=>window.qaSave(...a);export const createServiceAction=(...a)=>window.qaCreate(...a);export const createServiceBookingStaffAction=(...a)=>window.qaStaff(...a);export const uploadServiceImageAction=(...a)=>window.qaUpload(...a);`,
 '@/app/settings/delete-unused-action':`export const deleteUnusedRecordAction=(...a)=>window.qaDelete(...a);`,
};

export async function startFixture(){
 const result=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NEXT_PUBLIC_SUPABASE_URL':'window.location.origin'},plugins:[{name:'offline-services-qa',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'qa-stub'}:undefined);b.onLoad({filter:/.*/,namespace:'qa-stub'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const globalCss=(await postcss([tailwind()]).process(readFileSync('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const js=result.outputFiles.find(x=>x.path.endsWith('.js')).text;
 const css=globalCss+'\n'+['components/settings-style.css','app/settings/settings-hub.css','app/settings/direct-settings.css','app/services/services.css'].map(path=>readFileSync(path,'utf8')).join('\n')+'\n'+(result.outputFiles.find(x=>x.path.endsWith('.css'))?.text??'')+`\n*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif;background:#fff}.qa-banner{height:88px;padding:22px 12px;font-size:11px;line-height:18px;border-bottom:1px solid #eee;color:#666}.qa-bottom-nav{position:fixed;z-index:20;bottom:0;left:0;right:0;height:60px;display:flex;align-items:center;justify-content:space-around;background:#fff;border-top:1px solid #ddd;font-size:12px}.qa-bottom-nav span:last-child{color:#d96d30}.settings-hub{max-width:1280px;margin:auto}`;
 const html=`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`;
 const photo=await sharp({create:{width:24,height:24,channels:3,background:'#d6eeea'}}).webp().toBuffer();
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);}else if(req.url==='/'||req.url==='/settings/services'){res.setHeader('Content-Type','text/html');res.end(html);}else if(req.url.startsWith('/storage/v1/object/public/service-images/')){res.setHeader('Content-Type','image/webp');res.end(photo);}else{res.statusCode=404;res.end('Local QA fixture only');}});
 await new Promise(resolve=>server.listen(Number(process.env.SERVICES_QA_PORT??0),'127.0.0.1',resolve));
 return{url:`http://127.0.0.1:${server.address().port}/settings/services`,close:()=>new Promise(resolve=>server.close(resolve))};
}

const row=(page,id)=>page.locator(`[data-order-service="${id}"]`);
const names=(page,key)=>page.locator(`[data-order-category="${key}"] .service-row__name strong`).allTextContents();
const pause=()=>new Promise(resolve=>setTimeout(resolve,100));

async function openMenu(page){await page.getByRole('button',{name:/Service actions|More service|Catalog actions|More actions/i}).first().click();}
async function arrange(page){await openMenu(page);await page.getByRole('button',{name:/Arrange categories/i}).click();}
async function reset(page,flags={}){await page.evaluate(flags=>{window.qaReset(flags);window.scrollTo(0,0);},flags);await pause();}
async function screenshot(page,name){await page.screenshot({path:`${output}/screenshots/${name}.png`,fullPage:true});}
async function viewportShot(page,name){await page.screenshot({path:`${output}/screenshots/${name}-viewport.png`});}
async function noOverflow(page){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no page horizontal overflow');}
async function pointerDrag(page,context,touch,source,target,onLift){
 const a=await source.boundingBox(),b=await target.boundingBox();
 assert.ok(a&&b,'drag source and destination are visible');
 const start={x:a.x+a.width/2,y:a.y+a.height/2},lift={x:start.x+35,y:start.y-24},end={x:b.x+b.width/2,y:b.y+b.height/2};
 const cdp=touch?await context.newCDPSession(page):null;
 const move=async(point,type='move')=>cdp?cdp.send('Input.dispatchTouchEvent',{type:type==='start'?'touchStart':type==='end'?'touchEnd':type==='cancel'?'touchCancel':'touchMove',touchPoints:type==='end'||type==='cancel'?[]:[{...point,id:1}]}):type==='start'?page.mouse.move(point.x,point.y).then(()=>page.mouse.down()):type==='end'?page.mouse.up():type==='cancel'?page.keyboard.press('Escape'):page.mouse.move(point.x,point.y,{steps:6});
 await move(start,'start');await move(lift);await page.locator('.services-drag-ghost').waitFor();
 writeFileSync(`${output}/drag-coordinates-${touch?'touch':'mouse'}.json`,JSON.stringify({start,lift,end,metrics:await page.evaluate(()=>({scrollY,innerHeight,innerWidth,visualViewport:{width:visualViewport.width,height:visualViewport.height,offsetTop:visualViewport.offsetTop,pageTop:visualViewport.pageTop,scale:visualViewport.scale},ghost:document.querySelector('.services-drag-ghost')?.getBoundingClientRect().toJSON()}))},null,2));
 await onLift?.({move,start,lift,end});
 await move(end);await move(end,'end');await cdp?.detach();
}

test('compact Services actual components preserve draft, validation, selection, CRUD boundaries and tactile arranging',{skip:!browserPath,timeout:180000},async()=>{
 mkdirSync(`${output}/screenshots`,{recursive:true});
 const fixture=await startFixture(),browser=await chromium.launch({executablePath:browserPath,headless:true});
 const evidence=[];
 try{
  for(const device of [{name:'iphone',width:390,height:844,touch:true},{name:'desktop',width:1440,height:1000,touch:false}]){
   const assertionsBefore=assertionCount;
   const context=await browser.newContext({viewport:{width:device.width,height:device.height},isMobile:device.touch,hasTouch:device.touch});
   const page=await context.newPage();page.setDefaultTimeout(7000);
   const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>{if(new URL(route.request().url()).hostname==='127.0.0.1')return route.continue();external.push(route.request().url());return route.abort();});
   await page.goto(fixture.url);await row(page,'wax').waitFor();
   await noOverflow(page);
   const density=await page.evaluate(()=>({top:document.querySelector('.services-page').getBoundingClientRect().top,first:document.querySelector('.service-row').getBoundingClientRect().top}));
   await screenshot(page,`${device.name}-list`);
   await viewportShot(page,`${device.name}-list`);
   await page.locator('[data-order-category="Nail Services"] .services-category__title').click();
   await page.locator('[data-order-category="Pedicure"] .services-category__title').click();
   await page.locator('[data-order-category="Add-ons"] .services-category__title').click();
   await page.locator('[data-order-category="Other"] .services-category__title').click();
   assert.equal(await row(page,'mani').count(),0);
   await screenshot(page,`${device.name}-collapsed`);
   writeFileSync(`${output}/${device.name}-density.json`,JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('.services-page,.services-page__content,.services-compact-header,.services-compact-search,.services-list,.services-list__rows,.services-category,.services-category__header,.service-row')].slice(0,12).map(e=>({className:e.className,top:e.getBoundingClientRect().top,height:e.getBoundingClientRect().height,style:{padding:getComputedStyle(e).padding,margin:getComputedStyle(e).margin,gap:getComputedStyle(e).gap,background:getComputedStyle(e).background}}))),null,2));
   writeFileSync(`${output}/${device.name}-search-style.json`,JSON.stringify(await page.evaluate(()=>{const input=document.querySelector('.services-search input'),matches=[];function visit(rules){for(const rule of rules){if(rule.selectorText&&input.matches(rule.selectorText)&&(rule.style.padding||rule.style.paddingLeft||rule.style.minHeight))matches.push({selector:rule.selectorText,padding:rule.style.padding,paddingLeft:rule.style.paddingLeft,important:rule.style.getPropertyPriority('padding'),minHeight:rule.style.minHeight});if(rule.cssRules)visit(rule.cssRules);}}for(const sheet of document.styleSheets)visit(sheet.cssRules);return{computed:{padding:getComputedStyle(input).padding,height:getComputedStyle(input).height,minHeight:getComputedStyle(input).minHeight},matches};}),null,2));
   const searchStyle=await page.locator('.services-search input').evaluate(e=>({paddingLeft:parseFloat(getComputedStyle(e).paddingLeft),height:e.getBoundingClientRect().height}));assert.ok(searchStyle.paddingLeft>=32,'search text clears search icon');assert.ok(searchStyle.height<=40,'search keeps compact height');
   assert.equal(await page.getByRole('button',{name:'Back to categories',exact:true}).count(),0);
   await screenshot(page,`${device.name}-list`);

   await openMenu(page);await screenshot(page,`${device.name}-menu`);
   await page.keyboard.press('Tab');
   await page.keyboard.press('Tab');
   assert.equal(await page.getByRole('button',{name:'Arrange categories & services',exact:true}).evaluate(e=>e===document.activeElement),true,'native actions popover supports keyboard traversal');
   await page.keyboard.press('Escape');
   assert.equal(await page.getByRole('button',{name:/Arrange categories/i}).isVisible().catch(()=>false),false,'Escape dismisses menu');
   await openMenu(page);await page.locator('.qa-banner').click();
   assert.equal(await page.getByRole('button',{name:/Arrange categories/i}).isVisible().catch(()=>false),false,'outside click dismisses menu');

   // Actual edit form, with only backend actions mocked.
   await page.getByRole('button',{name:'Edit Strip Lashes',exact:true}).click();
   const editor=row(page,'strip').locator('.service-editor');
   const name=editor.getByLabel(/^Name\s*:?$/);await name.fill('Strip Lashes updated');
   const category=editor.getByLabel(/^Category\s*:?$/);await category.click();await category.press('ControlOrMeta+A');await category.pressSequentially('Specialty',{delay:25});
   assert.equal(await category.inputValue(),'Specialty','category typing keeps every character');
   assert.equal(await category.evaluate(e=>e===document.activeElement),true,'category keeps focus while typing');
   await name.click();
   const line=await name.evaluate(input=>{const label=input.closest('label');return{input:input.getBoundingClientRect().toJSON(),label:label.querySelector('span').getBoundingClientRect().toJSON()};});
   assert.ok(Math.abs(line.input.y-line.label.y)<20,'field labels share the input row');
   assert.ok(line.input.x>line.label.x,'input is to the right of label');
   assert.equal(await page.locator('.services-save-bar').count(),1);
   assert.equal(await editor.getByRole('button',{name:/^Save/}).count(),0,'one save location, no per-row duplicate');
   await screenshot(page,`${device.name}-edit`);
   await viewportShot(page,`${device.name}-edit`);
   await editor.locator('summary').filter({hasText:'Description & photo'}).click();
   const description=editor.getByLabel(/^Description\s*:/);await description.fill('A revised description retained in the service draft.');
   await editor.getByRole('switch',{name:'Show service photo',exact:true}).check();
   const sample=await sharp({create:{width:24,height:24,channels:3,background:'#d6eeea'}}).png().toBuffer();
   await page.evaluate(()=>window.qaFlags.failUpload=true);
   await editor.getByLabel('Upload service photo',{exact:true}).setInputFiles({name:'qa-photo.png',mimeType:'image/png',buffer:sample});
   await editor.getByText('QA upload failed.',{exact:true}).waitFor();
   assert.equal(await name.inputValue(),'Strip Lashes updated');
   await page.evaluate(()=>window.qaFlags.failUpload=false);
   await editor.getByLabel('Upload service photo',{exact:true}).setInputFiles({name:'qa-photo.png',mimeType:'image/png',buffer:sample});
   await editor.locator('.service-photo').waitFor();await page.waitForFunction(()=>document.querySelector('.service-photo')?.naturalWidth>0);
   await editor.locator('summary').filter({hasText:'Description & photo'}).click();
   await editor.locator('summary').filter({hasText:'Description & photo'}).click();
   assert.equal(await description.inputValue(),'A revised description retained in the service draft.');
   assert.equal(await editor.getByRole('switch',{name:'Show service photo',exact:true}).isChecked(),true);
   await editor.locator('summary').filter({hasText:/^Staff/}).click();
   await editor.getByRole('checkbox',{name:/Anna/}).uncheck();
   await editor.locator('summary').filter({hasText:/^Staff/}).click();await editor.locator('summary').filter({hasText:/^Staff/}).click();
   assert.equal(await editor.getByRole('checkbox',{name:/Anna/}).isChecked(),false);
   assert.equal(await editor.getByRole('checkbox',{name:/Inactive staff/}).isDisabled(),true);
   await editor.getByRole('checkbox',{name:/Anna/}).check();
   await editor.locator('summary').filter({hasText:/^Add-ons/}).click();
   const addons=editor.locator('.service-addon-picker');
   assert.equal(await addons.getByRole('checkbox',{name:/Circular option/}).isDisabled(),true,'existing cycle gate intact');
   assert.equal(await addons.getByRole('checkbox',{name:/Gel polish/}).isChecked(),true,'existing selected addon retained');
   const single=addons.locator('fieldset').filter({hasText:'Choose one add-on'});
   await single.getByRole('button',{name:'+ Create new add-on',exact:true}).click();
   await single.getByLabel('New add-on name',{exact:true}).fill('QA extra');
   await single.getByRole('button',{name:'Add to service',exact:true}).click();
   assert.equal(await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='save'||c.kind==='create').length),0,'draft addon does not save the service');
   await single.getByRole('button',{name:'Remove new add-on QA extra',exact:true}).click();
   await screenshot(page,`${device.name}-edit-children`);
   await page.getByRole('button',{name:/Close Strip Lashes updated/}).click();
   await page.getByRole('button',{name:/Edit Strip Lashes updated/}).click();
   assert.equal(await row(page,'strip').getByLabel(/^Name\s*:?$/).inputValue(),'Strip Lashes updated','closing editor preserves draft');
   await page.evaluate(()=>window.qaFlags.failSave=true);
   await page.locator('.services-save-bar').getByRole('button',{name:/^Save/}).click();
   await page.getByText('QA save failed. Your changes are still here.',{exact:true}).first().waitFor();
   assert.equal(await row(page,'strip').getByLabel(/^Name\s*:?$/).inputValue(),'Strip Lashes updated');
   await page.evaluate(()=>window.qaFlags.failSave=false);
   await page.locator('.services-save-bar').getByRole('button',{name:/^Save/}).click();
   await page.waitForFunction(()=>!document.querySelector('.services-save-bar'));
   const saved=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='save').at(-1));
   assert.equal(saved.salon,'qa-salon');assert.equal(saved.configs[0].name,'Strip Lashes updated');assert.equal(saved.configs[0].category,'Specialty');assert.equal(saved.configs[0].imageEnabled,true);assert.match(saved.configs[0].imagePath,/\.webp$/);assert.deepEqual(saved.configs[0].addOnServiceIds,['gel']);
   assert.equal(saved.order.next.find(s=>s.serviceId==='strip').category,'Specialty','existing order contract matches edited category');

   await reset(page);await openMenu(page);await page.getByRole('button',{name:'Select to move category…',exact:true}).click();
   await page.getByLabel('Select Strip Lashes',{exact:true}).check();
   await page.getByLabel('Destination category',{exact:true}).selectOption('Nail Services');
   await page.getByRole('button',{name:'Move',exact:true}).click();
   assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'bulk move remains draft until shared save');
   await page.locator('.services-save-bar').getByRole('button',{name:'Save',exact:true}).click();
   assert.equal((await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='save').at(-1))).configs[0].category,'Nail Services');

   // Moving into the existing Add-ons category applies the same draft cleanup as the category field.
   await reset(page);await page.getByRole('button',{name:'Edit Strip Lashes',exact:true}).click();
   await row(page,'strip').locator('summary').filter({hasText:/^Add-ons/}).click();
   const one=row(page,'strip').locator('.service-addon-picker fieldset').filter({hasText:'Choose one add-on'});
   await one.getByRole('button',{name:'+ Create new add-on',exact:true}).click();await one.getByLabel('New add-on name',{exact:true}).fill('Pending extra');await one.getByRole('button',{name:'Add to service',exact:true}).click();
   await openMenu(page);await page.getByRole('button',{name:'Select to move category…',exact:true}).click();await page.getByLabel('Select Strip Lashes',{exact:true}).check();await page.getByLabel('Destination category',{exact:true}).selectOption('Add-ons');await page.getByRole('button',{name:'Move',exact:true}).click();
   await page.locator('.services-save-bar').getByRole('button',{name:'Save',exact:true}).click();
   const addonMove=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='save').at(-1));assert.equal(addonMove.configs[0].category,'Add-ons');assert.deepEqual(addonMove.configs[0].newAddOns,[]);assert.deepEqual(addonMove.configs[0].addOnServiceIds,[]);

   // Invalid drafts remain recoverable even if a filter hid the edited row.
   await reset(page);await page.getByRole('button',{name:'Edit Strip Lashes',exact:true}).click();await row(page,'strip').getByLabel(/^Name\s*:?$/).fill('');
   await page.getByRole('button',{name:'Service filters',exact:true}).click();const filters=page.getByRole('group',{name:'Service filters',exact:true});await filters.getByRole('combobox').first().selectOption('Nail Services');await page.locator('.qa-banner').click();
   await page.locator('.services-save-bar').getByRole('button',{name:'Save',exact:true}).click();
   const invalidName=row(page,'strip').getByLabel(/^Name:/);await invalidName.waitFor({state:'visible'});assert.equal(await invalidName.isVisible(),true,'invalid row reopened after filtered save');assert.equal(await invalidName.inputValue(),'');await row(page,'strip').getByText('Service name is required.',{exact:true}).first().waitFor();assert.equal(await page.evaluate(()=>window.qaCalls.length),0,'client validation never calls mutation action');

   await reset(page);await page.getByRole('button',{name:'New service',exact:true}).click();
   const create=page.locator('.service-create-inline');await create.getByLabel('Name',{exact:true}).fill('QA new service');
   await create.getByLabel('Category',{exact:true}).selectOption('category:Pedicure');
   await create.getByLabel('Category',{exact:true}).selectOption('new');await create.getByLabel('New category name',{exact:true}).fill('Custom group');
   await create.getByRole('button',{name:'Cancel new category',exact:true}).click();assert.equal(await create.getByLabel('Category',{exact:true}).inputValue(),'category:Pedicure');
   await create.getByLabel('Category',{exact:true}).selectOption('new');await create.getByLabel('New category name',{exact:true}).fill('Custom group');
   await create.getByRole('switch',{name:'Enable online booking for new service',exact:true}).click();
   const staff=create.locator('.service-create-staff');
   if(!(await staff.isVisible()))await create.locator('summary').filter({hasText:/Staff/}).click();
   await staff.getByRole('checkbox',{name:/Kim/}).check();
   assert.equal(await staff.getByRole('checkbox',{name:/Offline staff/}).isDisabled(),true,'create staff readiness gate intact');
   await staff.getByRole('button',{name:'+ Create staff',exact:true}).click();
   await staff.getByLabel('Staff display name',{exact:true}).fill('Mia');
   await page.evaluate(()=>window.qaFlags.failStaff=true);
   await staff.getByRole('button',{name:'Create and select staff',exact:true}).click();await staff.getByRole('alert').waitFor();
   assert.equal(await create.getByLabel('Name',{exact:true}).inputValue(),'QA new service');
   await page.evaluate(()=>window.qaFlags.failStaff=false);
   await staff.getByRole('button',{name:'Create and select staff',exact:true}).click();await staff.getByRole('checkbox',{name:/Mia/}).waitFor();
   assert.equal(await staff.getByRole('checkbox',{name:/Mia/}).isChecked(),true);
   assert.equal(await page.evaluate(()=>window.qaCalls.some(c=>c.kind==='create')),false);
   await screenshot(page,`${device.name}-create-staff`);
   await page.evaluate(()=>window.qaFlags.failCreate=true);
   await create.getByRole('button',{name:'Create service',exact:true}).click();await page.getByText('QA create failed. Your draft is still here.',{exact:true}).waitFor();
   assert.equal(await create.getByLabel('Name',{exact:true}).inputValue(),'QA new service');
   await page.evaluate(()=>window.qaFlags.failCreate=false);
   await create.getByRole('button',{name:'Create service',exact:true}).click();
   await page.waitForFunction(()=>!document.querySelector('.service-create-inline'));
   const created=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='create').at(-1));
   assert.equal(created.salon,'qa-salon');assert.equal(created.draft.name,'QA new service');assert.equal(created.draft.category,'Custom group');assert.deepEqual(created.draft.bookingStaffIds,['kim','created-staff']);

   await reset(page);
   await openMenu(page);await page.getByRole('button',{name:/Select.*delete/i}).click();
   await page.getByLabel('Select Strip Lashes',{exact:true}).check();
   await page.getByRole('button',{name:/Delete selected \(1\)|Delete service/}).first().click();
   await page.getByRole('alertdialog',{name:'Confirm service deletion'}).waitFor();
   await screenshot(page,`${device.name}-delete-confirmation`);
   await page.getByRole('alertdialog').getByRole('button',{name:'Cancel',exact:true}).click();
   assert.equal(await page.getByRole('alertdialog').count(),0);assert.equal(await page.evaluate(()=>window.qaCalls.some(c=>c.kind==='delete'&&c.confirmed)),false,'cancel never confirms deletion');

   await reset(page);await arrange(page);
   await page.getByRole('button',{name:'Move Nail Services up',exact:true}).click();
   assert.equal((await page.locator('.services-category__title strong').allTextContents())[0],'Nail Services');
   await page.locator('.services-save-bar').getByRole('button',{name:/Discard|Cancel/}).click();
   assert.equal((await page.locator('.services-category__title strong').allTextContents())[0],'Beauty Services');
   await arrange(page);
   const drag=page.getByRole('button',{name:'Drag Strip Lashes',exact:true}),target=row(page,'wax'),ghost=page.locator('.services-drag-ghost');
   await pointerDrag(page,context,device.touch,drag,target,async({move,lift})=>{
    assert.match(await ghost.textContent(),/Strip Lashes/);assert.match(await ghost.textContent(),/15/);
    const before=await ghost.boundingBox();await move({x:lift.x+15,y:lift.y-15});await page.waitForTimeout(40);const after=await ghost.boundingBox();
    assert.ok(after.x>before.x+10&&after.y<before.y-10,'entire row follows finger/pointer');
    assert.equal(await page.locator('.services-drag-source').count(),1,'original row provides a visible placeholder');
    await screenshot(page,`${device.name}-drag`);
   });
   assert.equal(await ghost.count(),0,'ghost removed after drop');
   assert.deepEqual((await names(page,'Beauty Services')).slice(0,2),['Strip Lashes','Eyebrow-Wax']);
   await page.locator('.services-save-bar').getByRole('button',{name:/^Save/}).click();
   const orderSave=await page.evaluate(()=>window.qaCalls.filter(c=>c.kind==='save').at(-1));
   assert.equal(orderSave.order.expected.length,8);assert.equal(orderSave.order.next.length,8);assert.deepEqual(orderSave.configs,[],'reorder submits existing ordering contract only');
   await reset(page);await arrange(page);
   await pointerDrag(page,context,device.touch,page.getByRole('button',{name:'Drag Nail Services',exact:true}),page.locator('[data-order-category="Beauty Services"] .services-category__header'));
   assert.equal((await page.locator('.services-category__title strong').allTextContents())[0],'Nail Services','category drag uses existing move callback');
   await page.locator('.services-save-bar').getByRole('button',{name:'Discard',exact:true}).click();
   await arrange(page);
   const cancelHandle=page.getByRole('button',{name:'Drag Strip Lashes',exact:true}),cancelBounds=await cancelHandle.boundingBox();
   await page.mouse.move(cancelBounds.x+10,cancelBounds.y+10);await page.mouse.down();await page.mouse.move(cancelBounds.x+40,cancelBounds.y-20,{steps:6});await ghost.waitFor();
   await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await ghost.count(),0);assert.equal(await page.locator('.services-save-bar').count(),0,'Escape cancels drag without changes');
   if(device.touch){
    const cdp=await context.newCDPSession(page),bounds=await cancelHandle.boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bounds.x+10,y:bounds.y+10,id:1}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:bounds.x+40,y:bounds.y-20,id:1}]});await ghost.waitFor();await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});await cdp.detach();assert.equal(await ghost.count(),0);assert.equal(await page.locator('.services-save-bar').count(),0,'touchcancel removes ghost and keeps order');
   }

   await reset(page,{readonly:true});assert.equal(await page.getByRole('button',{name:'New service',exact:true}).count(),0);await openMenu(page);assert.equal(await page.getByRole('button',{name:'Arrange categories & services',exact:true}).count(),0);await page.keyboard.press('Escape');
   await page.getByRole('button',{name:'View Strip Lashes',exact:true}).click();assert.equal(await row(page,'strip').getByLabel(/^Name\s*:?$/).isDisabled(),true);assert.equal(await row(page,'strip').getByRole('button',{name:'Delete service',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qaCalls.length),0);
   await reset(page,{pending:true});assert.equal(await page.locator('.service-row').count(),0);await page.getByText('Loading services…',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qaCalls.length),0);
   await reset(page);
   for(const size of [{width:320,height:568},{width:844,height:390}]){
    await page.setViewportSize(size);await noOverflow(page);
    await page.evaluate(()=>window.qaRename('strip','Dịch vụ nối mi tự nhiên và chăm sóc chuyên sâu với tên rất dài để kiểm tra xuống dòng'));
    await row(page,'strip').getByRole('button').first().click();
    await noOverflow(page);await screenshot(page,`${device.name}-${size.width}-long-name`);
    await reset(page);
   }
   await noOverflow(page);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   assert.ok(density.first-density.top<175,`first service after ${density.first-density.top}px of page chrome`);
   evidence.push({device:device.name,assertions:assertionCount-assertionsBefore,density,errors,externalRequests:external.length});
   await context.close();
  }
  writeFileSync(`${output}/browser-results.json`,JSON.stringify({status:'passed',assertions:assertionCount,scope:'Actual source components with synthetic local data and stubbed backend actions; no hosted/native/physical acceptance',evidence},null,2));
 }finally{await browser.close();await fixture.close();}
});
