import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {startPortableBookingPaymentFixture} from './portable-booking-payment-fixture.mjs';
import {launchPortableTestBrowser} from './helpers/portable-test-browser.mjs';
const sizes=[[320,640],[360,740],[375,812],[390,844],[414,896],[430,932],[640,320],[740,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600]];
test('Portable actual workspace handles customer payment, offline boundary and recovery',{timeout:120000},async t=>{
  const fixture=await startPortableBookingPaymentFixture(),browser=await launchPortableTestBrowser(),context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const status=session=>fetch(fixture.origin+'/__fixture/status?session='+session).then(r=>r.json());
  const begin=async(session,query='')=>{await page.goto(fixture.origin+'/?session='+session+query);await page.getByRole('button',{name:'+ New appointment',exact:true}).click();await page.getByRole('textbox',{name:'Customer name',exact:true}).fill('Mai Nguyen');await page.getByRole('textbox',{name:'Phone',exact:true}).fill('4145550101');await page.getByRole('button',{name:'Done',exact:true}).click();await page.getByRole('button',{name:'+ Add service',exact:true}).click();await page.getByRole('button',{name:'Gel manicure, 30 min',exact:true}).click();await page.getByRole('button',{name:'Done',exact:true}).click();};
  try{
    await t.test('payment-required result keeps its draft identity and never inserts a quote into the booking list',async()=>{
      await begin('payment','&failOnce=1');await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('alert').waitFor();await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('region',{name:'Customer payment',exact:true}).waitFor();
      const calls=(await status('payment')).calls.filter(call=>call.kind==='create');assert.equal(calls.length,2);assert.equal(calls[0].input.idempotencyKey,calls[1].input.idempotencyKey);assert.equal(calls[0].input.idempotencyKey,calls[0].input.requestId);assert.equal(await page.getByRole('table',{name:'Bookings'}).getByText('Mai Nguyen',{exact:true}).count(),0);
      assert.equal(await page.getByRole('link',{name:'Open customer payment link'}).count(),1);assert.equal(await page.getByRole('button',{name:'Copy payment link'}).count(),1);assert.match(await page.getByRole('region',{name:'Customer payment'}).innerText(),/not confirmed/);
    });
    await t.test('24 viewports keep the payment panel and its actions inside the viewport',async()=>{
      const artifact=process.env.STAFF_QA_ARTIFACT_DIR;if(artifact)mkdirSync(artifact,{recursive:true});
      for(const[width,height]of sizes){
        await page.setViewportSize({width,height});await page.waitForTimeout(40);
        const m=await page.getByRole('region',{name:'Customer payment'}).evaluate(element=>{const box=n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,height:r.height,width:r.width};};return{panel:box(element),footer:box(element.querySelector('footer')),targets:[...element.querySelectorAll('a,button,input')].map(n=>({text:n.textContent,box:box(n)})),pageWidth:document.documentElement.scrollWidth};});
        assert.ok(m.pageWidth<=width+1,`${width}x${height}: horizontal overflow`);assert.ok(m.panel.x>=0&&m.panel.right<=width+1&&m.panel.bottom<=height+1,`${width}x${height}: panel clipped`);assert.ok(m.footer.bottom<=height+1,`${width}x${height}: footer clipped`);for(const target of m.targets)assert.ok(target.box.height>=43.5,`${width}x${height}: action ${target.text} too small`);
        if(artifact&&[[320,640],[390,844],[640,320],[820,1180],[1440,900]].some(([w,h])=>w===width&&h===height))await page.screenshot({path:path.join(artifact,`portable-payment-${width}x${height}.png`)});
      }await page.setViewportSize({width:390,height:844});
    });
    await t.test('a new editor receives a new key after finishing the customer handoff',async()=>{
      await page.getByRole('region',{name:'Customer payment'}).getByRole('button',{name:'Done',exact:true}).click();await page.getByRole('button',{name:'+ New appointment',exact:true}).click();await page.getByRole('textbox',{name:'Customer name',exact:true}).fill('Second customer');await page.getByRole('textbox',{name:'Phone',exact:true}).fill('4145550102');await page.getByRole('button',{name:'Done',exact:true}).click();await page.getByRole('button',{name:'+ Add service',exact:true}).click();await page.getByRole('button',{name:'Gel manicure, 30 min',exact:true}).click();await page.getByRole('button',{name:'Done',exact:true}).click();await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('region',{name:'Customer payment'}).waitFor();
      const calls=(await status('payment')).calls.filter(call=>call.kind==='create');assert.equal(calls.length,3);assert.notEqual(calls[2].input.idempotencyKey,calls[1].input.idempotencyKey);
    });
    await t.test('all-bookings scope requires online quote and bypasses the offline queue even on an offline-enabled device',async()=>{
      await begin('offline-required','&offline=1');await context.setOffline(true);await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('alert').filter({hasText:'Connect to the internet'}).waitFor();await context.setOffline(false);assert.equal((await status('offline-required')).calls.length,0);
      await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('region',{name:'Customer payment'}).waitFor();assert.deepEqual((await status('offline-required')).calls.map(call=>call.kind),['create']);
    });
    await t.test('online-only/no-deposit retains existing offline queue and normal result behavior',async()=>{
      await begin('offline-normal','&offline=1&required=0');await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('region',{name:'New appointment',exact:true}).waitFor({state:'detached'});assert.deepEqual((await status('offline-normal')).calls.map(call=>call.kind),['enqueue']);
      await begin('normal','&required=0');await page.getByRole('button',{name:'Create appointment',exact:true}).click();await page.getByRole('region',{name:'New appointment',exact:true}).waitFor({state:'detached'});assert.equal(await page.getByRole('table',{name:'Bookings'}).getByText('Mai Nguyen',{exact:true}).count(),1);
    });
    await t.test('opening an existing pending hold recovers its customer payment link before edit/status actions',async()=>{
      await page.goto(fixture.origin+'/?session=recover&existing=1');await page.getByRole('button',{name:'Edit appointment for Held customer',exact:true}).click();await page.getByRole('region',{name:'Customer payment'}).waitFor();const calls=(await status('recover')).calls;assert.deepEqual(calls.map(call=>call.kind),['payment-link']);assert.equal(calls[0].input.bookingId,'00000000-0000-4000-8000-000000000010');
    });
    await t.test('a cancel-only POS capability keeps its existing status path without requiring payment-link create access',async()=>{
      await page.goto(fixture.origin+'/?session=cancel-only&existing=1&cancelOnly=1');await page.getByRole('button',{name:'Change status for Held customer',exact:true}).click();await page.getByRole('dialog',{name:'Appointment status'}).waitFor();assert.equal(await page.getByRole('button',{name:'Cancel appointment',exact:true}).count(),1);const calls=(await status('cancel-only')).calls;assert.deepEqual(calls.map(call=>call.kind),['manage']);assert.equal(calls[0].input.action,'read');
    });
    assert.deepEqual(errors,[]);
  }finally{await context.setOffline(false);await context.close();await browser.close();await fixture.close();}
});
