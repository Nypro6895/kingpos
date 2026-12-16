import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Reuse the existing isolated POS transport fixture, but run the real mobile
// bridge, adaptive workspace and CSS modules that wrap the production desk.
// Every network request is intercepted locally; no production state is read.
const original=await readFile('tests/portable-waiting-current-ticket.browser.test.mjs','utf8');
const ast=ts.createSourceFile('fixture.mjs',original,ts.ScriptTarget.Latest,true);
function initializer(name) {
 for(const statement of ast.statements) if(ts.isVariableStatement(statement)) {
  const declaration=statement.declarationList.declarations.find(node=>node.name.getText(ast)===name);
  if(declaration)return declaration.initializer;
 }
 throw Error('Existing fixture not found: '+name);
}
const stubs=Function('return ('+initializer('stubs').getText(ast)+')')();
delete stubs['./adaptive-pos-workspace'];
stubs['@/components/service-photo']='export const ServicePhoto=()=>null;';
const buildOptions=initializer('bundle').expression.arguments[0];
const stdin=buildOptions.properties.find(node=>node.name?.getText(ast)==='stdin').initializer;
let contents=stdin.properties.find(node=>node.name?.getText(ast)==='contents').initializer.text;
assert.equal(typeof contents,'string');
contents=`import {PosRapidMobileBridge} from './app/pos/pos-rapid-mobile-bridge';import styles from './app/pos/pos-rapid-mobile.module.css';\n`+contents;
contents=contents.replace('window.fixtureRoot.render(<PosDeskClient',`window.fixtureRoot.render(<main className="portable-kiosk-surface" style={{height:'100%'}}><div className={styles.rapidHost} data-pos-rapid-host><PosRapidMobileBridge staffCheckInEnabled={false} staff={[staff]} services={[{id:'manicure',name:'Manicure',category:null,base_price:25},{id:'pedicure',name:'Pedicure',category:null,base_price:40}]}/><div className={styles.engine} data-pos-rapid-engine><PosDeskClient`);
assert.match(contents,/<PosRapidMobileBridge/);
contents=contents.replace('/>);};','/></div></div></main>);};');
const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},bundle:true,write:false,outfile:resolve('artifacts/portable-queue-drafts-20261210/qa/rapid-fixture.js'),format:'iife',jsx:'automatic',plugins:[{name:'isolated-wrapped-pos',setup(builder){
 builder.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
 builder.onLoad({filter:/\.module\.css$/},async args=>({contents:await readFile(args.path,'utf8'),loader:'local-css',resolveDir:dirname(args.path)}));
}}]});
const globalCSS=await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:resolve('app/globals.css')});
const script=built.outputFiles.find(file=>file.path.endsWith('.js')).text;
const css=globalCSS.css+'\n'+built.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
const glassCSS=await readFile('components/portable-glass.css','utf8');
const output=resolve('artifacts/portable-queue-drafts-20261210/qa');await mkdir(output,{recursive:true});

async function visibleBox(locator,width,label) {
 assert.equal(await locator.isVisible(),true,label+' is visible');
 const box=await locator.boundingBox();assert.ok(box,label+' has geometry');
 assert.ok(box.x>=-1 && box.x+box.width<=width+1,label+' fits the viewport: '+JSON.stringify(box));
 assert.ok(box.height>=43.5,label+' keeps a 44px touch target within subpixel rounding: '+JSON.stringify(box));return box;
}
async function menu(page,width,kind) {
 return width<768 || page.viewportSize().height<=400 ? page.locator(`[data-pos-rapid-queue="${kind}"]`) : page.locator(kind==='waiting'?'[data-pos-waiting-launcher]':'[data-pos-saved-launcher]');
}

