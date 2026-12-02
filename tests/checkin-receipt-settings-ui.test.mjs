import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{CheckinReceiptSettings}from'./app/settings/checkin-receipt-settings';
 import{SettingsChildPages,SettingsDetails}from'./app/settings/settings-child-pages';
 const root=createRoot(document.getElementById('root'));let revision=0;
 window.render=(salon='owned',active=true)=>{window.active=active;window.saved={enabled:true,paperWidth:80,footer:'Original message',showCustomerName:true};window.calls=[];root.render(<SettingsChildPages key={++revision} label="POS & devices"><SettingsDetails><summary>Print check-in receipts</summary><CheckinReceiptSettings salonId={salon}/></SettingsDetails></SettingsChildPages>)};window.render();
`},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'isolated-actions',setup(b){
 b.onResolve({filter:/^(next\/link|@\/components\/workspace-language)$|\.\/checkin-receipt-settings-actions$/},args=>({path:args.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'tsx',resolveDir:process.cwd(),contents:path==='next/link'?'export default function Link({prefetch,...p}){return <a {...p}/>}':path.endsWith('workspace-language')?'export function useWorkspaceTranslation(){return v=>v};export function WorkspaceText({text}){return text}':`export async function loadCheckinReceiptSettingsAction(){return {settings:{...window.saved},active:window.active}};export async function saveCheckinReceiptSettingsAction(salon,settings){window.calls.push({salon,settings});if(window.fail)return {error:'Save failed.'};window.saved={...settings};return {settings,active:window.active}}`}));
}}]});

async function fixture(run){
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://receipt-settings.test/**',route=>{
  const path=new URL(route.request().url()).pathname,css=path.endsWith('.css');
  return route.fulfill({contentType:path==='/'?'text/html':css?'text/css':'text/javascript',body:path==='/'?'<!doctype html><html><head><link rel="stylesheet" href="/ui.css"><style>body{font-family:Arial;margin:0;padding:16px}*{box-sizing:border-box}button,input,select,textarea{font:inherit}summary{cursor:pointer}</style></head><body><main id="root"></main><script src="/ui.js"></script></body></html>':bundle.outputFiles.find(f=>f.path.endsWith(css?'.css':'.js')).text});
 });
 try{await page.goto('http://receipt-settings.test/');await page.getByRole('button',{name:'Print check-in receipts',exact:true}).click();await page.getByRole('switch').waitFor();await run(page);assert.deepEqual(errors,[]);}finally{await browser.close();}
}

test('receipt editor saves only on Save, Cancel restores saved settings and Back retains draft',async()=>fixture(async page=>{
 mkdirSync('artifacts/plugin-management-settings',{recursive:true});
 await page.screenshot({path:'artifacts/plugin-management-settings/receipt-settings-preview.png',fullPage:true});
 const message=page.getByRole('textbox',{name:'Receipt message'}),paper=page.getByLabel('Paper width');
 await message.fill('Thank you!');await paper.selectOption('58');await page.getByRole('checkbox',{name:'Show customer name'}).uncheck();
 assert.equal(await page.evaluate(()=>window.calls.length),0);
 await page.getByRole('button',{name:'‹ POS & devices'}).click();await page.getByRole('button',{name:'Print check-in receipts',exact:true}).click();
 assert.equal(await message.inputValue(),'Thank you!');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await message.inputValue(),'Original message');assert.equal(await paper.inputValue(),'80');
 await page.getByRole('switch').uncheck();await message.fill('Keep this message');await paper.selectOption('58');
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('status').filter({hasText:'Saved.'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[{salon:'owned',settings:{enabled:false,paperWidth:58,footer:'Keep this message',showCustomerName:true}}]);
 assert.equal(await page.getByRole('link',{name:'Manage plugin'}).getAttribute('href'),'/market?q=Check-in+Receipt&salon=owned');
}));

test('save failure retains draft; sample text stays inert; mobile layouts fit',async()=>fixture(async page=>{
 await page.evaluate(()=>window.fail=true);
 const message=page.getByRole('textbox',{name:'Receipt message'});await message.fill('<img src=x onerror=alert(1)>');await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('status').filter({hasText:'Save failed.'}).waitFor();
 assert.equal(await message.inputValue(),'<img src=x onerror=alert(1)>');assert.equal(await page.locator('img').count(),0);
 mkdirSync('artifacts/plugin-management-settings',{recursive:true});
 for(const width of [320,390,820]){await page.setViewportSize({width,height:1100});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth).map(e=>({tag:e.tagName,cls:e.className,w:e.getBoundingClientRect().width})))));await page.screenshot({path:`artifacts/plugin-management-settings/receipt-${width}.png`,fullPage:true});}
}));

test('expired access permits turning off but cannot turn printing back on',async()=>fixture(async page=>{
 await page.evaluate(()=>window.render('owned',false));await page.getByRole('button',{name:'Print check-in receipts',exact:true}).click();await page.getByRole('switch').waitFor();
 await page.getByRole('switch').uncheck();assert.equal(await page.getByRole('switch').isDisabled(),true);
 await page.getByRole('button',{name:'Save',exact:true}).click();await page.getByRole('status').filter({hasText:'Saved.'}).waitFor();assert.equal(await page.evaluate(()=>window.calls[0].settings.enabled),false);
}));
