import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {startStaffAppointmentFixture} from './staff-appointment-fixture.mjs';
import {launchPortableTestBrowser} from './helpers/portable-test-browser.mjs';

const viewports=[
  [320,640],[360,740],[375,812],[390,844],[414,896],[430,932],
  [640,320],[740,360],[812,375],[844,390],[896,414],[932,430],
  [768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],
  [1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600],
];
test('staff actual dialog responsive and recovery workflows',{timeout:120000},async t=>{
  const fixture=await startStaffAppointmentFixture(),browser=await launchPortableTestBrowser();
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const control=async(session,scenario)=>fetch(fixture.origin+'/__fixture/control?session='+session,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario})});
  const snapshot=session=>fetch(fixture.origin+'/__fixture/status?session='+session).then(r=>r.json());
  const open=async(session,scenario='success',extra='')=>{await page.goto(fixture.origin+'/?session='+session+'&scenario='+scenario+extra);await page.locator('.staff-create-trigger').click();await page.locator('.staff-create-dialog[open]').waitFor();await page.locator('input[name=name]').fill('Mai Nguyen');await page.locator('input[name=phone]').fill('4145550182');};
  const choose=async()=>{await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).check();await page.locator('.staff-create-time').first().click();};
  const submit=()=>page.locator('.staff-create-footer button').click();
  try{
    await t.test('24 required viewports retain one scroll body, visible action and44px targets',async()=>{
      await open('responsive');await choose();
      const artifact=process.env.STAFF_QA_ARTIFACT_DIR;if(artifact)mkdirSync(artifact,{recursive:true});
      for(const [width,height]of viewports){
        await page.setViewportSize({width,height});await page.waitForTimeout(60);
        const metrics=await page.evaluate(()=>{
          const dialog=document.querySelector('.staff-create-dialog[open]'),footer=dialog.querySelector('.staff-create-footer'),body=dialog.querySelector('.staff-create-body');
          const rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
          const targets=[...dialog.querySelectorAll('button,input:not([type=checkbox]):not([type=hidden]),select,textarea,.staff-create-service')].filter(node=>node.getClientRects().length);
          return{width:innerWidth,height:innerHeight,pageWidth:document.documentElement.scrollWidth,dialog:rect(dialog),footer:rect(footer),body:rect(body),targets:targets.map(node=>({name:node.getAttribute('aria-label')||node.getAttribute('name')||node.textContent,box:rect(node)})),endInputs:dialog.querySelectorAll('input[name*=end i]').length,endLabel:[...dialog.querySelectorAll('label,legend,p,h2')].some(node=>/end time|finish time/i.test(node.textContent))};
        });
        assert.ok(metrics.pageWidth<=width+1,`${width}x${height}: page horizontal overflow`);
        assert.ok(metrics.dialog.x>=0&&metrics.dialog.right<=width+1&&metrics.dialog.y>=0&&metrics.dialog.bottom<=height+1,`${width}x${height}: dialog outside viewport`);
        assert.ok(metrics.footer.bottom<=height+1&&metrics.footer.height>=44,`${width}x${height}: footer clipped`);
        assert.ok(metrics.body.height>0&&metrics.body.bottom<=metrics.footer.y+1,`${width}x${height}: body/action overlap`);
        for(const target of metrics.targets)assert.ok(target.box.height>=43.5,`${width}x${height}: small ${target.name} ${target.box.height}`);
        assert.equal(metrics.endInputs,0);assert.equal(metrics.endLabel,false);
        if(artifact&&[[320,640],[390,844],[640,320],[820,1180],[1440,900]].some(([w,h])=>w===width&&h===height))await page.screenshot({path:path.join(artifact,`staff-create-${width}x${height}.png`)});
      }
      await page.setViewportSize({width:390,height:844});
    });
    await t.test('network save failure retains customer/selection and uses one stable retry key',async()=>{
      await control('responsive','network');await submit();await page.getByRole('alert').filter({hasText:'Synthetic connection interrupted'}).waitFor();
      assert.equal(await page.locator('input[name=name]').inputValue(),'Mai Nguyen');assert.equal(await page.locator('input[name=phone]').inputValue(),'4145550182');assert.equal(await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).isChecked(),true);
      await control('responsive','success');await page.locator('.staff-create-footer button:enabled').waitFor();await submit();await page.getByRole('status').filter({hasText:'Appointment created in your schedule.'}).waitFor();
      const state=await snapshot('responsive'),saves=state.requests.filter(r=>r.kind==='create');assert.equal(saves.length,2);assert.equal(saves[0].input.appointment.key,saves[1].input.appointment.key);assert.ok(saves[0].input.appointment.startAt);assert.equal(state.created,1);
    });
    await t.test('availability retry and empty state preserve the draft and require an available start',async()=>{
      await open('availability','availability-error');await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).check();await page.getByRole('alert').filter({hasText:'Available times could not load'}).waitFor();assert.equal(await page.locator('.staff-create-footer button').isDisabled(),true);
      await control('availability','success');await page.locator('.staff-create-availability').getByRole('button',{name:'Retry'}).click();await page.locator('.staff-create-time').first().waitFor();assert.equal(await page.locator('input[name=name]').inputValue(),'Mai Nguyen');
      await control('availability','empty');await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).uncheck();await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).check();await page.getByRole('status').filter({hasText:'No available start times'}).waitFor();assert.equal(await page.locator('.staff-create-time').count(),0);assert.equal(await page.locator('.staff-create-footer button').isDisabled(),true);
    });
    await t.test('changing services aborts stale availability and clears an obsolete chosen time',async()=>{
      await open('race','delay-availability');await page.getByRole('checkbox',{name:'Gel manicure',exact:true}).check();
      await assertEventually(async()=>assert.equal((await snapshot('race')).pending,1));
      await control('race','empty');await page.getByRole('checkbox',{name:'Classic pedicure',exact:true}).check();await page.getByRole('status').filter({hasText:'No available start times'}).waitFor();
      await fetch(fixture.origin+'/__fixture/release?session=race',{method:'POST'});await page.waitForTimeout(150);assert.equal(await page.locator('.staff-create-time').count(),0);assert.equal(await page.locator('input[name=time]').inputValue(),'');
    });
    await t.test('a pending save disables controls and Escape cannot dismiss until it finishes',async()=>{
      await open('pending','delay-save');await choose();await submit();await page.locator('.staff-create-footer button').filter({hasText:'Creating…'}).waitFor();assert.equal(await page.getByRole('button',{name:'Close create appointment'}).isDisabled(),true);
      await page.keyboard.press('Escape');assert.equal(await page.locator('.staff-create-dialog[open]').count(),1);await fetch(fixture.origin+'/__fixture/release?session=pending',{method:'POST'});await page.getByRole('status').filter({hasText:'Appointment created in your schedule.'}).waitFor();
    });
    await t.test('required payment displays customer handoff without claiming a confirmed appointment',async()=>{
      await open('payment','payment-required','&recover=1');await choose();await submit();await page.getByRole('status').filter({hasText:'not confirmed yet'}).waitFor();assert.equal(await page.getByRole('link',{name:'Open customer payment link'}).count(),1);assert.equal(await page.getByRole('button',{name:'Copy payment link'}).count(),1);assert.equal(await page.locator('.staff-create-footer').count(),0);assert.equal((await snapshot('payment')).created,0);
    });
    await t.test('closing handoff keeps an existing unpaid appointment recoverable without a false Confirm action',async()=>{
      await page.locator('dialog[open]').getByRole('button',{name:'Done',exact:true}).click();
      const recovery=page.getByRole('region',{name:'Existing pending appointment'});assert.equal(await recovery.getByRole('button',{name:'Confirm',exact:true}).count(),0);
      await recovery.getByRole('button',{name:'Payment link',exact:true}).click();await recovery.getByRole('link',{name:'Open customer payment link'}).waitFor();
      const calls=(await snapshot('payment')).requests.filter(row=>row.kind==='payment-link');assert.equal(calls.length,1);assert.equal(calls[0].input.bookingId,'00000000-0000-4000-8000-000000000500');
      await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('Clipboard permission denied');}}}));
      await recovery.getByRole('button',{name:'Copy payment link'}).click();await recovery.getByRole('alert').filter({hasText:'Select and copy'}).waitFor();assert.equal(await recovery.getByRole('textbox',{name:'Payment link',exact:true}).isEditable(),false);assert.match(await recovery.getByRole('textbox',{name:'Payment link',exact:true}).inputValue(),/booking-payment\/synthetic-customer$/);
      for(const[width,height]of viewports){await page.setViewportSize({width,height});const metrics=await recovery.evaluate(element=>({pageWidth:document.documentElement.scrollWidth,targets:[...element.querySelectorAll('button,a,input')].map(node=>({name:node.textContent,rect:{height:node.getBoundingClientRect().height,right:node.getBoundingClientRect().right,x:node.getBoundingClientRect().x}}))}));assert.ok(metrics.pageWidth<=width+1,`${width}x${height}: recovery overflow`);for(const target of metrics.targets){assert.ok(target.rect.height>=43.5,`${width}x${height}: small recovery ${target.name}`);assert.ok(target.rect.x>=0&&target.rect.right<=width+1,`${width}x${height}: recovery action overflow`);}if(process.env.STAFF_QA_ARTIFACT_DIR&&[320,390,820,1440].includes(width))await page.screenshot({path:path.join(process.env.STAFF_QA_ARTIFACT_DIR,`staff-payment-recovery-${width}x${height}.png`)});}
      await page.setViewportSize({width:390,height:844});await control('payment','network');await recovery.getByRole('button',{name:'Refresh payment link'}).click();await recovery.getByRole('alert').filter({hasText:'could not load'}).waitFor();
      await control('payment','empty');await recovery.getByRole('button',{name:'Refresh payment link'}).click();await recovery.getByRole('status').filter({hasText:'No active staff-created'}).waitFor();assert.equal(await recovery.getByRole('link').count(),0);assert.equal(await recovery.getByRole('button',{name:'Confirm',exact:true}).count(),0);
    });
    assert.deepEqual(errors,[],'actual component emits no browser runtime errors');
  }finally{await page.close();await browser.close();await fixture.close();}
});
async function assertEventually(assertion){let last;for(let i=0;i<30;i++){try{return await assertion();}catch(error){last=error;await new Promise(resolve=>setTimeout(resolve,50));}}throw last;}
