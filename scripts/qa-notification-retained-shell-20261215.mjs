import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {instrumentBackend,refreshSyntheticCookie} from './qa-notification-confirm-perf.mjs';

const round=value=>Math.round(value*10)/10;
const uuidPattern=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const pause=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
function kind(value,method='GET'){
  const url=new URL(value,'http://fixture.invalid');
  return url.pathname.startsWith('/_next/')?'asset':url.pathname.replace(uuidPattern,':id')+(url.searchParams.has('_rsc')?' [rsc]':'')+(method==='POST'&&!/^\/(api|rest|auth)\//.test(url.pathname)?' [action]':'');
}
function summary(values){const ordered=values.slice().sort((a,b)=>a-b);return{n:ordered.length,median:round(ordered[Math.floor(ordered.length/2)]),min:round(ordered[0]),max:round(ordered.at(-1))};}
function counts(rows,key){return Object.fromEntries([...new Set(rows.map(row=>row[key]))].sort().map(value=>[value,rows.filter(row=>row[key]===value).length]));}

/** Executed only inside the existing, owned, network-isolated synthetic fixture runner. */
export async function runRetainedShellQA({fixture,base,ids,cookieSets,output,settings={}}){
  assert.equal(fixture.evidence.network,'none');
  const root=path.resolve('artifacts/notification-retained-shell-20261215');
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');
  const directory=path.join(root,`${settings.mode||'baseline'}-${stamp}`);
  fs.mkdirSync(directory,{recursive:true});
  // Preserve the earlier ready receipt: redirect only the runner's next exact save.
  const oldLatest=path.resolve(output,'full-source-qa.json'),originalWrite=fs.writeFileSync;
  fs.writeFileSync=function(file,...args){
    if(typeof file==='string'&&path.resolve(file)===oldLatest){
      fs.writeFileSync=originalWrite;
      return originalWrite.call(fs,path.join(directory,'runner-receipt.json'),...args);
    }
    return originalWrite.call(fs,file,...args);
  };
  const productFiles=()=>execFileSync('git',['ls-files','--cached','--others','--exclude-standard','--','app','lib','components','types','supabase/migrations','middleware.ts','next.config.ts','next.config.mjs'],{encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/).filter(Boolean);
  const hashes=()=>Object.fromEntries(productFiles().map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  const oldFiles=['full-source-qa.json',...fs.readdirSync(output).filter(file=>file.endsWith('.png'))];
  const oldHashes=()=>Object.fromEntries(oldFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(output,file))).digest('hex')]));
  const result={mode:settings.mode||'baseline',startedAt:new Date().toISOString(),commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),source:process.cwd(),sourceHashesBefore:hashes(),priorEvidenceBefore:oldHashes(),conditions:{fixture:'existing-owned-disposable-docker',network:'none',server:base,actualInAppNotificationClick:true,bookings:4,customers:1,productionOrPhysicalClaim:false,transport:'loopback Docker-exec proxy',samplesPerScenario:3,warmupPerScenario:1},runs:[]};
  const save=()=>fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(result,null,2));
  save();
  let browser,backend,diagnosticPage;
  try{
    for(const name of ['owner','staff','outsider'])refreshSyntheticCookie(fixture,cookieSets,name,ids);
    if(settings.applyLocalMigrations){
      result.appliedLocalMigrations=[];
      for(const file of ['supabase/migrations/20261216031000_notification_booking_response.sql','supabase/migrations/20261216040000_notification_booking_hint_revision.sql']){
        const bytes=fs.readFileSync(file);fixture.sql(bytes.toString().replaceAll('\r\n','\n'));result.appliedLocalMigrations.push({file,sha256:createHash('sha256').update(bytes).digest('hex')});
      }
      await pause(800);save();
    }
    const fixtureServer=JSON.parse(fs.readFileSync(path.join(output,'preview-server.json'),'utf8'));
    const backendBase=new URL(fixtureServer.browserRerunUrl).origin;
    const actor=fixture.sql(`select recipient_user_id from public.app_notifications where id='${ids.ownerNotice}'`);
    result.conditions.notificationRows=Number(fixture.sql('select count(*) from public.app_notifications'));
    const noticeId=fixture.sql(`select id from public.app_notifications where recipient_user_id='${actor}' and booking_id='${ids.ownerBooking}' and title='Performance booking request' order by created_at desc limit 1`);
    assert.match(noticeId,/^[0-9a-f-]{36}$/i,'Reuse the same preexisting synthetic performance notice');
    backend=instrumentBackend(Number(new URL(backendBase).port),path.join(directory,'backend-spans.jsonl'));
    if(settings.functional){
      const {runRetainedFunctional}=await import('./qa-notification-retained-functional-20261215.mjs?run='+Date.now());
      await runRetainedFunctional({fixture,base,ids,cookieSets,directory,result,save,settings});
      result.sourceHashesAfter=hashes();assert.deepEqual(result.sourceHashesAfter,result.sourceHashesBefore,'Final functional product source stays frozen');
      result.priorEvidenceAfter=oldHashes();assert.deepEqual(result.priorEvidenceAfter,result.priorEvidenceBefore,'Preserve all earlier ready receipt and screenshots');
      result.status='passed';result.finishedAt=new Date().toISOString();save();
      fs.writeFileSync(path.join(root,settings.bookingProbe?'latest-booking-probe.json':'latest-functional.json'),JSON.stringify({directory,status:result.status,checks:result.checks?.length,viewportChecks:result.viewportChecks?.length},null,2));
      return;
    }
    browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    for(const scenario of settings.scenarios??['same-workspace','staff-to-owner']){
      const context=await browser.newContext({viewport:{width:390,height:844}});
      await context.route('**/*',route=>['localhost','127.0.0.1'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort('blockedbyclient'));
      await context.addInitScript(()=>{window.__qaDocumentMount=Number(sessionStorage.getItem('retained-qa-mounts')||0)+1;sessionStorage.setItem('retained-qa-mounts',String(window.__qaDocumentMount));});
      const page=await context.newPage();diagnosticPage=page;page.setDefaultTimeout(45000);
      const errors=[];page.on('pageerror',error=>errors.push(error.message.slice(0,300)));
      for(let index=-1;index<3;index++){
        const label=`${scenario}-${index<0?'warmup':index+1}`,network=[],requestMap=new Map();
        const onRequest=request=>{const span={at:Date.now(),method:request.method(),kind:kind(request.url(),request.method()),resource:request.resourceType(),status:null};requestMap.set(request,span);network.push(span);};
        const onResponse=response=>{const span=requestMap.get(response.request());if(span)Object.assign(span,{status:response.status(),headersAt:Date.now(),serverTiming:response.headers()['server-timing']??null});};
        const onFinished=request=>{const span=requestMap.get(request);if(span)Object.assign(span,{finishedAt:Date.now(),durationMs:Date.now()-span.at,timing:request.timing()});};
        const onFailed=request=>{const span=requestMap.get(request);if(span)Object.assign(span,{failedAt:Date.now(),failed:true,durationMs:Date.now()-span.at});};
        page.on('request',onRequest);page.on('response',onResponse);page.on('requestfinished',onFinished);page.on('requestfailed',onFailed);
        await context.clearCookies();
        const selected=(scenario==='same-workspace'?'manage:':'staff:')+ids.salon;
        await context.addCookies(cookieSets.owner.map(cookie=>({...cookie,value:cookie.name==='kingpos-selected-workspace'?selected:cookie.value,url:base,sameSite:'Lax'})));
        backend.setPhase(label+'-prepare');
        await page.goto(base+'/notifications',{waitUntil:'domcontentloaded',timeout:180000});
        const link=page.locator(`main [data-notification-id="${noticeId}"] a[href^="/notifications/open/"]`).first();
        await page.locator('main [data-notification-id]').first().waitFor();await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        let preparationOlderPages=0;
        while(!await link.count()&&preparationOlderPages<10){
          try{await page.getByRole('button',{name:'Load older notifications',exact:true}).click({timeout:1500});}catch(error){if(error.name!=='TimeoutError')throw error;}
          preparationOlderPages++;await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});await pause(100);
        }
        await link.waitFor();await link.scrollIntoViewIfNeeded();await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});await pause(100);
        const marker=randomUUID();
        const before=await page.evaluate(value=>{
          const nodes={main:document.querySelector('main'),header:document.querySelector('header'),nav:document.querySelector('nav')};
          window.__qaRetained={marker:value,nodes};
          for(const [name,node]of Object.entries(nodes))if(node)node.dataset.retainedQa=value+'-'+name;
          return{path:location.pathname,documentMount:window.__qaDocumentMount,nodes:Object.fromEntries(Object.entries(nodes).map(([name,node])=>[name,Boolean(node)]))};
        },marker);
        const beforeSpan=backend.spans.length,clickAt=Date.now(),started=performance.now();
        backend.setPhase(label+'-click');
        await link.click();
        await page.getByRole('heading',{name:'Performance booking request',exact:true}).waitFor();
        const popupReadyMs=round(performance.now()-started),contentReadyAt=Date.now();
        const after=await page.evaluate(value=>({path:location.pathname,documentMount:window.__qaDocumentMount,windowRetained:window.__qaRetained?.marker===value,nodes:Object.fromEntries(['main','header','nav'].map(name=>[name,Boolean(window.__qaRetained?.nodes[name]?.isConnected&&window.__qaRetained.nodes[name]===document.querySelector(name))])),previewMarker:new URL(location.href).searchParams.has('notificationPreview')}),marker);
        backend.setPhase(label+'-settle');
        await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        const criticalBackend=backend.spans.slice(beforeSpan).filter(span=>span.phase===label+'-click');
        const criticalNetwork=network.filter(span=>span.at>=clickAt&&span.at<=contentReadyAt&&span.kind!=='asset');
        const row={scenario,warmup:index<0,index:index+1,preparationOlderPages,clickAt,contentReadyAt,popupReadyMs,before,after,documentNavigations:criticalNetwork.filter(span=>span.resource==='document').length,appRequests:criticalNetwork,backendCalls:criticalBackend.length,backendKinds:counts(criticalBackend,'kind'),backendSpans:criticalBackend,errors:errors.slice()};
        result.runs.push(row);save();
        console.log(JSON.stringify({retainedShell:label,popupReadyMs,documentNavigations:row.documentNavigations,windowRetained:after.windowRetained,shellNodes:after.nodes,backendCalls:row.backendCalls}));
        if(settings.expectRetained){assert.equal(after.path,before.path);assert.equal(after.documentMount,before.documentMount);assert.equal(after.windowRetained,true);for(const name of ['main','header','nav'])if(before.nodes[name])assert.equal(after.nodes[name],true,`Retain ${name} DOM`);assert.equal(row.documentNavigations,0);assert.equal(criticalNetwork.filter(span=>/^\/(bookings|workspace\/open|api\/experience\/context)(?: |$)/.test(span.kind)).length,0,'Popup does not reload booking/workspace/context');}
        await page.getByRole('button',{name:'Close notification',exact:true}).click();
        await page.getByRole('heading',{name:'Performance booking request',exact:true}).waitFor({state:'hidden'});
        await page.waitForLoadState('networkidle',{timeout:30000}).catch(()=>{});
        page.off('request',onRequest);page.off('response',onResponse);page.off('requestfinished',onFinished);page.off('requestfailed',onFailed);
      }
      assert.deepEqual(errors,[]);await context.close();
    }
    result.summary=Object.fromEntries(['same-workspace','staff-to-owner'].map(scenario=>{const rows=result.runs.filter(row=>row.scenario===scenario&&!row.warmup);return[scenario,{popupReadyMs:summary(rows.map(row=>row.popupReadyMs)),backendCalls:summary(rows.map(row=>row.backendCalls)),documentNavigations:rows.map(row=>row.documentNavigations),shellRetained:rows.map(row=>row.after.nodes)}];}));
    result.sourceHashesAfter=hashes();assert.deepEqual(result.sourceHashesAfter,result.sourceHashesBefore,'Freeze exact product source throughout measurement');result.status='passed';result.finishedAt=new Date().toISOString();save();
    result.priorEvidenceAfter=oldHashes();assert.deepEqual(result.priorEvidenceAfter,result.priorEvidenceBefore,'Preserve all earlier ready receipt and screenshots');save();
    fs.writeFileSync(path.join(root,'latest-'+result.mode+'.json'),JSON.stringify({directory,status:result.status,summary:result.summary},null,2));
    console.log('Retained shell QA complete: '+directory);
  }catch(error){result.status='failed';result.error=fixture.redact(error.message).slice(0,2000);save();if(diagnosticPage&&!diagnosticPage.isClosed())await diagnosticPage.screenshot({path:path.join(directory,'failure.png'),fullPage:true}).catch(()=>{});throw error;}
  finally{backend?.restore();await browser?.close();}
}