const requiredViewports = [
 [320,700],[700,320],[360,800],[800,360],[375,812],[812,375],
 [390,844],[844,390],[414,896],[896,414],[430,932],[932,430],
 [768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],
 [900,650],[1280,800],[1366,768],[1440,900],[1920,1080],
];
for(const [width,height] of requiredViewports)test(`actual Portable wrapper at ${width}x${height} keeps ticket menus and drawer actions visible`,{timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width,height},timezoneId:'America/Chicago'});page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='http://127.0.0.1')return route.abort('blockedbyclient');
   if(url.pathname==='/api/pos/portable/waiting')return route.fulfill({json:{ok:true,data:await page.evaluate(()=>window.fixtureVisits??[])}});
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  });
  await page.goto('http://127.0.0.1/pos/portable');await page.addStyleTag({content:css+'\nhtml,body,#root{height:100%;margin:0}body{font-family:Segoe UI,sans-serif}'});await page.addScriptTag({content:script});
  await page.evaluate(()=>window.mountDesk(true));
  const waiting=await menu(page,width,'waiting'),saved=await menu(page,width,'saved');
  await waiting.waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('[data-pos-waiting-count]')?.textContent==='2');
  const first=await visibleBox(waiting,width,'Waiting menu'),second=await visibleBox(saved,width,'Saved menu');
  assert.ok(Math.abs(first.y-second.y)<=2,'Waiting and Saved stay on one horizontal menu row');
  assert.ok(first.x+first.width<=second.x+1,'Menu actions do not overlap');
  const saveAction=page.locator('[data-pos-saved-save]');await saveAction.waitFor({state:'attached'});
  assert.equal(await saveAction.count(),1,'the actual desk owns one save action');
  assert.equal(await page.locator('[data-pos-receipt-footer] [data-pos-save-action-outlet] [data-pos-saved-save]').count(),1,'the actual desk renders Save in its receipt footer outlet');
  assert.equal(await page.locator('[data-pos-draft-menu-bar] [data-pos-saved-save]').count(),0,'ticket menus do not contain the current receipt Save action');
  if(width<768 || height<=400)assert.equal(await saveAction.isVisible(),false,'the phone uses its existing visible proxy while the engine action stays hidden');
  else {const saveBox=await visibleBox(saveAction,width,'Footer Save for later');assert.ok(saveBox.height>=43.5,'the moved action keeps its44px target within subpixel rounding');}
  await waiting.click();const start=page.getByRole('button',{name:'Start ticket for Jamie',exact:true});await start.waitFor();
  await visibleBox(start,width,'Start ticket');
  if(width<768 || height<=400){const bar=await page.locator('[data-pos-rapid-queue-bar]').boundingBox(),drawerBox=await page.locator('[data-pos-waiting-drawer]').boundingBox();assert.ok(bar&&drawerBox&&drawerBox.y>=bar.y+bar.height,'Phone drawer starts below its menu bar: '+JSON.stringify({bar,drawerBox,top:await page.locator('[data-pos-waiting-drawer]').evaluate(n=>getComputedStyle(n).top),queueBottom:await page.evaluate(()=>document.documentElement.style.getPropertyValue('--pos-mobile-queue-bottom'))}));}
  const row=page.locator('[data-pos-waiting-row]').filter({hasText:'Jamie'});assert.match(await row.innerText(),/#12\s*Jamie/);
  const nameBox=await row.locator('p').first().boundingBox(),startBox=await start.boundingBox();
  assert.ok(nameBox&&startBox&&Math.abs((nameBox.y+nameBox.height/2)-(startBox.y+startBox.height/2))<8,'Start ticket shares the customer name row');
  await page.screenshot({path:resolve(output,`wrapper-waiting-${width}x${height}.png`)});
  await start.click();const change=page.getByRole('alertdialog',{name:'Change customer?',exact:true});await change.waitFor();await visibleBox(change.getByRole('button',{name:'Change customer',exact:true}),width,'Change confirmation');
  await change.getByRole('button',{name:'Change customer',exact:true}).click();await change.waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.fixtureRecovery?.draft?.customerName==='Jamie');
  if(width<768 || height<=400){
   await page.locator('[data-pos-rapid-total]').click();await page.locator('[data-pos-rapid-receipt]').waitFor();
   assert.match(await page.locator('[data-pos-rapid-total]').innerText(),/\$65\.00/,'the mobile bridge still reads the actual Total after adding its sibling outlet');
   await page.locator('[data-pos-rapid-customer-name]').filter({hasText:'Jamie'}).waitFor();
   await visibleBox(page.getByRole('button',{name:'Remove customer from receipt',exact:true}),width,'Receipt remove customer');
   await visibleBox(page.getByRole('button',{name:'Save for later',exact:true}).filter({visible:true}),width,'Receipt save');
   await page.getByRole('button',{name:'Save for later',exact:true}).filter({visible:true}).click();
  }else await page.locator('[data-pos-saved-save]').click();
  await page.waitForFunction(()=>window.sharedRows.some(row=>row.state==='saved'));
  // Saving may open Saved directly. Close it to exercise the menu launcher too.
  const savedDialog=page.getByRole('dialog',{name:'Saved tickets',exact:true});if(await savedDialog.isVisible())await savedDialog.getByRole('button',{name:'Close',exact:true}).click();
  await saved.click();await savedDialog.waitFor();const open=savedDialog.getByRole('button',{name:'Open',exact:true}).first();await open.waitFor();await visibleBox(open,width,'Open ticket');
  if(width<768 || height<=400){const bar=await page.locator('[data-pos-rapid-queue-bar]').boundingBox(),drawerBox=await page.locator('[data-pos-saved-drawer]').boundingBox();assert.ok(bar&&drawerBox&&drawerBox.y>=bar.y+bar.height,'Phone Saved drawer starts below its menu bar');}
  const draftRow=savedDialog.locator('[data-pos-shared-draft]').filter({hasText:'Jamie'});const draftName=await draftRow.locator(':scope > div > div').first().boundingBox(),estimate=await draftRow.locator(':scope > div:nth-child(2) > p').boundingBox(),openBox=await open.boundingBox();
  assert.ok(draftName&&estimate&&openBox&&Math.abs((draftName.y+draftName.height/2)-(estimate.y+estimate.height/2))<9,'approved compact saved row aligns customer and estimate');
  assert.ok(openBox.y>=estimate.y+estimate.height-1&&openBox.x>=draftName.x+draftName.width-1,'Open stays under the estimate in the separate action column');
  await page.screenshot({path:resolve(output,`wrapper-saved-${width}x${height}.png`)});
  if(width<768 || height<=400){
   await open.click();await savedDialog.waitFor({state:'hidden'});await page.locator('[data-pos-rapid-total]').click();
   await page.locator('[data-pos-rapid-customer-name]').filter({hasText:'Jamie'}).waitFor();
   await page.getByRole('button',{name:'Remove customer from receipt',exact:true}).click();
   await page.locator('[data-pos-rapid-customer-name]').filter({hasText:'No customer selected'}).waitFor();
   assert.equal(await page.locator('[data-pos-receipt-line]').count(),2,'Removing customer retains both service lines');
  }
  assert.deepEqual(errors,[]);await writeFile(resolve(output,`wrapper-${width}x${height}.json`),JSON.stringify({passed:true,width,height,actualMobileBridge:true,actualAdaptiveWorkspace:true,actualGlobalAndModuleCSS:true,waiting:first,saved:second,pageErrors:errors},null,2));
 }finally{await browser.close();}
});

