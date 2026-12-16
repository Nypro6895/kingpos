import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

export async function runStaleHintQA({fixture,base,ids,cookieSets,output}){
  assert.equal(fixture.evidence.network,'none');
  const directory=path.join(output,'stale-hint-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(directory,{recursive:true});
  const result={startedAt:new Date().toISOString(),scope:'Actual retained notification row after reassignment; only the owned disposable deniedBooking assignment changes and is restored.',attempts:[]};
  const save=()=>fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(result,null,2));
  const actor=fixture.sql(`select recipient_user_id from public.app_notifications where id='${ids.ownerNotice}'`),notice=randomUUID();
  const assigned=staff=>fixture.sql(`begin;update public.bookings set staff_id='${staff}' where id='${ids.deniedBooking}' and salon_id='${ids.salon}';update public.booking_lines set assigned_staff_id='${staff}' where booking_id='${ids.deniedBooking}' and salon_id='${ids.salon}';commit;`);
  let browser;
  try{
    assigned(ids.ownerStaff);
    fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)values('${notice}','${ids.account}','${ids.salon}','${actor}','staff','public_booking_created','${ids.deniedBooking}','Cached Staff booking request','Synthetic cached-row fixture.','/staff/appointments','public_booking_created_staff:${ids.deniedBooking}:${notice}')`);
    browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
    await context.route('**/*',route=>['localhost','127.0.0.1'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
    page.setDefaultTimeout(30000);
    for(let attempt=1;attempt<=2;attempt++){
      assigned(ids.ownerStaff);
      await context.addCookies(cookieSets.owner.map(cookie=>({...cookie,value:cookie.name==='kingpos-selected-workspace'?`staff:${ids.salon}`:cookie.value,url:base,sameSite:'Lax'})));
      await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});
      const row=page.locator(`main [data-notification-id="${notice}"] a[href^="/notifications/open/"]`).first();await row.waitFor();await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
      const owner={token:cookieSets.owner.find(cookie=>cookie.name==='sb-access-token').value};
      const initial=fixture.rpc(owner,'notification_open_target_with_booking_access',{p_id:notice});assert.equal(initial.recipient_kind,'staff');
      assigned(ids.otherStaff);
      const fresh=fixture.rpc(owner,'notification_open_target_with_booking_access',{p_id:notice});assert.equal(fresh.recipient_kind,'owner_manager');
      const requests=[];const onRequest=request=>{const url=new URL(request.url());if(['/bookings',`/notifications/open/${notice}`,'/api/notifications/preview','/api/experience/context'].includes(url.pathname))requests.push({method:request.method(),kind:url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id'),document:request.isNavigationRequest()&&request.resourceType()==='document',rsc:url.searchParams.has('_rsc')});};page.on('request',onRequest);
      const started=performance.now();
      const ready=Promise.all([page.getByRole('heading',{name:'Cached Staff booking request',exact:true}).waitFor(),page.locator(`[data-booking-id="${ids.deniedBooking}"] .owner-agenda-edit`).waitFor()]).then(()=> 'ready').catch(()=> 'not-ready');
      const guard=page.getByText('Your access has changed. Reload to continue.',{exact:true}).waitFor().then(()=> 'guard-reload').catch(()=> 'not-ready');
      await row.click();const outcome=await Promise.race([ready,guard]);
      const snapshot={attempt,outcome,elapsedMs:Math.round(performance.now()-started),initialEffectiveKind:initial.recipient_kind,freshEffectiveKind:fresh.recipient_kind,requests};
      result.attempts.push(snapshot);save();await page.screenshot({path:path.join(directory,`attempt-${attempt}.png`),fullPage:true});page.off('request',onRequest);
      console.log(JSON.stringify({staleHintAttempt:attempt,outcome,elapsedMs:snapshot.elapsedMs}));
    }
    result.status=result.attempts.every(attempt=>attempt.outcome==='ready')?'ready':'reproduced';result.finishedAt=new Date().toISOString();save();
    console.log('Stale hint QA evidence: '+directory);
  }catch(error){result.status='failed';result.error=fixture.redact(error.message);save();throw error;}
  finally{assigned(ids.ownerStaff);result.assignmentRestored=true;save();await browser?.close();}
}
