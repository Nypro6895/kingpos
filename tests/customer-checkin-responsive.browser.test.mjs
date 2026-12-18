import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright-core';
import {glassBrowserServer} from './helpers/portable-glass-browser.mjs';

const output='artifacts/customer-checkin-responsive-20261216';
fs.mkdirSync(output,{recursive:true});
const before=process.env.CUSTOMER_LAYOUT_BASELINE==='1';
let server,browser;
after(async()=>{await browser?.close();await server?.close()});
async function runtime(){
 server??=await glassBrowserServer({entryPoint:'tests/helpers/customer-checkin-layout-ui.tsx',apiResponse:u=>({body:u.pathname.includes('gift')?{installed:true,salonName:'Local QA Salon',session:null}:u.pathname.includes('reward')?{view:{enabled:false}}:{ok:false,error:'Local layout fixture has no provider'}})});
 browser??=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 return server;
}
async function screen(viewport,{deviceScaleFactor=1,long=false,ads=false}={}){
 const server=await runtime(),context=await browser.newContext({viewport,deviceScaleFactor,hasTouch:true,serviceWorkers:'block'});
 await context.addInitScript(({ads})=>{
  window.kingposDisplay={version:2,getFullscreen:async()=>false,fullscreen:async()=>true,printCheckinReceipt:async()=>{}};
  localStorage.setItem('kingpos:device-input:v2:customer-keyboard','true');
  localStorage.setItem('kingpos:device:customer-display:v1',JSON.stringify({adsEnabled:ads,idleSeconds:0,slideSeconds:12,layout:'split'}));
 },{ads});
 await context.route('**/*',route=>new URL(route.request().url()).origin===server.origin?route.continue():route.abort('blockedbyclient'));
 const page=await context.newPage(),errors=[],consoleErrors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text())});page.setDefaultTimeout(10000);
 await page.goto(server.origin+'/pos/customer-display'+(long?'?long=1':''));
 if(viewport.width>=768)await page.locator('html[data-portable-glass=customer]').waitFor();
 await page.locator('.customer-idle-phone [data-customer-display-keypad-panel]').waitFor();
 return{page,close:async()=>{try{assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[])}finally{await context.close()}}};
}
async function geometry(page){return page.evaluate(()=>{
 const rect=node=>{if(!node)return null;const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth,overflow:getComputedStyle(node).overflowY}};
 const root=document.querySelector('.customer-display-kiosk-surface'),idle=document.querySelector('.customer-idle-screen'),phone=document.querySelector('.customer-idle-phone'),panel=document.querySelector('[data-customer-display-phone]'),keypad=document.querySelector('[data-customer-display-keypad-panel]');
 return{viewport:{width:innerWidth,height:innerHeight},documentOverflow:document.documentElement.scrollWidth>innerWidth+1,root:rect(root),idle:rect(idle),phone:rect(phone),panel:rect(panel),keypad:rect(keypad),keys:[...keypad?.querySelectorAll('button')??[]].map(node=>({label:node.getAttribute('aria-label'),...rect(node)})),continue:rect(document.querySelector('.customer-phone-continue')),gift:rect(document.querySelector('.customer-gift-toolbar'))};
})}
const windows=[[900,650],[1100,800],[1280,720],[1366,768],[1440,900],[1920,1080]];
const phones=[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]];
const tablets=[[768,1024],[820,1180],[1024,1366]];
const matrix=[...phones.flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...tablets.flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...[...windows,[900,600]].map(([width,height])=>({width,height}))];