for (const kind of ['waiting','saved']) test(`an open ${kind} drawer follows mobile resize and a real header offset`,{timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1365,height:900}});page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!=='http://127.0.0.1')return route.abort('blockedbyclient');
   if(url.pathname==='/api/pos/portable/waiting')return route.fulfill({json:{ok:true,data:await page.evaluate(()=>window.fixtureVisits??[])}});
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  });
  await page.goto('http://127.0.0.1/pos/portable');
  await page.addStyleTag({content:css+'\nhtml,body{height:100%;margin:0}#root{margin-top:97px;height:calc(100% - 97px)}body{font-family:Segoe UI,sans-serif}'});
  await page.addScriptTag({content:script});await page.evaluate(()=>window.mountDesk(false));
  const launcher=await menu(page,1365,kind);await launcher.waitFor();await launcher.click();
  const drawer=page.locator(`[data-pos-${kind}-drawer]`);await drawer.waitFor();
  await page.setViewportSize({width:320,height:800});
  await page.locator('[data-pos-rapid-queue-bar]').waitFor();
  const geometry=()=>page.evaluate(kind=>{
   const bar=document.querySelector('[data-pos-rapid-queue-bar]').getBoundingClientRect();
   const box=document.querySelector(`[data-pos-${kind}-drawer]`).getBoundingClientRect();
   return {barBottom:bar.bottom,top:box.top,bottom:box.bottom,rootValue:getComputedStyle(document.documentElement).getPropertyValue('--pos-mobile-queue-bottom')};
  },kind);
  await page.waitForFunction(kind=>{const bar=document.querySelector('[data-pos-rapid-queue-bar]')?.getBoundingClientRect(),box=document.querySelector(`[data-pos-${kind}-drawer]`)?.getBoundingClientRect();return bar&&box&&Math.abs(box.top-bar.bottom-6)<1;},kind);
  const portrait=await geometry();assert.equal(portrait.barBottom,215);assert.equal(portrait.top,221);assert.ok(portrait.bottom<=784);
  const close=drawer.getByRole('button',{name:'Close',exact:true});assert.ok((await close.boundingBox()).height>=44);
  await page.screenshot({path:resolve(output,`wrapper-${kind}-header-resize-320.png`)});
  // A header layout change must update the portal even without a menu click.
  await page.locator('#root').evaluate(node=>{node.style.marginTop='137px';node.style.height='calc(100% - 137px)';});
  await page.waitForFunction(kind=>document.querySelector(`[data-pos-${kind}-drawer]`).getBoundingClientRect().top===261,kind);
  await page.setViewportSize({width:568,height:320});
  await page.waitForFunction(kind=>document.querySelector(`[data-pos-${kind}-drawer]`).getBoundingClientRect().top===8,kind);
  const short=await geometry();assert.ok(short.bottom<=304);assert.ok(short.bottom-short.top>=180);
  const closeBox=await close.boundingBox();assert.ok(closeBox.y>=8&&closeBox.y+closeBox.height<=320);
  await page.screenshot({path:resolve(output,`wrapper-${kind}-short-landscape.png`)});
  await close.click();await drawer.waitFor({state:'hidden'});assert.deepEqual(errors,[]);
  await writeFile(resolve(output,`wrapper-${kind}-header-resize.json`),JSON.stringify({passed:true,portrait,short,pageErrors:errors},null,2));
 } finally {await browser.close();}
});

