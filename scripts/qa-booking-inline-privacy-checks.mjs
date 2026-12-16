// Browser checks against the exact-source, disposable fixture server owned by this task.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const standardSizes=[
  ...[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932]].flatMap(([width,height])=>[{width,height,label:`mobile-${width}-portrait`},{width:height,height:width,label:`mobile-${width}-landscape`}]),
  ...[[768,1024],[820,1180],[1024,1366]].flatMap(([width,height])=>[{width,height,label:`tablet-${width}-portrait`},{width:height,height:width,label:`tablet-${width}-landscape`}]),
  ...[1280,1366,1440,1920].map(width=>({width,height:960,label:`desktop-${width}`})),{width:900,height:600,label:'windows-900x600'},{width:900,height:650,label:'windows-900x650'},
];

export async function runChecks({server,output,fixtureIds,sizes=standardSizes,privacyOnly=false,ownerOnly=false}) {
  assert.equal(server.source,process.cwd(),'Only the source owning this task may be tested');
  const backend=server.isolatedSupabase,base=server.base;
  fixtureIds??=await fetch(backend+'/qa-meta').then(r=>r.json());
  const receipt={startedAt:new Date().toISOString(),source:server.source,base,scope:'Actual Next application, real disposable Auth/PostgREST, synthetic rows only. Background dispatch disabled.',checks:[],pageErrors:[],consoleErrors:[],blockedOrigins:[],exclusions:['physical iPhone/iPad/Safari acceptance','virtual keyboard and device safe areas','provider delivery','production environment or migration']};
  fs.mkdirSync(output,{recursive:true});
  const save=()=>fs.writeFileSync(path.join(output,privacyOnly?'privacy-browser-qa.json':ownerOnly?'owner-browser-qa.json':'inline-browser-qa.json'),JSON.stringify(receipt,null,2));
  const record=(name,data={})=>{receipt.checks.push({name,...data});save();};
  const control=async input=>{const r=await fetch(backend+'/qa-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});assert.equal(r.status,200);return r.json();};
  const state=()=>fetch(backend+'/qa-state').then(r=>r.json());
  const ownerSources=['app/(app)/bookings/page.tsx','app/bookings/booking-workspace-client.tsx','app/bookings/owner-agenda-row.tsx','app/bookings/owner-day-calendar.tsx','app/bookings/booking-workspace.css','app/bookings/appointment-row-menu.tsx','app/bookings/appointment-row-menu.module.css'];
  const privacySources=['components/staff-customer-contact-privacy.tsx','lib/staff-customer-contact-privacy.ts','lib/staff-customer-contact-policy-store.ts','app/api/staff/customer-contact-policy/route.ts','app/staff/appointments/staff-booking-visit.tsx','app/staff/appointments/staff-customer-fields.tsx','app/staff/appointments/staff-schedule-view.tsx','app/staff/appointments/staff-create-appointment.tsx','lib/experience-persistent-cache.ts','lib/use-experience-resource.ts','lib/app-local-resource.ts'];
  const relevantSources=ownerOnly?ownerSources:privacyOnly?privacySources:[...ownerSources,...privacySources];
  const hashes=()=>Object.fromEntries(relevantSources.filter(file=>fs.existsSync(file)).map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  receipt.sourceHashesAtStart=hashes();save();
  const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const contexts=[];
  let observedOwnerPage;
  async function contextFor(role){
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});contexts.push(context);
    await context.route('**/*',route=>{const u=new URL(route.request().url());if(['127.0.0.1','localhost'].includes(u.hostname))return route.continue();receipt.blockedOrigins.push(u.origin);return route.abort('blockedbyclient');});
    const page=await context.newPage();page.setDefaultTimeout(45000);
    page.on('pageerror',e=>receipt.pageErrors.push({role,text:e.message}));
    page.on('console',m=>{if(m.type()==='error')receipt.consoleErrors.push({role,text:m.text()});});
    await page.goto(backend+`/qa-${role}-login`,{waitUntil:'domcontentloaded',timeout:180000});
    return{context,page};
  }
  const waitPaint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  async function menu(page,row){const trigger=row.locator('[data-appointment-row-menu]>button');await trigger.click();await page.getByRole('button',{name:'Details',exact:true}).waitFor();await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='true',await trigger.elementHandle());await waitPaint(page);return trigger;}
  async function dimensions(page,locator){return locator.evaluate(el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,overflow:document.documentElement.scrollWidth>innerWidth+1};});}
  async function staffDetails(page){
    await page.bringToFront();
    const dialog=page.getByRole('dialog',{name:'Appointment details',exact:true});
    if(!await dialog.count())await page.getByRole('button',{name:'Appointment details: Emma Wilson',exact:true}).first().click();
    await dialog.waitFor();return dialog;
  }
  async function staffContact(page,visible){
    for(let attempt=0;attempt<15;attempt++){
      const dialog=await staffDetails(page);const link=dialog.getByRole('link',{name:fixtureIds.privatePhone,exact:true});
      if(visible&&await link.count())return dialog;
      if(!visible&&!await link.count())return dialog;
      await page.waitForTimeout(1000);
    }
    throw Error('Staff contact display did not reach '+visible);
  }
  try{
    if(!privacyOnly){
      const{page}=await contextFor('owner');
      observedOwnerPage=page;
      const installOwnerAudit=()=>{
        window.__qaBookingEvents=[];
        const record=(name,detail={})=>{const safe={};for(const key of ['scope','reason','pathname','search'])if(typeof detail?.[key]==='string')safe[key]=detail[key];window.__qaBookingEvents.push({name,at:Date.now(),detail:safe});};
        for(const name of ['reylumi:experience-reset','reylumi:app-local-reset','reylumi:experience-scope-changed','reylumi:experience-access-changed','reylumi:app-local-access-changed'])window.addEventListener(name,event=>record(name,event.detail));
        for(const name of ['reylumi:overlay-navigation','reylumi:overlay-location'])document.addEventListener(name,event=>record(name,event.detail));
        let previous='';new MutationObserver(()=>{const prompt=Array.from(document.querySelectorAll('dialog[open]')).find(el=>el.querySelector('textarea')&&/No-show|Cancel appointment/.test(el.querySelector('h2')?.textContent??''));const key=JSON.stringify({prompt:Boolean(prompt),booking:window.__qaOperationBooking??null,row:window.__qaOperationBooking?Boolean(document.querySelector('.owner-agenda-item[data-booking-id="'+window.__qaOperationBooking+'"]')):null});if(key!==previous){previous=key;record('operation-dom',{reason:key});}}).observe(document,{childList:true,subtree:true});
      };
      await page.addInitScript(installOwnerAudit);await page.evaluate(installOwnerAudit);
      const traced=new WeakMap();receipt.actionTrace=[];
      page.on('request',request=>{if(request.method()!=='POST'||new URL(request.url()).pathname!=='/bookings')return;const entry={at:new Date().toISOString(),url:request.url(),action:request.headers()['next-action']??null,body:request.postData()?.slice(0,4000)};receipt.actionTrace.push(entry);traced.set(request,entry);save();});
      page.on('response',response=>{const entry=traced.get(response.request());if(!entry)return;entry.httpStatus=response.status();void response.text().then(body=>{entry.responseBytes=body.length;entry.responseTail=body.slice(-1600).replace(/("(?:access_token|refresh_token)"\s*:\s*")[^"]+/g,'$1[redacted]');save();}).catch(error=>{entry.responseError=error.message;save();});});
      page.on('requestfailed',request=>{const entry=traced.get(request);if(entry){entry.requestFailure=request.failure()?.errorText;save();}});
      await page.goto(base+'/bookings?date='+fixtureIds.date,{waitUntil:'domcontentloaded',timeout:180000});
      await page.locator('[data-testid="booking-owner-root"]').waitFor({timeout:120000});
      const row=()=>page.locator(`.owner-agenda-item[data-booking-id="${fixtureIds.bookings.pending}"]`);
      await row().waitFor();
      assert.equal(await page.locator('.owner-schedule-date').getByRole('button',{name:'Schedule view',exact:true}).count(),0,'View icon is removed from date');
      const columns=page.locator('.owner-agenda-columns');await columns.waitFor();
      assert.equal(await columns.getByRole('button',{name:'Schedule view',exact:true}).count(),1,'View icon is after Customer in column header');
      assert.equal(await row().locator('.owner-agenda-edit').count(),0,'The old chevron entry point is removed');
      record('Source app shows the original table-column layout with view control after Customer and row dots');
      const requests=[];page.on('request',r=>{const u=new URL(r.url());if((u.pathname==='/bookings'&&u.searchParams.has('_rsc'))||u.pathname==='/api/pos/owner/bookings')requests.push({url:r.url(),method:r.method()});});
      const initialUrl=page.url(),readCount=requests.length;
      await menu(page,row());await page.getByRole('button',{name:'Details',exact:true}).click();
      await row().locator('.owner-agenda-expanded').waitFor({state:'visible'});
      assert.equal(page.url(),initialUrl);await page.waitForTimeout(250);assert.equal(requests.length,readCount,'Menu/Details uses loaded booking with no route/workspace read');
      await row().locator('summary').click();
      record('List dots and Details expand locally without URL changes or workspace/RSC reads',{url:initialUrl,reads:requests.slice(readCount)});
      const metrics=[];
      for(const size of sizes){
        await page.setViewportSize({width:size.width,height:size.height});await waitPaint(page);
        const filter=columns.getByRole('button',{name:'Schedule view',exact:true});
        await filter.scrollIntoViewIfNeeded();const filterBox=await dimensions(page,filter);
        assert.ok(filterBox.width>=44&&filterBox.height>=44,'44px view target '+size.label);assert.equal(filterBox.overflow,false,'No horizontal document overflow '+size.label);
        await filter.click();await page.getByRole('button',{name:'Day by professional',exact:true}).waitFor();await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='true',await filter.elementHandle());await waitPaint(page);
        const panel=page.locator('[data-compact-filter-panel]:visible').last(),panelBox=await dimensions(page,panel);
        assert.ok(panelBox.left>=-1&&panelBox.right<=size.width+1&&panelBox.top>=-1&&panelBox.bottom<=size.height+1,'View popup stays inside viewport '+size.label);
        await page.keyboard.press('Escape');
        const dots=row().locator('[data-appointment-row-menu]>button');await dots.scrollIntoViewIfNeeded();const dotsBox=await dimensions(page,dots);assert.ok(dotsBox.width>=44&&dotsBox.height>=44,'44px row dots '+size.label);
        await dots.click();await page.getByRole('button',{name:'Details',exact:true}).waitFor();await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='true',await dots.elementHandle());await waitPaint(page);
        const actions=page.locator('[data-compact-filter-panel]:visible').last(),actionBox=await dimensions(page,actions);
        receipt.lastMeasurement={size,filterBox,dotsBox,actionBox};save();assert.ok(actionBox.left>=-1&&actionBox.right<=size.width+1&&actionBox.top>=-1&&actionBox.bottom<=size.height+1,'Action menu stays inside viewport '+size.label);
        const touches=await actions.locator('button').evaluateAll(buttons=>buttons.filter(b=>b.getClientRects().length).map(b=>{const r=b.getBoundingClientRect();return{width:r.width,height:r.height};}));assert.ok(touches.every(b=>b.width>=44&&b.height>=44),'44px action targets '+size.label);
        if(['mobile-320-portrait','mobile-390-portrait','tablet-820-portrait','desktop-1440','windows-900x600'].includes(size.label))await page.screenshot({path:path.join(output,'row-menu-'+size.label+'.png'),fullPage:true});
        await page.keyboard.press('Escape');
        metrics.push({size,...{filterBox,dotsBox,actionBox,touches}});
      }
      record('List column header, filter and row menus fit all required viewport sizes',{metrics});
      await page.setViewportSize({width:390,height:844});
      const filter=columns.getByRole('button',{name:'Schedule view',exact:true});await filter.click();await page.getByRole('button',{name:'Day by professional',exact:true}).click();
      const calendar=page.getByRole('region',{name:'Day calendar by professional',exact:true});await calendar.waitFor();
      const professional=page.getByRole('combobox',{name:'Calendar professional',exact:true});await professional.selectOption(fixtureIds.staffA);
      const calendarReads=requests.length,calendarUrl=page.url();
      const calendarDots=calendar.locator('[data-appointment-row-menu]').first();await calendarDots.locator('button').first().click();await page.getByRole('button',{name:'Details',exact:true}).click();
      await page.waitForTimeout(250);assert.equal(page.url(),calendarUrl);assert.equal(requests.length,calendarReads,'Calendar Details remains local');
      assert.equal(await page.getByRole('dialog',{name:'Appointment details',exact:true}).count(),0,'Calendar Details does not mount full appointment dialog');
      await page.screenshot({path:path.join(output,'professional-local-details-390.png'),fullPage:true});record('Day by professional opens loaded information locally without page reads');
      // The root filter remains available in the professional header.
      await page.getByRole('button',{name:'Schedule view',exact:true}).click();await page.getByRole('button',{name:'List',exact:true}).click();await row().waitFor();
      const beforeConfirm=await state();await menu(page,row());
      const confirm=page.getByRole('button',{name:'Confirm',exact:true});await confirm.evaluate(button=>{button.click();button.click();});
      let confirmed=false;for(let attempt=0;attempt<60;attempt++){if((await state()).bookings.find(b=>b.id===fixtureIds.bookings.pending)?.status==='confirmed'){confirmed=true;break;}await page.waitForTimeout(250);}assert.ok(confirmed,'Confirmation committed to isolated database');
      const afterConfirm=await state();assert.equal(afterConfirm.events-beforeConfirm.events,1,'Double confirm results in one status event');record('Real isolated owner confirmation validates and writes once despite repeated click');
      async function operation(id,action,note){
        await page.evaluate(id=>window.__qaOperationBooking=id,id);const bookingRow=page.locator(`.owner-agenda-item[data-booking-id="${id}"]`);await menu(page,bookingRow);await page.getByRole('button',{name:action,exact:true}).click();const dialog=page.getByRole('dialog',{name:action+'?',exact:true});await dialog.waitFor();await dialog.getByRole('textbox',{name:'Reason or note (optional)',exact:true}).fill(note);await dialog.getByRole('button',{name:action,exact:true}).click();await dialog.waitFor({state:'detached'});receipt.ownerUiEvents=await page.evaluate(()=>window.__qaBookingEvents);save();return state();
      }
      const cancelled=await operation(fixtureIds.bookings.cancel,'Cancel appointment','Synthetic isolated cancellation');assert.equal(cancelled.bookings.find(b=>b.id===fixtureIds.bookings.cancel)?.status,'cancelled');
      const noShow=await operation(fixtureIds.bookings.noShow,'No-show','Synthetic isolated no-show');assert.equal(noShow.bookings.find(b=>b.id===fixtureIds.bookings.noShow)?.status,'no_show');record('Real isolated Cancel and No-show retain explicit review and reason');
      await page.goto(base+'/bookings?date='+fixtureIds.nextDate,{waitUntil:'domcontentloaded'});const future=page.locator(`.owner-agenda-item[data-booking-id="${fixtureIds.bookings.future}"]`);await future.waitFor();await menu(page,future);assert.equal(await page.getByRole('button',{name:'No-show',exact:true}).count(),0,'Future appointment cannot be marked no-show');await page.getByRole('button',{name:'Quick edit',exact:true}).click();await page.getByTestId('appointment-inline-edit').waitFor();assert.equal(new URL(page.url()).searchParams.has('bookingId'),false,'Quick edit stays on list');
      await page.screenshot({path:path.join(output,'inline-quick-edit-390.png'),fullPage:true});record('Future appointment suppresses No-show and offers existing canonical editor inline');
    }
    if(!ownerOnly){
      await control({action:'contacts',visible:true});
      const a=await contextFor('staff'),b=await contextFor('staff');
      for(const{page}of[a,b]){
        // The fixture login already opens today's exact Staff route. Starting a
        // second navigation before its initial identity redirect settles races it.
        await page.locator('.staff-visit').first().waitFor({timeout:120000});
        await staffContact(page,true);
      }
      record('Two independent authenticated Staff tabs display contact only after fresh policy verification');
      await control({action:'contacts',visible:false});
      for(const{page}of[a,b]){await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(phone=>!Array.from(document.querySelectorAll('a[href^="tel:"]')).some(el=>el.textContent===phone),fixtureIds.privatePhone,{timeout:20000});const dialog=await staffContact(page,false);assert.equal((await dialog.innerText()).includes(fixtureIds.privatePhone),false);assert.equal(await dialog.getByText('Emma Wilson',{exact:true}).count(),1,'Names stay visible');}
      record('Two loaded Staff tabs withdraw structured contacts from open Details after owner revocation while names stay visible');
      await control({action:'contacts',visible:true});
      await a.page.bringToFront();await a.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await staffContact(a.page,true);
      await a.context.setOffline(true);await a.page.waitForFunction(()=>!document.querySelector('a[href^="tel:"]'));assert.equal(await a.page.locator('a[href^="tel:"]').count(),0);record('Offline transition immediately hides previously authorized contact data');
      await control({action:'contacts',visible:false});await a.context.setOffline(false);await a.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await a.page.waitForTimeout(500);assert.equal(await a.page.locator('a[href^="tel:"]').count(),0);record('Online resume after revocation does not restore old displayed contacts');
      await a.page.screenshot({path:path.join(output,'staff-open-details-contacts-revoked-390.png'),fullPage:true});
      // Hold an actual allowed policy response, withdraw while it is in flight,
      // then return it late. The stale reply must not grant a fresh display lease.
      await control({action:'contacts',visible:true});await a.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await staffContact(a.page,true);
      const lateVerifications=[];
      await a.page.exposeFunction('__qaRecordContactVerified',()=>lateVerifications.push(Date.now()));
      await a.page.addInitScript(()=>window.addEventListener('reylumi:staff-contact-policy-verified',()=>void window.__qaRecordContactVerified()));
      let releaseHeld,heldReady;const held=new Promise(resolve=>heldReady=resolve);
      await a.page.route('**/api/staff/customer-contact-policy?**',async route=>{const response=await route.fetch();heldReady();await new Promise(resolve=>releaseHeld=resolve);try{await route.fulfill({response});}catch{}});
      await a.page.evaluate(()=>{window.addEventListener('reylumi:staff-contact-policy-verified',()=>void window.__qaRecordContactVerified());window.dispatchEvent(new Event('focus'));});
      await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(Error('Policy probe did not reach its isolated boundary')),12000))]);await a.context.setOffline(true);await control({action:'contacts',visible:false});releaseHeld();await a.page.unroute('**/api/staff/customer-contact-policy?**');await a.page.waitForTimeout(300);
      assert.equal(lateVerifications.length,0,'Late old policy response cannot grant contacts');assert.equal(await a.page.locator('a[href^="tel:"]').count(),0);
      await a.context.setOffline(false);await a.page.evaluate(()=>window.dispatchEvent(new Event('focus')));record('Late previously allowed policy reply is ignored after withdrawal');
      // New appointment lookup is read-only here. It keeps explicit staff input
      // while dropping a stored phone that had been autofilled before revocation.
      await control({action:'contacts',visible:true});const search=await contextFor('staff');await search.page.locator('.staff-visit').first().waitFor({timeout:120000});await staffContact(search.page,true);await search.page.keyboard.press('Escape');
      await search.page.locator('.staff-schedule-calendar>summary').click();await search.page.getByRole('button',{name:'Create appointment',exact:true}).click();
      const create=search.page.getByRole('dialog',{name:'Create appointment',exact:true});await create.waitFor();
      const name=create.getByRole('combobox',{name:'Customer name',exact:true}),phone=create.getByRole('combobox',{name:'Phone',exact:true});
      await name.fill('Emma');await create.getByRole('option').filter({hasText:'Emma Wilson'}).click();assert.equal(await phone.inputValue(),fixtureIds.privatePhone);
      await control({action:'contacts',visible:false});await search.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await search.page.waitForFunction(()=>document.querySelector('.staff-customer-fields input[name="phone"]')?.value==='');
      assert.equal(await name.inputValue(),'Emma Wilson','Customer name remains');await phone.fill(fixtureIds.privatePhone);await create.getByRole('option').filter({hasText:'Emma Wilson'}).waitFor();assert.equal(await create.getByRole('option').filter({hasText:'Emma Wilson'}).textContent(),'Emma Wilson','Exact-number lookup returns name without stored phone');
      await search.page.evaluate(()=>window.dispatchEvent(new Event('focus')));await search.page.waitForTimeout(500);assert.equal(await phone.inputValue(),fixtureIds.privatePhone,'Manually typed full number remains staff input');
      record('Revocation clears stored autofill and suggestions; exact full-number lookup preserves manually typed input without revealing stored phone');
    }
    assert.deepEqual(receipt.pageErrors,[],'No JavaScript runtime errors');
    receipt.expectedFixtureConsoleErrors=receipt.consoleErrors.filter(e=>(e.text.includes('/realtime/v1/websocket')&&e.text.includes('ws://127.0.0.1:'))||e.text.includes('net::ERR_INTERNET_DISCONNECTED'));
    receipt.productConsoleErrors=receipt.consoleErrors.filter(e=>!receipt.expectedFixtureConsoleErrors.includes(e));
    assert.deepEqual(receipt.productConsoleErrors,[],'No new product console errors');
    receipt.sourceHashesAtEnd=hashes();assert.deepEqual(receipt.sourceHashesAtEnd,receipt.sourceHashesAtStart,'Product source did not change during final browser acceptance');
    receipt.status='passed';receipt.finishedAt=new Date().toISOString();save();return receipt;
  }catch(error){if(observedOwnerPage&&!observedOwnerPage.isClosed())try{receipt.ownerUiEvents=await observedOwnerPage.evaluate(()=>window.__qaBookingEvents);}catch{}receipt.status='failed';receipt.error=error.stack||error.message;receipt.finishedAt=new Date().toISOString();save();throw error;}
  finally{for(const context of contexts)await context.close();await browser.close();}
}

