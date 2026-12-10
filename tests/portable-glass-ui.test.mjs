import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, webkit } from 'playwright-core';
import { glassBrowserServer } from './helpers/portable-glass-browser.mjs';

test('real Portable workspaces, portals and appearance remain usable on Windows and iPad browsers', {timeout:180000},async()=>{
  const server=await glassBrowserServer();
  const output='artifacts/portable-glass-ui-20261130/browser';fs.mkdirSync(output,{recursive:true});
  const records=[];
  try{for(const engine of ['chromium','webkit']){
    const browser=await(engine==='chromium'?chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}):webkit.launch({headless:true}));
    try{for(const viewport of (engine==='chromium'?[{width:1440,height:900},{width:1024,height:768},{width:768,height:1024}]:[{width:1194,height:834},{width:820,height:1180}])){
      const label=`${engine}-${viewport.width}x${viewport.height}`;
      const context=await browser.newContext({viewport,hasTouch:viewport.width<1300,timezoneId:'America/Chicago'});
      const desktop=engine==='chromium'&&viewport.width===1440;
      if(desktop)await context.addInitScript(()=>{window.kingposDesktop={version:1,storage:{get:k=>localStorage.getItem(k),set:(k,v)=>localStorage.setItem(k,v),remove:k=>localStorage.removeItem(k)},operations:{list:async()=>[],checkpoint:async()=>0,save:async()=>{}},updates:{state:async()=>({phase:'idle',currentVersion:'0.7.8',version:'',message:'',scheduledAt:null}),now:async()=>({phase:'idle',currentVersion:'0.7.8',version:'',message:'',scheduledAt:null})},display:{open:async()=>{},pair:async()=>{},close:async()=>{}},windowControls:{fullscreen:async()=>false,menu(){},action:async()=>{},onFullscreen:()=>()=>{}}}});
      await context.route('**/*',route=>new URL(route.request().url()).origin===server.origin?route.continue():route.request().resourceType()==='image'?route.fulfill({path:'public/images/nail-defaults/nails-01.webp',contentType:'image/webp'}):route.abort());
      const page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.goto(server.origin+'/pos/portable');await page.locator('html[data-portable-glass=workspace]').waitFor();
        await page.locator('[data-pos-service-tile]').first().waitFor();
        await page.locator('[data-pos-staff-grid]').getByRole('button',{name:/Anna/}).click();
        await page.locator('[data-pos-service-tile]').filter({hasText:'Full Set'}).click();
        await page.locator('[data-pos-receipt-line]').filter({hasText:'Full Set'}).waitFor();
        await page.screenshot({path:`${output}/${label}-pos.png`});
        const tiles=await page.locator('[data-pos-service-tile]').evaluateAll(nodes=>nodes.map(n=>({height:n.getBoundingClientRect().height,row:getComputedStyle(n).gridRow,photo:!!n.querySelector('img')})));
        assert.ok(tiles.some(x=>x.photo));assert.ok(tiles.every(x=>Math.abs(x.height-tiles[0].height)<1));assert.ok(tiles.every(x=>x.row==='auto'));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        const panelBounds=await page.locator('[data-pos-receipt-panel], [data-pos-staff-turn-board], [data-pos-amount-panel]').evaluateAll(nodes=>nodes.map(n=>({right:n.getBoundingClientRect().right,left:n.getBoundingClientRect().left,bottom:n.getBoundingClientRect().bottom})));
        assert.ok(panelBounds.every(x=>x.left>=0&&x.right<=viewport.width+1&&x.bottom<=viewport.height+1),JSON.stringify(panelBounds));
        await page.getByRole('button',{name:/Custom service/}).click();
        const custom=page.getByRole('dialog',{name:'Custom service',exact:true});await custom.waitFor();
        assert.equal(await custom.evaluate(n=>getComputedStyle(n).borderRadius),'18px');
        await page.screenshot({path:`${output}/${label}-custom-service.png`});await custom.getByRole('button',{name:'Cancel',exact:true}).click();
        await page.getByRole('button',{name:'Device settings',exact:true}).click();const settings=page.getByRole('dialog',{name:'Device settings'});await settings.waitFor();
        await settings.getByRole('button',{name:'Appearance',exact:true}).click();
        await settings.getByRole('button',{name:'Ocean mist',exact:true}).click();
        assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('reylumi-portable-glass-v1')).wallpaper),'ocean');
        await settings.getByLabel('Glass clarity',{exact:true}).selectOption('readable');
        assert.equal(await page.locator('html').getAttribute('data-portable-glass-clarity'),'readable');
        await settings.getByRole('button',{name:'POS workspace',exact:true}).click();await settings.getByRole('switch',{name:'Show service add-ons',exact:true}).click();await settings.getByRole('switch',{name:'Show service add-ons',exact:true}).click();
        await settings.getByRole('button',{name:'Customer display',exact:true}).click();await settings.getByRole('button',{name:'Full screen promotion'}).click();await settings.getByRole('button',{name:'Beside check-in'}).click();
        if(desktop){await settings.getByRole('button',{name:'Application',exact:true}).click();await settings.getByText('Windows app update',{exact:true}).waitFor();await page.screenshot({path:`${output}/${label}-application.png`})}
        await settings.getByRole('button',{name:'Appearance',exact:true}).click();await page.screenshot({path:`${output}/${label}-settings.png`});
        await settings.getByRole('button',{name:'Close settings'}).click();
        await page.reload();await page.locator('html[data-portable-glass-clarity=readable]').waitFor();
        await page.getByRole('link',{name:'Bookings',exact:true}).click();await page.getByRole('button',{name:/New booking|New appointment|Create booking/}).first().waitFor();
        await page.screenshot({path:`${output}/${label}-bookings.png`});
        await page.getByRole('button',{name:/New booking|New appointment|Create booking/}).first().click();await page.screenshot({path:`${output}/${label}-booking-editor.png`});
        await page.getByRole('link',{name:'Tickets',exact:true}).click();await page.locator('[data-portable-pos-page=ticket]').waitFor();await page.screenshot({path:`${output}/${label}-tickets.png`});
        await page.getByRole('link',{name:'Check In',exact:true}).click();await page.getByText('Anna',{exact:true}).first().waitFor();await page.screenshot({path:`${output}/${label}-checkin.png`});
        await page.getByRole('link',{name:'Reports',exact:true}).click();await page.locator('[data-portable-pos-page=report]').waitFor();await page.screenshot({path:`${output}/${label}-reports.png`});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await page.goto(server.origin+'/pos/customer-display');await page.locator('html[data-portable-glass=customer]').waitFor();await page.getByLabel('Phone',{exact:true}).waitFor();await page.screenshot({path:`${output}/${label}-customer-welcome.png`});
        await page.getByRole('button',{name:'Appearance',exact:true}).click();const appearance=page.getByRole('dialog',{name:'Appearance',exact:true});await appearance.waitFor();await appearance.getByRole('button',{name:'Peach glow',exact:true}).click();await page.screenshot({path:`${output}/${label}-customer-appearance.png`});
        if(desktop){await page.setViewportSize({width:600,height:900});await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-portable-glass'));await page.setViewportSize(viewport);await appearance.waitFor()}
        await appearance.getByRole('button',{name:'Close settings'}).click();
        await page.goto(server.origin+'/pos/customer-display?state=checkout');await page.getByRole('heading',{name:'Add a tip',exact:true}).waitFor();
        await page.screenshot({path:`${output}/${label}-customer-checkout.png`});
        await page.getByRole('button',{name:'Custom tip',exact:true}).click();const tip=page.getByRole('dialog',{name:'Custom tip',exact:true});await tip.waitFor();
        await tip.getByLabel('Tip amount ($)',{exact:true}).fill('7');await page.getByText(/Tip saved/).first().waitFor();
        await page.screenshot({path:`${output}/${label}-customer-custom-tip.png`});
        await tip.getByRole('button',{name:'Done',exact:true}).click();
        await page.goto(server.origin+'/pos/customer-display?state=completed');await page.locator('[data-customer-display-completed]').waitFor();await page.screenshot({path:`${output}/${label}-customer-completed.png`});
        assert.deepEqual(errors,[]);records.push({label,tiles,errors,passed:true});
      }catch(error){await page.screenshot({path:`${output}/${label}-failure.png`});fs.writeFileSync(`${output}/${label}-failure.txt`,error.stack+'\n'+await page.locator('body').innerText()+'\n'+JSON.stringify(errors));throw error}finally{await context.close()}
    }}finally{await browser.close()}
  }}finally{await server.close();fs.writeFileSync(output+'/results.json',JSON.stringify(records,null,2))}
});

test('phone and native iOS keep their original surfaces with no glass settings or document tokens',{timeout:90000},async()=>{
 const server=await glassBrowserServer();const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{for(const variant of [{width:390,ua:'Mozilla/5.0 iPhone Safari/605.1.15'},{width:1194,ua:'Mozilla/5.0 iPad ReylumiIOS/1.0.1 Safari/605.1.15'},{width:1194,ua:'Mozilla/5.0 iPad Safari/605.1.15',bridge:true}]){const context=await browser.newContext({viewport:{width:variant.width,height:844},userAgent:variant.ua});await context.route('**/*',r=>new URL(r.request().url()).origin===server.origin?r.continue():r.abort());if(variant.bridge)await context.addInitScript(()=>{window.__reylumiAppLocalTransport={request:async()=>({})}});const page=await context.newPage();await page.goto(server.origin+'/pos/portable');await page.getByRole('button',{name:'Device settings',exact:true}).waitFor();assert.equal(await page.locator('html').getAttribute('data-portable-glass'),null);await page.getByRole('button',{name:'Device settings',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Appearance',exact:true}).count(),0);await context.close()}}finally{await browser.close();await server.close()}
});
