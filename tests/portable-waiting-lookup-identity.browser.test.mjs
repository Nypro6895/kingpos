import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

// Use the actual main POS and Waiting lookup. Reuse the existing isolated
// providers without importing/rerunning its tests or reaching a real salon.
const original=await readFile('tests/portable-waiting-current-ticket.browser.test.mjs','utf8');
const ast=ts.createSourceFile('main-fixture.mjs',original,ts.ScriptTarget.Latest,true);
function initializer(name){for(const statement of ast.statements)if(ts.isVariableStatement(statement)){const declaration=statement.declarationList.declarations.find(node=>node.name.getText(ast)===name);if(declaration)return declaration.initializer;}throw Error('Missing main fixture '+name);}
const stubs=Function('return ('+initializer('stubs').getText(ast)+')')();
const options=initializer('bundle').expression.arguments[0];
const stdin=options.properties.find(node=>node.name?.getText(ast)==='stdin').initializer;
const contents=stdin.properties.find(node=>node.name?.getText(ast)==='contents').initializer.text;
const bundle=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',format:'iife',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'isolated-main-providers',setup(builder){
 builder.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
}}]});

async function fixture(run){
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1200,height:850}});page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!=='http://127.0.0.1')return route.abort('blockedbyclient');
   if(url.pathname==='/api/pos/portable/waiting'){
    // Match authoritative queue semantics: an already attached journey is no
    // longer returned, even while the cashier retains its current receipt.
    const rows=await page.evaluate(()=>window.fixtureVisits.filter(visit=>!window.sharedRows.some(row=>['active','saved'].includes(row.state)&&((row.visitId&&row.visitId===(visit.visitId??visit.id))||(row.bookingId&&row.bookingId===visit.appointmentId)))));
    return route.fulfill({json:{ok:true,data:rows}});
   }
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  });
  await page.goto('http://127.0.0.1/pos/portable');await page.addScriptTag({content:bundle.outputFiles[0].text});
  try{await run(page);assert.deepEqual(errors,[]);}catch(error){throw new Error(error.message+'\nDOM: '+await page.locator('body').innerText(),{cause:error});}
 }finally{await browser.close();}
}
const waitForPaint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const dialog=page=>page.getByRole('alertdialog',{name:'Change customer?',exact:true});
async function waiting(page){await page.locator('[data-pos-waiting-launcher]').click();await page.locator('[data-pos-waiting-drawer]').waitFor();}
async function mount(page,customer){await page.evaluate(existing=>window.mountDesk(existing),customer);await page.locator('[data-pos-receipt-line]').first().waitFor();}

for(const actualVisit of [false,true])test(`reselecting the current customer profile retains the claimed booking${actualVisit?' and actual visit':''} instead of choosing another waiting journey`,{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>{
  const version='2026-12-10T20:00:00Z';window.fixtureVisits=[{...window.fixtureVisits[0],id:'booking:appointment',queueKind:'booking',appointmentId:'appointment',appointmentUpdatedAt:version,appointmentStartAt:'2026-12-10T20:30:00Z'}];
  window.fixtureBookingMeta={id:'appointment',updatedAt:version,startAt:'2026-12-10T20:30:00Z',status:'confirmed',confirmationStatus:'confirmed',customerId:'customer-jamie',receiptId:null};
 });
 await mount(page,false);await waiting(page);await page.getByText(/^Appointment\s+\d/).waitFor();await page.getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();
 await page.waitForFunction(()=>window.fixtureRecovery.draft.sourceBookingId==='appointment');
 if(actualVisit) {
  await page.evaluate(()=>{const value=window.fixtureRecovery,next={...value,draft:{...value.draft,customerVisitId:'actual-arrival',customerQueueNumber:27},customer:{...value.customer,visitId:'actual-arrival'}};window.restoreFixtureDraft(next);window.sharedRows=window.sharedRows.map(row=>({...row,visitId:'actual-arrival',payload:next}));});
  await page.waitForFunction(()=>window.fixtureRecovery.draft.customerVisitId==='actual-arrival');await waitForPaint(page);
 }
 const before=await page.evaluate(()=>window.fixtureRecovery);
 await page.evaluate(()=>{
  // A fresh unrelated walk-in for the same customer must not replace the
  // current booking merely because directory lookup supplied its profile ID.
  window.fixtureVisits=[{...window.fixtureVisits[0],id:'another-journey',visitId:'another-journey',queueKind:'visit',appointmentId:null,queueNumber:99}];
  window.lookupResults={Jamie:[{id:'customer-jamie',name:'Jamie',phone:'4145552084'}]};
 });
 await waiting(page);await page.waitForFunction(()=>document.querySelector('[data-pos-waiting-row]')?.textContent?.includes('#99'));
 await page.locator('[data-pos-waiting-lookup] input').fill('Jamie');await page.locator('[data-pos-waiting-lookup]').getByRole('button',{name:'Start ticket for Jamie',exact:true}).click();
 await page.waitForFunction(()=>window.saveCalls.length===2);await page.locator('[data-pos-waiting-drawer]').waitFor({state:'hidden'});
 const after=await page.evaluate(()=>window.fixtureRecovery),saved=await page.evaluate(()=>window.saveCalls.at(-1));
 for(const field of ['customerId','sourceBookingId','sourceBookingUpdatedAt','customerVisitId','customerQueueNumber'])assert.equal(after.draft[field],before.draft[field],field+' keeps the current journey');
 assert.equal(after.customer.visitId,before.customer.visitId);assert.deepEqual(after.customer.requestedServices,before.customer.requestedServices,'Profile lookup retains the current visit metadata');
 assert.equal(saved.bookingId,before.draft.sourceBookingId);assert.equal(saved.visitId,before.draft.customerVisitId);assert.deepEqual(after.lines,before.lines);
 assert.equal(after.draft.sharedDraft.id,before.draft.sharedDraft.id);assert.equal(await dialog(page).count(),0,'The identical customer does not need replacement confirmation');
}));

