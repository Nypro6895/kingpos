import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {withBrowser, id} from './helpers/appointment-services-editor-fixture.mjs';

const output = 'artifacts/notification-confirm-20261215/owner-ui';
const sizes = [
  [320,568],[360,640],[375,812],[390,844],[414,896],[430,932],
  [568,320],[640,360],[812,375],[844,390],[896,414],[932,430],
  [768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],
  [1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600],
];
async function pending(page) {
  await page.evaluate(() => window.changeFixture({booking:{status:'pending',normalizedStatus:'pending',confirmation_status:'requested'}}));
  await page.getByRole('button',{name:'Confirm appointment',exact:true}).waitFor();
}

test('Confirm returns only after server acknowledgement, once, with no duplicate refresh or POS mutation', {timeout:60000}, async () => withBrowser(async ({page}) => {
  const p=await page(); await pending(p);
  await p.evaluate(()=>{f.deferStatus=true; history.replaceState(null,'','/bookings?date=2026-12-16&view=list&staff=one&bookingId='+fixtureBooking.id+'#calendar');});
  const original=await p.evaluate(()=>location.href);
  await p.getByRole('button',{name:'Confirm appointment',exact:true}).evaluate(button=>{button.click();button.click();});
  await p.waitForFunction(()=>f.statusCalls.length===1);
  assert.equal(await p.evaluate(()=>f.closeCount??0),0);
  assert.equal(await p.getByRole('button',{name:'Back to Book'}).isDisabled(),true);
  await p.evaluate(()=>window.resolveStatus({ok:true,message:'Confirmed.',committedBooking:{id:fixtureBooking.id,status:'confirmed',confirmationStatus:'confirmed',updatedAt:'2026-12-10T15:02:00Z'}}));
  await p.waitForFunction(()=>f.closeCount===1);
  assert.deepEqual(await p.evaluate(()=>f.confirmedBookings),[{id:id(90),status:'confirmed',confirmationStatus:'confirmed',updatedAt:'2026-12-10T15:02:00Z'}]);
  assert.equal(await p.evaluate(()=>f.refreshes),0);
  assert.equal(await p.evaluate(()=>(f.ticketCalls??[]).length),0);
  assert.equal(await p.evaluate(()=>location.href),original,'Detail delegates return to caller instead of navigating back through unrelated history');
  await p.close();
}));

test('failed confirmation stays open with the same booking and no confirmed projection', {timeout:60000}, async () => withBrowser(async ({page}) => {
  const p=await page(); await pending(p);
  await p.evaluate(()=>f.statusError='This appointment changed on another screen. Review the latest appointment.');
  await p.getByRole('button',{name:'Confirm appointment',exact:true}).click();
  await p.getByRole('alert').waitFor();
  assert.equal(await p.evaluate(()=>f.closeCount??0),0);
  assert.equal(await p.evaluate(()=>(f.confirmedBookings??[]).length),0);
  assert.equal(await p.getByRole('heading',{name:'Appointment details',exact:true}).count(),1);
  assert.equal(await p.evaluate(()=>f.refreshes),0);
  await p.close();
}));

test('all required viewports retain usable pending, failed and successful Confirm controls', {timeout:120000}, async () => withBrowser(async ({page}) => {
  mkdirSync(output,{recursive:true}); const results=[];
  for(const [width,height] of sizes) {
    const p=await page(width,height); await pending(p);
    const button=p.getByRole('button',{name:'Confirm appointment',exact:true});
    const bounds=await button.boundingBox();
    assert.ok(bounds.width>=44&&bounds.height>=44,`Confirm touch target ${width}x${height}`);
    assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width+1,`Confirm fits ${width}x${height}`);
    assert.ok(bounds.y>=0&&bounds.y+bounds.height<=height+1,`Confirm visible ${width}x${height}`);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.equal(await p.getByRole('dialog').evaluate(dialog=>dialog.scrollWidth>dialog.clientWidth+1),false);
    if([[320,568],[390,844],[820,1180],[1440,900],[900,600]].some(([w,h])=>w===width&&h===height))
      await p.screenshot({path:`${output}/owner-confirm-${width}x${height}.png`,fullPage:true});
    await p.evaluate(()=>f.statusError='Unable to confirm. Refresh the schedule before trying again.');
    await button.click(); await p.getByRole('alert').waitFor();
    assert.equal(await p.evaluate(()=>f.closeCount??0),0);
    await p.evaluate(()=>f.statusError=''); await button.click();
    await p.waitForFunction(()=>f.closeCount===1);
    assert.equal(await p.evaluate(()=>f.statusCalls.length),2);
    assert.equal(await p.evaluate(()=>f.refreshes),0);
    results.push({width,height,pending:true,failureStayedOpen:true,successReturnCallback:true,extraRefreshes:0});
    await p.close();
  }
  writeFileSync(`${output}/responsive.json`,JSON.stringify({source:process.cwd(),results},null,2));
}));
