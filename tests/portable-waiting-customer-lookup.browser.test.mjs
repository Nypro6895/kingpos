import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

// The real lookup component runs in Chromium. Only search/selection transports
// are deferred in memory; this test never reads or writes a real salon.
const bundled=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {WaitingCustomerLookup} from './app/pos/portable/waiting-customer-lookup';
 const root=createRoot(document.getElementById('root'));let generation=0;
 window.lookupSearchCalls=[];window.lookupPending={};window.lookupSelectCalls=[];window.lookupScanCalls=[];window.lookupCompleted=[];
 const search=query=>{window.lookupSearchCalls.push(query);return new Promise((resolve,reject)=>window.lookupPending[query]={resolve,reject});};
 const selectCustomer=async(customer,isCurrent)=>{window.lookupSelectCalls.push(customer);if(window.deferLookupAction)await new Promise(resolve=>window.releaseLookupAction=resolve);const current=isCurrent();window.lookupCompleted.push({kind:'customer',current});return current&&window.lookupActionSucceeds!==false;};
 const scanReceipt=async(code,isCurrent)=>{window.lookupScanCalls.push(code);if(window.deferLookupAction)await new Promise(resolve=>window.releaseLookupAction=resolve);const current=isCurrent();window.lookupCompleted.push({kind:'scan',current});return current&&window.lookupActionSucceeds!==false;};
 window.renderLookup=(disabled=false,remount=false)=>{if(remount)generation++;root.render(<WaitingCustomerLookup key={generation} disabled={disabled} search={search} selectCustomer={selectCustomer} scanReceipt={scanReceipt}/>);};
 window.renderLookup();
`},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'isolated-language',setup(builder){
 builder.onResolve({filter:/^@\/components\/workspace-language$/},args=>({path:args.path,namespace:'fixture'}));
 builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',loader:'jsx'}));
}}],loader:{'.css':'empty'}});

async function fixture(run){
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url()==='http://127.0.0.1/lookup'?route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):route.abort('blockedbyclient'));
  await page.goto('http://127.0.0.1/lookup');await page.addScriptTag({content:bundled.outputFiles[0].text});
  await page.locator('[data-pos-waiting-lookup] input').waitFor();
  await run(page);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
const query=page=>page.locator('[data-pos-waiting-lookup] input');
const start=(page,name)=>page.locator('[data-pos-waiting-lookup]').getByRole('button',{name:'Start ticket for '+name,exact:true});
async function resolveSearch(page,value,rows){await page.evaluate(({value,rows})=>window.lookupPending[value].resolve(rows),{value,rows});}
const jamie={id:'customer-jamie',name:'Jamie',phone:'4145550101',email:null};
const morgan={id:'customer-morgan',name:'Morgan',phone:'4145550102',email:null};

test('Waiting lookup debounces short queries and ignores out-of-order results and cleared input',{timeout:30000},()=>fixture(async page=>{
 await query(page).fill('J');await page.waitForTimeout(320);assert.deepEqual(await page.evaluate(()=>window.lookupSearchCalls),[]);
 await query(page).fill('Ja');await page.waitForFunction(()=>window.lookupSearchCalls.includes('Ja'));
 await query(page).fill('Mo');await page.waitForFunction(()=>window.lookupSearchCalls.includes('Mo'));
 await resolveSearch(page,'Mo',[morgan]);await start(page,'Morgan').waitFor();
 await resolveSearch(page,'Ja',[jamie]);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
 assert.equal(await start(page,'Jamie').count(),0);assert.equal(await start(page,'Morgan').count(),1);
 await query(page).fill('Ta');await page.waitForFunction(()=>window.lookupSearchCalls.includes('Ta'));await query(page).fill('');
 await resolveSearch(page,'Ta',[{id:'taylor',name:'Taylor',phone:null}]);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
 assert.equal(await start(page,'Taylor').count(),0);assert.equal(await page.getByText(/Create new customer/i).count(),0);
}));

test('QR prefixes never search the customer directory and pending scanner submissions are deduplicated',{timeout:30000},()=>fixture(async page=>{
 await query(page).fill('reylumi:checkin:');await page.waitForTimeout(320);assert.deepEqual(await page.evaluate(()=>window.lookupSearchCalls),[]);
 const code='reylumi:checkin:11111111-1111-4111-8111-111111111111';
 await query(page).fill(code);await page.evaluate(()=>window.deferLookupAction=true);
 await query(page).press('Enter');await page.waitForFunction(()=>window.lookupScanCalls.length===1);
 await page.locator('[data-pos-waiting-lookup] form').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
 assert.deepEqual(await page.evaluate(()=>window.lookupScanCalls),[code]);assert.deepEqual(await page.evaluate(()=>window.lookupSearchCalls),[]);
 await page.evaluate(()=>window.releaseLookupAction());await page.waitForFunction(()=>window.lookupCompleted.length===1);
 assert.equal((await page.evaluate(()=>window.lookupCompleted))[0].current,true);
}));

test('lookup errors stay inline, permit retry and never open customer creation',{timeout:30000},()=>fixture(async page=>{
 await query(page).fill('Jamie');await page.waitForFunction(()=>window.lookupPending.Jamie);
 await page.evaluate(()=>window.lookupPending.Jamie.reject(new Error('Fixture disconnected')));
 await page.getByText(/Unable to search|Could not search|couldn.t search/i).waitFor();
 assert.equal(await page.getByText(/Create new customer/i).count(),0);assert.deepEqual(await page.evaluate(()=>window.lookupSelectCalls),[]);
 await page.getByRole('button',{name:'Search',exact:true}).click();await page.waitForFunction(()=>window.lookupSearchCalls.filter(query=>query==='Jamie').length===2);
 await resolveSearch(page,'Jamie',[jamie,jamie]);await start(page,'Jamie').waitFor();assert.equal(await start(page,'Jamie').count(),1,'duplicate transport rows produce one customer choice');
 await query(page).fill('Morgan');await page.waitForFunction(()=>window.lookupPending.Morgan);await resolveSearch(page,'Morgan',[morgan]);await start(page,'Morgan').waitFor();
 assert.equal(await start(page,'Jamie').count(),0);
}));

test('disabled lookup cannot search or apply a customer, and unmount invalidates a pending selection',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.renderLookup(true));await query(page).waitFor();assert.equal(await query(page).isDisabled(),true);
 await page.locator('[data-pos-waiting-lookup] form').evaluate(form=>form.requestSubmit());assert.deepEqual(await page.evaluate(()=>window.lookupSearchCalls),[]);
 await page.evaluate(()=>window.renderLookup(false));await query(page).fill('Jamie');await page.waitForFunction(()=>window.lookupPending.Jamie);await resolveSearch(page,'Jamie',[jamie]);
 const button=start(page,'Jamie');await button.waitFor();await page.evaluate(()=>window.deferLookupAction=true);
 await button.evaluate(node=>{node.click();node.click();});await page.waitForFunction(()=>window.lookupSelectCalls.length===1);
 assert.equal(await query(page).isDisabled(),true);
 await page.evaluate(()=>window.renderLookup(false,true));await page.waitForFunction(()=>document.querySelector('[data-pos-waiting-lookup] input').value==='');
 await page.evaluate(()=>window.releaseLookupAction());await page.waitForFunction(()=>window.lookupCompleted.length===1);
 assert.equal((await page.evaluate(()=>window.lookupCompleted))[0].current,false);assert.equal(await query(page).inputValue(),'');
}));
