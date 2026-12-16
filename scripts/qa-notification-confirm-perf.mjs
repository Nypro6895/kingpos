import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';

const round = value => Math.round(value * 10) / 10;
const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function routeKind(value,method='GET') {
  const url = new URL(value,'http://fixture.invalid');
  if(url.pathname.startsWith('/_next/'))return'asset';
  const clean=url.pathname.replace(uuidPattern,':id');
  return clean+(url.searchParams.has('_rsc')?' [rsc]':'')+(method==='POST'&&!/^\/(api|rest|auth)\//.test(clean)?' [action]':'');
}
function percentiles(values){const sorted=values.slice().sort((a,b)=>a-b);return{n:sorted.length,medianMs:round(sorted[Math.floor(sorted.length/2)]),p95Ms:round(sorted[Math.ceil(sorted.length*.95)-1]),minMs:round(sorted[0]),maxMs:round(sorted.at(-1))};}
function counts(rows,key){return Object.fromEntries([...new Set(rows.map(row=>row[key]))].sort().map(value=>[value,rows.filter(row=>row[key]===value).length]));}

/** Instrument only the already-owned loopback HTTP fixture; no application code changes. */
export function instrumentBackend(port,logFile){
  const servers=process._getActiveHandles().filter(handle=>handle instanceof http.Server&&handle.listening&&handle.address()?.port===port);
  assert.equal(servers.length,1,'Find the exact owned fixture HTTP server');
  const server=servers[0],originalEmit=server.emit,spans=[];
  let phase='setup',inFlight=0;
  server.emit=function(event,...args){
    if(event==='request'){
      const[request,response]=args,url=new URL(request.url,'http://fixture.invalid');
      if(url.pathname.startsWith('/auth/v1/')||url.pathname.startsWith('/rest/v1/')){
        const started=performance.now(),at=new Date().toISOString(),ownedPhase=phase;
        const kind=routeKind(request.url,request.method);let bytes=0,rowCount=null;
        const originalWrite=response.write,originalEnd=response.end;
        const observe=chunk=>{
          if(chunk===undefined||chunk===null)return;
          const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(String(chunk));bytes+=buffer.length;
          if(url.pathname.startsWith('/rest/v1/')&&buffer.length<2*1024*1024){
            try{const decoded=JSON.parse(buffer.toString());rowCount=Array.isArray(decoded)?decoded.length:Array.isArray(decoded?.items)?decoded.items.length:Array.isArray(decoded?.bookings)?decoded.bookings.length:Array.isArray(decoded?.workspace?.bookings)?decoded.workspace.bookings.length:null;}catch{/* Partial body has no safe row count. */}
          }
        };
        response.write=function(chunk,...rest){observe(chunk);return originalWrite.call(this,chunk,...rest);};
        response.end=function(chunk,...rest){observe(chunk);return originalEnd.call(this,chunk,...rest);};
        const concurrency=++inFlight;let recorded=false;
        const finish=()=>{
          if(recorded)return;recorded=true;
          inFlight--;
          const span={at,phase:ownedPhase,method:request.method,kind,status:response.writableFinished?response.statusCode:0,aborted:!response.writableFinished,durationMs:round(performance.now()-started),bytes,rowCount,concurrency};
          spans.push(span);fs.appendFileSync(logFile,JSON.stringify(span)+'\n');
        };
        response.once('finish',finish);response.once('close',finish);
      }
    }
    return originalEmit.call(this,event,...args);
  };
  return{spans,setPhase(value){phase=value;},restore(){server.emit=originalEmit;}};
}

export function refreshSyntheticCookie(fixture,cookieSets,kind,ids){
  void ids;
  const previous=cookieSets[kind].find(cookie=>cookie.name==='sb-access-token').value;
  const claims=JSON.parse(Buffer.from(previous.split('.')[1],'base64url').toString());
  // Reuse a still-valid owned fixture session. Rotating its password emits a
  // real synthetic security notice, which unnecessarily changes feed history.
  if(Number.isFinite(claims.exp)&&claims.exp>Date.now()/1000+120)return;
  const subject=claims.sub;
  assert.match(subject,/^[0-9a-f-]{36}$/i);
  const identity=fixture.json(`select json_build_object('authId',u.auth_user_id,'email',u.email) from public.users u where u.auth_user_id='${subject}'`);
  const password='FixturePerf!'+randomBytes(24).toString('hex');fixture.rememberToken(password);
  const cryptoSchema=fixture.sql("select n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname='crypt' and pg_get_function_identity_arguments(p.oid)='text, text' limit 1");
  assert.ok(['extensions','public'].includes(cryptoSchema));
  fixture.sql(`update auth.users set encrypted_password=${cryptoSchema}.crypt('${password}',${cryptoSchema}.gen_salt('bf')) where id='${identity.authId}'`);
  const session=fixture.request(9999,'/token?grant_type=password','POST',{email:identity.email,password});
  assert.ok(session.access_token);fixture.rememberToken(session.access_token);
  cookieSets[kind].find(cookie=>cookie.name==='sb-access-token').value=session.access_token;
}

export async function runNotificationPerf({fixture,base,ids,cookieSets,output,settings={}}){
  assert.equal(fixture.evidence.network,'none');
  const stamp=new Date().toISOString().replace(/[:.]/g,'-'),directory=path.join(output,'perf-'+stamp);
  fs.mkdirSync(directory,{recursive:true});
  const fixtureServer=JSON.parse(fs.readFileSync(path.join(output,'preview-server.json'),'utf8'));
  const backendBase=new URL(fixtureServer.browserRerunUrl).origin;
  const samples=Math.max(1,Math.min(15,Number(settings.samples)||7));
  const sourceFiles=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','--','app/bookings','app/notifications','app/(app)/notifications/open','app/api/bookings','components/booking-ui','components/notification-read-receipt.tsx','lib/bookings.ts','lib/beauty-relationship.ts','lib/current-context.ts','lib/notification-preview-server.ts','lib/app-notifications.ts','lib/workspace-selection.ts','lib/notification-read-sync.ts','lib/booking-month-counts-client.ts','supabase/migrations/20261216020000_booking_beauty_profile_batch.sql','supabase/migrations/20261216021000_booking_line_lookup_index.sql'],{encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/).filter(Boolean);
  const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  const result={startedAt:new Date().toISOString(),source:process.cwd(),commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),sourceHashesBefore:hashes(),mode:settings.mode||'current',samplesPerScenario:samples,warmupRuns:1,conditions:{actualNextDevelopmentServer:true,realDisposableAuthPostgrest:true,providerDispatch:false,localDockerExecTransport:true,bookingRows:4,customerRows:1,productionOrPhysicalLatencyClaim:false},runs:[],calibration:[],plans:{},exclusions:['production network and latency','physical/native iOS','cold compilation','large production data volumes']};
  const save=()=>fs.writeFileSync(path.join(directory,'performance.json'),JSON.stringify(result,null,2));
  for(const kind of ['owner','staff','outsider'])refreshSyntheticCookie(fixture,cookieSets,kind,ids);
  if(settings.applyLocalMigrations){
    result.appliedLocalMigrations=[];
    for(const file of ['supabase/migrations/20261216020000_booking_beauty_profile_batch.sql','supabase/migrations/20261216021000_booking_line_lookup_index.sql']){
      const bytes=fs.readFileSync(file);fixture.sql(bytes.toString().replaceAll('\r\n','\n'));
      result.appliedLocalMigrations.push({file,sha256:createHash('sha256').update(bytes).digest('hex')});
    }
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  const actor=fixture.sql(`select recipient_user_id from public.app_notifications where id='${ids.ownerNotice}'`);
  let perfNotice=fixture.sql(`select id from public.app_notifications where recipient_user_id='${actor}' and booking_id='${ids.ownerBooking}' and title='Performance booking request' order by created_at desc limit 1`);
  if(!perfNotice){perfNotice=randomUUID();fixture.sql(`insert into public.app_notifications(id,account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,body,href,event_key) values('${perfNotice}','${ids.account}','${ids.salon}','${actor}','owner_manager','public_booking_created','${ids.ownerBooking}','Performance booking request','Synthetic local performance fixture.','/bookings','public_booking_created:${ids.ownerBooking}:${perfNotice}')`);}
  const backend=instrumentBackend(Number(new URL(backendBase).port),path.join(directory,'backend-spans.jsonl'));
  let browser,diagnosticPage;
  try{
    backend.setPhase('calibration');
    for(let index=0;index<7;index++){const before=performance.now();const response=await fetch(backendBase+'/auth/v1/health');await response.arrayBuffer();result.calibration.push({kind:'auth-health-via-docker-exec',durationMs:round(performance.now()-before),status:response.status});}
    const linePlan=fixture.sql(`explain(analyze,buffers,format text)select * from public.booking_lines where booking_id='${ids.ownerBooking}' and salon_id='${ids.salon}'`);
    result.plans.bookingLinePointLookup=linePlan.replace(uuidPattern,':id');
    result.plans.bookingLineNoSeqscan=fixture.sql(`begin;set local enable_seqscan=off;explain select * from public.booking_lines where booking_id='${ids.ownerBooking}' and salon_id='${ids.salon}';rollback;`).replace(uuidPattern,':id');
    result.plans.indexes=fixture.json("select coalesce(json_agg(json_build_object('table',tablename,'index',indexname,'definition',indexdef)),'[]') from pg_indexes where schemaname='public' and tablename in('booking_lines','app_notifications','salon_memberships')");
    const statView=fixture.sql("select coalesce(to_regclass('extensions.pg_stat_statements')::text,to_regclass('public.pg_stat_statements')::text,'')");
    result.statementStatsAvailable=Boolean(statView);
    const statementNames=['notification_preview','notification_open_target_with_booking_access','notification_feed','verified_account_session','check_account_login_session','get_owner_booking','get_booking'];
    const readStatementStats=()=>statView?fixture.json(`select coalesce(json_agg(json_build_object('kind',kind,'calls',calls,'rows',rows,'execMs',exec_ms)),'[]') from (select matched.kind,sum(s.calls)::bigint calls,sum(s.rows)::bigint rows,sum(s.total_exec_time) exec_ms from ${statView} s cross join lateral(select name kind from unnest(array[${statementNames.map(name=>`'${name}'`).join(',')}]) name where s.query ilike '%'||name||'%' order by length(name) desc limit 1) matched where s.query not ilike '%pg_stat_statements%' and (s.query ilike 'select%' or s.query ilike 'with%') group by matched.kind) counted`):null;
    result.statementStatsBefore=readStatementStats();
    save();
    browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    for(const scenario of settings.scenarios??['same-workspace','staff-to-owner']){
      assert.ok(['same-workspace','staff-to-owner'].includes(scenario));
      const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
      diagnosticPage=page;
      const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message.slice(0,250)));
      await context.route('**/*',route=>['localhost','127.0.0.1'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
      page.setDefaultTimeout(45000);
      for(let index=-1;index<samples;index++){
        const label=`${scenario}-${index<0?'warmup':index+1}`,network=[],inFlightRequests=new Map();
        const onRequest=request=>{const url=request.url();if(!['localhost','127.0.0.1'].includes(new URL(url).hostname))return;const span={method:request.method(),kind:routeKind(url,request.method()),at:Date.now(),status:null};inFlightRequests.set(request,span);network.push(span);};
        const onResponse=response=>{const span=inFlightRequests.get(response.request());if(span)Object.assign(span,{status:response.status(),headersAt:Date.now(),serverTiming:response.headers()['server-timing']??null});};
        const onFinished=request=>{const span=inFlightRequests.get(request);if(!span)return;inFlightRequests.delete(request);Object.assign(span,{finishedAt:Date.now(),durationMs:Date.now()-span.at,timing:request.timing()});};
        const onFailed=request=>{const span=inFlightRequests.get(request);if(span){Object.assign(span,{failedAt:Date.now(),durationMs:Date.now()-span.at,failed:true});inFlightRequests.delete(request);}};
        page.on('request',onRequest);page.on('response',onResponse);page.on('requestfinished',onFinished);page.on('requestfailed',onFailed);
        await context.clearCookies();
        const selected=scenario==='same-workspace'?`manage:${ids.salon}`:`staff:${ids.salon}`;
        await context.addCookies(cookieSets.owner.map(cookie=>({...cookie,value:cookie.name==='kingpos-selected-workspace'?selected:cookie.value,url:base,sameSite:'Lax'})));
        backend.setPhase(label+'-prepare');
        await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});
        const noticeLink=page.locator(`main [data-notification-id="${perfNotice}"] a[href^="/notifications/open/"]`).first();
        await noticeLink.waitFor();await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        const beforeSpans=backend.spans.length;
        backend.setPhase(label+'-click');
        const started=performance.now(),clickAt=Date.now(),timings={};
        const navigation=page.waitForURL(url=>url.pathname==='/bookings'&&url.searchParams.has('notificationPreview')).then(()=>{timings.navigationMs=round(performance.now()-started);});
        const row=page.locator(`[data-booking-id="${ids.ownerBooking}"] .owner-agenda-edit:not([disabled])`).waitFor({state:'visible'}).then(()=>{timings.firstBookingRowMs=round(performance.now()-started);});
        const popup=page.getByRole('heading',{name:'Performance booking request',exact:true}).waitFor().then(()=>{timings.popupContentMs=round(performance.now()-started);});
        await noticeLink.click();await Promise.all([navigation,row,popup]);
        timings.allReadyMs=round(performance.now()-started);
        const contentReadyAt=Date.now();backend.setPhase(label+'-dismiss');
        await page.getByRole('button',{name:'Close notification',exact:true}).click();await page.waitForURL(url=>!url.searchParams.has('notificationPreview'));
        await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        backend.setPhase(label+'-details');
        const detailAt=Date.now(),detailStarted=performance.now();
        await page.locator(`[data-booking-id="${ids.ownerBooking}"] .owner-agenda-edit`).click();
        await page.getByRole('heading',{name:'Appointment details',exact:true}).waitFor();
        timings.detailReadyMs=round(performance.now()-detailStarted);
        await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        const criticalBackend=backend.spans.slice(beforeSpans).filter(span=>span.phase===label+'-click');
        const clickNetwork=network.filter(span=>span.at>=clickAt&&span.at<=contentReadyAt&&span.kind!=='asset');
        const detailsMarker=new URL(page.url()).searchParams.has('notificationPreview');
        const detailPreviewRequests=network.filter(span=>span.at>=detailAt&&span.kind==='/api/notifications/preview').length;
        const rowResult={scenario,index:index+1,warmup:index<0,clickAt,contentReadyAt,detailAt,...timings,detailsResurrectedPreview:detailsMarker,detailPreviewRequests,backendCalls:criticalBackend.length,backendKinds:counts(criticalBackend,'kind'),backendPeakConcurrency:Math.max(0,...criticalBackend.map(span=>span.concurrency)),backendSummedMs:round(criticalBackend.reduce((sum,span)=>sum+span.durationMs,0)),clickNetwork,detailNetwork:network.filter(span=>span.at>=detailAt&&span.kind!=='asset'),backendSpans:criticalBackend};
        result.runs.push(rowResult);save();console.log(JSON.stringify({perf:label,...timings,backendCalls:criticalBackend.length,backendPeakConcurrency:rowResult.backendPeakConcurrency}));
        if(settings.expectCleanHistory){assert.equal(detailsMarker,false,'Opening appointment details cannot resurrect a dismissed notification');assert.equal(detailPreviewRequests,0,'Opening details must not reread the dismissed preview');assert.equal(await page.getByRole('heading',{name:'Notification',exact:true}).count(),0);}
        page.off('request',onRequest);page.off('response',onResponse);page.off('requestfinished',onFinished);page.off('requestfailed',onFailed);
      }
      result[scenario+'PageErrors']=pageErrors;assert.deepEqual(pageErrors,[]);await context.close();
    }
    result.summary=Object.fromEntries((settings.scenarios??['same-workspace','staff-to-owner']).map(scenario=>{const rows=result.runs.filter(row=>row.scenario===scenario&&!row.warmup);return[scenario,Object.fromEntries(['navigationMs','firstBookingRowMs','popupContentMs','allReadyMs','detailReadyMs','backendCalls'].map(key=>[key,percentiles(rows.map(row=>row[key]))]))];}));
    result.statementStatsAfter=readStatementStats();
    result.sourceHashesAfter=hashes();assert.deepEqual(result.sourceHashesAfter,result.sourceHashesBefore,'Product source must stay frozen during performance capture');
    result.status='passed';result.finishedAt=new Date().toISOString();save();
    fs.writeFileSync(path.join(output,'latest-perf.json'),JSON.stringify({directory,status:result.status,summary:result.summary},null,2));
    console.log('Controlled local perf complete: '+directory);
  }catch(error){result.status='failed';result.error=fixture.redact(error.message).slice(0,1500);save();if(diagnosticPage&&!diagnosticPage.isClosed()){const state=await diagnosticPage.evaluate(()=>({path:location.pathname,dialogs:document.querySelectorAll('dialog[open]').length,bookingRows:document.querySelectorAll('[data-booking-id]').length,visibleBookingRows:[...document.querySelectorAll('[data-booking-id]')].filter(node=>node.getClientRects().length).length,busy:document.querySelectorAll('[aria-busy=true]').length,alerts:document.querySelectorAll('[role=alert]').length,previewMarker:new URL(location.href).searchParams.has('notificationPreview')}));fs.writeFileSync(path.join(directory,'failure.json'),JSON.stringify(state,null,2));await diagnosticPage.screenshot({path:path.join(directory,'failure.png'),fullPage:true}).catch(()=>{});}throw error;}
  finally{backend.restore();await browser?.close();}
}