for(const config of [
 {name:'300px receipt',receiptWidth:300,width:1365,height:900},
 {name:'320px receipt',receiptWidth:320,width:1365,height:900},
 {name:'Glass tablet1024x768 with225px menu',glass:true,width:1024,height:768},
 {name:'Glass tablet1024x1366 with225px menu',glass:true,width:1024,height:1366},
])test(`actual ${config.name} keeps Waiting99 and Saved99 on one menu row with Save in the footer`,{timeout:60000},async()=>{
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try {
  const page=await browser.newPage({viewport:{width:config.width,height:config.height}});page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!=='http://127.0.0.1')return route.abort('blockedbyclient');
   if(url.pathname==='/api/pos/portable/waiting')return route.fulfill({json:{ok:true,data:await page.evaluate(()=>window.fixtureVisits??[])}});
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  });
  await page.goto('http://127.0.0.1/pos/portable');await page.addStyleTag({content:css+(config.glass?'\n'+glassCSS:'')+'\nhtml,body,#root{height:100%;margin:0}body{font-family:Segoe UI,sans-serif}'+(config.glass?'#root{padding:8px;box-sizing:border-box}':'')});
  if(config.glass)await page.locator('html').evaluate(node=>node.dataset.portableGlass='workspace');await page.addScriptTag({content:script});
  await page.evaluate(()=>window.mountDesk(true));await page.locator('[data-pos-receipt-line]').first().waitFor();await page.waitForFunction(()=>window.listCompletions>=1);
  if(config.receiptWidth)await page.locator('[data-pos-desk-root]').evaluate((node,width)=>node.style.setProperty('grid-template-columns',`${width}px minmax(0,1fr) 340px`,'important'),config.receiptWidth);
  await page.evaluate(()=>{
   const visit=window.fixtureVisits[0];window.fixtureVisits=Array.from({length:99},(_,index)=>({...visit,id:'queue-'+index,customerId:'customer-queue-'+index,customerName:'Queue customer '+index,queueNumber:index+1}));
   window.sharedRows=Array.from({length:99},(_,index)=>({id:'saved-'+index,salonId:'salon',state:'saved',revision:1,payload:structuredClone(window.fixtureRecovery),label:'Saved ticket '+index,createdAt:'2026-12-10T20:12:00Z',updatedAt:'2026-12-10T20:25:00Z'}));
  });
  const waiting=page.locator('[data-pos-waiting-launcher]'),saved=page.locator('[data-pos-saved-launcher]');
  await saved.click();const savedDrawer=page.locator('[data-pos-saved-drawer]');await savedDrawer.waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-pos-saved-count]')?.textContent==='99');await savedDrawer.getByRole('button',{name:'Close',exact:true}).click();
  await waiting.click();const waitingDrawer=page.locator('[data-pos-waiting-drawer]');await waitingDrawer.waitFor();await waitingDrawer.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-pos-waiting-count]')?.textContent==='99');await waitingDrawer.getByRole('button',{name:'Close',exact:true}).click();
  if(config.glass){
   const naturalMenu=await page.locator('[data-pos-draft-menu-bar]').boundingBox();assert.ok(naturalMenu.width>=180&&naturalMenu.width<=400,'the real responsive grid produces a bounded receipt menu: '+JSON.stringify(naturalMenu));
   // Exercise a225px content budget after checking the real responsive grid;
   // its column ratio intentionally changed to reserve the fixed keypad.
   await page.locator('[data-pos-draft-menu-bar]').evaluate(node=>node.style.maxWidth='225px');
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  const panelBox=await page.locator('[data-pos-receipt-panel]').boundingBox(),barBox=await page.locator('[data-pos-draft-menu-bar]').boundingBox(),waitingBox=await waiting.boundingBox(),savedBox=await saved.boundingBox();
  if(config.receiptWidth)assert.ok(Math.abs(panelBox.width-config.receiptWidth)<1,'the test constrains the real receipt column, not only the browser viewport');
  else {const contentWidth=await page.locator('[data-pos-receipt-panel]').evaluate(node=>{const style=getComputedStyle(node);return node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);});assert.ok(Math.abs(barBox.width-Math.min(225,contentWidth))<1,'the real controls use the available receipt content up to the225px menu budget: '+JSON.stringify({panelBox,barBox,contentWidth}));}
  assert.ok(Math.abs(waitingBox.y-savedBox.y)<2,'both menus fit one row at99 each: '+JSON.stringify({config,barBox,waitingBox,savedBox}));
  assert.ok(waitingBox.x+waitingBox.width<=savedBox.x+1);assert.ok(savedBox.x+savedBox.width<=barBox.x+barBox.width+1);
  assert.match(await waiting.innerText(),/Waiting\s*99/);assert.match(await saved.innerText(),/Saved\s*99/);
  const arrows=page.locator('[data-pos-draft-menu-bar] [data-pos-ticket-menu-chevron]');assert.equal(await arrows.count(),2);
  for(let index=0;index<2;index++)assert.equal(await arrows.nth(index).isVisible(),!config.glass,'only decorative arrows hide in the narrow menu; wider receipts retain them');
  assert.equal(await page.locator('[data-pos-draft-menu-bar] [data-pos-saved-save]').count(),0);assert.equal(await page.locator('[data-pos-save-action-outlet] [data-pos-saved-save]').count(),1);
  const footer=page.locator('[data-pos-receipt-footer]'),footerBox=await footer.boundingBox(),saveBox=await footer.locator('[data-pos-saved-save]').boundingBox(),totalBox=await footer.locator('[data-pos-receipt-total]').boundingBox();
  assert.ok(saveBox.height>=43.5);assert.ok(saveBox.x+saveBox.width<=totalBox.x+1,'Save and Total do not overlap');assert.ok(totalBox.x+totalBox.width<=footerBox.x+footerBox.width+1);
  await page.screenshot({path:resolve(output,`wrapper-footer-count99-${config.glass?'glass-'+config.width+'x'+config.height:'receipt-'+config.receiptWidth}.png`)});assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