async function scanForReplacement(page){
 await mount(page,true);await waiting(page);await page.evaluate(()=>window.receiptScanResult={visit:window.fixtureVisits[0]});
 const input=page.locator('[data-pos-waiting-lookup] input');await input.fill('reylumi:checkin:11111111-1111-4111-8111-111111111111');await input.press('Enter');await dialog(page).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.saveCalls),[],'Resolving a QR and asking permission performs no write');
}
for(const changed of ['receipt revision','receipt reset','closed lookup'])test(`QR customer confirmation cannot write after ${changed}`,{timeout:30000},()=>fixture(async page=>{
 await scanForReplacement(page);
 if(changed==='receipt revision') {
  await page.evaluate(()=>{const value=window.fixtureRecovery;window.restoreFixtureDraft({...value,lines:value.lines.map((line,index)=>index?line:{...line,amount:31,amount_input:'31',amount_parts:[31]})});});
  await page.waitForFunction(()=>window.fixtureRecovery.lines[0].amount===31);await waitForPaint(page);
 }else if(changed==='receipt reset') {
  await page.getByRole('button',{name:'Reset',exact:true}).click();await page.waitForFunction(()=>window.fixtureRecovery.lines.length===0);await waitForPaint(page);
 }else {
  await page.locator('[data-pos-waiting-drawer]').getByRole('button',{name:'Close',exact:true}).click();await page.locator('[data-pos-waiting-drawer]').waitFor({state:'hidden'});await waitForPaint(page);
 }
 const before=await page.evaluate(()=>window.fixtureRecovery);
 if(await dialog(page).isVisible())await dialog(page).getByRole('button',{name:'Change customer',exact:true}).click();
 await waitForPaint(page);await page.waitForTimeout(100);
 assert.deepEqual(await page.evaluate(()=>window.saveCalls),[],'A stale QR confirmation cannot start a shared claim');
 assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery),before);assert.equal(await dialog(page).count(),0,'Stale confirmation is retired');assert.equal(await page.evaluate(()=>window.submitCalls),0);
}));

test('cancelling QR replacement keeps the original receipt and a fresh scan can confirm once',{timeout:30000},()=>fixture(async page=>{
 await scanForReplacement(page);const before=await page.evaluate(()=>window.fixtureRecovery);
 await dialog(page).getByRole('button',{name:'Cancel',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.saveCalls),[]);assert.deepEqual(await page.evaluate(()=>window.fixtureRecovery),before);
 const input=page.locator('[data-pos-waiting-lookup] input');await input.press('Enter');await dialog(page).waitFor();await dialog(page).getByRole('button',{name:'Change customer',exact:true}).click();
 await page.waitForFunction(()=>window.fixtureRecovery.draft.customerId==='customer-jamie');assert.equal(await page.evaluate(()=>window.saveCalls.length),1);assert.deepEqual((await page.evaluate(()=>window.fixtureRecovery)).lines,before.lines);
}));