test(before?'capture Windows check-in geometry before responsive fix':'Windows check-in keypad fits without avoidable panel scrolling',{timeout:120000},async()=>{
 const records=[];
 for(const[width,height]of windows){const{page,close}=await screen({width,height});try{
  const measure=await geometry(page);records.push(measure);
  await page.screenshot({path:`${output}/${before?'before':'after'}-${width}x${height}.png`});
  if(!before){assert.equal(measure.documentOverflow,false);assert.ok(measure.phone.scrollHeight<=measure.phone.clientHeight+1,JSON.stringify(measure));assert.ok(measure.keys.every(key=>key.width>=43.9&&key.height>=43.9&&key.height<=64.1&&key.width<=128.1),JSON.stringify(measure));assert.ok(measure.continue.bottom<=measure.phone.bottom+1,JSON.stringify(measure));assert.ok(measure.keypad.y>=measure.phone.y-1,JSON.stringify(measure));}
 }finally{await close()}}
 fs.writeFileSync(`${output}/${before?'before':'after'}-windows.json`,JSON.stringify(records,null,2));
});

if(!before)test('customer phone, name keyboard, service selection and return remain usable across viewport and DPI matrix',{timeout:240000},async()=>{
 const records=[];
 for(const viewport of matrix){const{page,close}=await screen(viewport);try{
  const idle=await geometry(page);assert.equal(idle.documentOverflow,false,JSON.stringify(idle));
  assert.ok(idle.keys.every(key=>key.width>=43.9&&key.height>=43.9&&key.x>=-1&&key.right<=viewport.width+1),JSON.stringify(idle));
  await page.getByLabel('Phone',{exact:true}).pressSequentially('4145550102');
  const name=page.getByLabel('Customer name',{exact:true});await name.waitFor();const keyboard=page.getByRole('group',{name:'Touch keyboard',exact:true});await keyboard.waitFor();
  await page.locator('[data-customer-keyboard-scope][data-touch-keyboard-open]').waitFor();
  await page.waitForFunction(()=>{const name=document.querySelector('[aria-label="Customer name"]')?.getBoundingClientRect(),keyboard=document.querySelector('[data-touch-keyboard-kind=name]')?.getBoundingClientRect();return name&&keyboard&&name.top>=-1&&name.bottom<=keyboard.top+1;},{},{timeout:2500});
  const nameBox=await name.boundingBox(),keyboardBox=await keyboard.boundingBox();assert.ok(nameBox.y>=-1&&nameBox.y+nameBox.height<=keyboardBox.y+1,JSON.stringify({viewport,nameBox,keyboardBox}));
  const keyboardKeys=await keyboard.locator('button').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>{const r=n.getBoundingClientRect();return{label:n.textContent,width:r.width,height:r.height,x:r.x,right:r.right,y:r.y,bottom:r.bottom}}));assert.ok(keyboardKeys.every(k=>k.width>=43.9&&k.height>=43.9&&k.x>=-1&&k.right<=viewport.width+1&&k.y>=-1&&k.bottom<=viewport.height+1),JSON.stringify({viewport,keyboardKeys}));if(viewport.width>=900)assert.ok(Math.max(...keyboardKeys.map(k=>k.right))-Math.min(...keyboardKeys.map(k=>k.x))<=768.1,JSON.stringify({viewport,keyboardKeys}));
  if([390,900,1366,1920].includes(viewport.width))await page.screenshot({path:`${output}/name-${viewport.width}x${viewport.height}.png`});
  await name.fill('Maya');await keyboard.getByRole('button',{name:'Done',exact:true}).click();
  await page.locator('[data-customer-display-create-profile]').getByRole('button',{name:'Continue',exact:true}).click();
  const services=page.locator('[data-customer-display-service-select]');await services.waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await services.getByRole('button',{name:/^Manicure/}).click();assert.equal(await services.getByRole('button',{name:'Confirm check-in',exact:true}).isEnabled(),true);
  await services.getByRole('button',{name:'Back',exact:true}).click();await page.locator('[data-customer-display-phone]').waitFor();
  records.push({viewport,idle,keyboard:{height:keyboardBox.height,keys:keyboardKeys.length},flow:true});
 }catch(error){await page.screenshot({path:`${output}/matrix-failed-${viewport.width}x${viewport.height}.png`});fs.writeFileSync(`${output}/matrix-failure.json`,JSON.stringify({viewport,error:error.message,body:await page.locator('body').innerText(),sections:await page.locator('[data-customer-display-service-select], [data-customer-display-service-select]>*, [data-customer-display-service-card]').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{tag:n.tagName,text:n.textContent.slice(0,60),x:r.x,y:r.y,width:r.width,height:r.height,overflow:getComputedStyle(n).overflow}}))},null,2));throw error;}finally{await close()}}
 for(const deviceScaleFactor of [1.25,1.5,2]){const{page,close}=await screen({width:900,height:650},{deviceScaleFactor});try{const measure=await geometry(page);assert.equal(measure.documentOverflow,false);assert.ok(measure.phone.scrollHeight<=measure.phone.clientHeight+1,JSON.stringify(measure));records.push({deviceScaleFactor,...measure});}finally{await close()}}
 fs.writeFileSync(`${output}/viewport-matrix.json`,JSON.stringify({passed:true,cases:records,limits:'Production React and styles with synthetic transport; Chromium geometry does not establish physical touch, Windows DPI scaling, Safari or native iOS acceptance.'},null,2));
});

