import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright-core';
import {startOwnerEditorFixture,fixtureIds as ids} from './owner-appointment-editor-fixture.mjs';

const executablePath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('owner form actual source: fresh availability, grouped extras, recovery and every required viewport',{skip:!fs.existsSync(executablePath),timeout:180000},async t=>{
 const fixture=await startOwnerEditorFixture();const browser=await chromium.launch({executablePath,headless:true});
 const page=await browser.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const open=async(key,scenario='success')=>{await page.goto(fixture.origin+'/?session='+key+'&scenario='+scenario);await page.getByRole('button',{name:'New customer',exact:true}).click();await page.getByLabel('Name',{exact:true}).fill('Synthetic owner customer');await page.getByRole('button',{name:/Gel manicure/}).click();await page.getByText('Available start times',{exact:true}).waitFor();};
 try{
  await t.test('grouped add-on inherits primary staff; available selection carries exact ISO',async()=>{
   await open('groups');await page.getByLabel('Professional: Gel manicure',{exact:true}).selectOption(ids.linh);
   await page.getByRole('checkbox',{name:/Simple nail art/}).check();
   assert.equal(await page.getByLabel('Professional: Simple nail art').count(),0);
   await page.getByRole('button',{name:'9:00 AM',exact:true}).click();
   await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByText('Synthetic appointment created.',{exact:true}).waitFor();
   const input=fixture.controller.snapshot('groups').requests[0].input;
   assert.equal(input.lines.length,2);assert.equal(input.lines[1].parentServiceId,ids.gel);assert.equal(input.lines[1].staffId,ids.linh);assert.equal(input.selectedStartAt,'2026-12-11T15:00:00.000Z');
  });
  await t.test('conflict keeps customer/services/time and reloads alternatives',async()=>{
   await open('conflict','conflict-once');await page.getByRole('button',{name:'9:00 AM',exact:true}).click();
   await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('alert').waitFor();
   assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Synthetic owner customer');
   assert.equal(await page.getByLabel('Time',{exact:true}).inputValue(),'09:00');
   await page.getByRole('button',{name:'9:15 AM',exact:true}).click();await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByText('Synthetic appointment created.',{exact:true}).waitFor();
   const requests=fixture.controller.snapshot('conflict').requests;assert.equal(requests.length,2);assert.equal(requests[0].input.idempotencyKey,requests[1].input.idempotencyKey);
  });
  await t.test('failed availability can retry without re-entering the draft; stale reads never overwrite a newer date',async()=>{
   await open('retry');fixture.controller.control('retry','availability-error');await page.getByLabel('Date',{exact:true}).fill('2026-12-12');await page.getByRole('alert').waitFor();
   fixture.controller.control('retry','success');await page.getByRole('button',{name:'Try again',exact:true}).click();await page.getByText('Available start times',{exact:true}).waitFor();assert.equal(await page.getByLabel('Name',{exact:true}).inputValue(),'Synthetic owner customer');
   fixture.controller.control('retry','availability-delay');await page.getByLabel('Date',{exact:true}).fill('2026-12-13');await page.getByText('Checking available times…',{exact:true}).waitFor();
   fixture.controller.control('retry','success');await page.getByLabel('Date',{exact:true}).fill('2026-12-14');await page.getByText('Available start times',{exact:true}).waitFor();fixture.controller.release('retry');
   await page.getByRole('button',{name:'9:00 AM',exact:true}).click();await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByText('Synthetic appointment created.',{exact:true}).waitFor();assert.equal(fixture.controller.snapshot('retry').requests[0].input.startLocal,'2026-12-14T09:00');
  });
  await t.test('all screen sizes have usable targets and contained scrolling, including pending payment in landscape',async()=>{
   await open('sizes');await page.getByRole('checkbox',{name:/Simple nail art/}).check();
   const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]];
   const check=async()=>page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const editor=document.querySelector('[data-testid="owner-appointment-editor"]'),rect=editor.getBoundingClientRect();
    const tiny=Array.from(editor.querySelectorAll('button,input:not([type="checkbox"]),select')).filter(node=>node.getClientRects().length).filter(node=>{const r=node.getBoundingClientRect();return r.height<43.9;}).map(node=>node.outerHTML.slice(0,100));
    return {overflow:document.documentElement.scrollWidth>innerWidth+1||editor.scrollWidth>editor.clientWidth+1,clipped:rect.top<-.5||rect.bottom>innerHeight+.5,tiny};
   });
   for(const[width,height]of sizes){await page.setViewportSize({width,height});assert.deepEqual(await check(),{overflow:false,clipped:false,tiny:[]},`${width}x${height}`);}
   fixture.controller.control('sizes','payment-required');await page.getByRole('button',{name:'9:00 AM',exact:true}).click();await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByText('Awaiting deposit',{exact:true}).waitFor();
   for(const[width,height]of sizes){await page.setViewportSize({width,height});assert.deepEqual(await check(),{overflow:false,clipped:false,tiny:[]},`pending ${width}x${height}`);await page.getByRole('button',{name:'Done',exact:true}).scrollIntoViewIfNeeded();await page.getByRole('button',{name:'Done',exact:true}).isVisible();}
   assert.equal(fixture.controller.snapshot('sizes').requests.length,1);assert.equal(await page.getByLabel('Payment link',{exact:true}).inputValue(),'https://example.test/booking-payment/synthetic');
   fs.mkdirSync('work/booking-owner-qa',{recursive:true});await page.setViewportSize({width:390,height:844});await page.screenshot({path:'work/booking-owner-qa/owner-awaiting-deposit-390.png'});
  });
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await fixture.close();}
});
