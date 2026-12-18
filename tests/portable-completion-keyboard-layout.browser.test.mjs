import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {glassBrowserServer} from './helpers/portable-glass-browser.mjs';
import {posLayoutBrowserServer} from './helpers/portable-pos-layout-browser.mjs';
import {launchPortableTestBrowser,portableTestBrowserEngine as engine} from './helpers/portable-test-browser.mjs';
const output=`qa-evidence/portable-completion-20261215/keyboard-layout/${engine}`;fs.mkdirSync(output,{recursive:true});
let keyboardServer,deskServer,browser;
after(async()=>{await browser?.close();await keyboardServer?.close();await deskServer?.close()});
const browsers=async()=>browser??=await launchPortableTestBrowser();
const keyboards=async()=>keyboardServer??=await glassBrowserServer({entryPoint:'tests/helpers/portable-keyboard-completion-ui.tsx',apiResponse:()=>({body:{installed:false,view:{enabled:false}}})});
const desks=async()=>deskServer??=await posLayoutBrowserServer();
async function context(server,{windows=false,layout='current',viewport={width:1024,height:768},customer=false,deviceScaleFactor=1}={}){
 const context=await(await browsers()).newContext({viewport,deviceScaleFactor,hasTouch:true,serviceWorkers:'block'});
 await context.addInitScript(({windows,layout,customer})=>{
  window.__layoutFixtureOptions={productionShell:true,richCatalog:true,waitingCount:2,sharedDrafts:true,sharedCount:1};window.__layoutFixtureCustomer=customer;
  localStorage.setItem('reylumi:portable-pos-layout:v1',JSON.stringify({layout,showCategories:true}));
  if(windows)window.kingposDesktop={version:1,storage:{get:k=>localStorage.getItem(k),set:(k,v)=>localStorage.setItem(k,v),remove:k=>localStorage.removeItem(k)},operations:{list:async()=>[],checkpoint:async()=>0,save:async()=>{}},display:{open:async()=>{},pair:async()=>{},close:async()=>{}},updates:{state:async()=>({phase:'idle',currentVersion:'test',scheduledAt:null,version:'',message:''})},windowControls:{fullscreen:async()=>false,onFullscreen:()=>()=>{},menu(){}}};
 },{windows,layout,customer});
 const errors=[],external=[];await context.route('**/*',route=>{if(new URL(route.request().url()).origin===server.origin)return route.continue();if(route.request().resourceType()==='image')return route.fulfill({path:'public/images/nail-defaults/nails-01.webp',contentType:'image/webp'});external.push(route.request().url());return route.abort()});
 const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',error=>{errors.push(error.message);console.error(error.stack)});
 return{page,close:async()=>{assert.deepEqual(errors,[]);assert.deepEqual(external,[]);await context.close()}};
}
async function hit(locator){await locator.scrollIntoViewIfNeeded();const box=await locator.evaluate(node=>{const r=node.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{x:r.x,y:r.y,width:r.width,height:r.height,hit:target===node||node.contains(target)}});assert(box.width>=43.9&&box.height>=43.9,JSON.stringify(box));assert(box.hit,JSON.stringify(box));return box}
const phone=[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]];
const tablets=[[768,1024],[820,1180],[1024,1366]];
const matrix=[...phone.flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...tablets.flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...[ [900,650],[900,500],[1280,600],[1280,720],[1366,650],[1366,768],[1440,900],[1920,700],[1920,1080]].map(([width,height])=>({width,height}))];

test('keyboard preferences separate POS/customer, preserve caret and limits, restore native input and dismiss from Book',{timeout:60000},async()=>{
 const server=await keyboards();
 for(const windows of [false,true]){
  const{page,close}=await context(server,{windows});try{await page.goto(server.origin+'/?minimal=1');const pos=page.getByRole('switch',{name:'POS keyboard',exact:true}),customer=page.getByRole('switch',{name:'Customer keyboard',exact:true});assert.equal(await pos.getAttribute('aria-checked'),String(windows));assert.equal(await customer.getAttribute('aria-checked'),String(windows));
   if(!windows)await pos.click();await page.getByLabel('POS field',{exact:true}).click();const keyboard=page.getByRole('group',{name:'Touch keyboard'});await keyboard.getByRole('button',{name:'a',exact:true}).click();await keyboard.getByRole('button',{name:'b',exact:true}).click();await page.getByLabel('POS field',{exact:true}).evaluate(n=>n.setSelectionRange(1,1));await keyboard.getByRole('button',{name:'c',exact:true}).click();assert.equal(await page.locator('output').textContent(),'acb');await keyboard.getByRole('button',{name:'Backspace',exact:true}).click();assert.equal(await page.locator('output').textContent(),'ab');
   await page.getByLabel('POS field',{exact:true}).fill('123456789012');await keyboard.getByRole('button',{name:'z',exact:true}).click();assert.equal(await page.getByLabel('POS field',{exact:true}).inputValue(),'123456789012');await page.getByRole('button',{name:'Dismiss from Book'}).evaluate(n=>n.click());assert.equal(await keyboard.count(),0);await page.getByLabel('POS field',{exact:true}).click();await keyboard.waitFor();await pos.click();assert.equal(await keyboard.count(),0);assert.notEqual(await page.getByLabel('POS field',{exact:true}).getAttribute('inputmode'),'none');assert.equal(await customer.getAttribute('aria-checked'),String(windows));
  }finally{await close()}
 }
});