if(!before)test('long customer/salon/service text plus pending and error states remain accessible',{timeout:45000},async()=>{
 for(const viewport of [{width:900,height:650},{width:390,height:844}]){const{page,close}=await screen(viewport,{long:true,ads:true});try{
  assert.equal((await geometry(page)).documentOverflow,false);
  await page.evaluate(()=>{window.customerLayoutFixture.holdPhone=true;});
  await page.getByLabel('Phone',{exact:true}).pressSequentially('4145550102');await page.waitForFunction(()=>Boolean(window.customerLayoutFixture.releasePhone));
  await page.waitForFunction(()=>document.querySelector('[data-customer-display-keypad-panel] button')?.disabled===true);
  assert.equal(await page.locator('[data-customer-display-keypad-panel] button').first().isDisabled(),true);
  await page.evaluate(()=>{window.customerLayoutFixture.holdPhone=false;window.customerLayoutFixture.releasePhone()});
  const name=page.getByLabel('Customer name',{exact:true});await name.waitFor();await name.fill('Alexandramariatheresawithaverylongcustomername');await page.getByRole('group',{name:'Touch keyboard'}).getByRole('button',{name:'Done',exact:true}).click();
  await page.evaluate(()=>{window.customerLayoutFixture.errorPhone=true;});await page.locator('[data-customer-display-create-profile]').getByRole('button',{name:'Continue',exact:true}).click();await page.getByText('Synthetic connection failure. Please try again.',{exact:true}).waitFor();
  await page.evaluate(()=>{window.customerLayoutFixture.errorPhone=false;});await page.locator('[data-customer-display-create-profile]').getByRole('button',{name:'Continue',exact:true}).click();const services=page.locator('[data-customer-display-service-select]');await services.waitFor();
  const longService=services.getByRole('button',{name:/Synthetic service with a very long description/});await longService.scrollIntoViewIfNeeded();await longService.click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await page.screenshot({path:`${output}/long-state-${viewport.width}x${viewport.height}.png`});
 }finally{await close()}}
});

if(!before)test('resizing the same Windows document adapts the keypad while preserving partially entered phone',{timeout:45000},async()=>{
 const sizes=[{width:1920,height:1080},{width:1366,height:768},{width:900,height:600},{width:1100,height:800}],records=[];
 const{page,close}=await screen(sizes[0]);try{
  await page.getByLabel('Phone',{exact:true}).pressSequentially('414555');
  const entered=await page.getByLabel('Phone',{exact:true}).inputValue();
  await page.evaluate(()=>{window.__resizeLayoutDocument='original-document'});
  for(const viewport of sizes){await page.setViewportSize(viewport);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const measure=await geometry(page);assert.equal(await page.evaluate(()=>window.__resizeLayoutDocument),'original-document');assert.equal(await page.getByLabel('Phone',{exact:true}).inputValue(),entered);assert.equal(measure.documentOverflow,false);assert.ok(measure.phone.scrollHeight<=measure.phone.clientHeight+1,JSON.stringify(measure));assert.ok(measure.keys.every(key=>key.width>=43.9&&key.width<=128.1&&key.height>=43.9&&key.height<=64.1),JSON.stringify(measure));records.push(measure);}
  assert.equal(await page.evaluate(()=>window.customerLayoutFixture.commands.filter(command=>command.name==='phone').length),0,'resizing does not submit a partial number');
  fs.writeFileSync(`${output}/same-document-resize.json`,JSON.stringify({passed:true,partialPhonePreserved:true,documentPreserved:true,records},null,2));
 }finally{await close()}
});

