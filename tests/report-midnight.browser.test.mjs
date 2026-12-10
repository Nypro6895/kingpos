import test from 'node:test';import assert from 'node:assert/strict';import{createServer}from'node:http';import{build}from'esbuild';import{chromium}from'playwright-core';import postcss from 'postcss';import tailwind from '@tailwindcss/postcss';import{mkdir,writeFile}from'node:fs/promises';
const root=process.cwd(),evidence=root+'/qa-evidence/report-midnight';await mkdir(evidence,{recursive:true});
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react';import{createRoot}from'react-dom/client';import{DailyClosingForm}from'./app/reports/daily-closing-form';import{PosCollectionBreakdown}from'./components/pos-collection-breakdown';
const initial={cashAmount:460,creditCardAmount:500,otherAmount:50,tipInput:null,entered:true,note:null,status:'draft'};
const old=new URL(location.href).searchParams.has('past');
createRoot(document.getElementById('root')).render(<main style={{maxWidth:1120,margin:'0 auto',padding:'24px'}}><header style={{marginBottom:24}}><h1 style={{fontSize:24,fontWeight:650}}>Daily report</h1><p style={{fontSize:13,color:'#71717a'}}>December 9, 2026</p></header><DailyClosingForm salonId="salon" scope="salon:owner" canEdit={true} closingInputs={initial} corrections={{requests:[],adjustments:[]}} expectedTotal={1050} expectedTip={10} reportDate="2026-12-09" timeZone="America/Chicago" lock={{isLocked:false,isPastDate:old}} summary={<PosCollectionBreakdown service={1000} gift={45} discount={5} reward={0} giftPaid={0} earnedTip={10} giftTipPaid={0} expected={1050} expectedTip={10}/>}/></main>);
`},bundle:true,write:false,outdir:'qa-evidence/report-midnight/ui',jsx:'automatic',plugins:[{name:'isolated-boundaries',setup(b){
 b.onResolve({filter:/workspace-language$|inline-financial-history$|daily-reconciliation-cases$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:root,loader:'jsx',contents:path.endsWith('workspace-language')?'export const WorkspaceText=({text})=>text;':path.endsWith('daily-reconciliation-cases')?'export const DailyReconciliationHistory=()=>null;':'export const useInlineFinancialHistory=()=>({changes:[{id:"old",created_at:"2026-12-10T01:00:00Z"},{id:"late",created_at:"2026-12-10T06:01:00Z"}],hasChanges:true,retry:()=>{}});export const InlineFinancialHistory=({changes})=><div>{changes.map(row=><p key={row.id}>{row.id}</p>)}</div>;'}));
}}]});
const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
const tw=(await postcss([tailwind({base:root})]).process('@import "tailwindcss";',{from:root+'/qa-evidence/report-midnight/harness.css'})).css;

test('real Report form: one balance, typing autosaves, delayed save retains newer edit, midnight disclosure and responsive layout',{timeout:60000},async()=>{
 const posts=[];let record={revision:0,reportDate:'2026-12-09',locked:false,closingInputs:{cashAmount:460,creditCardAmount:500,otherAmount:50,tipInput:null,entered:true,note:null,status:'draft'}};let delay=0;
 const server=createServer(async(req,res)=>{
 if(req.url.startsWith('/api/pos/closing')){
 res.setHeader('Content-Type','application/json');let intent;if(req.method==='POST'){let raw='';for await(const c of req)raw+=c;intent=JSON.parse(raw);posts.push(intent);if(delay)await new Promise(r=>setTimeout(r,delay));record={...record,revision:record.revision+1,closingInputs:{...record.closingInputs,...intent.values,entered:intent.values.serviceEntered}};}
 res.end(JSON.stringify({ok:true,scope:'salon:owner',current:record,...(intent?{requestId:intent.requestId,receipt:record}:{})}));return;}
 res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':req.url==='/bundle.css'?'text/css':'text/html');res.end(req.url==='/bundle.js'?js:req.url==='/bundle.css'?tw+'\n'+css:'<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/bundle.css"></head><body style="margin:0;background:#f6f8f8;font-family:Arial;color:#18181b"><div id="root"></div><script src="/bundle.js"></script></body></html>');
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install({time:new Date('2026-12-10T01:00:00Z')});await page.goto(`http://127.0.0.1:${server.address().port}`);await page.locator('input[name=cash_amount]').waitFor({timeout:5000}).catch(async e=>{await page.screenshot({path:evidence+'/failure.png',fullPage:true});throw new Error(e.message+' '+JSON.stringify(errors)+' '+await page.locator('body').innerText())});await page.waitForTimeout(150);
 assert.equal(await page.locator('input').count(),3);assert.equal(await page.getByText('Tip input',{exact:true}).count(),0);assert.equal(await page.getByText('Changes after closing',{exact:true}).count(),0);
 await page.screenshot({path:evidence+'/desktop-short.png',fullPage:true});
 await page.locator('input[name=cash_amount]').fill('500');await page.waitForTimeout(1000);assert.equal(posts.at(-1).values.cashAmount,500);assert.equal(posts.at(-1).values.creditCardAmount,500);await page.getByText('Balanced',{exact:true}).waitFor();
 delay=1100;await page.locator('input[name=cash_amount]').fill('490');await page.waitForTimeout(800);await page.locator('input[name=cash_amount]').fill('500');await page.waitForTimeout(2400);await page.getByText('Saved',{exact:true}).waitFor();assert.equal(posts.at(-1).values.cashAmount,500);assert.equal(record.closingInputs.cashAmount,500);
 for(const[width,height,name]of[[1440,1000,'desktop-balanced'],[820,1180,'ipad'],[390,844,'iphone']]){await page.setViewportSize({width,height});await page.screenshot({path:evidence+'/'+name+'.png',fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' must not overflow');}
 await page.clock.fastForward(5*60*60*1000+1000);await page.getByText('Changes after closing',{exact:false}).waitFor();await page.getByText('Changes after closing',{exact:false}).click();assert.equal(await page.getByText('old',{exact:true}).count(),0);assert.equal(await page.getByText('late',{exact:true}).count(),1);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