export async function runInlineEditChecks({server,output}){
  assert.equal(server.source,process.cwd());assert.equal(server.dispatchDisabled,true);
  const backend=server.isolatedSupabase,base=server.base,ids=await fetch(backend+'/qa-meta').then(r=>r.json());
  const files=['app/(app)/bookings/page.tsx','app/bookings/owner-agenda-row.tsx','app/bookings/appointment-row-menu.tsx','app/bookings/appointment-services-editor.tsx','app/bookings/booking-workspace-client.tsx','app/bookings/owner-day-calendar.tsx'];
  const hashes=()=>Object.fromEntries(files.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  const result={source:server.source,startedAt:new Date().toISOString(),checks:[],sourceHashesAtStart:hashes(),pageErrors:[],consoleErrors:[],httpErrors:[]};
  let staleInjectedAt=0;
  const save=()=>fs.writeFileSync(path.join(output,'inline-edit-browser-qa.json'),JSON.stringify(result,null,2));
  const record=(name,data={})=>{result.checks.push({name,...data});save();};save();
  async function booking(){const login=await fetch(backend+'/qa-owner-login',{redirect:'manual'}),cookie=login.headers.getSetCookie().find(c=>c.startsWith('sb-access-token='));assert.ok(cookie);const token=cookie.slice('sb-access-token='.length).split(';')[0];const response=await fetch(backend+'/rest/v1/bookings?id=eq.'+ids.bookings.future+'&select=id,start_at,status,updated_at',{headers:{Authorization:'Bearer '+token}});assert.equal(response.status,200);return(await response.json())[0];}
  const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  try{
    await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort('blockedbyclient'));
    const page=await context.newPage();page.setDefaultTimeout(60000);page.on('pageerror',e=>result.pageErrors.push(e.message));page.on('console',m=>{if(m.type()==='error')result.consoleErrors.push({text:m.text(),url:m.location().url,at:Date.now()});});page.on('response',response=>{if(response.status()>=400)result.httpErrors.push({url:response.url(),status:response.status(),at:Date.now()});});
    await page.goto(backend+'/qa-owner-login',{waitUntil:'domcontentloaded',timeout:180000});await page.goto(base+'/bookings?date='+ids.nextDate,{waitUntil:'domcontentloaded',timeout:180000});
    const row=page.locator(`.owner-agenda-item[data-booking-id="${ids.bookings.future}"]`);await row.waitFor();
    async function edit(){await row.locator('[data-appointment-row-menu]>button').click();await page.getByRole('button',{name:'Quick edit',exact:true}).click();const host=page.getByTestId('appointment-inline-edit');await host.getByLabel('Start',{exact:true}).waitFor();return host;}
    let host=await edit();const initial=await host.getByLabel('Start',{exact:true}).inputValue();const plus15=time=>{const[h,m]=time.split(':').map(Number),n=h*60+m+15;return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');};const changed=plus15(initial);await host.getByLabel('Start',{exact:true}).fill(changed);
    const metrics=[];for(const size of standardSizes){await page.setViewportSize({width:size.width,height:size.height});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const metric=await host.evaluate(el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,overflow:document.documentElement.scrollWidth>innerWidth+1};});assert.equal(metric.overflow,false,'Inline editor body fits '+size.label);assert.ok(metric.left>=-1&&metric.right<=size.width+1,'Inline editor width fits '+size.label);metrics.push({size,...metric});}record('Actual canonical inline editor and preserved draft fit all24required sizes',{metrics});
    await page.setViewportSize({width:390,height:844});const url=page.url();
    const next=await page.locator('.owner-schedule-tabs button').evaluateAll(buttons=>{const button=buttons.find(b=>b.textContent.includes('Next day'));if(!button)return null;button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
    assert.ok(next);await page.mouse.click(next.x,next.y);await page.waitForTimeout(300);assert.equal(page.url(),url,'Real pointer cannot leave the selected day during inline editing');assert.equal(await host.getByLabel('Start',{exact:true}).inputValue(),changed);
    await host.getByRole('button',{name:'Back',exact:true}).click();const discard=page.getByRole('dialog',{name:'Discard changes?',exact:true});await discard.waitFor();await discard.getByRole('button',{name:'Keep editing',exact:true}).click();assert.equal(await host.getByLabel('Start',{exact:true}).inputValue(),changed);record('Date navigation is inert and Back protects the complete unsaved draft');
    await host.getByRole('button',{name:'Save changes',exact:true}).click();const review=page.getByRole('dialog',{name:'Review changes',exact:true});await review.waitFor();await review.getByRole('button',{name:'Save changes',exact:true}).click();await host.waitFor({state:'detached'});
    const saved=await booking(),savedTime=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Chicago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(saved.start_at));assert.equal(savedTime,changed);assert.equal(new URL(page.url()).searchParams.has('bookingId'),false);record('Inline edit saves the real canonical plan and updates the existing booking without navigating to a detail page',{bookingId:saved.id,startAt:saved.start_at});
    host=await edit();const staleDraft=plus15(changed);await host.getByLabel('Start',{exact:true}).fill(staleDraft);await host.getByRole('button',{name:'Save changes',exact:true}).waitFor();
    // The concurrent edit is fixture-only and uses the normal timestamp trigger.
    staleInjectedAt=Date.now();const staleResponse=await fetch(backend+'/qa-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'stale',bookingId:ids.bookings.future})});assert.equal(staleResponse.status,200);
    const saveButton=host.getByRole('button',{name:'Save changes',exact:true});if(await saveButton.isEnabled()){await saveButton.click();const secondReview=page.getByRole('dialog',{name:'Review changes',exact:true});if(await secondReview.count()&&await secondReview.getByRole('button',{name:'Save changes',exact:true}).isEnabled())await secondReview.getByRole('button',{name:'Save changes',exact:true}).click();}
    await page.getByText(/changed on another|draft is kept|latest appointment/i).first().waitFor();assert.equal(await host.getByLabel('Start',{exact:true}).inputValue(),staleDraft);assert.equal(new Date((await booking()).start_at).toISOString(),new Date(saved.start_at).toISOString());record('A real concurrent version change rejects the stale save while retaining the draft and original appointment');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('reylumi:experience-scope-changed',{detail:{scope:'synthetic-revoked-owner'}})));await host.waitFor({state:'detached'});record('Authority reset removes the private draft and inline editor');
    assert.deepEqual(result.pageErrors,[]);result.expectedFixtureConsoleErrors=result.consoleErrors.filter(e=>e.text.includes('/realtime/v1/websocket')&&e.text.includes('ws://127.0.0.1:'));result.expectedInjectedConflictConsoleErrors=result.consoleErrors.filter(e=>staleInjectedAt&&e.at>=staleInjectedAt&&e.text.includes('409 (Conflict)')&&result.httpErrors.some(response=>response.status===409&&response.url===e.url&&response.at>=staleInjectedAt));result.productConsoleErrors=result.consoleErrors.filter(e=>!result.expectedFixtureConsoleErrors.includes(e)&&!result.expectedInjectedConflictConsoleErrors.includes(e));assert.deepEqual(result.productConsoleErrors,[]);
    result.sourceHashesAtEnd=hashes();assert.deepEqual(result.sourceHashesAtEnd,result.sourceHashesAtStart);result.status='passed';result.finishedAt=new Date().toISOString();save();return result;
  }catch(error){result.status='failed';result.error=error.stack||error.message;result.finishedAt=new Date().toISOString();save();throw error;}
  finally{await context.close();await browser.close();}
}

