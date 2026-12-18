import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchPortableTestBrowser, portableTestBrowserEngine } from './helpers/portable-test-browser.mjs';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const test=process.env.POS_NEXT_EXPORT_ONLY==='1'?()=>{}:nodeTest;

// Exercise the actual POS state machine and draft controls. Transport, native
// bridges and unrelated child panels are isolated; no production connection.
const stubs = {
  'next/navigation': 'const router={refresh(){},push(){},replace(){}};export const useRouter=()=>router;export const usePathname=()=>"/pos/portable";',
  '@/components/workspace-language': 'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
  '@/components/overlay-dismissal': 'export function useTransientOverlay(){} export function useNativeDialogNavigation(){}',
  '@/components/action-feedback': 'export const ActionFeedback=({children})=>children;',
  '@/components/salon-member-badge': 'export const SalonName=({name})=>name;',
  '@/components/qr-code-tile': 'export const QrCodeTile=()=>null;',
  '@/components/gift-card/pos-gift-card': 'export const GiftPosControl=({onSession})=>{window.fixtureSetGiftSession=onSession;return null};export const GiftDeliveryReceipt=()=>null;',
  '@/components/rewardlumi/visit-rewards': 'export const VisitRewards=()=>null;',
  '@/app/pos/portable/draft-registration-recovery': 'export const DraftRegistrationRecovery=()=>null;',
  '@/app/pos/portable/portable-customer-action': 'export const PortableCustomerAction=()=>null;',
  '@/app/pos/portable/staff-avatar': 'export const StaffAvatar=()=>null;',
  '@/app/pos/portable/use-portable-close-guard': 'export function usePortableCloseGuard(){}',
  '@/app/pos/portable/portable-workspace-state': `
    const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const workspace={scope:'salon:key',businessDate:today(),timezone:'America/Chicago',preparedDay:today(),offlineEnabled:true,staffRoster:[],attendanceByStaffId:{},setAttendance(){},preferences:{showStaff:true,showServices:true,showCustomer:true,showTip:true,showDiscount:true,idleMinutes:60,idleWarningSeconds:60,serviceCategoriesEnabled:false,serviceCategoryColors:{}}};
    window.fixtureWorkspace=workspace;export const usePortableWorkspaceState=()=>workspace;export const mergePortableStaff=staff=>staff;`,
  '@/app/pos/portable/use-portable-draft': `
    import {useEffect} from 'react';
    function persist(recovery){if(window.persistDraftFixture)localStorage.setItem('fixture-current-recovery',JSON.stringify(recovery))}
    export const portableDraftStates=new Map();const state={ready:true,enqueue(){},flush:async()=>true,observeVersion(){},persistLocal(payload,recovery){window.lastRecovery=recovery;persist(recovery);return true},checkpoint(recovery){window.lastCheckpoint=recovery;persist(recovery)},registrationReview:false,legacyCandidates:[],recoverRegistration(){},chooseLegacy(){}};export const usePortableDraft=options=>{useEffect(()=>{if(window.persistDraftFixture){const saved=localStorage.getItem('fixture-current-recovery');if(saved)options.restore(JSON.parse(saved))}},[]);window.fixtureRecovery=options.recovery;window.restoreFixtureDraft=options.restore;return state};`,
  '@/lib/use-held-ticket-queue': 'export const useHeldTicketQueue=()=>undefined;',
  '@/lib/use-closed-held-ticket': 'export function useClosedHeldTicket(){}',
  '@/lib/provisional-receipt-print': 'export const optionalReceiptPrintSnapshot=()=>null;',
  '@/lib/pos-workspace-sync': 'export function usePosResourceRefresh(){};export const subscribePosChanges=()=>()=>{};',
  '@/lib/portable-operations': 'export const PORTABLE_OPERATIONS_CHANGED="fixture-operations";export const listPortableOperations=async()=>[];export const savePortableOperation=async()=>({id:"operation"});',
  '@/lib/pos-local-display': 'export function connectLocalReceipt(token,callbacks){window.receiptCallbacks=callbacks;return {publish(frame){(window.fixtureDisplayFrames??=[]).push(structuredClone(frame));},close(){}}};export const subscribeLocalDisplay=()=>()=>{};',
  '@/lib/portable-workstation-client': 'export const connectPairedStaffReceipt=()=>({publish(){},close(){}});',
  '@/lib/portable-keyboard-preference': 'export const useSupplementalKeyboard=()=>false;',
  '@/lib/portable-device-storage': 'export const desktopDevice=()=>undefined;export const nativePortableDevice=()=>undefined;export const portableDeviceStorage={getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v),removeItem:k=>localStorage.removeItem(k)};',
  '@/lib/portable-service-worker': 'export const registerPortableServiceWorker=async()=>null;',
  '@/lib/supabase/browser': 'export const createSupabaseBrowserClient=()=>({channel(){return {on(){return this},subscribe(){return this}}},removeChannel:async()=>{}});',
  '@/app/service-relay/desk-relay': 'export const DeskRelay=()=>null;',
  '@/app/service-relay/actions': 'export const getPosHeldTicketState=async()=>({});export const loadServiceRelay=async()=>({});export const updatePosHeldTicket=async()=>({});export const loadAppointmentVisitStaff=async()=>({error:"Fixture assignment unavailable"});export const reassignAppointmentVisitStaff=async()=>({error:"Fixture assignment unavailable"});',
  '@/app/pos/portable/actions': 'export const portableLoadAppointmentVisitStaff=async()=>({error:"Fixture assignment unavailable"});export const portableReassignAppointmentVisitStaff=async()=>({error:"Fixture assignment unavailable"});',
  '@/app/pos/actions': `export const resolveScannedCheckinReceipt=async code=>{(window.scanCalls??=[]).push(code);if(window.deferReceiptScan)await new Promise(resolve=>window.releaseReceiptScan=resolve);return window.receiptScanResult??{error:'Fixture receipt unavailable'}};export const cancelWaitingVisitForPos=async()=>({ok:true});export const createPosDeskCustomer=async()=>({});export const getPosLiveDraft=async()=>({ok:true,data:null});export const searchPosDeskCustomers=async query=>{(window.lookupCalls??=[]).push(query);if(window.lookupError)throw new Error('Fixture lookup disconnected');return window.lookupResults?.[query]??[]};export const selectWaitingVisitForPos=async()=>({ok:true,data:{}});export const submitPosDeskReceipt=async input=>{window.submitCalls++;return window.fixtureSubmitReceipt?window.fixtureSubmitReceipt(input):{ok:false,error:'Fixture cannot settle'}};export const touchCustomerDisplayLiveDraftActivity=async()=>({ok:true});export const updatePosActiveDraft=async()=>({ok:true,data:{version:1}});export const updatePosLiveDraftCustomer=async()=>({ok:true,data:{version:1}});`,
  './custom-service-dialog': 'export const CustomServiceDialog=()=>null;',
  './compact-checkout-adjustments': 'export const CompactCheckoutAdjustments=()=>null;',
};
const sourceRef=process.env.POS_NEXT_SOURCE_REF;
const bundle = await build({
  stdin: {resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';import {PosDeskClient} from './app/pos/pos-desk-client';
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const staff={id:'staff',display_name:'Nene',job_title:null,is_active:true,avatar_url:null,today_status:'working',turns:{largeTurns:0,queueTurns:0,receiptLargeTurns:0,smallTurns:0,totalTurns:0}};
    const visits=[{id:'visit-jamie',queueNumber:12,customerId:'customer-jamie',customerName:'Jamie',customerPhone:'4145552084',checkedInAt:'2026-12-10T20:12:00Z',source:'walk_in',status:'waiting',requestedServices:[]},{id:'visit-morgan',queueNumber:13,customerId:'customer-morgan',customerName:'Morgan',customerPhone:'4145557316',checkedInAt:'2026-12-10T20:20:00Z',source:'walk_in',status:'waiting',requestedServices:[]}];
    window.fixtureVisits=visits;window.fixtureBookingMeta=null;window.submitCalls=0;window.saveCalls=[];window.sharedRows=[];window.failSaved=false;window.listCalls=0;window.listCompletions=0;
    const shared={list:async()=>{window.listCalls++;const rows=structuredClone(window.sharedRows.filter(row=>!['completed','cancelled'].includes(row.state))).map(row=>window.fixtureBookingMeta?.id===row.bookingId?{...row,booking:structuredClone(window.fixtureBookingMeta)}:row);if(window.delayNextList){window.delayNextList=false;await new Promise(resolve=>window.releaseFixtureList=resolve)}window.listCompletions++;return {rows}},save:async input=>{window.saveCalls.push(structuredClone(input));if(window.failSaved&&input.state==='saved')return {error:'Fixture save rejected'};if(input.bookingId&&window.fixtureBookingMeta?.id===input.bookingId&&input.payload.draft.sourceBookingUpdatedAt!==window.fixtureBookingMeta.updatedAt)return {error:'This appointment changed. Refresh Waiting before opening its ticket.'};const prior=window.sharedRows.find(row=>row.id===input.id);if(prior&&['completed','cancelled'].includes(prior.state))return {error:'This ticket is already closed. Refresh Saved tickets.'};if(prior&&prior.revision!==input.expectedRevision)return {error:'Draft changed'};const draft={...input,salonId:'salon',revision:(prior?.revision??0)+1,createdAt:'2026-12-10T20:12:00Z',updatedAt:'2026-12-10T20:25:00Z',...(input.bookingId&&window.fixtureBookingMeta?.id===input.bookingId?{booking:structuredClone(window.fixtureBookingMeta)}:{})};window.sharedRows=[...window.sharedRows.filter(row=>row.id!==draft.id),draft];return {draft}},cancel:async()=>({error:'Fixture cannot cancel'})};
    window.fixtureSubmitReceipt=undefined;window.submitInputs=[];window.settledReceipts=[];window.receiptRequests={};window.terminalSaveRejections=[];
    window.enableReceiptLifecycle=()=>{
      window.fixtureWorkspace.offlineEnabled=false;
      window.fixtureSubmitReceipt=async input=>{
        window.submitInputs.push(structuredClone(input));
        if(window.deferSubmit){await new Promise(resolve=>window.releaseFixtureSubmit=resolve);window.deferSubmit=false;}
        if(window.rejectNextSubmit){window.rejectNextSubmit=false;return {ok:false,error:'Fixture receipt rejected before settlement'};}
        const fingerprint=JSON.stringify(input),prior=window.receiptRequests[input.requestId];
        if(prior)return prior.fingerprint===fingerprint?structuredClone(prior.result):{ok:false,error:'This request belongs to a different receipt.'};
        if(input.sharedDraftId){const row=window.sharedRows.find(row=>row.id===input.sharedDraftId);if(!row)return {ok:false,error:'Shared ticket not found'};if(['completed','cancelled'].includes(row.state))return {ok:false,error:'This ticket has already been submitted. Open Your tickets.'};if(row.revision!==input.sharedDraftRevision)return {ok:false,error:'Ticket changed on another register'};row.state='completed';row.revision++;row.receiptId='receipt-'+(window.settledReceipts.length+1);}
        const result={ok:true,ticketId:'receipt-'+(window.settledReceipts.length+1),ticketNumber:'QA-'+(window.settledReceipts.length+1)};
        window.receiptRequests[input.requestId]={fingerprint,result};window.settledReceipts.push({input:structuredClone(input),result});
        if(window.loseNextSubmitResponse){window.loseNextSubmitResponse=false;return {ok:false,error:'Fixture response lost after settlement'};}
        return structuredClone(result);
      };
    };
    window.mountDesk=(existing,options={})=>{window.fixtureRoot?.unmount();window.fixtureDisplayFrames=[];window.saveCalls=[];window.sharedRows=[];window.failSaved=false;window.listCalls=0;window.listCompletions=0;window.persistDraftFixture=Boolean(options.persistDraft);window.delayNextList=Boolean(options.delayList);window.fixtureSubmitReceipt=undefined;window.submitInputs=[];window.settledReceipts=[];window.receiptRequests={};window.fixtureWorkspace.offlineEnabled=true;if(options.receiptLifecycle)window.enableReceiptLifecycle();const customer=existing?{id:'customer-taylor',name:'Taylor',phone:'4145550000'}:null;window.fixtureRoot=createRoot(document.getElementById('root'));window.fixtureRoot.render(<PosDeskClient surface={options.surface??'portable'} offlineDraftSyncEnabled={options.outbox!==false} pairedWorkstation={false} activeSession={null} salonName='Fixture Salon' today={today} staff={[staff]} services={[{id:'manicure',name:'Manicure',category:null,base_price:25},{id:'pedicure',name:'Pedicure',category:null,base_price:40}]} waitingVisits={visits} sharedDraftActions={shared} defaults={{adsFooter:'',largeTurnThreshold:35,showServiceName:true,showStaffName:true,staffCheckInEnabled:false,taxEnabled:false,tipSuggestions:[0]}} liveDraft={{token:'draft-token',salon_id:'salon',version:1,status:'draft',customer,tip:0,selected_staff_id:null,staff_lines:[{id:'line-man',staffId:'staff',staffName:'Nene',serviceId:'manicure',label:'Manicure',amount:25,amountInput:'25',amountParts:[25],sortOrder:0},{id:'line-ped',staffId:'staff',staffName:'Nene',serviceId:'pedicure',label:'Pedicure',amount:40,amountInput:'40',amountParts:[40],sortOrder:1}]}}/>);};
  `},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'isolated-pos-transports',setup(b){
    b.onLoad({filter:/[\\/]pos-desk-client\.tsx$/},()=>sourceRef?{contents:execFileSync('git',['show',sourceRef+':app/pos/pos-desk-client.tsx'],{encoding:'utf8'}),loader:'tsx',resolveDir:resolve('app/pos')}:undefined);
    b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'fixture'}:undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));
  }}],outdir:'fixture',loader:{'.css':'empty'},
});

let screenshotStyles;
function currentScreenshotStyles() {
  screenshotStyles??=(async()=>{
    const [{default:postcss},{default:tailwind}]=await Promise.all([import('postcss'),import('@tailwindcss/postcss')]);
    const source=await readFile('app/globals.css','utf8');
    const result=await postcss([tailwind()]).process(source,{from:resolve('app/globals.css')});
    const css=result.css+'\n'+await readFile('app/pos/adaptive-pos-workspace.css','utf8')+'\n'+(bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text??'');
    const output=resolve('artifacts/portable-queue-drafts-20261210/qa');await mkdir(output,{recursive:true});await writeFile(resolve(output,'main-fixture.css'),css);
    return css;
  })();
  return screenshotStyles;
}

async function fixture(run) {
  const browser=await launchPortableTestBrowser();
  try {
    const page=await browser.newPage({viewport:{width:1200,height:850}});page.setDefaultTimeout(5000);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('http://127.0.0.1/**',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(path==='/api/pos/portable/waiting') {const rows=await page.evaluate(()=>window.fixtureVisits??[]);return route.fulfill({json:{ok:true,data:rows}});}
      return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    });
    await page.goto('http://127.0.0.1/pos/portable');await page.addScriptTag({content:bundle.outputFiles[0].text});
    if(process.env.CAPTURE_PORTABLE_DRAFT_UI==='1') {
      await page.addStyleTag({content:await currentScreenshotStyles()});
      await page.addStyleTag({content:'html,body,#root{height:100%;margin:0}body{font-family:Segoe UI,sans-serif;background:#f4f7f6}#root{padding:8px}'});
      await page.evaluate(()=>document.body.classList.add('portable-kiosk-surface'));
    }
    try { await run(page);assert.deepEqual(errors,[]); }
    catch(error) {const out=resolve('artifacts/pos-ticket-next-cycle-20261211');await mkdir(out,{recursive:true});await writeFile(resolve(out,portableTestBrowserEngine+'-last-failure.json'),JSON.stringify({error:error.message,submitInputs:await page.evaluate(()=>window.submitInputs),saveCalls:await page.evaluate(()=>window.saveCalls),receipts:await page.evaluate(()=>window.settledReceipts)},null,2));throw new Error(error.message+'\nPage errors: '+JSON.stringify(errors)+'\nDOM: '+await page.locator('body').innerText(),{cause:error}); }
  } finally {await browser.close();}
}
async function lines(page) {return page.locator('[data-pos-receipt-line]').allTextContents();}
async function waiting(page) {await page.locator('[data-pos-waiting-launcher]').click();await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).waitFor();}

test('check-in-only Waiting ignores an old scheduled queue cache while offline and preserves the receipt',{timeout:30000},()=>fixture(async page=>{
 await page.route('http://127.0.0.1/api/pos/portable/waiting**',route=>route.abort());
 await page.evaluate(()=>{
   Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
   localStorage.setItem('kingpos:waiting:salon:key',JSON.stringify({at:Date.now(),rows:[{...window.fixtureVisits[0],id:'legacy-due',customerName:'Legacy scheduled-only customer',queueKind:'booking'}]}));
   window.mountDesk(false);
 });
 await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await page.evaluate(()=>window.fixtureRecovery);
 await waiting(page);
 assert.equal(await page.getByText('Legacy scheduled-only customer',{exact:true}).count(),0);
 const after=await page.evaluate(()=>window.fixtureRecovery);assert.deepEqual(after.lines,before.lines);assert.deepEqual(after.draft,before.draft);
 assert.ok(await page.evaluate(()=>localStorage.getItem('kingpos:waiting:salon:key')),'old optional cache is left intact; no draft/outbox cleanup is needed');
}));

test('Waiting attaches to the existing unassigned receipt, retains services and hides selected visit before Save or Submit',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);
  await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();
  await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();
  assert.deepEqual(await lines(page),before);assert.equal(await page.getByRole('alertdialog',{name:'Change customer?',exact:true}).count(),0);
  await page.locator('[data-pos-waiting-launcher]').click();assert.equal(await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Start ticket for Morgan',exact:true}).count(),1);
  const calls=await page.evaluate(()=>window.saveCalls);assert.equal(calls.filter(call=>call.state==='saved').length,0,'attaching never forces Save for later');assert.ok(calls.some(call=>call.state==='active'&&call.visitId==='visit-jamie'),'attachment has a shared identity before Save/Submit');
}));

test('an active customer claim is recoverable but never counted or labelled as saved before explicit Save',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();
  await page.waitForFunction(()=>window.fixtureRecovery.draft.customerName==='Jamie');
  await page.waitForFunction(()=>document.querySelector('[data-pos-saved-count]')?.textContent==='0');
  const before=await page.evaluate(()=>window.fixtureRecovery.lines);
  await page.locator('[data-pos-saved-launcher]').click();
  const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.waitFor();
  await drawer.getByRole('heading',{name:/^In progress/}).waitFor();
  assert.equal(await drawer.getByText('Saved for later',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.saveCalls.filter(call=>call.state==='saved').length),0);
  await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await drawer.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.lines),before);
  assert.equal(await page.evaluate(()=>window.saveCalls.length),1,'opening the active current ticket is a read');
  await page.getByRole('button',{name:'Save for later',exact:true}).click();await drawer.waitFor();
  await page.waitForFunction(()=>document.querySelector('[data-pos-saved-count]')?.textContent==='1');
  assert.equal(await page.evaluate(()=>window.saveCalls.filter(call=>call.state==='saved').length),1);
  await drawer.locator('[data-pos-draft-group="saved"]').waitFor();assert.equal(await drawer.locator('[data-pos-draft-group="active"]').count(),0);
}));

test('Waiting asks before replacing a different customer and keeps receipt services on Cancel and Confirm',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(true));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);
  await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();const dialog=page.getByRole('alertdialog',{name:'Change customer?',exact:true});await dialog.waitFor();
  assert.equal(await page.locator('[data-pos-receipt-panel]').getByText('Taylor',{exact:true}).count(),1);await dialog.getByRole('button',{name:'Cancel',exact:true}).click();assert.deepEqual(await lines(page),before);
  await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await dialog.getByRole('button',{name:'Change customer',exact:true}).click();await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();assert.deepEqual(await lines(page),before);
}));

async function lookupCustomer(page,name,customer){
 await page.evaluate(({name,customer})=>{window.lookupResults={[name]:[customer]};},{name,customer});
 await page.locator('[data-pos-waiting-lookup] input').fill(name);
 const button=page.locator('[data-pos-waiting-lookup]').getByRole('button',{name:'Start ticket for '+name,exact:true});await button.waitFor();return button;
}

test('Waiting inline customer search keeps services and claims the matching arrival before Save or Submit',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);
 await waiting(page);const button=await lookupCustomer(page,'Jamie',{id:'customer-jamie',name:'Jamie',phone:'4145552084'});await button.click();
 await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();assert.deepEqual(await lines(page),before);
 const calls=await page.evaluate(()=>window.saveCalls);assert.equal(calls.length,1);assert.equal(calls[0].state,'active');assert.equal(calls[0].visitId,'visit-jamie');
 assert.equal(calls[0].payload.draft.customerId,'customer-jamie');assert.equal(await page.getByRole('alertdialog',{name:'Change customer?',exact:true}).count(),0);
 await page.locator('[data-pos-waiting-launcher]').click();await page.locator('[data-pos-waiting-drawer]').waitFor();
 assert.equal(await page.locator('[data-pos-waiting-row]').filter({hasText:'Jamie'}).count(),0);
}));

test('Waiting search replacement Cancel preserves customer and Confirm changes customer once with services intact',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mountDesk(true));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);
 await waiting(page);const button=await lookupCustomer(page,'Jamie',{id:'customer-jamie',name:'Jamie',phone:'4145552084'});await button.click();
 const confirm=page.getByRole('alertdialog',{name:'Change customer?',exact:true});await confirm.waitFor();await confirm.getByRole('button',{name:'Cancel',exact:true}).click();
 assert.deepEqual(await lines(page),before);assert.equal(await page.locator('[data-pos-receipt-panel]').getByText('Taylor',{exact:true}).count(),1);assert.deepEqual(await page.evaluate(()=>window.saveCalls),[]);
 await button.click();await confirm.waitFor();await confirm.getByRole('button',{name:'Change customer',exact:true}).click();
 await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();assert.deepEqual(await lines(page),before);assert.equal((await page.evaluate(()=>window.saveCalls)).length,1);
}));

test('Waiting lookup remote error and unmatched full phone never open automatic customer creation',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);await waiting(page);
 await page.evaluate(()=>window.lookupError=true);await page.locator('[data-pos-waiting-lookup] input').fill('4145550101');
 await page.locator('[data-pos-waiting-lookup]').getByText(/Unable to search|Could not search|couldn.t search/i).waitFor();
 assert.equal(await page.getByText('Create new customer',{exact:true}).count(),0);assert.deepEqual(await lines(page),before);assert.deepEqual(await page.evaluate(()=>window.saveCalls),[]);
 await page.evaluate(()=>window.lookupError=false);await page.locator('[data-pos-waiting-lookup] input').fill('4145550102');
 await page.waitForFunction(()=>window.lookupCalls?.includes('4145550102'));
 await page.locator('[data-pos-waiting-lookup]').getByText(/No matching|No customers|No match/i).waitFor();
 assert.equal(await page.getByText('Create new customer',{exact:true}).count(),0);assert.equal(await page.locator('[data-pos-waiting-row]').count(),2);assert.deepEqual(await lines(page),before);
}));

test('a QR resolved after closing Waiting and resetting the receipt cannot apply to the new receipt',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();await waiting(page);
 await page.evaluate(()=>{window.deferReceiptScan=true;window.receiptScanResult={visit:window.fixtureVisits[0]};});
 await page.locator('[data-pos-waiting-lookup] input').fill('reylumi:checkin:11111111-1111-4111-8111-111111111111');
 await page.locator('[data-pos-waiting-lookup] input').press('Enter');await page.waitForFunction(()=>window.scanCalls?.length===1);
 await page.locator('[data-pos-waiting-drawer]').getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('button',{name:'Reset',exact:true}).click();await page.waitForFunction(()=>window.fixtureRecovery?.lines.length===0);
 await page.evaluate(()=>window.releaseReceiptScan());await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
 assert.equal(await page.locator('[data-pos-receipt-line]').count(),0);assert.deepEqual(await page.evaluate(()=>window.saveCalls),[]);
 assert.equal(await page.evaluate(()=>window.fixtureRecovery.draft.customerId),null);
}));

test('shared Save failure preserves the complete current receipt and creates no device-only saved ticket or Ready UI',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await lines(page);
  await page.evaluate(()=>window.failSaved=true);await page.getByRole('button',{name:'Save for later',exact:true}).click();await page.getByRole('alert').filter({hasText:/Unable to save shared ticket|Fixture save rejected/}).first().waitFor();
  assert.deepEqual(await lines(page),before);assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:salon:key')),null);assert.equal(await page.getByText(/Ready to pay|\d+ ready/i).count(),0);
}));

test('an incomplete walk-in receipt saves once across devices and reopens with provisional fields intact',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await page.evaluate(()=>{const old=window.fixtureRecovery;window.restoreFixtureDraft({...old,draft:{...old.draft,selectedStaffId:null},lines:[{...old.lines[0],staff_id:'',staff_name:null,amount:0,amount_input:'',amount_parts:[]}],customer:null});});
  await page.waitForFunction(()=>window.fixtureRecovery.lines.length===1&&window.fixtureRecovery.lines[0].amount===0);
  await page.getByRole('button',{name:'Save for later',exact:true}).click();const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.waitFor();
  const calls=await page.evaluate(()=>window.saveCalls.filter(call=>call.state==='saved'));assert.equal(calls.length,1);assert.equal(calls[0].payload.customer,null);assert.equal(calls[0].payload.lines[0].staff_id,'');assert.equal(calls[0].payload.lines[0].amount,0);assert.equal(calls[0].payload.lines[0].service_label,'Manicure');
  await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();assert.equal(await drawer.getByText(/^Walk-in(?: ticket)?$/,{exact:true}).count(),1);assert.equal(await page.getByText(/Ready to pay|\d+ ready/i).count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:salon:key')),null);
  await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await drawer.waitFor({state:'hidden'});await page.waitForFunction(()=>window.fixtureRecovery.lines.length===1&&window.fixtureRecovery.lines[0].service_label==='Manicure');
  const restored=await page.evaluate(()=>window.fixtureRecovery);assert.equal(restored.lines[0].staff_id,'');assert.equal(restored.lines[0].amount,0);assert.equal(restored.customer,null);assert.equal(restored.draft.sharedDraft.id,calls[0].id);
}));

test('Submit rejects incomplete provisional services without deleting them or attempting settlement',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await page.evaluate(()=>{const old=window.fixtureRecovery;window.restoreFixtureDraft({...old,lines:[old.lines[0],{...old.lines[1],amount:0,amount_input:'',amount_parts:[]}]});});
  await page.waitForFunction(()=>window.fixtureRecovery.lines.length===2&&window.fixtureRecovery.lines[1].amount===0);
  const before=await page.evaluate(()=>window.fixtureRecovery.lines);
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await page.getByRole('alert').first().waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.lines),before,'Submit must retain the unpriced service');
  assert.equal(await page.evaluate(()=>window.submitCalls),0,'incomplete values must not reach settlement');
}));

test('the shared Save attempt UUID and payload survive a document reload before retry',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false,{persistDraft:true}));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await page.evaluate(()=>window.failSaved=true);await page.getByRole('button',{name:'Save for later',exact:true}).click();await page.getByRole('alert').filter({hasText:/Unable to save shared ticket|Fixture save rejected/}).first().waitFor();
  const first=await page.evaluate(()=>window.saveCalls[0]);assert.match(first.id,/^[a-f0-9-]{36}$/i);
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('fixture-current-recovery')));assert.equal(saved.draft.sharedDraftAttemptId,first.id);assert.equal(saved.lines.length,2);
  await page.reload();await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(()=>window.mountDesk(false,{persistDraft:true}));
  await page.waitForFunction(id=>window.fixtureRecovery?.draft.sharedDraftAttemptId===id,first.id);
  await page.getByRole('button',{name:'Save for later',exact:true}).click();await page.getByRole('dialog',{name:'Saved tickets',exact:true}).waitFor();
  const retried=await page.evaluate(()=>window.saveCalls);assert.equal(retried.length,1);assert.equal(retried[0].id,first.id);assert.deepEqual(retried[0].payload,first.payload,'retry identity must not change its own payload fingerprint');
}));

test('an unpaired Portable with the old outbox flag disabled still saves through shared drafts',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false,{outbox:false}));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await page.getByRole('button',{name:'Save for later',exact:true}).click();const saved=page.getByRole('dialog',{name:'Saved tickets',exact:true});await saved.waitFor();await saved.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.saveCalls);assert.equal(calls.length,1);assert.equal(calls[0].state,'saved');assert.equal(calls[0].payload.lines.length,2);
  assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:salon:key')),null,'shared availability must not depend on the old outbox flag');
}));

test('a generic draft closed at another register preserves unsent edits read-only and clears the current receipt',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();
  await page.evaluate(()=>{const value=window.fixtureRecovery;window.restoreFixtureDraft({...value,draft:{...value.draft,note:'Unsent local note'},lines:value.lines.map((line,index)=>index?line:{...line,amount:27,amount_input:'27',amount_parts:[27]})});});
  await page.waitForFunction(()=>window.fixtureRecovery?.draft.note==='Unsent local note');const before=await page.evaluate(()=>JSON.parse(JSON.stringify(window.fixtureRecovery)));
  await page.evaluate(()=>{window.sharedRows=[];window.dispatchEvent(new Event('focus'));});
  await page.getByText('This draft was closed at another register. Your unsent edits are kept in Saved tickets · Read only.',{exact:false}).waitFor();await page.waitForFunction(()=>window.fixtureRecovery.lines.length===0&&!window.fixtureRecovery.draft.sharedDraft);
  const archived=await page.evaluate(()=>JSON.parse(localStorage.getItem('kingpos:closed-ticket-edits:v1:salon:key')));assert.equal(archived.length,1);assert.deepEqual(archived[0].value,before);assert.equal(await page.evaluate(()=>window.submitCalls),0);
  await page.locator('[data-pos-saved-launcher]').click();await page.getByRole('dialog',{name:'Saved tickets',exact:true}).getByText('Closed ticket edits · Read only',{exact:true}).waitFor();
}));

test('a delayed pre-save empty list cannot erase a newly attached shared receipt',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false,{delayList:true}));await page.locator('[data-pos-receipt-line]').first().waitFor();await page.waitForFunction(()=>typeof window.releaseFixtureList==='function');const before=await lines(page);
  await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();
  const linked=await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft);assert.ok(linked?.id);
  await page.evaluate(()=>window.releaseFixtureList());await page.waitForFunction(()=>window.listCompletions>0);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.deepEqual(await lines(page),before);assert.equal(await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).count(),1);assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft),linked);
  assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:closed-ticket-edits:v1:salon:key')),null,'an old read must not archive the live receipt as remotely closed');
}));

test('pending Gift work blocks shared Save without discarding the current receipt or creating a draft',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();const before=await page.evaluate(()=>window.fixtureRecovery.lines);
  await page.waitForFunction(()=>typeof window.fixtureSetGiftSession==='function');await page.evaluate(()=>window.fixtureSetGiftSession({id:'fixture-gift',revision:1,status:'open',mode:'use',entry:'code',amount:500,purchase:0,total:6500}));
  await page.getByText('Paid with Gift card',{exact:true}).waitFor();await page.getByRole('button',{name:'Save for later',exact:true}).click();await page.getByRole('alert').filter({hasText:/Unable to save shared ticket|pending gift card/}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.saveCalls.length),0);assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.lines),before);assert.equal(await page.getByText('Paid with Gift card',{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:salon:key')),null);
}));

test('opening the current booking rebases metadata and retains unsent services without saving',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>{
    const old='2026-12-10T20:00:00Z';window.fixtureVisits=[{...window.fixtureVisits[0],id:'booking:appointment',queueKind:'booking',appointmentId:'appointment',appointmentUpdatedAt:old,appointmentStartAt:'2026-12-10T20:30:00Z'}];
    window.fixtureBookingMeta={id:'appointment',updatedAt:old,startAt:'2026-12-10T20:30:00Z',status:'confirmed',confirmationStatus:'confirmed',customerId:'customer-jamie',receiptId:null};window.mountDesk(false);
  });
  await page.locator('[data-pos-receipt-line]').first().waitFor();await waiting(page);await page.getByText(/^Appointment\s+\d/).waitFor();await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await page.waitForFunction(()=>window.fixtureRecovery.draft.sourceBookingId==='appointment');
  const link=await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft);assert.ok(link?.id);
  await page.evaluate(()=>{const current=window.fixtureRecovery;window.restoreFixtureDraft({...current,draft:{...current.draft,note:'Unsent booking edits'},lines:current.lines.map((line,index)=>index?line:{...line,amount:29,amount_input:'29',amount_parts:[29]})});window.fixtureBookingMeta={...window.fixtureBookingMeta,updatedAt:'2026-12-10T20:20:00Z',startAt:'2026-12-10T21:00:00Z'};});
  await page.waitForFunction(()=>window.fixtureRecovery.lines[0].amount===29);const unsent=await page.evaluate(()=>window.fixtureRecovery.lines);
  await page.getByRole('button',{name:'Save for later',exact:true}).click();await page.getByRole('alert').filter({hasText:/Unable to save shared ticket|appointment changed/}).first().waitFor();assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.lines),unsent);
  await page.locator('[data-pos-saved-launcher]').click();const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await drawer.waitFor({state:'hidden'});
  await page.waitForFunction(()=>window.fixtureRecovery.draft.sourceBookingUpdatedAt==='2026-12-10T20:20:00Z');
  const reopened=await page.evaluate(()=>window.fixtureRecovery);assert.deepEqual(reopened.lines,unsent);assert.equal(reopened.draft.note,'Unsent booking edits');assert.equal(reopened.draft.sharedDraft.id,link.id);assert.equal(reopened.draft.sharedDraft.revision,link.revision);
  const calls=await page.evaluate(()=>window.saveCalls);assert.equal(calls.length,2,'opening the current row only reads; it does not save or park');assert.deepEqual(calls.map(call=>call.id),[link.id,link.id]);
  await page.getByRole('button',{name:'Save for later',exact:true}).click();
  await page.getByRole('dialog',{name:'Saved tickets',exact:true}).waitFor();
  const explicit=await page.evaluate(()=>window.saveCalls);assert.equal(explicit.length,3);assert.equal(explicit[2].state,'saved');assert.equal(explicit[2].payload.draft.sourceBookingUpdatedAt,'2026-12-10T20:20:00Z');assert.deepEqual(explicit[2].payload.lines,unsent);
  await page.getByText(/Appointment updated:/).waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:closed-ticket-edits:v1:salon:key')),null,'unchanged server revision must retain current work rather than archive it');
}));

test('a delayed same-ticket read cannot overwrite edits made while it was loading',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();
  await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await page.waitForFunction(()=>window.fixtureRecovery.draft.customerName==='Jamie');
  await page.locator('[data-pos-saved-launcher]').click();const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();
  await page.evaluate(()=>{window.delayNextList=true;delete window.releaseFixtureList;});
  await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await page.waitForFunction(()=>typeof window.releaseFixtureList==='function');
  await page.evaluate(()=>{const value=window.fixtureRecovery;window.restoreFixtureDraft({...value,draft:{...value.draft,note:'New edits during refresh'}});});
  await page.waitForFunction(()=>window.fixtureRecovery.draft.note==='New edits during refresh');await page.evaluate(()=>window.releaseFixtureList());
  await drawer.getByRole('alert').filter({hasText:'This ticket changed while opening'}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureRecovery.draft.note),'New edits during refresh');
  assert.equal(await page.evaluate(()=>window.saveCalls.length),1);
}));

test('standard POS also keeps its unfinished ticket after the former idle timeout',{timeout:30000},()=>fixture(async page=>{
  await page.clock.install();await page.evaluate(()=>window.mountDesk(true,{surface:'standard'}));await page.getByRole('button',{name:'Submit',exact:true}).waitFor();
  await page.evaluate(()=>{
    const value=window.fixtureRecovery;
    window.restoreFixtureDraft({...value,draft:{...value.draft,customerName:'Taylor',customerId:'customer-taylor'},lines:[{id:'standard-line',staff_id:'staff',staff_name:'Nene',service_id:'manicure',service_label:'Manicure',amount:25,amount_input:'25',amount_parts:[25],sort_order:0}]});
  });
  await page.waitForFunction(()=>window.fixtureRecovery.lines[0]?.id==='standard-line');await page.locator('[data-pos-receipt-panel]').getByText('Manicure',{exact:true}).waitFor();
  const before=await page.evaluate(()=>window.fixtureRecovery);
  await page.clock.fastForward(4*60*1000);assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery),before);
  assert.equal(await page.evaluate(()=>window.saveCalls.length),0);
}));

test('opening the same current saved row cannot bypass the pending Gift guard',{timeout:30000},()=>fixture(async page=>{
  await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();
  await page.waitForFunction(()=>typeof window.fixtureSetGiftSession==='function');await page.evaluate(()=>window.fixtureSetGiftSession({id:'fixture-gift',revision:1,status:'open',mode:'use',entry:'code',amount:500,purchase:0,total:6500}));await page.getByText('Paid with Gift card',{exact:true}).waitFor();const before=await page.evaluate(()=>window.fixtureRecovery);
  await page.locator('[data-pos-saved-launcher]').click();const drawer=page.getByRole('dialog',{name:'Saved tickets',exact:true});await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();await drawer.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await drawer.getByRole('alert').filter({hasText:'pending gift card'}).waitFor();
  assert.equal(await page.evaluate(()=>window.saveCalls.length),1,'pending Gift blocks the currentPreserved open path before another shared Save');assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery),before);assert.equal(await page.getByText('Paid with Gift card',{exact:true}).count(),1);assert.equal(await drawer.count(),1);
}));

test('capture real main POS drawers at desktop and narrow widths',{timeout:30000,skip:process.env.CAPTURE_PORTABLE_DRAFT_UI!=='1'},()=>fixture(async page=>{
  const output=resolve('artifacts/portable-queue-drafts-20261210/qa');await mkdir(output,{recursive:true});
  for(const [name,width,height] of [['desktop',1365,900],['narrow',390,844]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>window.mountDesk(false));await page.locator('[data-pos-receipt-line]').first().waitFor();
    const waitingMenu=await page.locator('[data-pos-waiting-launcher]').boundingBox(),savedMenu=await page.locator('[data-pos-saved-launcher]').boundingBox();
    assert.ok(Math.abs(waitingMenu.y-savedMenu.y)<2,'Waiting and Saved tickets must share one menu row');
    await waiting(page);
    await page.screenshot({path:resolve(output,`waiting-${name}.png`)});
    const row=page.locator('[data-pos-waiting-row]').first(),start=row.getByRole('button',{name:'Start ticket for Jamie',exact:true});
    const rowBounds=await row.boundingBox(),startBounds=await start.boundingBox();assert.ok(startBounds.x+startBounds.width<=width,'inline action fits viewport');assert.ok(startBounds.y<rowBounds.y+60,'Start ticket stays in name row');
    await start.click();await page.locator('[data-pos-receipt-panel]').getByText('Jamie',{exact:true}).waitFor();await page.getByRole('button',{name:'Save for later',exact:true}).click();
    const saved=page.getByRole('dialog',{name:'Saved tickets',exact:true});await saved.waitFor();await saved.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).waitFor();
    await page.screenshot({path:resolve(output,`saved-${name}.png`)});
    const savedActionBounds=await saved.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).boundingBox();assert.ok(savedActionBounds.x+savedActionBounds.width<=width,'Open ticket fits viewport');
    assert.equal(await saved.getByText(/Ready to pay|\d+ ready/i).count(),0);
    await page.evaluate(()=>window.mountDesk(true));await page.locator('[data-pos-receipt-line]').first().waitFor();await waiting(page);await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();
    await page.getByRole('alertdialog',{name:'Change customer?',exact:true}).waitFor();await page.screenshot({path:resolve(output,`change-customer-${name}.png`)});
  }
}));


async function mountReceiptLifecycle(page) {
  await page.evaluate(()=>window.mountDesk(false,{receiptLifecycle:true,outbox:false}));
  await page.locator('[data-pos-receipt-line]').first().waitFor();
}
async function startNamedWaiting(page,name) {
  await page.locator('[data-pos-waiting-launcher]').click();
  await page.getByRole('button',{name:'Start ticket for '+name,exact:true}).click();
  await page.waitForFunction(name=>window.fixtureRecovery?.draft.customerName===name,name);
}
async function submitSuccess(page,number) {
  await page.getByRole('button',{name:'Submit',exact:true}).click();
  await page.waitForFunction(n=>window.settledReceipts.length===n,number);
  await page.waitForFunction(()=>window.fixtureRecovery?.lines.length===0);
  const checkpoint=await page.evaluate(()=>window.lastCheckpoint);assert.deepEqual(checkpoint.lines,[]);assert.equal(checkpoint.customer,null);assert.equal(checkpoint.draft.sharedDraft,undefined);assert.equal(checkpoint.draft.sharedDraftAttemptId,undefined);
}
async function addNextManicure(page) {
  await page.locator('[data-pos-staff-grid]').getByRole('button',{name:/^Nene,/}).click();
  await page.locator('[data-pos-service-id="manicure"]').filter({visible:true}).click();
  await page.waitForFunction(()=>window.fixtureRecovery?.lines.length===1);
  if(await page.evaluate(()=>window.fixtureRecovery.lines[0].amount===0)) {
    await page.getByRole('button',{name:'2',exact:true}).click();
    await page.getByRole('button',{name:'5',exact:true}).click();
  }
  assert.equal(await page.evaluate(()=>window.fixtureRecovery.lines[0].amount),25);
}
async function recordNextCycle(page,name) {
  const output=resolve('artifacts/pos-ticket-next-cycle-20261211');await mkdir(output,{recursive:true});
  const state=await page.evaluate(()=>({displayFrames:window.fixtureDisplayFrames,lastCheckpoint:window.lastCheckpoint,saveCalls:window.saveCalls,submitInputs:window.submitInputs,receipts:window.settledReceipts,sharedRows:window.sharedRows,recovery:window.fixtureRecovery}));
  await writeFile(resolve(output,portableTestBrowserEngine+'-'+name+'.json'),JSON.stringify({passed:true,...state},null,2));
}

test('ordinary shared Submit starts a fresh Waiting ticket, saves and reopens it, then submits once',{timeout:30000},()=>fixture(async page=>{
  await mountReceiptLifecycle(page);await startNamedWaiting(page,'Jamie');
  const first=await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft.id);
  await submitSuccess(page,1);
  await startNamedWaiting(page,'Morgan');
  const second=await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft.id);
  assert.notEqual(second,first,'next Waiting must never reuse the completed shared draft UUID');
  await page.waitForFunction(id=>window.fixtureDisplayFrames?.at(-1)?.cartId===id&&window.fixtureDisplayFrames.at(-1).payload.customer?.id==='customer-morgan',second);
  const display=await page.evaluate(()=>window.fixtureDisplayFrames.at(-1));assert.deepEqual(display.payload.staffLines,[]);assert.equal(display.payload.total,0);
  assert.equal(await page.evaluate(()=>window.sharedRows.find(row=>row.id===window.submitInputs[0].sharedDraftId).state),'completed');
  await addNextManicure(page);
  await page.getByRole('button',{name:'Save for later',exact:true}).click();
  const saved=page.getByRole('dialog',{name:'Saved tickets',exact:true});await saved.waitFor();
  await saved.getByRole('button',{name:/^Open(?: ticket)?$/,exact:true}).click();await saved.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.fixtureRecovery.draft.customerName),'Morgan');
  assert.equal(await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft.id),second);
  await submitSuccess(page,2);
  const submitted=await page.evaluate(()=>window.submitInputs);assert.equal(submitted.length,2);assert.notEqual(submitted[0].requestId,submitted[1].requestId);
  assert.deepEqual(await page.evaluate(()=>window.settledReceipts.map(row=>row.input.customerId)),['customer-jamie','customer-morgan']);
  await recordNextCycle(page,'ordinary-waiting-save-reopen');
}));

test('ordinary shared Submit permits plain customer search on the next ticket with a new identity',{timeout:30000},()=>fixture(async page=>{
  await mountReceiptLifecycle(page);await startNamedWaiting(page,'Jamie');await submitSuccess(page,1);
  const old=await page.evaluate(()=>window.submitInputs[0]);
  const search=page.locator('[data-pos-customer-selector] input[type=search]');
  await page.evaluate(()=>window.lookupResults={Alex:[{id:'customer-alex',name:'Alex',phone:'4145559999'}]});
  await search.fill('Alex');await page.getByRole('button',{name:/Alex/}).click();
  await page.waitForFunction(()=>window.fixtureRecovery?.draft.customerName==='Alex');
  const current=await page.evaluate(()=>window.fixtureRecovery.draft.sharedDraft.id);assert.notEqual(current,old.sharedDraftId);
  await addNextManicure(page);await submitSuccess(page,2);
  const submitted=await page.evaluate(()=>window.submitInputs);assert.notEqual(submitted[0].requestId,submitted[1].requestId);assert.equal(submitted[1].customerId,'customer-alex');
  await recordNextCycle(page,'ordinary-plain-search');
}));

test('ordinary shared pending and rejected Submit retains its request and blocks duplicate settlement',{timeout:30000},()=>fixture(async page=>{
  await mountReceiptLifecycle(page);await startNamedWaiting(page,'Jamie');
  const before=await page.evaluate(()=>structuredClone(window.fixtureRecovery));
  await page.evaluate(()=>{window.deferSubmit=true;window.rejectNextSubmit=true;});
  const submit=page.getByRole('button',{name:'Submit',exact:true});await submit.click();
  await page.waitForFunction(()=>window.submitInputs.length===1&&typeof window.releaseFixtureSubmit==='function');
  assert.equal(await submit.isDisabled(),true);
  await submit.evaluate(button=>{button.click();button.click();});assert.equal(await page.evaluate(()=>window.submitInputs.length),1);
  await page.evaluate(()=>window.releaseFixtureSubmit());await page.getByRole('alert').filter({hasText:'Fixture receipt rejected before settlement'}).first().waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery.lines),before.lines);assert.equal(await page.evaluate(()=>window.settledReceipts.length),0);
  await submitSuccess(page,1);
  const inputs=await page.evaluate(()=>window.submitInputs);assert.equal(inputs.length,2);assert.equal(inputs[0].requestId,inputs[1].requestId);assert.deepEqual(inputs[0],inputs[1]);
  await recordNextCycle(page,'ordinary-pending-retry');
}));

test('ordinary shared Submit with a lost success response retries the same immutable receipt exactly once',{timeout:30000},()=>fixture(async page=>{
  await mountReceiptLifecycle(page);await startNamedWaiting(page,'Jamie');
  await page.evaluate(()=>window.loseNextSubmitResponse=true);await page.getByRole('button',{name:'Submit',exact:true}).click();
  await page.getByRole('alert').filter({hasText:'Fixture response lost after settlement'}).first().waitFor();
  assert.equal(await page.evaluate(()=>window.settledReceipts.length),1);
  assert.equal(await page.locator('[data-pos-receipt-line]').count(),2,'uncertain response retains the receipt for its exact retry');
  await page.getByRole('button',{name:'Submit',exact:true}).click();await page.waitForFunction(()=>window.fixtureRecovery.lines.length===0);
  const inputs=await page.evaluate(()=>window.submitInputs);assert.equal(inputs.length,2);assert.deepEqual(inputs[0],inputs[1]);assert.equal(await page.evaluate(()=>window.settledReceipts.length),1);
  await recordNextCycle(page,'ordinary-lost-response-retry');
}));


if(process.env.POS_NEXT_EXPORT_ONLY==='1') {
  const output=resolve(process.env.POS_NEXT_EXPORT_DIR||'artifacts/pos-ticket-next-cycle-20261211/exported-fixture');await mkdir(output,{recursive:true});
  let css=await currentScreenshotStyles();
  for(const match of [...css.matchAll(/url\((["']?)(\/[^)"']+\.(?:woff2?|ttf))\1\)/g)]) {
    const font=await readFile(resolve('public','.'+match[2]));const mime=match[2].endsWith('.woff2')?'font/woff2':match[2].endsWith('.woff')?'font/woff':'font/ttf';
    css=css.replaceAll(match[0],`url(data:${mime};base64,${font.toString('base64')})`);
  }
  const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
  const productSha256=hash(sourceRef?execFileSync('git',['show',sourceRef+':app/pos/pos-desk-client.tsx']):await readFile('app/pos/pos-desk-client.tsx'));
  const marker='Synthetic POS QA — next ticket 20261211 — product '+productSha256.slice(0,8);
  const setup=`
    const namespace='qa-next-cycle-20261211:';const store=window.localStorage,storageGet=Storage.prototype.getItem,storageSet=Storage.prototype.setItem,storageRemove=Storage.prototype.removeItem;window.fixtureStorageAccesses=[];for(const [method,original]of [['getItem',storageGet],['setItem',storageSet],['removeItem',storageRemove]])Storage.prototype[method]=function(key,...args){const scoped=this===store?namespace+key:key;if(this===store)window.fixtureStorageAccesses.push({method,key:scoped});return original.call(this,scoped,...args)};window.nextTicketCycleNamespace=namespace;
    if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{value:()=>{const a=crypto.getRandomValues(new Uint8Array(16));a[6]=(a[6]&15)|64;a[8]=(a[8]&63)|128;return [...a].map((n,i)=>([4,6,8,10].includes(i)?'-':'')+n.toString(16).padStart(2,'0')).join('')}});
    const originalFetch=window.fetch.bind(window);window.fetch=async(input,init)=>{const url=new URL(input instanceof Request?input.url:String(input),location.href);if(url.origin!==location.origin)throw Error('External requests forbidden in synthetic ticket QA');if(url.pathname==='/api/pos/portable/waiting'){const attached=new Set((window.sharedRows||[]).map(row=>row.visitId).filter(Boolean));return new Response(JSON.stringify({ok:true,data:(window.fixtureVisits||[]).filter(row=>!attached.has(row.id))}),{headers:{'Content-Type':'application/json'}});}if(url.pathname.startsWith('/api/'))return new Response(JSON.stringify({ok:false,error:'Synthetic UI fixture: no backend'}),{status:503,headers:{'Content-Type':'application/json'}});return originalFetch(input,init);};
  `;
  const controls=`
    window.nextTicketCycleQA={namespace:window.nextTicketCycleNamespace,mount(options={}){window.mountDesk(false,{receiptLifecycle:true,outbox:false,persistDraft:true,...options})},snapshot(){return structuredClone({recovery:window.fixtureRecovery,checkpoint:window.lastCheckpoint,submits:window.submitInputs,receipts:window.settledReceipts,saves:window.saveCalls,rows:window.sharedRows,displayFrames:window.fixtureDisplayFrames})},rejectNext(){window.rejectNextSubmit=true},loseNextResponse(){window.loseNextSubmitResponse=true},deferNext(){window.deferSubmit=true},release(){window.releaseFixtureSubmit?.()}};
    const observationSessionId=crypto.randomUUID();let lastObservation='',observationSequence=0,observationQueue=Promise.resolve();
    window.emitFixtureObservation=()=>{if(!window.nextTicketCycleQA)return;const state=window.nextTicketCycleQA.snapshot();const data={namespace:window.nextTicketCycleNamespace,productSha256:${JSON.stringify(productSha256)},recovery:state.recovery,checkpoint:state.checkpoint,submits:state.submits,receipts:state.receipts,saves:state.saves,rows:state.rows,displayFrame:state.displayFrames?.at(-1)};const fingerprint=JSON.stringify(data);if(fingerprint===lastObservation)return;lastObservation=fingerprint;const observation={...data,sessionId:observationSessionId,sequence:++observationSequence,at:new Date().toISOString()};observationQueue=observationQueue.catch(()=>{}).then(()=>fetch('/qa/observation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(observation)})).catch(()=>{});};
    setInterval(()=>window.emitFixtureObservation(),250);
    window.nextTicketCycleQA.mount();
  `;
  const js=bundle.outputFiles[0].text;
  const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Reylumi QA"><title>Synthetic POS next-ticket QA</title><style>'+css+'\nhtml,body,#root{height:100%;margin:0}body{font-family:Segoe UI,sans-serif;background:#f4f7f6}body{display:grid;grid-template-rows:24px minmax(0,1fr)}#root{min-height:0;padding:8px;box-sizing:border-box}#qa-source-proof{font:12px/24px Segoe UI,sans-serif;background:#173e47;color:#fff;padding:0 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style></head><body class="portable-kiosk-surface"><aside id="qa-source-proof">'+marker+'</aside><div id="root"></div><script>'+setup.replaceAll('</script','<\\/script')+'</script><script>'+js.replaceAll('</script','<\\/script')+'</script><script>'+controls+'</script></body></html>';
  await writeFile(resolve(output,'index.html'),html);await writeFile(resolve(output,'fixture.js'),js);await writeFile(resolve(output,'fixture.css'),css);
  const manifest={compiledAt:new Date().toISOString(),sourceRef:sourceRef||null,productSha256,testSha256:hash(await readFile('tests/portable-waiting-current-ticket.browser.test.mjs')),htmlSha256:hash(html),bundleSha256:hash(js),cssSha256:hash(css),visibleMarker:marker,observationEndpoint:'POST /qa/observation (same origin only); per-document sessionId and monotonically increasing sequence; root-owned server retains latest for GET',storageNamespace:'qa-next-cycle-20261211:',manualAPI:'window.nextTicketCycleQA: mount(), snapshot(), rejectNext(), loseNextResponse(), deferNext(), release()',actual:['PosDeskClient state machine','PortableDraftControls','ServiceCatalog','Waiting customer lookup','customer/amount/Submit handlers'],boundaries:['Synthetic in-memory terminal drafts and idempotent receipt transport; no real SQL/provider/API','Draft persistence/native bridges and unrelated child panels isolated','Bundled HTML and embedded local fonts; fake Waiting fetch only','Not production or native durability acceptance']};
  await writeFile(resolve(output,'provenance.json'),JSON.stringify(manifest,null,2));console.log(JSON.stringify({exported:output,...manifest}));
}
