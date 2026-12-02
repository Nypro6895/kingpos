import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const bundle = await build({stdin:{resolveDir:process.cwd(),sourcefile:'receipt-panel-fixture.tsx',loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {CheckinReceiptPanel} from './app/pos/customer-display/checkin-receipt-panel';
 const root=createRoot(document.getElementById('app'));let generation=0;
 window.nextReceipt={visitId:'11223344-5566-7788-9900-aabbccddeeff',queueNumber:7,businessDate:'2026-12-01',salonName:'Sample salon',customerName:'Sample customer',printSettings:{enabled:true,paperWidth:80,footer:'Scan at the front desk to create your ticket.',showCustomerName:true}};
 window.issueCalls=0;window.readFlags=[];window.bridgePrinted=[];window.browserPrints=[];
 const issueReceipt=async(visitId,reprint=false)=>{window.issueCalls++;window.readFlags.push(reprint);return {receipt:structuredClone(window.nextReceipt)}};
 const busy=()=>{};
 window.renderPanel=(version=1)=>{
  window.kingposDisplay={printCheckinReceipt:async receipt=>window.bridgePrinted.push(receipt),...(version?{checkinReceiptLayoutVersion:version}:{})};
  root.render(<CheckinReceiptPanel key={++generation} token="fixture-display" visitId={window.nextReceipt.visitId} issueReceipt={issueReceipt} onPrintingChange={busy}/>);
 };
 const append=document.body.appendChild.bind(document.body);
 document.body.appendChild=function(node){const value=append(node);if(node.tagName==='IFRAME'){
  node.contentWindow.focus=()=>{};
  node.contentWindow.print=()=>{window.browserPrints.push({text:node.contentDocument.body.textContent,css:node.contentDocument.head.textContent,svg:node.contentDocument.querySelector('svg')?.outerHTML});};
 }return value;};
 window.renderPanel();
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'receipt-fixture-boundary',setup(b){
 b.onResolve({filter:/^(?:@\/components\/workspace-language|@\/components\/salon-member-badge|@\/app\/pos\/checkin-receipt-actions)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'jsx',resolveDir:process.cwd(),contents:path.endsWith('workspace-language')?'import React from "react";export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceTranslation=()=>text=>text;':path.endsWith('salon-member-badge')?'import React from "react";export const SalonName=({name})=><span>{name}</span>;':'export async function issueCheckinReceipt(){throw Error("Use fixture issuer")}'}));
}}]});

test('receipt reprint refreshes Off/privacy/layout without duplicate auto-print; old bridges use the browser layout',async()=>{
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':'text/html');res.end(req.url==='/app.js'?bundle.outputFiles[0].text:'<!doctype html><html><body><div id="app"></div><script src="/app.js"></script></body></html>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
 try{
  const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.issueCalls===1&&window.bridgePrinted.length===1);
  await page.evaluate(()=>window.nextReceipt.printSettings.enabled=false);
  await page.getByRole('button',{name:'Print again',exact:true}).click();
  await page.waitForFunction(()=>window.issueCalls===2);
  assert.deepEqual(await page.evaluate(()=>window.readFlags),[false,true],'reprint uses read-only refresh');
  await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.bridgePrinted.length),1);
  assert.equal(await page.getByRole('button',{name:'Print again',exact:true}).count(),0);

  await page.evaluate(()=>{window.nextReceipt.printSettings.enabled=true;window.renderPanel(1)});
  await page.waitForFunction(()=>window.bridgePrinted.length===2);
  await page.evaluate(()=>Object.assign(window.nextReceipt.printSettings,{paperWidth:58,footer:'Fresh receipt message',showCustomerName:false}));
  await page.getByRole('button',{name:'Print again',exact:true}).click();
  await page.waitForFunction(()=>window.bridgePrinted.length===3);
  const latest=await page.evaluate(()=>window.bridgePrinted.at(-1));
  assert.equal(latest.queueNumber,7);assert.deepEqual(latest.printSettings,{enabled:true,paperWidth:58,footer:'Fresh receipt message',showCustomerName:false});
  assert.equal(latest.reprint,true);await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.bridgePrinted.length),3,'refreshing receipt state must not auto-print again');

  await page.evaluate(()=>window.renderPanel(0));
  await page.waitForFunction(()=>window.browserPrints.length===1);
  assert.equal(await page.evaluate(()=>window.bridgePrinted.length),3,'old bridge must not silently print its fixed 80mm template');
  const printed=await page.evaluate(()=>window.browserPrints[0]);
  assert.match(printed.css,/size:58mm/);assert.match(printed.css,/padding:5mm/);assert.match(printed.text,/Fresh receipt message/);assert.match(printed.text,/#7/);assert.doesNotMatch(printed.text,/Sample customer/);assert.match(printed.svg,/viewBox="0 0 41 41"/);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