export async function runAbortChecks({server,output}){
  assert.equal(server.source,process.cwd());const file='app/(app)/bookings/page.tsx',startHash=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const logFile=path.join(output,'next-development-final.log'),offset=fs.statSync(logFile).size;
  const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const result={source:server.source,startedAt:new Date().toISOString(),sourceHashAtStart:startHash,checks:[],pageErrors:[]};
  try{
    const context=await browser.newContext(),login=await fetch(server.ownerLoginUrl,{redirect:'manual'});
    await context.addCookies(login.headers.getSetCookie().map(cookie=>{const[first,...attrs]=cookie.split(';'),at=first.indexOf('=');return{name:first.slice(0,at),value:first.slice(at+1),url:server.base,httpOnly:attrs.some(s=>s.trim()==='HttpOnly'),sameSite:'Lax'};}));
    const page=await context.newPage();page.on('pageerror',e=>result.pageErrors.push(e.message));
    for(const delay of[50,500,2000]){const navigate=page.goto(server.base+'/bookings?q=synthetic-abort-'+delay,{waitUntil:'domcontentloaded',timeout:180000}).catch(error=>{if(!/interrupted|ERR_ABORTED/.test(error.message))throw error;});await page.waitForTimeout(delay);await page.goto('about:blank');await navigate;result.checks.push({name:'Abandoned real Booking navigation',delayMs:delay});}
    await page.waitForTimeout(6000);const tail=fs.readFileSync(logFile).subarray(offset).toString('utf8');fs.writeFileSync(path.join(output,'aborted-booking-navigation.log'),tail);
    result.logBytes=Buffer.byteLength(tail);result.headersAfterFailures=(tail.match(/headers\(\)[^\n]{0,200}after|headers[^\n]{0,200}inside[^\n]{0,40}after|unhandledRejection[^\n]*/gi)??[]);assert.deepEqual(result.headersAfterFailures,[],'No orphan Booking read accesses headers after abandoned navigation');assert.deepEqual(result.pageErrors,[]);
    result.sourceHashAtEnd=createHash('sha256').update(fs.readFileSync(file)).digest('hex');assert.equal(result.sourceHashAtEnd,startHash);result.status='passed';
  }catch(error){result.status='failed';result.error=error.stack||error.message;throw error;}
  finally{result.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(output,'aborted-booking-navigation.json'),JSON.stringify(result,null,2));await browser.close();}
}

