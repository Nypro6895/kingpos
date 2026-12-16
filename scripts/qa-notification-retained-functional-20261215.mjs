import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';

const sizes=[...[320,360,375,390,414,430].flatMap(width=>[[width,844],[844,width]]),[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,650],[900,600]];
const settle=async page=>{await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
export async function runRetainedFunctional({fixture,base,ids,cookieSets,directory,result,save,settings={}}){
  result.checks=[];result.viewportChecks=[];result.functionalTimingClaims=false;
  const record=(name,details={})=>{result.checks.push({name,...details});save();console.log(name);};
  const booking=id=>fixture.json(`select row_to_json(b) from public.bookings b where id='${id}'`);
  const actor=fixture.sql(`select recipient_user_id from public.app_notifications where id='${ids.ownerNotice}'`);
  let notice=fixture.sql(`select id from public.app_notifications where recipient_user_id='${actor}' and booking_id='${ids.ownerBooking}' and title='Retained owner booking request' and body='Synthetic retained-shell functional fixture.' order by created_at desc limit 1`);
  if(!notice){notice=randomUUID();fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)values('${notice}','${ids.account}','${ids.salon}','${actor}','owner_manager','public_booking_created','${ids.ownerBooking}','Retained owner booking request','Synthetic retained-shell functional fixture.','/bookings','public_booking_created:${ids.ownerBooking}:${notice}')`);}
  else fixture.sql(`update public.app_notifications set created_at=now(),read_at=null where id='${notice}' and recipient_user_id='${actor}' and account_id='${ids.account}'`);
  const assigned=staff=>fixture.sql(`begin;update public.bookings set staff_id='${staff}' where id='${ids.deniedBooking}' and salon_id='${ids.salon}';update public.booking_lines set assigned_staff_id='${staff}' where booking_id='${ids.deniedBooking}' and salon_id='${ids.salon}';commit;`);
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  let diagnosticPage;
  try{
    const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();diagnosticPage=page;page.setDefaultTimeout(30000);
    await context.addInitScript(()=>{window.__reylumiDiagnosticsEnabled=true;window.__qaMutationEvents=[];window.addEventListener('reylumi:experience-mutation',event=>{window.__qaMutationEvents.push({atMs:performance.now(),keys:Object.keys(event.detail??{}),path:typeof event.detail?.path==='string'?new URL(event.detail.path,location.origin).pathname:null,stack:new Error('qa-mutation').stack?.split('\n').slice(1,9)});});});
    let phase='retained-confirm';const errors=[],consoleErrors=[];page.on('pageerror',error=>errors.push(error.message.slice(0,300)));page.on('console',message=>{if(message.type()==='error')consoleErrors.push({phase,text:fixture.redact(message.text()).slice(0,300)});});
    await context.route('**/*',route=>['localhost','127.0.0.1'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
    const login=async(name,workspace)=>{await context.clearCookies();await context.addCookies(cookieSets[name].map(cookie=>({...cookie,value:cookie.name==='kingpos-selected-workspace'&&workspace?workspace:cookie.value,url:base,sameSite:'Lax'})));};
    const mark=async id=>{
      if(id){const row=page.locator(`main [data-notification-id="${id}"] a[href^="/notifications/open/"]`).first();await row.scrollIntoViewIfNeeded();await row.evaluate(node=>{window.__qaRetainedAnchor=node;scrollTo({top:Math.max(0,scrollY+node.getBoundingClientRect().top-120),behavior:'instant'});});}
      else await page.evaluate(()=>{window.__qaRetainedAnchor=null;});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      return page.evaluate(()=>{
        window.__qaRetainedNodes={main:document.querySelector('main'),header:document.querySelector('header'),nav:document.querySelector('nav')};
        window.__qaDomSnapshot=()=>{
          const root=document.querySelector('main [data-notification-id],main [data-booking-id]')??document.querySelector('main');let fiber=root?.[Object.keys(root??{}).find(key=>key.startsWith('__reactFiber$'))],context=null;
          for(let depth=0;fiber&&depth<180&&!context;fiber=fiber.return,depth++)for(let dependency=fiber.dependencies?.firstContext;dependency;dependency=dependency.next){const value=dependency.memoizedValue?.context;if(value?.scope){context={scope:value.scope,viewerId:value.viewerId,workspaceId:value.workspaceId,salonId:value.salonId};break;}}
          return{path:location.pathname,query:location.search,scroll:scrollY,context,active:{tag:document.activeElement?.tagName,top:document.activeElement?.getBoundingClientRect().top,bottom:document.activeElement?.getBoundingClientRect().bottom},anchor:window.__qaRetainedAnchor?{connected:window.__qaRetainedAnchor.isConnected,top:window.__qaRetainedAnchor.getBoundingClientRect().top,bottom:window.__qaRetainedAnchor.getBoundingClientRect().bottom}:null,nodes:Object.fromEntries(Object.entries(window.__qaRetainedNodes??{}).map(([name,node])=>[name,Boolean(node?.isConnected&&node===document.querySelector(name))]))};
        };return window.__qaDomSnapshot();
      });
    };
    const retained=async before=>{
      const actual=await page.evaluate(()=>window.__qaDomSnapshot()),sameScroll=actual.scroll===before.scroll;
      const sameAnchor=before.anchor?.connected&&actual.anchor?.connected&&Math.abs(actual.anchor.top-before.anchor.top)<=1&&Math.abs(actual.anchor.bottom-before.anchor.bottom)<=1;
      const feedAnchor=before.path==='/notifications'&&sameAnchor;
      (result.retentionChecks??=[]).push({before,actual,reason:sameScroll?'same-window-scroll':feedAnchor?'feed-original-connected-anchor-preserved-after-layout-growth':'retention-failed'});save();
      assert.equal(actual.path,before.path);assert.equal(actual.query,before.query);assert.deepEqual(actual.context,before.context);assert.ok(actual.nodes.main&&actual.nodes.header&&actual.nodes.nav);
      assert.ok(sameScroll||feedAnchor,'Preserve absolute scroll; notification feed may retain the exact connected original anchor when data grows above it');return actual;
    };
    const openCenter=async id=>{const row=page.locator(`main [data-notification-id="${id}"] a[href^="/notifications/open/"]`).first();await row.waitFor();await row.click();await page.getByRole('button',{name:'Close notification',exact:true}).waitFor();};
    const close=async()=>{await page.getByRole('button',{name:'Close notification',exact:true}).click();await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached'});await settle(page);};
    const confirmPopup=async(bookingId,updated)=>{
      // Some Chromium builds discard a completed Flight stream before
      // Playwright can request response.text(). Read a clone in this synthetic
      // page only. Keep the real request, server proof and UI checks intact.
      await page.evaluate(expected=>{
        window.__reylumiDiagnostics?.clear();window.__qaMutationEvents=[];
        const original=window.fetch, began=performance.now();
        window.__qaCommitted=null;
        const observed=async(input,init)=>{
          const response=await original(input,init);
          const headers=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));
          if(headers.has('next-action') && response.ok){
            const headersMs=Math.round(performance.now()-began);
            void response.clone().text().then(raw=>{
              if(raw.length>256*1024)return;
              for(const line of raw.split('\n')){
                const separator=line.indexOf(':');if(separator<0)continue;
                let data;try{data=JSON.parse(line.slice(separator+1));}catch{continue;}
                if(data?.ok!==true||data.committedBooking?.id!==expected)continue;
                window.__qaCommitted={headersMs,bodyMs:Math.round(performance.now()-began),status:response.status,
                  viewerId:data.viewerId,salonId:data.salonId,bookingId:data.committedBooking.id,
                  updatedAt:data.committedBooking.updatedAt,committedStatus:data.committedBooking.status,
                  committedConfirmation:data.committedBooking.confirmationStatus};break;
              }
            }).catch(()=>{});
          }
          return response;
        };
        window.fetch=observed;
        window.__qaStopObservation=()=>{if(window.fetch===observed)window.fetch=original;};
      },bookingId);
      const started=performance.now(),requests=[],postResponses=[];
      const onRequest=request=>{const url=new URL(request.url());if(request.resourceType()==='document'||url.searchParams.has('_rsc')||request.method()==='GET'&&['/bookings','/workspace/open','/api/experience/context'].includes(url.pathname))requests.push({atMs:Math.round(performance.now()-started),path:url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id'),method:request.method(),document:request.resourceType()==='document',rsc:url.searchParams.has('_rsc')});};
      const onResponse=async response=>{
        if(response.request().method()==='POST')postResponses.push({atMs:Math.round(performance.now()-started),path:new URL(response.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id'),status:response.status(),serverAction:Boolean(response.request().headers()['next-action']),actionRevalidated:response.headers()['x-action-revalidated']??null});
      };
      page.on('request',onRequest);page.on('response',onResponse);
      try{
        await page.getByRole('dialog',{name:'Notification',exact:true}).getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('heading',{name:'Notification',exact:true}).waitFor({state:'detached',timeout:90000});
        const popupClosedMs=Math.round(performance.now()-started);
        const committedReceipt=await (await page.waitForFunction(()=>window.__qaCommitted,null,{timeout:30000})).jsonValue();
        assert.ok(postResponses.some(row=>row.serverAction&&row.status===200),'A successful server action delivered this receipt');
        const trace={kind:'single-functional-sample-not-controlled-before-after',committedReceipt,popupClosedMs,listUpdatedMs:null,requests,postResponses,postCloseSnapshot:await page.evaluate(()=>window.__qaDomSnapshot())};(result.confirmTraces??=[]).push(trace);save();
        if(updated)try{await updated();trace.listUpdatedMs=Math.round(performance.now()-started);}catch(error){trace.updateError=fixture.redact(error.message);save();throw error;}
        await settle(page);Object.assign(trace,{diagnosticTrace:await page.evaluate(()=>window.__reylumiDiagnostics?.snapshot()??[]),mutationEvents:await page.evaluate(()=>window.__qaMutationEvents),postCloseSnapshot:await page.evaluate(()=>window.__qaDomSnapshot())});save();
        assert.deepEqual(requests,[],'Confirm cannot reload document, RSC, workspace, context or Bookings');assert.equal(committedReceipt.committedStatus,'confirmed');assert.equal(committedReceipt.committedConfirmation,'confirmed');return trace;
      }
      finally{page.off('request',onRequest);page.off('response',onResponse);await page.evaluate(()=>window.__qaStopObservation?.());}
    };
    const layout=async label=>{for(const[width,height]of sizes){await page.setViewportSize({width,height});await page.waitForTimeout(50);const metrics=await page.evaluate(()=>{const dialog=[...document.querySelectorAll('dialog[open]')].at(-1),bounds=dialog?.getBoundingClientRect();return{horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,dialog:bounds?{left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom}:null,primary:[...(dialog?.querySelectorAll('button')??[])].filter(node=>node.getClientRects().length&&/confirm|close|back to book/i.test((node.getAttribute('aria-label')||'')+' '+node.textContent)).map(node=>({name:node.getAttribute('aria-label')||node.textContent,height:node.getBoundingClientRect().height}))};});assert.equal(metrics.horizontalOverflow,false,`${label} ${width}x${height} overflow`);assert.ok(metrics.dialog&&metrics.dialog.left>=-1&&metrics.dialog.right<=width+1&&metrics.dialog.top>=-1&&metrics.dialog.bottom<=height+1,`${label} ${width}x${height} dialog fits`);for(const control of metrics.primary)assert.ok(control.height>=43.5,`${label} target ${control.name}`);result.viewportChecks.push({label,width,height,...metrics});if([[320,844],[390,844],[844,390],[820,1180],[1440,900]].some(([w,h])=>w===width&&h===height))await page.screenshot({path:path.join(directory,`${label}-${width}x${height}.png`),fullPage:true});}await page.setViewportSize({width:390,height:844});save();};
    const projectionState=()=>page.evaluate(id=>{
      const row=document.querySelector(`[data-booking-id="${id}"]`),start=row??document.querySelector('[data-booking-id]')??document.querySelector('main');
      let fiber=start?.[Object.keys(start??{}).find(key=>key.startsWith('__reactFiber$'))],state={rowPresent:Boolean(row),dirtyNotice:/An appointment changed/.test(document.body.textContent??''),components:[]};
      const closed=row=>row?{id:row.id,salon_id:row.salon_id,updated_at:row.updated_at,status:row.status,confirmation_status:row.confirmation_status,normalizedStatus:row.normalizedStatus}:null;
      for(let depth=0;fiber&&depth<80;fiber=fiber.return,depth++){
        const name=fiber.type?.name??fiber.type?.render?.name??'';
        if(name==='ExperienceScopeProvider'){const context=fiber.memoizedProps?.context;state.context=context?{scope:context.scope,viewerId:context.viewerId,salonId:context.salonId,workspaceId:context.workspaceId}:null;}
        if(name.includes('BookingWorkspace')){const props=fiber.memoizedProps??{};const item={name,salonId:props.salonId,statusFilter:props.filters?.status,date:props.filters?.date,row:closed(props.bookings?.find(row=>row.id===id)),hooks:[]};for(let hook=fiber.memoizedState,index=0;hook&&index<100;hook=hook.next,index++){const value=Array.isArray(hook.memoizedState)&&hook.memoizedState.length===2?hook.memoizedState[0]:hook.memoizedState;if(Array.isArray(value)&&value.some(row=>row?.committedBooking))item.hooks.push({index,receipts:value.map(receipt=>({scope:receipt.scope,viewerId:receipt.viewerId,salonId:receipt.salonId,expectedUpdatedAt:receipt.expectedUpdatedAt,committedBooking:receipt.committedBooking}))});if(value&&typeof value==='object'&&Array.isArray(value.bookings)&&Array.isArray(value.dirtyBookingIds))item.hooks.push({index,projection:closed(value.bookings.find(row=>row.id===id)),dirtyBookingIds:value.dirtyBookingIds});}state.components.push(item);}
      }
      const dialog=document.querySelector('dialog[open]');let popup=dialog?.[Object.keys(dialog??{}).find(key=>key.startsWith('__reactFiber$'))];for(let depth=0;popup&&depth<50;popup=popup.return,depth++)if(popup.type?.name==='NotificationPreviewSession'){for(let hook=popup.memoizedState,index=0;hook&&index<80;hook=hook.next,index++){const value=hook.memoizedState;if(value?.schemaVersion===2)state.popup={viewerId:value.viewerId,originScope:value.requestBinding.originScope,target:value.target,booking:value.item.booking};}}
      return state;
    },ids.ownerBooking);
    if(settings.bookingProbe){
      await login('owner',`manage:${ids.salon}`);await page.goto(`${base}/bookings?date=${ids.date}&status=pending`,{waitUntil:'domcontentloaded',timeout:180000});await page.locator(`[data-booking-id="${ids.ownerBooking}"] .owner-agenda-edit`).waitFor();await settle(page);const before=await mark();result.projectionBefore=await projectionState();save();
      await page.locator('[data-app-notification-trigger]:visible').first().click();await page.locator(`[data-notification-id="${notice}"]:visible a[href^="/notifications/open/"]`).first().click();await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor();result.projectionPopup=await projectionState();save();
      try{await confirmPopup(ids.ownerBooking,()=>page.locator(`[data-booking-id="${ids.ownerBooking}"]`).waitFor({state:'detached'}));}finally{result.projectionAfter=await projectionState();save();}
      await retained(before);record('Focused Owner pending-row commit projection probe');return;
    }
    await login('owner',`staff:${ids.salon}`);
    await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);
    let before=await mark(notice);
    const selectedBefore=(await context.cookies()).find(cookie=>cookie.name==='kingpos-selected-workspace').value;
    const previewResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/notifications/preview'&&new URL(response.url()).searchParams.get('id')===notice);
    await openCenter(notice);await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor();await page.getByRole('dialog',{name:'Notification',exact:true}).getByRole('button',{name:'Confirm',exact:true}).waitFor();
    const admitted=await previewResponse,scope=admitted.request().headers()['x-reylumi-notification-origin-scope'];assert.ok(scope);
    await retained(before);assert.equal((await context.cookies()).find(cookie=>cookie.name==='kingpos-selected-workspace').value,selectedBefore);
    await layout('retained-owner-notification');
    for(let attempt=0;attempt<20&&fixture.sql(`select read_at is not null from public.app_notifications where id='${notice}'`)!=='t';attempt++)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(fixture.sql(`select read_at is not null from public.app_notifications where id='${notice}'`),'t','Exact viewed ACK settles before conditional version comparison');
    const v2Headers=()=>({'x-reylumi-notification-request':randomUUID(),'x-reylumi-notification-origin-scope':scope});
    const fresh=await context.request.get(`${base}/api/notifications/preview?id=${notice}&v=2`,{headers:v2Headers()});assert.equal(fresh.status(),200);
    const payload=await fresh.json(),etag=fresh.headers().etag;assert.equal(payload.schemaVersion,2);assert.equal(payload.target.recipientKind,'owner_manager');assert.equal(payload.target.workspaceId,`manage:${ids.salon}`);assert.ok(etag);assert.match(fresh.headers()['cache-control'],/private/);assert.match(fresh.headers()['cache-control'],/no-store/);
    const conditionalHeaders={...v2Headers(),'if-none-match':etag};const notModified=await context.request.get(`${base}/api/notifications/preview?id=${notice}&v=2`,{headers:conditionalHeaders});assert.equal(notModified.status(),304);assert.equal(notModified.headers()['x-reylumi-notification-request'],conditionalHeaders['x-reylumi-notification-request']);assert.equal(notModified.headers()['x-reylumi-notification-origin-scope'],scope);
    assert.equal((await context.request.get(`${base}/api/notifications/preview?id=${notice}&v=2`)).status(),400,'v2 requires request correlation');assert.equal((await context.request.get(`${base}/api/notifications/preview?id=${notice}&v=2&v=2`,{headers:v2Headers()})).status(),400,'Ambiguous protocol version rejected');const legacy=await context.request.get(`${base}/api/notifications/preview?id=${notice}`);assert.equal(legacy.status(),409,'Older protocol retains its verified workspace-recovery contract');
    record('Fresh v2 preview derives Owner target while shell remains Staff; fresh conditional authorization returns correlated 304 with private/no-store policy');
    // Geometry checks intentionally resize the whole document. Start the
    // independent scroll-retention journey at a fresh stable 390px viewport.
    await close();await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);before=await mark(notice);await openCenter(notice);await page.getByRole('dialog',{name:'Notification',exact:true}).getByRole('button',{name:'Confirm',exact:true}).waitFor();
    const ownerStaffConfirm=await confirmPopup(ids.ownerBooking);
    assert.equal(booking(ids.ownerBooking).confirmation_status,'confirmed');await retained(before);
    assert.equal(fixture.sql(`select read_at is not null from public.app_notifications where id='${notice}'`),'t');
    const changed=await context.request.get(`${base}/api/notifications/preview?id=${notice}&v=2`,{headers:{...v2Headers(),'if-none-match':etag}});assert.equal(changed.status(),200);assert.notEqual(changed.headers().etag,etag);assert.equal((await changed.json()).item.booking.actionable,false);
    record('Owner in Staff opens another employee request, confirms durably, exact ACK and closes without changing route, workspace, main/header/nav or scroll',{confirmTrace:ownerStaffConfirm});

    for(const workspace of [`staff:${ids.salon}`,`manage:${ids.salon}`]){
      await login('owner',workspace);await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);await openCenter(notice);await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/notifications');await page.locator('dialog[open] a').first().click();await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor({timeout:90000});assert.equal(new URL(page.url()).searchParams.get('bookingId'),ids.ownerBooking);assert.equal(new URL(page.url()).searchParams.has('notificationPreview'),false);assert.equal(decodeURIComponent((await context.cookies()).find(cookie=>cookie.name==='kingpos-selected-workspace').value),`manage:${ids.salon}`);
    }
    record('Explicit View details opens the exact appointment in both same-workspace and freshly authorized Staff-to-Owner destination flows');

    // A popup from the real Bookings bell must project the commit into its
    // retained pending list without a route refresh or a workspace reset.
    fixture.sql(`update public.bookings set status='pending',confirmation_status='requested' where id='${ids.ownerBooking}' and salon_id='${ids.salon}'`);
    const calendarNotice=randomUUID();fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)values('${calendarNotice}','${ids.account}','${ids.salon}','${actor}','owner_manager','public_booking_created','${ids.ownerBooking}','Retained calendar booking request','Synthetic scoped-calendar fixture.','/bookings','public_booking_created:${ids.ownerBooking}:${calendarNotice}')`);
    await login('owner',`manage:${ids.salon}`);await page.goto(`${base}/bookings?date=${ids.date}&status=pending`,{waitUntil:'domcontentloaded',timeout:180000});await page.locator(`[data-booking-id="${ids.ownerBooking}"] .owner-agenda-edit`).waitFor();await settle(page);before=await mark();
    const calendarNavigation=[];const onCalendarRequest=request=>{const url=new URL(request.url());if(request.method()==='GET'&&['/bookings','/workspace/open','/api/experience/context'].includes(url.pathname))calendarNavigation.push({method:request.method(),path:url.pathname,rsc:url.searchParams.has('_rsc'),document:request.resourceType()==='document'});};page.on('request',onCalendarRequest);
    await page.locator('[data-app-notification-trigger]:visible').first().click();const calendarRow=page.locator(`[data-notification-id="${calendarNotice}"]:visible a[href^="/notifications/open/"]`).first();await calendarRow.waitFor();await calendarRow.click();await page.getByRole('heading',{name:'Retained calendar booking request',exact:true}).waitFor();const ownerCalendarConfirm=await confirmPopup(ids.ownerBooking,()=>page.locator(`[data-booking-id="${ids.ownerBooking}"]`).waitFor({state:'detached'}));page.off('request',onCalendarRequest);assert.equal(booking(ids.ownerBooking).confirmation_status,'confirmed');await retained(before);assert.deepEqual(calendarNavigation,[]);
    record('Real Bookings bell popup Confirm projects only the committed booking out of pending list; same main/header/nav/date/filter/scroll, no Bookings/context/workspace GET reload',{calendarNavigation,confirmTrace:ownerCalendarConfirm});

    // Reassigned notice retains its old Staff hint in the actual feed DOM.
    const stale=randomUUID();assigned(ids.ownerStaff);
    fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)values('${stale}','${ids.account}','${ids.salon}','${actor}','staff','public_booking_created','${ids.deniedBooking}','Cached Staff booking request','Synthetic retained-shell cached-row fixture.','/staff/appointments','public_booking_created_staff:${ids.deniedBooking}:${stale}')`);
    for(let attempt=1;attempt<=2;attempt++){
      await login('owner',`staff:${ids.salon}`);assigned(ids.ownerStaff);await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});const row=page.locator(`main [data-notification-id="${stale}"] a[href^="/notifications/open/"]`).first();await row.waitFor();await settle(page);before=await mark(stale);const owner={token:cookieSets.owner.find(cookie=>cookie.name==='sb-access-token').value};assert.equal(fixture.rpc(owner,'notification_open_target_with_booking_access',{p_id:stale}).recipient_kind,'staff');assigned(ids.otherStaff);assert.equal(fixture.rpc(owner,'notification_open_target_with_booking_access',{p_id:stale}).recipient_kind,'owner_manager');await row.click();await page.getByRole('heading',{name:'Cached Staff booking request',exact:true}).waitFor();await page.getByRole('dialog',{name:'Notification',exact:true}).getByRole('button',{name:'Confirm',exact:true}).waitFor();await retained(before);await close();await retained(before);
    }
    assigned(ids.ownerStaff);record('Two actual cached Staff-row reassignment cycles authorize Owner actions and retain current shell without workspace handoff');

    // Fail a real bounded preview transport, then let its Retry reach the actual endpoint.
    phase='expected-preview-network-failure';
    await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);before=await mark(notice);
    const previewPattern='**/api/notifications/preview?*';await context.route(previewPattern,route=>route.abort('failed'));
    await openCenter(notice);await page.getByRole('button',{name:'Retry',exact:true}).first().waitFor();assert.equal(await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).isVisible(),false,'No cached private body before a fresh grant');await retained(before);await context.unroute(previewPattern);await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor();await retained(before);await close();record('Preview network failure gives usable retry, exposes no cached body, and success remains in the same shell');

    // A scope reset must synchronously remove already admitted private content.
    phase='expected-account-and-scope-reset';
    const browserConditionalStatuses=[];
    for(let attempt=0;attempt<2;attempt++){
      const browserConditional=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/notifications/preview'&&new URL(response.url()).searchParams.get('id')===notice);await openCenter(notice);await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor();const status=(await browserConditional).status();browserConditionalStatuses.push(status);if(status===304)break;assert.equal(status,200,'A relative-time or ACK revision may legitimately change the private representation');await close();
    }
    assert.equal(browserConditionalStatuses.at(-1),304,'Actual browser reopens cached content only after fresh conditional authorization');await page.evaluate(()=>window.dispatchEvent(new CustomEvent('reylumi:experience-reset',{detail:{reason:'synthetic-account-reset'}})));await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).waitFor({state:'hidden'});record('Actual browser 304 reopens only after fresh proof; experience/account reset removes admitted popup content immediately',{browserConditionalStatuses});

    // Hold a real authorized response across a subsequent reset. Nothing from
    // the old generation may appear after account or salon-scope change.
    for(const event of ['reylumi:experience-reset','reylumi:experience-scope-changed']){
      await login('owner',`staff:${ids.salon}`);await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});await settle(page);
      let release,acquired;const gate=new Promise(resolve=>{release=resolve;}),received=new Promise(resolve=>{acquired=resolve;});
      await context.route(previewPattern,async route=>{const headers={...route.request().headers()};delete headers['if-none-match'];const response=await route.fetch({headers});acquired(response.status());await gate;await route.fulfill({response}).catch(()=>{});});
      try{await openCenter(notice);assert.equal(await received,200);if(event==='reylumi:experience-reset')await login('outsider');await page.evaluate(name=>window.dispatchEvent(new CustomEvent(name,{detail:{reason:'synthetic-account-or-salon-reset'}})),event);release();await settle(page);assert.equal(await page.getByRole('heading',{name:'Retained owner booking request',exact:true}).isVisible(),false,'A late previously authorized private body cannot cross the reset boundary');}
      finally{release();await context.unroute(previewPattern);}
    }
    record('Held real authorized preview responses are discarded after a real account-cookie switch/reset and a salon-scope reset event');

    await login('owner',`manage:${ids.salon}`);
    phase='appointment-confirm';
    await page.goto(`${base}/bookings?date=${ids.date}&bookingId=${ids.detailBooking}&view=day&tab=calendar&status=pending&staff=${ids.otherStaff}&service=${ids.service}&q=QA`,{waitUntil:'domcontentloaded',timeout:180000});await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor();await layout('retained-appointment-detail');
    const returnUrl=new URL(page.url()),scroll=await page.evaluate(()=>scrollY);await page.getByRole('button',{name:'Confirm appointment',exact:true}).click();await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor({state:'detached',timeout:90000});await page.waitForURL(url=>!url.searchParams.has('bookingId'));assert.equal(booking(ids.detailBooking).confirmation_status,'confirmed');const returned=new URL(page.url());for(const key of ['date','view','tab','status','staff','service','q'])assert.equal(returned.searchParams.get(key),returnUrl.searchParams.get(key));await page.locator(`[data-booking-id="${ids.detailBooking}"]`).waitFor({state:'detached'});assert.equal(await page.evaluate(()=>scrollY),scroll);record('Appointment detail Confirm retains filtered date/view/scroll and removes committed booking from pending view');

    await login('staff');
    const staffActor=fixture.sql(`select recipient_user_id from public.app_notifications where id='${ids.staffNotice}'`);let staffNotice=fixture.sql(`select id from public.app_notifications where recipient_user_id='${staffActor}' and booking_id='${ids.staffBooking}' and title='Retained Staff schedule request' order by created_at desc limit 1`);if(!staffNotice){staffNotice=randomUUID();fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key)values('${staffNotice}','${ids.account}','${ids.salon}','${staffActor}','staff','public_booking_created','${ids.staffBooking}','Retained Staff schedule request','Synthetic assigned Staff functional fixture.','/staff/appointments','public_booking_created_staff:${ids.staffBooking}:${staffNotice}')`);}else fixture.sql(`update public.app_notifications set created_at=now(),read_at=null where id='${staffNotice}' and recipient_user_id='${staffActor}' and account_id='${ids.account}'`);
    await page.goto(`${base}/staff/appointments?date=${ids.date}`,{waitUntil:'domcontentloaded',timeout:180000});await page.locator(`main[data-staff-appointments-surface="staff"] [data-booking-id="${ids.staffBooking}"]`).waitFor();await settle(page);before=await mark();await page.locator('[data-app-notification-trigger]:visible').first().click();await page.locator(`[data-notification-id="${staffNotice}"]:visible a[href^="/notifications/open/"]`).first().click();await page.getByRole('dialog',{name:'Notification',exact:true}).getByRole('button',{name:'Confirm',exact:true}).waitFor();const staffConfirm=await confirmPopup(ids.staffBooking,()=>page.locator(`main[data-staff-appointments-surface="staff"] [data-booking-id="${ids.staffBooking}"][data-status="confirmed"]`).waitFor());assert.equal(booking(ids.staffBooking).confirmation_status,'confirmed');await retained(before);record('Ordinary assigned Staff confirms own request from real schedule bell; appointment becomes Confirmed without remounting Staff schedule main/header/nav',{confirmTrace:staffConfirm});
    const denied=await context.request.get(`${base}/api/notifications/preview?id=${ids.deniedNotice}&v=2`,{headers:v2Headers()});assert.equal(denied.status(),404);record('Unassigned ordinary Staff cannot read another employee request with retained-popup API');
    await login('outsider');for(const id of [ids.ownerNotice,ids.deniedNotice,notice])assert.equal((await context.request.get(`${base}/api/notifications/preview?id=${id}&v=2`,{headers:{...v2Headers(),'if-none-match':etag}})).status(),404);record('A foreign account cannot read Owner or Staff recipient notices or reuse a previous viewer ETag');
    assert.deepEqual(errors,[]);result.pageErrors=errors;result.consoleErrors=consoleErrors;assert.deepEqual(consoleErrors.filter(error=>!error.phase.startsWith('expected-')),[],'No unexpected browser console errors');await context.close();
  }catch(error){if(diagnosticPage&&!diagnosticPage.isClosed()){fs.writeFileSync(path.join(directory,'failure-state.json'),JSON.stringify(await diagnosticPage.evaluate(()=>({path:location.pathname,previewMarker:new URL(location.href).searchParams.has('notificationPreview'),dialogs:document.querySelectorAll('dialog[open]').length,alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent?.slice(0,300))})),null,2));await diagnosticPage.screenshot({path:path.join(directory,'failure.png'),fullPage:true}).catch(()=>{});}throw error;}
  finally{assigned(ids.ownerStaff);await browser.close();}
}