if(!before)test('wide name-entry form keeps Continue visible and completes directly above the open keyboard',{timeout:60000},async()=>{
 const records=[];
 for(const viewport of [{width:900,height:600},{width:900,height:650},{width:1100,height:800},{width:1366,height:768}]){
  const{page,close}=await screen(viewport);try{
   await page.getByLabel('Phone',{exact:true}).pressSequentially('4145550102');
   const profile=page.locator('[data-customer-display-create-profile]'),name=page.getByLabel('Customer name',{exact:true}),keyboard=page.getByRole('group',{name:'Touch keyboard',exact:true});
   await name.waitFor();await keyboard.waitFor();await page.locator('[data-customer-keyboard-scope][data-touch-keyboard-open]').waitFor();
   await page.waitForFunction(()=>{const panel=document.querySelector('[data-customer-display-create-profile]'),input=panel?.querySelector('input'),button=[...panel?.querySelectorAll('button')??[]].find(node=>node.textContent.trim()==='Continue'),keyboard=document.querySelector('[data-touch-keyboard-kind=name]');if(!panel||!input||!button||!keyboard)return false;const p=panel.getBoundingClientRect(),i=input.getBoundingClientRect(),b=button.getBoundingClientRect(),k=keyboard.getBoundingClientRect();return panel.scrollHeight<=panel.clientHeight+1&&i.top>=p.top-1&&i.bottom<=p.bottom+1&&b.top>=p.top-1&&b.bottom<=p.bottom+1&&i.bottom<=k.top+1&&b.bottom<=k.top+1;},{},{timeout:3000});
   const measured=await profile.evaluate(panel=>{const rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}};return{panel:rect(panel),input:rect(panel.querySelector('input')),continue:rect([...panel.querySelectorAll('button')].find(node=>node.textContent.trim()==='Continue')),keyboard:rect(document.querySelector('[data-touch-keyboard-kind=name]')),clientHeight:panel.clientHeight,scrollHeight:panel.scrollHeight}});
   assert.ok(measured.input.width>=43.9&&measured.input.height>=43.9&&measured.continue.width>=43.9&&measured.continue.height>=43.9,JSON.stringify({viewport,measured}));
   for(const letter of ['M','a','y','a']){
    if(!await keyboard.getByRole('button',{name:letter,exact:true}).count())await keyboard.getByRole('button',{name:'Shift',exact:true}).click();
    await keyboard.getByRole('button',{name:letter,exact:true}).click();
   }
   assert.equal(await name.inputValue(),'Maya');
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(await keyboard.isVisible(),true);
   assert.equal(await keyboard.getByRole('button',{name:'q',exact:true}).isVisible(),true);
   assert.ok(await keyboard.getByRole('button').count()>=30);
   await page.screenshot({path:`${output}/direct-name-${viewport.width}x${viewport.height}.png`,animations:'disabled'});
   await page.screenshot({path:`${output}/name-${viewport.width}x${viewport.height}.png`,animations:'disabled'});
   assert.equal(await keyboard.isVisible(),true);
   await profile.getByRole('button',{name:'Continue',exact:true}).click();
   await page.locator('[data-customer-display-service-select]').waitFor();
   assert.equal(await keyboard.count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   records.push({viewport,...measured,directCompletion:true});
  }finally{await close()}
 }
 fs.writeFileSync(`${output}/wide-name-form.json`,JSON.stringify({passed:true,records},null,2));
});