export async function runDailyPrivacyChecks({server,output}){
  assert.equal(server.source,process.cwd());const origin=server.isolatedSupabase,ids=await fetch(origin+'/qa-meta').then(r=>r.json());
  const files=['app/staff/my-work/staff-daily-overview.tsx','app/staff/my-work/staff-my-work-view.tsx','components/staff-customer-contact-privacy.tsx','lib/staff-customer-contact-policy-store.ts','lib/staff-customer-contact-privacy.ts','lib/use-experience-resource.ts'];
  const hashes=()=>Object.fromEntries(files.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  const priorReceipt=path.join(output,'daily-contact-browser-qa.json');if(fs.existsSync(priorReceipt))fs.copyFileSync(priorReceipt,path.join(output,'daily-contact-browser-qa-attempt-'+Date.now()+'.json'),fs.constants.COPYFILE_EXCL);
  const result={source:server.source,startedAt:new Date().toISOString(),sourceHashesAtStart:hashes(),checks:[],resourceResponses:[],pageErrors:[],consoleErrors:[]};
  const save=()=>fs.writeFileSync(path.join(output,'daily-contact-browser-qa.json'),JSON.stringify(result,null,2));const record=(name,data={})=>{result.checks.push({name,...data});save();};save();
  const login=await fetch(server.ownerLoginUrl,{redirect:'manual'}),ownerSetCookies=login.headers.getSetCookie(),cookie=ownerSetCookies.find(c=>c.startsWith('sb-access-token=')),token=cookie.slice('sb-access-token='.length).split(';')[0],headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function rpc(name,args){const response=await fetch(origin+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(args)}),body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;}
  let ticket;const fixtureFile=path.join(output,'daily-fixture-id.json');if(fs.existsSync(fixtureFile)){const id=JSON.parse(fs.readFileSync(fixtureFile,'utf8')).ticketId;ticket=(await fetch(origin+'/rest/v1/pos_tickets?id=eq.'+id+'&select=id,ticket_number,workspace_revision',{headers}).then(r=>r.json()))[0];}
  if(!ticket){const created=await rpc('create_owner_open_ticket',{p_salon:ids.salon,p_customer:ids.customerA,p_opened_at:new Date().toISOString(),p_notes:'Synthetic Daily privacy QA; no payments.',p_request:crypto.randomUUID()});const read=async()=> (await fetch(origin+'/rest/v1/pos_tickets?id=eq.'+created.ticketId+'&select=id,ticket_number,workspace_revision',{headers}).then(r=>r.json()))[0];ticket=await read();await rpc('mutate_owner_ticket_inputs',{p_salon:ids.salon,p_ticket:ticket.id,p_expected:ticket.workspace_revision,p_request:crypto.randomUUID(),p_operation:'item_add',p_values:{service_id:ids.gel},p_note:'Synthetic Daily privacy QA service'});ticket=await read();const items=await fetch(origin+'/rest/v1/pos_ticket_items?pos_ticket_id=eq.'+ticket.id+'&select=id',{headers}).then(r=>r.json());await rpc('mutate_owner_ticket_inputs',{p_salon:ids.salon,p_ticket:ticket.id,p_expected:ticket.workspace_revision,p_request:crypto.randomUUID(),p_operation:'item_staff',p_values:{item_id:items[0].id,assigned_staff_id:ids.staffA},p_note:'Synthetic Daily privacy QA Staff assignment'});fs.writeFileSync(fixtureFile,JSON.stringify({ticketId:ticket.id,scope:'Own disposable fixture; authorized canonical owner commands; no payment'},null,2));}
  const policy=visible=>rpc('salon_staff_customer_contacts',{p_salon:ids.salon,p_visible:visible});await policy(true);
  const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844}});await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort('blockedbyclient'));
    const cookies=(await fetch(origin+'/qa-staff-login',{redirect:'manual'})).headers.getSetCookie();
    const parse=cookies=>cookies.map(cookie=>{const[first,...attrs]=cookie.split(';'),at=first.indexOf('=');return{name:first.slice(0,at),value:first.slice(at+1),url:server.base,httpOnly:attrs.some(v=>v.trim()==='HttpOnly'),sameSite:'Lax'};});await context.addCookies(parse(cookies));
    const responseReads=new Set();
    const page=await context.newPage();page.setDefaultTimeout(60000);page.on('pageerror',e=>result.pageErrors.push(e.message));page.on('console',m=>{if(m.type()==='error')result.consoleErrors.push(m.text());});page.on('response',response=>{if(new URL(response.url()).pathname!=='/api/experience/my-work')return;const entry={url:response.url(),status:response.status(),at:Date.now(),ifNoneMatch:response.request().headers()['if-none-match']??null,requestSections:new URL(response.url()).searchParams.get('sections')};result.resourceResponses.push(entry);if(response.status()===200){const task=(async()=>{try{const body=await response.json();entry.partial=body.partial;entry.sectionKeys=Object.keys(body.sections??{});entry.dataKeys=Object.keys(body.data??{});entry.completeProjection=entry.sectionKeys.length>0&&entry.sectionKeys.every(key=>entry.dataKeys.includes(key));entry.containsExpectedPhone=JSON.stringify(body.data).includes(ids.privatePhone);}catch(error){entry.parseError=error.message;}})();responseReads.add(task);void task.finally(()=>responseReads.delete(task));}});
    await page.goto(server.base+'/staff/my-work',{waitUntil:'domcontentloaded',timeout:180000});const region=page.getByRole('region',{name:'Your tickets today',exact:true});await region.waitFor({timeout:120000});
    async function row(){await page.bringToFront();const r=region.locator('details').filter({hasText:'Emma Wilson'}).first();await r.waitFor();if(!await r.evaluate(el=>el.open))await r.locator('summary').click();return r;}
    async function contact(visible){for(let n=0;n<20;n++){const r=await row();if(Boolean(await r.getByText(ids.privatePhone,{exact:true}).count())===visible)return r;await page.waitForTimeout(1000);}throw Error('Daily contact state did not reach '+visible);}
    const summaryFields=r=>r.locator('summary').evaluate(el=>({serviceCustomer:el.children[1].textContent.trim(),status:el.children[2].textContent.trim(),tip:el.children[3].textContent.trim(),earnings:el.children[4].textContent.trim()}));
    const allowed=await contact(true),originalPresentation=await summaryFields(allowed);record('Actual Staff Daily opens its assigned ticket with a freshly authorized contact',{presentation:originalPresentation});
    await policy(false);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(phone=>!Array.from(document.querySelectorAll('details[open] strong')).some(el=>el.textContent===phone),ids.privatePhone,{timeout:20000});const hidden=await contact(false);assert.match(await hidden.locator('summary').innerText(),/Emma Wilson/);const hiddenPresentation=await summaryFields(hidden);assert.deepEqual(hiddenPresentation,originalPresentation);record('Owner revocation removes contact from the already loaded Daily ticket while preserving name/services/money',{presentation: hiddenPresentation});
    const restoredAt=Date.now(),freshDto=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/experience/my-work'&&response.status()===200&&response.request().timing().startTime>=restoredAt,{timeout:30000});await policy(true);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));const restoredResponse=await freshDto,restoredBody=await restoredResponse.json();await contact(true);await Promise.all([...responseReads]);const proof={status:restoredResponse.status(),ifNoneMatch:restoredResponse.request().headers()['if-none-match']??null,requestSections:new URL(restoredResponse.url()).searchParams.get('sections'),partial:restoredBody.partial,sectionKeys:Object.keys(restoredBody.sections??{}),dataKeys:Object.keys(restoredBody.data??{}),containsExpectedPhone:JSON.stringify(restoredBody.data).includes(ids.privatePhone)};assert.equal(proof.ifNoneMatch,null,'Reallow sends no stale conditional header');assert.ok(proof.requestSections===null||proof.requestSections==='{}','Reallow sends no stale section hashes');const requiredDaily=['salonId','staff','today','workTickets','excludedTicketCount','workStatus','workStatusLabel','salonTimezone','staffDisplayName'];assert.ok(requiredDaily.every(key=>proof.dataKeys.includes(key)),'Fresh response includes every required active Daily section');const restoredTicket=restoredBody.data.workTickets.find(item=>item.id===ticket.id);assert.ok(restoredTicket);assert.equal(restoredTicket.customerPhone,ids.privatePhone);assert.equal(restoredTicket.customerName,'Emma Wilson');assert.equal(Number(restoredTicket.serviceTotal),40);assert.ok(restoredTicket.services.some(item=>item.serviceName==='Gel manicure'));proof.activeTicket={id:restoredTicket.id,customerName:restoredTicket.customerName,customerPhonePresent:true,serviceTotal:restoredTicket.serviceTotal,serviceNames:restoredTicket.services.map(item=>item.serviceName)};proof.omittedOptionalSections=proof.sectionKeys.filter(key=>!proof.dataKeys.includes(key));assert.ok(proof.omittedOptionalSections.every(key=>key==='ticketsData'),'Only the inactive optional Tickets tab may serialize away');record('Reallow restores a fresh complete active Daily contact projection',{restoredAt,fullResponses:1,proof});
    await policy(false);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await contact(false);await page.screenshot({path:path.join(output,'daily-contact-revoked-390.png'),fullPage:true});
    const ownerContext=await browser.newContext({viewport:{width:390,height:844}});await ownerContext.addCookies(parse(ownerSetCookies));const owner=await ownerContext.newPage();owner.setDefaultTimeout(60000);await owner.goto(server.base+'/bookings',{waitUntil:'domcontentloaded',timeout:180000});const ownerRow=owner.locator(`.owner-agenda-item[data-booking-id="${ids.bookings.pending}"]`);await ownerRow.waitFor();await ownerRow.locator('[data-appointment-row-menu]>button').click();await owner.getByRole('button',{name:'Details',exact:true}).click();await ownerRow.locator('a[href="tel:'+ids.privatePhone+'"]').waitFor();record('The salon Owner retains authorized customer contact while Staff contacts are hidden');
    result.expectedFixtureConsoleErrors=result.consoleErrors.filter(text=>text.includes('/realtime/v1/websocket')&&text.includes('ws://127.0.0.1:'));result.productConsoleErrors=result.consoleErrors.filter(text=>!result.expectedFixtureConsoleErrors.includes(text));assert.deepEqual(result.pageErrors,[]);assert.deepEqual(result.productConsoleErrors,[]);result.sourceHashesAtEnd=hashes();assert.deepEqual(result.sourceHashesAtEnd,result.sourceHashesAtStart);result.status='passed';
  }catch(error){result.status='failed';result.error=error.stack||error.message;throw error;}
  finally{result.finishedAt=new Date().toISOString();save();await browser.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const output=path.join(process.cwd(),'artifacts/booking-inline-privacy-20261215');
  const server=JSON.parse(fs.readFileSync(path.join(output,'preview-server.json'),'utf8'));
  if(process.argv.includes('--daily-only'))await runDailyPrivacyChecks({server,output});
  else if(process.argv.includes('--abort-only'))await runAbortChecks({server,output});
  else if(process.argv.includes('--edit-only'))await runInlineEditChecks({server,output});
  else await runChecks({server,output,privacyOnly:process.argv.includes('--privacy-only'),ownerOnly:process.argv.includes('--owner-only')});
  console.log('Exact-source Booking/Staff browser checks passed.');
}