test('actual Customer phone/name flow uses only its app keyboard and fits the viewport matrix',{timeout:180000},async()=>{
 const server=await keyboards(),records=[];
 for(const viewport of matrix){const{page,close}=await context(server,{windows:true,viewport});try{
  await page.goto(server.origin+'/pos/customer-display');await page.getByLabel('Phone',{exact:true}).waitFor();assert.equal(await page.getByRole('group',{name:'Touch keyboard'}).count(),0);
  await page.getByLabel('Phone',{exact:true}).pressSequentially('2025550142');const name=page.getByLabel('Customer name',{exact:true});await name.waitFor();const keyboard=page.getByRole('group',{name:'Touch keyboard'});await keyboard.waitFor();assert.equal(await name.getAttribute('inputmode'),'none');assert.equal(await keyboard.getAttribute('data-touch-keyboard-kind'),'name');
  for(const letter of ['M','a','y','a']){const key=keyboard.getByRole('button',{name:letter,exact:true});if(!await key.count())await keyboard.getByRole('button',{name:'Shift',exact:true}).click();await keyboard.getByRole('button',{name:letter,exact:true}).click()}
  assert.equal(await name.inputValue(),'Maya');const nameBox=await name.boundingBox(),keyboardBox=await keyboard.boundingBox();assert(nameBox.y>=-1&&nameBox.y+nameBox.height<=keyboardBox.y+1,'name must remain above keyboard: '+JSON.stringify({viewport,nameBox,keyboardBox}));if([320,390,900].includes(viewport.width))await page.screenshot({path:`${output}/customer-keyboard-${viewport.width}x${viewport.height}.png`});const keys=await keyboard.locator('button').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>{const r=n.getBoundingClientRect();return{label:n.textContent,width:r.width,height:r.height,x:r.x,right:r.right,y:r.y,bottom:r.bottom}}));assert(keys.every(k=>k.width>=43.9&&k.height>=43.9&&k.x>=-1&&k.right<=viewport.width+1&&k.y>=-1&&k.bottom<=viewport.height+1),'app keyboard targets fit: '+JSON.stringify({viewport,keys}));
  await keyboard.getByRole('button',{name:'Done',exact:true}).click();await page.getByRole('button',{name:'Continue',exact:true}).click();await page.waitForFunction(()=>window.keyboardFixture.commands.some(c=>c.name==='phone'&&c.input.name==='Maya'));assert.equal(await page.getByRole('group',{name:'Touch keyboard'}).count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);records.push(viewport);
  if([320,390,820,900,1440].includes(viewport.width))await page.screenshot({path:`${output}/customer-${viewport.width}x${viewport.height}.png`});
 }finally{await close()}}
 fs.writeFileSync(`${output}/customer-viewports.json`,JSON.stringify(records,null,2));
});

