import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';

// Actual PortablePanels + PortableWorkspaceWindow + SingleWorkspaceWindow and
// real Chromium Web Locks. Only Next's URL hooks, permitted session props and
// the unused server-panel loader are local adapters; no lock/admission bypass.
const stubs={
  'next/navigation':'export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);',
  '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
  '@/app/pos/portable/portable-workspace-state':'export const usePortableWorkspaceState=()=>({scope:"fixture-salon:fixture-key",enrollmentGeneration:window.fixtureGeneration||"generation-one",deviceId:"fixture-device"});',
  './portable-workspace-state':'export const usePortableWorkspaceState=()=>({scope:"fixture-salon:fixture-key",enrollmentGeneration:window.fixtureGeneration||"generation-one",deviceId:"fixture-device"});',
  '@/app/pos/pos-tab-placeholder':'export const PosTabPlaceholder=()=>null;',
  './load-panel':'export const loadPortablePanel=async()=>null;',
};
const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {PortablePanels} from './app/pos/portable/portable-panels';
 import {PortableWorkspaceWindow} from './app/pos/portable/portable-workspace-window';
 const root=createRoot(document.getElementById('root'));
 const editor=source=><PortableWorkspaceWindow><output data-fixture-editor={source}>{source} editor</output></PortableWorkspaceWindow>;
 window.renderFixture=()=>root.render(<PortablePanels allowedPaths={['/pos/portable','/pos/portable/ticket']} panels={{'/pos/portable':editor('prepared'),'/pos/portable/ticket':<output data-prepared-report>Prepared report</output>}}>{location.pathname.endsWith('/ticket')?<output data-dated-report>Dated report {new URLSearchParams(location.search).get('date')}</output>:editor('route')}</PortablePanels>);
 window.renderFixture();
 `},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'actual-window-fixture',setup(b){
  b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));
  if(process.env.PORTABLE_PANEL_QUERY_BASELINE==='1')b.onLoad({filter:/[\\/]portable-panels\.tsx$/},()=>({contents:execFileSync('git',['show','HEAD:app/pos/portable/portable-panels.tsx'],{encoding:'utf8',windowsHide:true}),loader:'tsx',resolveDir:process.cwd()+'/app/pos/portable'}));
 }}]});
async function fixture(url,work){
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(4000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://127.0.0.1/**',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.goto('http://127.0.0.1'+url);await page.addScriptTag({content:built.outputFiles[0].text});
  await work(page);assert.deepEqual(errors,[]);
 }finally{await browser.close()}
}
const workspaceLocks=page=>page.evaluate(()=>navigator.locks.query().then(result=>result.held.filter(lock=>lock.name.startsWith('kingpos:workspace-window:portable-pos:'))));

test('known browser PIN handoff parameters render one prepared POS editor with one real window lock',{timeout:15000},()=>fixture('/pos/portable?portable_reentry=fixture-entry&portable_handoff='+'a'.repeat(64),async page=>{
 await page.locator('[data-fixture-editor="prepared"]').waitFor({state:'visible'});
 assert.equal(await page.locator('[data-fixture-editor]').count(),1);assert.equal(await page.locator('[data-portable-session-editor]').count(),1);
 assert.equal(await page.locator('[data-fixture-editor="route"]').count(),0,'the URL entry cannot mount another route editor beside the cached POS');
 assert.equal((await workspaceLocks(page)).length,1);assert.equal(await page.getByRole('heading',{name:/POS window|window access/}).count(),0);
 assert.equal(await page.locator('[data-portable-panel="/pos/portable"]').evaluate(node=>node.hidden),false);
}));

test('business search parameters still render the dated route while retaining the hidden current POS',{timeout:15000},()=>fixture('/pos/portable/ticket?date=2026-12-10&portable_handoff='+'b'.repeat(64),async page=>{
 await page.locator('[data-dated-report]').waitFor({state:'visible'});assert.equal(await page.locator('[data-dated-report]').innerText(),'Dated report 2026-12-10');
 assert.equal(await page.locator('[data-portable-panel="/pos/portable/ticket"]').evaluate(node=>node.hidden),true,'date remains a business query, not a cached entry parameter');
 await page.waitForFunction(()=>navigator.locks.query().then(result=>result.held.some(lock=>lock.name.startsWith('kingpos:workspace-window:portable-pos:'))));
 assert.equal((await workspaceLocks(page)).length,1);assert.equal(await page.locator('[data-portable-panel="/pos/portable"]').evaluate(node=>node.hidden),true);
}));

test('handoff panel selection keeps session generation remounts and releases the earlier editor lock',{timeout:15000},()=>fixture('/pos/portable?portable_handoff='+'c'.repeat(64),async page=>{
 await page.locator('[data-fixture-editor="prepared"]').waitFor({state:'visible'});assert.match((await workspaceLocks(page))[0].name,/generation-one$/);
 await page.evaluate(()=>{window.fixtureGeneration='generation-two';window.renderFixture()});
 await page.waitForFunction(()=>navigator.locks.query().then(result=>{const held=result.held.filter(lock=>lock.name.startsWith('kingpos:workspace-window:portable-pos:'));return held.length===1&&held[0].name.endsWith('generation-two')}));
 assert.equal(await page.locator('[data-fixture-editor]').count(),1);assert.equal(await page.locator('[data-portable-session-editor]').getAttribute('data-portable-session-generation'),'generation-two');
}));
