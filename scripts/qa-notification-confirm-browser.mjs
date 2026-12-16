import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright-core';
export async function runNotificationConfirmBrowser({fixture,base,ids,cookieSets,output,receipt,record,layout,booking}){
  const retainedRequest=path.join(output,'retained-shell-request.json');
  if(fs.existsSync(retainedRequest)){
    const settings=JSON.parse(fs.readFileSync(retainedRequest,'utf8'));
    fs.unlinkSync(retainedRequest);
    const {runRetainedShellQA}=await import('./qa-notification-retained-shell-20261215.mjs?run='+Date.now());
    return runRetainedShellQA({fixture,base,ids,cookieSets,output,settings});
  }
  const staleRequest=path.join(output,'stale-hint-request.json');
  if(fs.existsSync(staleRequest)){
    fs.unlinkSync(staleRequest);
    const {runStaleHintQA}=await import('./qa-notification-stale-hint.mjs?run='+Date.now());
    return runStaleHintQA({fixture,base,ids,cookieSets,output});
  }
  const perfRequest = path.join(output, 'perf-request.json');
  if (fs.existsSync(perfRequest)) {
    const settings = JSON.parse(fs.readFileSync(perfRequest, 'utf8'));
    fs.unlinkSync(perfRequest);
    const {runNotificationPerf} = await import('./qa-notification-confirm-perf.mjs?run=' + Date.now());
    return runNotificationPerf({fixture,base,ids,cookieSets,output,settings});
  }
  const previousReceipt=path.join(output,'full-source-qa.json');
  if(fs.existsSync(previousReceipt))fs.copyFileSync(previousReceipt,path.join(output,`full-source-qa-before-functional-${Date.now()}.json`));
  receipt.checks=[];receipt.viewportChecks=[];receipt.functionalRunStartedAt=new Date().toISOString();delete receipt.error;
  receipt.functionalTimingClaims=false;
  const productFiles=['app/bookings/booking-workspace-client.tsx','app/bookings/actions.ts','app/bookings/appointment-detail-dialog.tsx','app/notifications/notification-preview.tsx','app/notifications/notification-list.tsx','app/(app)/notifications/open/[notificationId]/route.ts','app/api/notifications/preview/route.ts','app/api/bookings/month-counts/route.ts','lib/bookings.ts','lib/beauty-relationship.ts','lib/current-context.ts','lib/notification-preview-server.ts','lib/app-notifications.ts','lib/workspace-selection.ts','lib/notification-read-sync.ts','lib/booking-month-counts-client.ts','components/notification-read-receipt.tsx','components/booking-ui/schedule-picker.tsx','supabase/migrations/20261215020000_owner_booking_atomic_response.sql','supabase/migrations/20261215223000_notification_booking_workspace_access.sql','supabase/migrations/20261216020000_booking_beauty_profile_batch.sql','supabase/migrations/20261216021000_booking_line_lookup_index.sql'];
  const productHashes=()=>Object.fromEntries(productFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  receipt.functionalProductHashesBefore=productHashes();
  receipt.localDatabaseOverlay=fixture.json("select json_build_object('beautyBatch',to_regprocedure('public.resolve_beauty_profiles_for_salon_customers(uuid,uuid[])') is not null,'bookingLineIndex',to_regclass('public.booking_lines_booking_salon_order_idx') is not null)");
  assert.deepEqual(receipt.localDatabaseOverlay,{beautyBatch:true,bookingLineIndex:true});
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  let diagnosticPage;
  try{
    const context=await browser.newContext({viewport:{width:390,height:844}});
    await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
    const page=await context.newPage(),errors=[];diagnosticPage=page;page.setDefaultTimeout(30000);page.on('pageerror',error=>errors.push(error.message));
    await context.addCookies(cookieSets.owner.map(cookie=>({...cookie,url:base,sameSite:'Lax'})));
    const tapNotice=fixture.sql(`select n.id from public.app_notifications n where n.booking_id='${ids.ownerBooking}' and n.recipient_kind='owner_manager' and n.recipient_user_id=(select recipient_user_id from public.app_notifications where id='${ids.ownerNotice}') order by n.created_at desc limit 1`);
    assert.ok(tapNotice,'Synthetic Owner notice exists for the actual row-click journey');
    await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});
    const actualRow=page.locator(`main [data-notification-id="${tapNotice}"] a[href^="/notifications/open/"]`).first();
    await actualRow.waitFor({timeout:90000});
    const taps=[];const onTap=request=>{if(new URL(request.url()).pathname===`/notifications/open/${tapNotice}`)taps.push({method:request.method(),document:request.isNavigationRequest()&&request.resourceType()==='document'});};
    page.on('request',onTap);await actualRow.click();
    await page.getByRole('button',{name:'Confirm',exact:true}).waitFor({timeout:90000});
    page.off('request',onTap);
    assert.ok(taps.some(tap=>tap.document),'Cross-workspace notification opens a real document before new workspace rendering');
    assert.equal(new URL(page.url()).pathname,'/bookings');
    await page.getByRole('button',{name:'Close notification',exact:true}).click();await page.waitForURL(url=>!url.searchParams.has('notificationPreview'));
    record('Actual in-app notification row tap from Staff enters Owner as a verified document without the access-changed reload screen');
    await context.addCookies([{name:'kingpos-selected-workspace',value:`staff:${ids.salon}`,url:base,sameSite:'Lax'}]);
    const opened=Date.now();await page.goto(`${base}/notifications/open/${ids.ownerNotice}`,{waitUntil:'domcontentloaded',timeout:180000});
    await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({timeout:90000});
    await page.getByRole('button',{name:'Confirm',exact:true}).waitFor({timeout:90000});
    assert.equal(new URL(page.url()).pathname,'/bookings');assert.equal(new URL(page.url()).searchParams.get('date'),ids.date);
    assert.ok((await context.cookies()).some(cookie=>cookie.name==='kingpos-selected-workspace'&&decodeURIComponent(cookie.value)===`manage:${ids.salon}`));
    record('Owner starting in Staff opens another employee request in authorized management workspace',{elapsedMs:Date.now()-opened});
    await layout(page,'owner-notification');
    const confirmStarted=Date.now();await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached',timeout:90000});
    await page.waitForURL(url=>!url.searchParams.has('notificationPreview'));
    assert.equal(booking(ids.ownerBooking).confirmation_status,'confirmed');assert.equal(new URL(page.url()).searchParams.has('notificationPreview'),false);assert.equal(new URL(page.url()).searchParams.get('date'),ids.date);
    assert.equal(fixture.sql(`select read_at is not null from public.app_notifications where id='${ids.ownerNotice}'`),'t');
    record('Notification Confirm commits once, acknowledges exact notice and closes to the retained day',{elapsedMs:Date.now()-confirmStarted});
    // URL cleanup deliberately dismisses old popovers. Let the completed
    // confirmation's RSC/location effects settle before starting a fresh picker.
    await page.waitForLoadState('networkidle',{timeout:30000});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const calendarRequests=[],calendarTrace=[],calendarByRequest=new Map();const onCalendar=request=>{if(new URL(request.url()).pathname==='/api/bookings/month-counts'){calendarRequests.push(request.method());const trace={method:request.method(),startedAt:Date.now(),finished:false,failure:null};calendarByRequest.set(request,trace);calendarTrace.push(trace);}};
    const calendarFinished=request=>{const trace=calendarByRequest.get(request);if(trace){trace.finished=true;trace.finishedAt=Date.now();}};
    const calendarFailed=request=>{const trace=calendarByRequest.get(request);if(trace){trace.failure=request.failure()?.errorText??'request-failed';trace.failureAt=Date.now();}};
    const calendarResponse=response=>{const trace=calendarByRequest.get(response.request());if(trace){trace.status=response.status();trace.headersAt=Date.now();}};
    page.on('request',onCalendar);page.on('response',calendarResponse);page.on('requestfinished',calendarFinished);page.on('requestfailed',calendarFailed);await page.waitForTimeout(300);assert.equal(calendarRequests.length,0,'Closed Calendar does not read monthly counts');
    const monthly=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/bookings/month-counts'&&response.request().method()==='GET');
    const calendar=page.locator('.owner-schedule-menu > summary').filter({hasText:'Calendar'});
    await calendar.click();const monthResponse=await monthly;assert.equal(monthResponse.status(),200);
    const expectedMarkers=Number(fixture.sql(`select count(*) from public.bookings where salon_id='${ids.salon}' and (start_at at time zone salon_timezone_snapshot)::date='${ids.date}' and status not in('cancelled','no_show')`));
    await page.getByRole('button',{name:ids.date,exact:true}).locator(`small[aria-label="${expectedMarkers} bookings"]`).waitFor();
    const markerReadyAt=Date.now();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const stableOpen=await calendar.evaluate(node=>node.parentElement.open);assert.equal(stableOpen,true,'Fresh Calendar remains open with admitted markers after location effects settled');
    let monthData,bodyCapture='original-browser-response';
    try{monthData=await monthResponse.json();}catch{bodyCapture='independent-authenticated-GET-after-valid-UI-marker';}
    const explicitCloseAt=Date.now();await calendar.click();await page.waitForTimeout(100);
    if(!monthData){const replay=await context.request.get(monthResponse.url());assert.equal(replay.status(),200);monthData=await replay.json();}
    assert.equal(monthData.scope,new URL(monthResponse.url()).searchParams.get('scope'));assert.equal(monthData.counts[ids.date],expectedMarkers);
    assert.deepEqual(calendarRequests,['GET']);page.off('request',onCalendar);page.off('response',calendarResponse);page.off('requestfinished',calendarFinished);page.off('requestfailed',calendarFailed);
    record('Closed Calendar makes no monthly read; fresh opening stays usable with one scope-matched GET and no Server Action',{bodyCapture,uiMarkerCount:expectedMarkers,stableOpen,markerReadyAt,explicitCloseAt,requestTrace:calendarTrace});
    await page.goto(`${base}/bookings?date=${ids.date}&bookingId=${ids.detailBooking}&view=day&tab=calendar&status=pending&staff=${ids.otherStaff}&service=${ids.service}&q=QA`,{waitUntil:'domcontentloaded',timeout:180000});
    await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor({timeout:90000});await layout(page,'owner-appointment-detail');
    const retainedUrl=new URL(page.url()),retainedScroll=await page.evaluate(()=>scrollY);
    const detailStarted=Date.now();await page.getByRole('button',{name:'Confirm appointment',exact:true}).click();await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor({state:'detached',timeout:90000});
    assert.equal(booking(ids.detailBooking).confirmation_status,'confirmed');assert.equal(new URL(page.url()).searchParams.get('date'),ids.date);
    await page.waitForURL(url=>!url.searchParams.has('bookingId'));
    const returnedUrl=new URL(page.url());
    for(const key of ['date','view','tab','status','staff','service','q'])assert.equal(returnedUrl.searchParams.get(key),retainedUrl.searchParams.get(key),`Retain ${key}`);
    await page.locator(`[data-booking-id="${ids.detailBooking}"]`).waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>scrollY),retainedScroll);
    record('Actual appointment Detail Confirm returns to current pending list, removes confirmed row, and retains date/view/filters/scroll',{elapsedMs:Date.now()-detailStarted});
    await context.clearCookies();await context.addCookies(cookieSets.staff.map(cookie=>({...cookie,url:base,sameSite:'Lax'})));
    await page.goto(`${base}/notifications/open/${ids.staffNotice}`,{waitUntil:'domcontentloaded',timeout:180000});await page.getByRole('button',{name:'Confirm',exact:true}).waitFor({timeout:90000});
    await page.getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached',timeout:90000});assert.equal(booking(ids.staffBooking).confirmation_status,'confirmed');
    record('Ordinary assigned Staff can confirm their own request and return');
    assert.equal((await context.request.get(`${base}/api/notifications/preview?id=${ids.deniedNotice}`)).status(),404);
    record('An ordinary active Staff member cannot open another employee appointment from an old notification');
    await context.clearCookies();await context.addCookies(cookieSets.outsider.map(cookie=>({...cookie,url:base,sameSite:'Lax'})));
    for(const notice of [ids.ownerNotice,ids.deniedNotice]){const response=await context.request.get(`${base}/api/notifications/preview?id=${notice}`);assert.equal(response.status(),404);}
    record('A different account cannot read either recipient notification preview');
    assert.deepEqual(errors,[],'No new browser runtime errors');receipt.pageErrors=errors;
    receipt.functionalProductHashesAfter=productHashes();assert.deepEqual(receipt.functionalProductHashesAfter,receipt.functionalProductHashesBefore,'Final functional source remains frozen');
    await context.close();
  }catch(error){
    if(diagnosticPage&&!diagnosticPage.isClosed()){
      fs.writeFileSync(path.join(output,'browser-failure.json'),JSON.stringify({url:diagnosticPage.url(),body:(await diagnosticPage.locator('body').innerText()).slice(0,15000)},null,2));
      await diagnosticPage.screenshot({path:path.join(output,'browser-failure.png'),fullPage:true}).catch(()=>{});
    }
    throw error;
  }finally{await browser.close();}
}