test('Windows customer keyboard crosses only its narrow preference bridge and reports failed saves',{timeout:30000},async()=>{
 const server=await keyboards(),{page,close}=await context(server,{windows:true});try{
  await page.addInitScript(()=>{let value=null;const listeners=new Set();window.keyboardBridge={calls:[],fail:false,push(next){value=next;for(const f of listeners)f(next)}};Object.assign(window.kingposDesktop.display,{keyboard:async()=>value,onKeyboard:f=>{listeners.add(f);return()=>listeners.delete(f)},setKeyboard:async enabled=>{window.keyboardBridge.calls.push(enabled);if(window.keyboardBridge.fail)throw Error('disk full');window.keyboardBridge.push(enabled)}})});
  await page.goto(server.origin+'/?minimal=1');const pos=page.getByRole('switch',{name:'POS keyboard',exact:true}),customer=page.getByRole('switch',{name:'Customer keyboard',exact:true});assert.equal(await customer.getAttribute('aria-checked'),'true');await customer.click();assert.deepEqual(await page.evaluate(()=>window.keyboardBridge.calls),[false]);assert.equal(await pos.getAttribute('aria-checked'),'true');assert.equal(await customer.getAttribute('aria-checked'),'false');await page.evaluate(()=>window.keyboardBridge.push(true));await page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="Customer keyboard"]').getAttribute('aria-checked')==='true');await page.evaluate(()=>{window.keyboardBridge.fail=true});await customer.click();await page.getByRole('alert').waitFor();assert.equal(await customer.getAttribute('aria-checked'),'true');assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:device-input:v2:customer-keyboard')),null);
 }finally{await close()}
});

test('Current fixed keypad and Two touch entry retain checkout/benefits across viewport matrix',{timeout:240000},async()=>{
 const server=await desks(),records=[];
 for(const layout of ['current','two'])for(const viewport of matrix){const{page,close}=await context(server,{windows:true,layout,viewport,customer:true});try{
  await page.goto(server.origin+'/pos/portable');await page.locator('[data-pos-desk-root]').waitFor();await page.locator('[data-gift-pos]').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  const root=page.locator('[data-pos-desk-root]');assert.equal(await root.getAttribute('data-pos-layout'),layout);
  if(layout==='current'&&viewport.width>=768&&viewport.height>400){const keys=page.locator('[data-pos-fixed-number-keys] button');for(let i=0;i<await keys.count();i++)await hit(keys.nth(i));const before=await keys.first().boundingBox();await page.locator('[data-pos-amount-scroll]').evaluate(n=>{n.scrollTop=999});assert.equal((await keys.first().boundingBox()).y,before.y);assert.equal(await page.locator('[data-pos-amount-scroll]').evaluate(n=>n.scrollTop),0);for(const label of ['Reset','Submit'])await hit(page.locator('[data-pos-checkout-actions]').getByRole('button',{name:label,exact:true}));}
  if(layout==='two'){await page.locator('[data-pos-staff-grid]>button').first().scrollIntoViewIfNeeded();await page.locator('[data-pos-staff-grid]>button').first().click();await page.locator('[data-pos-staff-turn-board] [data-pos-service-tile]').first().scrollIntoViewIfNeeded();await page.locator('[data-pos-staff-turn-board] [data-pos-service-tile]').first().click();const amount=page.locator('[data-pos-two-line-price] input').first();await amount.click();const keyboard=page.getByRole('group',{name:'Touch keyboard'});await keyboard.waitFor();assert.equal(await keyboard.getAttribute('data-touch-keyboard-kind'),'numeric');await keyboard.getByRole('button',{name:'5',exact:true}).click();assert.match(await amount.inputValue(),/5/);const amountBox=await amount.boundingBox(),touchBox=await keyboard.boundingBox();assert(amountBox.y>=-1&&amountBox.y+amountBox.height<=touchBox.y+1,'cashier amount must stay above app keyboard: '+JSON.stringify({viewport,amountBox,touchBox}));await keyboard.getByRole('button',{name:'Done',exact:true}).click();}
  if(await page.locator('[data-pos-gift-launcher] summary').count()){await hit(page.locator('[data-pos-gift-launcher] summary'));await page.locator('[data-pos-gift-launcher] summary').click();await page.locator('[data-pos-gift-launcher] details[open]').waitFor();await page.locator('[data-pos-gift-launcher] summary').click();await hit(page.locator('[data-pos-rewards-launcher] summary'));}records.push({layout,...viewport});
  if([390,820,900,1440].includes(viewport.width))await page.screenshot({path:`${output}/${layout}-${viewport.width}x${viewport.height}.png`});
 }finally{await close()}}
 fs.writeFileSync(`${output}/pos-viewports.json`,JSON.stringify({passed:true,cases:records,limits:'Real React components with isolated navigation and synthetic read-only transport. Browser geometry does not certify native/physical-device behavior.'},null,2));
});

