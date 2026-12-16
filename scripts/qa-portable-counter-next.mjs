// Actual Next server/actions + the explicitly owned disposable PostgreSQL/Auth runtime.
// No application-source edits, production credentials, real recipients or provider calls.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {chromium,webkit} from 'playwright-core';

const runtimeFile=process.env.PORTABLE_QA_RUNTIME||'artifacts/portable-completion-20261215/actual-next/browser-qa.json';
const runtime=JSON.parse(fs.readFileSync(runtimeFile,'utf8'));
assert.equal(path.resolve(runtime.source),process.cwd());assert.equal(runtime.fixture.syntheticOnly,true);
assert.equal(runtime.server.productionCredentialsLoaded,false);assert.equal(runtime.server.dispatchDisabled,true);
const base=process.env.PORTABLE_QA_BASE||runtime.server.base;const baseUrl=new URL(base);assert.equal(baseUrl.hostname,'127.0.0.1');assert.ok(['http:','https:'].includes(baseUrl.protocol));
const docker='C:/Program Files/Docker/Docker/resources/bin/docker.exe',container=runtime.fixture.database;
assert.match(container,/^portable-completion-[a-z0-9]+-db$/);
assert.equal(execFileSync(docker,['--context','desktop-linux','inspect',container,'--format','{{index .Config.Labels "com.codex.task"}}'],{encoding:'utf8',windowsHide:true}).trim(),runtime.fixture.label);
const sql=text=>execFileSync(docker,['--context','desktop-linux','exec','-i',container,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres','-At'],{input:text,encoding:'utf8',windowsHide:true}).trim();
const q=value=>"'"+String(value).replaceAll("'","''")+"'";
const run=randomUUID().slice(0,8),pairId='counter-qa-'+run,engine=process.argv.includes('--webkit')?'webkit':'chromium';
const output=path.resolve('qa-evidence/portable-completion-20261215/counter-next',engine+'-'+run);fs.mkdirSync(output,{recursive:true});
const ids={request:randomUUID(),event:randomUUID(),history:randomUUID(),requestCustomer:randomUUID(),eventCustomer:randomUUID(),requestLine:randomUUID(),eventLine:randomUUID(),historyLine:randomUUID()};
const requestName='Counter QA '+run+' Request',eventName='Counter QA '+run+' Update',privateNote='COUNTER_PRIVATE_'+run;
const report={startedAt:new Date().toISOString(),engine,source:process.cwd(),base,pairId,ownedDatabase:container,ids,checks:[],expectedHttpRejections:[],expectedApplicationRejections:[],unexpectedApiFailures:[],bookingActions:[],deviceTransport:[],failedRequests:[],pageErrors:[],consoleErrors:[],excluded:['production or provider delivery','physical device acceptance','local-operation retry workflows covered by separate real-component tests']};
report.scriptSha256=createHash('sha256').update(fs.readFileSync(import.meta.filename)).digest('hex');
report.runtimeMetadataSha256=createHash('sha256').update(fs.readFileSync(runtimeFile)).digest('hex');
if(process.env.PORTABLE_QA_BASE){const proxyFile=path.join(path.dirname(runtimeFile),'https-qa.json'),proxy=JSON.parse(fs.readFileSync(proxyFile,'utf8'));assert.equal(proxy.base,base);assert.equal(proxy.target,runtime.server.base);assert.equal(path.resolve(proxy.source),process.cwd());assert.equal(proxy.loopbackOnly,true);assert.equal(proxy.productionCredentialsLoaded,false);report.transportMetadataSha256=createHash('sha256').update(fs.readFileSync(proxyFile)).digest('hex');}
report.sourceSha256=Object.fromEntries(['app/pos/portable/portable-booking-notifications.tsx','app/pos/portable/portable-sync-indicator.tsx','app/pos/portable/use-portable-draft.ts','app/pos/portable/actions.ts','app/api/pos/portable/attention/route.ts','app/pos/portable/book/portable-book-workspace.tsx','lib/portable-counter-attention.ts','lib/portable-operations.ts','lib/pos-draft-outbox.ts','supabase/migrations/20261215010000_portable_counter_attention.sql'].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
const save=()=>fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2));
const record=(name,details={})=>{report.checks.push({name,...details});save();console.log(name);};
async function until(check,message,timeout=30000){const started=Date.now();while(Date.now()-started<timeout){if(await check())return;await new Promise(resolve=>setTimeout(resolve,100));}throw Error(message);}

sql(`begin;select set_config('request.jwt.claim.sub',(select u.auth_user_id::text from public.users u join public.salon_memberships m on m.user_id=u.id where m.salon_id=${q(runtime.fixture.salonId)} limit 1),true);
 select set_config('request.jwt.claim.role','authenticated',true);set local role authenticated;
 select manage_portable_id('create',${q(runtime.fixture.salonId)},null,${q(pairId)},'1234',gen_random_uuid());commit;`);
const salon=runtime.fixture.salonId;
const catalog=JSON.parse(sql(`select jsonb_build_object('staff',(select id from staff where salon_id=${q(salon)} and is_active order by display_name limit 1),'service',(select id from services where salon_id=${q(salon)} and is_active order by name limit 1));`));
const start=`((date_trunc('day',now() at time zone 'America/Chicago')+interval '4 days 10 hours') at time zone 'America/Chicago')`;
sql(`begin;
 insert into customers(id,location_id,name,email,internal_notes) values(${q(ids.requestCustomer)},${q(salon)},${q(requestName)},${q(pairId+'-request@example.invalid')},${q(privateNote)}),(${q(ids.eventCustomer)},${q(salon)},${q(eventName)},${q(pairId+'-update@example.invalid')},${q(privateNote)});
 insert into bookings(id,salon_id,customer_id,staff_id,status,confirmation_status,start_at,end_at,internal_notes)
 values(${q(ids.request)},${q(salon)},${q(ids.requestCustomer)},null,'pending','requested',${start},${start}+interval '30 minutes',${q(privateNote)}),
 (${q(ids.event)},${q(salon)},${q(ids.eventCustomer)},null,'confirmed','confirmed',${start}+interval '2 hours',${start}+interval '2 hours 30 minutes',${q(privateNote)});
 -- Fixture-only historical import: current time-policy correctly prevents creating past appointments.
 -- This transaction-local setting applies only to the synthetic historical row, never application requests.
 set local session_replication_role='replica';
 insert into bookings(id,salon_id,customer_id,staff_id,status,confirmation_status,start_at,end_at,no_show_kind,no_show_reason)
 values(${q(ids.history)},${q(salon)},${q(ids.requestCustomer)},null,'no_show','cancelled',now()-interval '10 days',now()-interval '10 days'+interval '30 minutes','unexcused','Synthetic previous no-show for acceptance QA');
 set local session_replication_role='origin';
 insert into booking_lines(id,salon_id,booking_id,service_id,service_name_snapshot,unit_price,line_total,duration_minutes,assigned_staff_id,scheduled_start_at,scheduled_end_at)
 select x.line_id::uuid,b.salon_id,b.id,s.id,s.name,s.base_price,s.base_price,s.duration_minutes,b.staff_id,b.start_at,b.end_at
 from (values(${q(ids.request)},${q(ids.requestLine)}),(${q(ids.event)},${q(ids.eventLine)}),(${q(ids.history)},${q(ids.historyLine)}))x(booking_id,line_id)
 join bookings b on b.id=x.booking_id::uuid join services s on s.id=${q(catalog.service)};
 commit;`);
record('Verified owned disposable database; created unique synthetic POS ID and booking fixtures');

const launch=engine==='webkit'?()=>webkit.launch({headless:true,executablePath:process.env.TEST_WEBKIT_PATH||webkit.executablePath()}):()=>chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
const browser=await launch(),context=await browser.newContext({viewport:{width:1366,height:900},timezoneId:'America/Chicago',ignoreHTTPSErrors:baseUrl.protocol==='https:'});
await context.addInitScript(()=>{window.__counterDialogEvents=[];document.addEventListener('click',event=>{const text=event.target?.closest?.('button')?.textContent?.trim();if(text==='Confirm anyway'||text==='Go back')window.__counterDialogEvents.push({type:'click',text,at:Date.now()});},true);for(const name of ['reylumi:experience-reset','reylumi:app-local-reset','reylumi:experience-scope-changed'])window.addEventListener(name,()=>window.__counterDialogEvents.push({type:name,at:Date.now()}));});
await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
const page=await context.newPage();page.setDefaultTimeout(60000);let identity;
page.on('pageerror',error=>report.pageErrors.push(error.message));
page.on('console',message=>{if(message.type()==='error')report.consoleErrors.push(message.text());});
page.on('requestfailed',request=>report.failedRequests.push({path:new URL(request.url()).pathname,error:request.failure()?.errorText}));
report.setCookieFlags=[];
const actionResponses=[];
const actionRequests=new Map();
page.on('request',request=>{if(request.method()==='POST'&&request.headers()['next-action']&&request.postData()?.includes(ids.request)){const input=JSON.parse(request.postData())[0];const item={at:new Date().toISOString(),action:input.action,updatedAt:input.payload?.updatedAt,acknowledgeNoShow:input.payload?.acknowledgeNoShow===true,status:null};report.bookingActions.push(item);actionRequests.set(request,item);save();}});
page.on('response',response=>{const item=actionRequests.get(response.request());if(item){item.status=response.status();save();const task=(async()=>{let text;try{text=await response.text();}catch{item.bodyAvailable=false;save();return;}Object.assign(item,{bodyAvailable:true,okTrue:/"ok":true/.test(text),okFalse:/"ok":false/.test(text),requiresNoShowReview:/"requiresNoShowReview":true/.test(text),errors:[...text.matchAll(/"error":("(?:[^"\\]|\\.)*")/g)].map(match=>JSON.parse(match[1]))});save();})();actionResponses.push(task);void task.catch(()=>{});}});
page.on('response',response=>{if(new URL(response.url()).pathname==='/api/pos/portable/device'){const request=response.request(),headers=request.headers();report.deviceTransport.push({method:request.method(),status:response.status(),scheme:new URL(response.url()).protocol,origin:headers.origin??null,sentCookieNames:(headers.cookie||'').split(';').map(value=>value.trim().split('=')[0]).filter(Boolean)});save();}});
page.on('response',response=>{void response.headersArray().then(values=>{for(const header of values.filter(header=>header.name.toLowerCase()==='set-cookie')){const parts=header.value.split(';').map(part=>part.trim());report.setCookieFlags.push({path:new URL(response.url()).pathname,name:parts[0].split('=')[0],secure:parts.some(part=>part.toLowerCase()==='secure'),httpOnly:parts.some(part=>part.toLowerCase()==='httponly')});}}).catch(()=>{});});
page.on('request',request=>{if(new URL(request.url()).pathname==='/api/pos/portable/attention'){identity=request.headers()['x-reylumi-portable-identity']??identity;}});
page.on('response',response=>{if(response.status()>=400&&new URL(response.url()).pathname.startsWith('/api/pos/'))void response.json().catch(()=>({})).then(body=>{const item={path:new URL(response.url()).pathname,status:response.status(),error:body.error,code:body.code};if(body.code==='auth_required'&&response.request().headers()['x-reylumi-portable-identity']===JSON.stringify(['different:scope',null,null]))report.expectedHttpRejections.push(item);else report.unexpectedApiFailures.push(item);save();});});
const bookingState=id=>JSON.parse(sql(`select jsonb_build_object('status',status,'confirmation',confirmation_status,'updatedAt',updated_at,'startAt',start_at) from bookings where id=${q(id)};`));
const feed=async(limit=20,cursor)=>{assert.ok(identity,'Counter request carries exact POS identity');const query=new URLSearchParams({limit:String(limit),...(cursor?{before:cursor.at,id:cursor.id}:{})});const response=await page.evaluate(async({query,identity})=>{const result=await fetch('/api/pos/portable/attention?'+query,{cache:'no-store',headers:{'X-Reylumi-Portable-Identity':identity}});return{status:result.status,body:await result.json()};},{query:query.toString(),identity});assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
const panel=()=>page.getByRole('region',{name:'POS notifications',exact:true});
const requestRow=()=>panel().getByRole('listitem').filter({hasText:requestName});
const eventRow=()=>panel().getByRole('listitem').filter({hasText:eventName});
async function openBell(){const close=page.getByRole('button',{name:'Close POS notifications',exact:true});if(await close.isVisible())await close.click();const requestPromise=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/pos/portable/attention'&&request.method()==='GET');await page.getByRole('button',{name:/POS notifications,/}).click();const request=await requestPromise;const response=await request.response();await response.finished();await panel().waitFor();await page.waitForTimeout(100);}
async function review(){await page.getByRole('dialog',{name:'Previous no-shows',exact:true}).waitFor();}
try{
 await page.goto(base+'/pos/portable',{waitUntil:'domcontentloaded',timeout:180000});await page.getByLabel('Pair ID',{exact:true}).fill(pairId);await page.getByLabel('4-digit passcode',{exact:true}).fill('1234');await page.getByRole('button',{name:'Connect',exact:true}).click();
 if(process.argv.includes('--diagnose-cookies')){await page.waitForTimeout(2500);report.cookieFlags=(await context.cookies()).map(cookie=>({name:cookie.name,domain:cookie.domain,path:cookie.path,secure:cookie.secure,httpOnly:cookie.httpOnly,sameSite:cookie.sameSite}));save();throw Error('Cookie-only diagnosis ended before counter acceptance; no cookie values were recorded.');}
 await page.locator('[data-portable-pos-page="pos"]').waitFor({state:'visible',timeout:90000});
 await openBell();await requestRow().waitFor();await eventRow().waitFor();await page.getByRole('heading',{name:'Data on this device',exact:true}).waitFor();record('Actual POS PIN admission opens both scoped counter groups on real Next/PostgreSQL');
 let before=await feed();assert.ok(before.items.some(item=>item.bookingId===ids.request&&item.actionable));assert.ok(before.items.some(item=>item.bookingId===ids.event&&item.kind==='created'));
 assert.doesNotMatch(JSON.stringify(before),new RegExp(privateNote+'|@example\\.invalid'));assert.ok(before.items.length<=20);record('Feed returns minimal current summaries and excludes customer email/private notes');
 await eventRow().getByRole('button',{name:'Mark viewed',exact:true}).click();await until(async()=>{const result=await feed();return result.items.find(item=>item.bookingId===ids.event)?.viewed;},'Viewed event was not stored');
 let current=await feed();assert.equal(current.items.find(item=>item.bookingId===ids.request)?.actionable,true);assert.ok(current.requestCount>=1);assert.equal(current.attentionCount,current.requestCount+current.unreadCount);assert.equal(bookingState(ids.request).status,'pending');record('Mark viewed persists for update and does not confirm or resolve the pending request');
 await requestRow().getByRole('button',{name:'Confirm',exact:true}).click();await review();assert.equal(bookingState(ids.request).status,'pending');await page.getByRole('button',{name:'Go back',exact:true}).click();record('Actual Confirm opens previous-no-show gate; cancelling review leaves booking pending');
 await requestRow().getByRole('button',{name:'Confirm',exact:true}).click();await review();
 sql(`begin;update bookings set start_at=start_at+interval '15 minutes',end_at=end_at+interval '15 minutes',updated_at=clock_timestamp() where id=${q(ids.request)};update booking_lines set scheduled_start_at=scheduled_start_at+interval '15 minutes',scheduled_end_at=scheduled_end_at+interval '15 minutes' where booking_id=${q(ids.request)};commit;`);
 const changedRequest=bookingState(ids.request);report.changedRequestVersion=changedRequest.updatedAt;
 await page.getByRole('button',{name:'Confirm anyway',exact:true}).click();await panel().getByRole('alert').filter({hasText:/changed on another/i}).waitFor();assert.equal(bookingState(ids.request).status,'pending');report.expectedApplicationRejections.push({kind:'stale_booking_version',httpStatus:200,message:'Appointment changed on another device; actual action rejected stale reviewed version'});record('Version changed during no-show review rejects the stale actual confirmation without mutating booking');
 await openBell();await requestRow().waitFor();await until(async()=>Date.parse(await requestRow().locator('time').getAttribute('datetime'))===Date.parse(changedRequest.startAt),'Refreshed booking time did not commit to the displayed request');await requestRow().getByRole('button',{name:'Confirm',exact:true}).click();await review();await page.getByRole('button',{name:'Confirm anyway',exact:true}).click();await until(()=>bookingState(ids.request).confirmation==='confirmed','Fresh actual confirmation did not persist');
 const isFreshAcknowledged=action=>action.acknowledgeNoShow&&action.status===200&&Date.parse(action.updatedAt)===Date.parse(changedRequest.updatedAt);
 await until(()=>report.bookingActions.some(isFreshAcknowledged),'Fresh actual confirmation did not send its changed version');
 const acceptedConfirmation=report.bookingActions.findLast(isFreshAcknowledged);assert.equal(sql(`select ${q(acceptedConfirmation.updatedAt)}::timestamptz=${q(changedRequest.updatedAt)}::timestamptz;`),'t','Fresh action must submit the real changed version, preserving microseconds across timezone formatting');
 await until(async()=>{const result=await feed();const item=result.items.find(item=>item.bookingId===ids.request);return item&&!item.actionable&&item.kind==='confirmed'&&item.viewed;},'Own returned confirmation result was not acknowledged');record('Fresh reviewed version confirms in actual database; its own confirmation update is acknowledged');
 sql(`begin;update bookings set start_at=start_at+interval '30 minutes',end_at=end_at+interval '30 minutes',updated_at=clock_timestamp() where id=${q(ids.event)};update booking_lines set service_name_snapshot='Classic Manicure — QA updated',scheduled_start_at=scheduled_start_at+interval '30 minutes',scheduled_end_at=scheduled_end_at+interval '30 minutes' where booking_id=${q(ids.event)};commit;`);
 await openBell();await eventRow().getByText('Appointment changed',{exact:true}).waitFor();assert.ok((await feed()).items.find(item=>item.bookingId===ids.event).serviceNames.includes('Classic Manicure — QA updated'));record('Real transaction header/line edits coalesce into the latest changed event and current summary');
 const link=eventRow().getByRole('link',{name:'View appointment',exact:true});assert.ok((await link.getAttribute('href')).includes(ids.event));await link.click();await page.getByRole('dialog',{name:'Appointment status',exact:true}).waitFor({timeout:90000});await page.getByRole('dialog',{name:'Appointment status',exact:true}).getByRole('heading').filter({hasText:eventName}).waitFor();assert.equal(new URL(page.url()).searchParams.get('bookingId'),ids.event);
 await until(async()=>{const result=await feed();return result.items.find(item=>item.bookingId===ids.event)?.viewed;},'Authorized destination did not acknowledge its exact operational event');record('Counter deep link opens exact actual appointment status sheet and acknowledges only after successful read');await page.screenshot({path:path.join(output,'actual-booking-deep-link.png'),fullPage:true});
 await page.getByRole('dialog',{name:'Appointment status',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
 sql(`begin;update bookings set status='cancelled',confirmation_status='declined',cancelled_at=clock_timestamp(),cancellation_reason='Synthetic counter acceptance QA',updated_at=clock_timestamp() where id=${q(ids.event)};update booking_lines set line_status='cancelled' where booking_id=${q(ids.event)};commit;`);
 await openBell();await eventRow().getByText('Appointment cancelled',{exact:true}).waitFor();assert.ok((await feed()).items.find(item=>item.bookingId===ids.event).serviceNames.length);await eventRow().getByRole('button',{name:'Mark viewed',exact:true}).click();await until(async()=>{const result=await feed();return result.items.find(item=>item.bookingId===ids.event)?.viewed;},'Cancelled event acknowledgement did not persist');record('Real cancellation appears in counter with retained service summary and can be marked viewed');
 const first=await feed(1);assert.equal(first.items.length,1);assert.ok(first.cursor);const second=await feed(1,first.cursor);assert.equal(second.items.length,1);assert.notEqual(first.items[0].id,second.items[0].id);assert.equal(first.attentionCount,second.attentionCount);record('Actual bounded keyset pagination returns one row/page with stable global count and no duplicate');
 const denied=await page.evaluate(async()=>{const result=await fetch('/api/pos/portable/attention',{headers:{'X-Reylumi-Portable-Identity':JSON.stringify(['different:scope',null,null])}});return{status:result.status,body:await result.json()};});assert.equal(denied.status,401);assert.equal(denied.body.code,'auth_required');await until(()=>report.expectedHttpRejections.length===1,'Expected mismatched scoped identity rejection was not captured');record('Actual endpoint rejects mismatched POS identity without reading another scope');
 await page.screenshot({path:path.join(output,'actual-counter-bell.png'),fullPage:true});
 assert.equal(sql(`select count(*) from booking_message_outbox where booking_id in(${q(ids.request)},${q(ids.event)},${q(ids.history)}) and state in('sending','accepted');`),'0');record('Synthetic booking messages remained unsent; no provider dispatch or real recipients');
 assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.unexpectedApiFailures,[]);report.status='passed';
}catch(error){report.status='failed';report.error=error.stack||String(error);try{report.lastVisibleText=(await page.locator('body').innerText()).slice(0,12000);await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}catch{}console.error(report.error);process.exitCode=1;
}finally{await Promise.race([Promise.allSettled(actionResponses),new Promise(resolve=>setTimeout(resolve,1000))]);try{report.dialogEvents=await page.evaluate(()=>window.__counterDialogEvents||[]);}catch{}report.finishedAt=new Date().toISOString();save();await context.close();await browser.close();}