test('Current keypad grows on tablets without displacing checkout or the service grid on rotation', {timeout:60000}, async () => {
 const server = await desks();
 const {page, close} = await context(server, {customer:true});
 try {
  await page.goto(server.origin + '/pos/portable');
  const keys = page.locator('[data-pos-fixed-number-keys] > button');
  await page.locator('[data-gift-pos]').waitFor();
  assert.equal(await keys.count(), 12);
  await page.locator('[data-pos-staff-grid] > button').first().click();
  await page.locator('[data-pos-service-id$="802"]').first().click();
  await page.locator('[data-pos-current-input]').click();
  for (const name of ['4','5']) await page.locator('[data-pos-fixed-number-keys]').getByRole('button', {name,exact:true}).click();
  const amount = page.locator('[data-pos-current-input] p').last();
  // Minimum key height, digit size and catalog columns for each viewport.
  for (const [width,height,keyHeight,font,columns] of [
   [768,1024,68,23,2], [1024,768,64,22,4], [820,1180,68,23,2], [1180,820,68,23,4],
   [1024,1366,68,23,4], [1366,1024,62,22,5], [1280,720,60,21,4],
   [1440,900,52,19,6], [1920,1080,52,19,6], [884,611,52,19,3], [900,500,44,18,3], [768,401,44,18,2],
  ]) {
   await page.setViewportSize({width,height});
   await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
   assert.equal(await amount.textContent(), '$45');
   const metrics = await page.evaluate(() => {
    const root = document.querySelector('[data-pos-desk-root]');
    const numberKeys = [...root.querySelectorAll('[data-pos-fixed-number-keys] > button')];
    const rows = numberKeys.map(key => key.getBoundingClientRect().height);
    const panel = root.querySelector('[data-pos-amount-scroll]');
    const count = selector => getComputedStyle(root.querySelector(selector)).gridTemplateColumns.split(' ').length;
    const staff = root.querySelector('[data-pos-staff-grid]');
    const selected = staff.querySelector('button[aria-pressed=true]');
    const tile = selected.getBoundingClientRect();
    const name = selected.querySelector('[data-pos-staff-name]');
    return {
     min:Math.min(...rows), max:Math.max(...rows), digit:parseFloat(getComputedStyle(numberKeys[0]).fontSize),
     services:count('[data-pos-service-tiles]'), staff:count('[data-pos-staff-grid]'),
     tileWidth:tile.width, tileHeight:tile.height, nameSize:parseFloat(getComputedStyle(name).fontSize),
     selection:getComputedStyle(selected).boxShadow !== 'none' && getComputedStyle(selected,'::after').display === 'none',
     staffOverflow:staff.scrollWidth > staff.clientWidth + 1 || selected.scrollHeight > selected.clientHeight + 1,
     overflow:panel.scrollHeight > panel.clientHeight + 1 || document.documentElement.scrollWidth > innerWidth,
    };
   });
   const detail = JSON.stringify({width,height,...metrics});
   assert(!metrics.overflow && metrics.services >= columns && metrics.staff >= 4, detail);
   assert(metrics.selection && !metrics.staffOverflow && metrics.nameSize >= 14, detail);
   assert(metrics.tileHeight >= 60 && metrics.tileWidth >= (width >= 1024 ? 72 : 60), detail);
   if (width === 900) assert(metrics.staff >= 6, detail);
   assert(metrics.min >= keyHeight && metrics.max <= 72 && metrics.max - metrics.min < 1 && metrics.digit >= font, detail);
   if (width >= 1440 || height === 401) assert.equal(metrics.max, keyHeight, detail);
   for (const control of ['[data-pos-keypad-edit]', '[data-pos-compact-adjustments]', '[data-pos-checkout-actions]']) {
    for (const button of await page.locator(control + ' > button').all()) await hit(button);
   }
  }
 } finally { await close(); }
});

test('Windows-sized Current keypad remains fixed at 125%, 150% and 200% pixel density',{timeout:30000},async()=>{
 const server=await desks();for(const deviceScaleFactor of [1.25,1.5,2]){
  const{page,close}=await context(server,{windows:true,viewport:{width:900,height:650},deviceScaleFactor,customer:true});try{
   await page.goto(server.origin+'/pos/portable');await page.locator('[data-pos-fixed-number-keys]').waitFor();for(const key of ['7','/'])await hit(page.locator('[data-pos-fixed-number-keys]').getByRole('button',{name:key,exact:true}));await hit(page.locator('[data-pos-checkout-actions]').getByRole('button',{name:'Submit',exact:true}));assert.equal(await page.locator('[data-pos-amount-scroll]').evaluate(n=>n.scrollHeight>n.clientHeight+1),false);await page.screenshot({path:`${output}/windows-900x650-density-${deviceScaleFactor}.png`});
  }finally{await close()}
 }
});
