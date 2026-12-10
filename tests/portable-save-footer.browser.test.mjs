import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Actual controls and phone proxy, with only native/session/translation inputs
// isolated. Deferred acknowledgements verify the same park/reset state machine
// regardless of where React mounts its save button. No salon API is contacted.
const stubs={
 '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
 '@/components/overlay-dismissal':'export function useTransientOverlay(){}',
 '@/components/service-photo':'export const ServicePhoto=()=>null;',
 '@/app/pos/portable/portable-workspace-state':'export const usePortableWorkspaceState=()=>({preferences:{showAddOns:true,showServices:true}});export const mergePortableStaff=staff=>staff;',
};
const bundled=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {PortableDraftControls} from './app/pos/portable/portable-draft-controls';
 import {PosRapidMobileBridge} from './app/pos/pos-rapid-mobile-bridge';
 import styles from './app/pos/pos-rapid-mobile.module.css';
 const root=createRoot(document.getElementById('root'));
 window.parkCalls=0;window.resetCalls=0;window.restoreCalls=0;
 function Fixture({external=true,showOutlet=true,mobile=false}){
  const [active,setActive]=useState(true),[target,setTarget]=useState(null),[outlet,setOutlet]=useState(showOutlet),[revision,setRevision]=useState(0);
  window.changeFooterOutlet=(shown,replace=false)=>{setOutlet(shown);if(replace)setRevision(value=>value+1);};
  const value={customer:'Jamie',lines:[{service:'Manicure',staff:'Nene',amount:25}]};
  const parkShared=async()=>{window.parkCalls++;return await new Promise(resolve=>window.finishSave=resolve);};
  const reset=async()=>{window.resetCalls++;setActive(false);return true;};
  return <main className="portable-kiosk-surface" style={{height:'100%'}}><div className={styles.rapidHost} data-pos-rapid-host>
   {mobile&&<PosRapidMobileBridge staff={[]} services={[]} staffCheckInEnabled={false}/>}
   <div className={styles.engine} data-pos-rapid-engine>
    <div data-fixture-controls><PortableDraftControls scope="footer-fixture" active={active} compact={!external} menuBar={external} sharedOnly={external} activity="unchanged" value={value} label="Jamie · $25.00" reset={reset} restore={()=>{window.restoreCalls++;return true}} parkShared={parkShared}
      {...(external?{saveActionTarget:target}:{})}/></div>
    <section data-pos-receipt-panel><div data-fixture-receipt>{active?'Manicure / Nene / $25.00':'Empty receipt'}</div>
     <div data-pos-receipt-line><span data-pos-receipt-line-service>Manicure</span><span data-pos-receipt-line-staff>Nene</span><span data-pos-receipt-line-price>$25.00</span></div>
     <footer data-pos-receipt-footer>{outlet&&<div key={revision} ref={setTarget} data-pos-save-action-outlet/>}<div data-pos-receipt-total><span>Total</span><span>$25.00</span></div></footer>
    </section>
   </div>
  </div></main>;
 }
 window.mountFooterFixture=options=>root.render(<Fixture {...options}/>);
`},bundle:true,write:false,outfile:resolve('artifacts/portable-save-footer/qa/control-fixture.js'),format:'iife',jsx:'automatic',plugins:[{name:'isolated-footer',setup(builder){
 builder.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
 builder.onLoad({filter:/\.module\.css$/},async args=>({contents:await readFile(args.path,'utf8'),loader:'local-css',resolveDir:dirname(args.path)}));
}}]});
const script=bundled.outputFiles.find(file=>file.path.endsWith('.js')).text;
const globals=await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:resolve('app/globals.css')});
const css=globals.css+'\n'+bundled.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
async function fixture(options,run){
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:options.mobile?{width:390,height:844}:{width:1280,height:900}});page.setDefaultTimeout(5000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url()==='http://127.0.0.1/footer'?route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):route.abort('blockedbyclient'));
  await page.goto('http://127.0.0.1/footer');await page.addStyleTag({content:css+'\nhtml,body,#root{height:100%;margin:0}'});await page.addScriptTag({content:script});
  await page.evaluate(options=>window.mountFooterFixture(options),options);await page.locator('[data-pos-saved-launcher]').waitFor({state:'attached'});
  await run(page);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
const save=page=>page.locator('[data-pos-saved-save]');

test('external save outlet renders one React-owned button and never falls back to the menu while the outlet is absent',{timeout:30000},()=>fixture({external:true,showOutlet:false},async page=>{
 assert.equal(await save(page).count(),0,'null external target is pending, not legacy inline placement');
 await page.evaluate(()=>window.changeFooterOutlet(true));await save(page).waitFor();
 assert.equal(await save(page).count(),1);assert.equal(await page.locator('[data-pos-save-action-outlet] [data-pos-saved-save]').count(),1);assert.equal(await page.locator('[data-pos-draft-menu-bar] [data-pos-saved-save]').count(),0);
 const originalOutlet=await page.locator('[data-pos-save-action-outlet]').elementHandle();
 await page.evaluate(()=>window.changeFooterOutlet(true,true));await save(page).waitFor();
 assert.equal(await originalOutlet.evaluate(node=>node.isConnected),false);assert.equal(await save(page).count(),1,'replacing an outlet removes the old portal rather than copying its button');
 await page.evaluate(()=>window.changeFooterOutlet(false));await page.waitForFunction(()=>document.querySelector('[data-pos-saved-save]')===null);
 assert.equal(await page.locator('[data-pos-draft-menu-bar] [data-pos-saved-save]').count(),0);assert.equal(await page.evaluate(()=>window.parkCalls+window.resetCalls),0);
}));

test('footer save waits for acknowledgement, deduplicates clicks, and preserves the receipt after failure',{timeout:30000},()=>fixture({external:true},async page=>{
 await save(page).waitFor();await save(page).evaluate(node=>{node.click();node.click();});await page.waitForFunction(()=>window.parkCalls===1);
 assert.equal(await save(page).isDisabled(),true);assert.equal(await save(page).getAttribute('aria-busy'),'true');assert.equal(await page.evaluate(()=>window.resetCalls),0);
 assert.equal(await page.locator('[data-fixture-receipt]').innerText(),'Manicure / Nene / $25.00');
 await page.evaluate(()=>window.finishSave(false));await page.getByRole('alert').filter({hasText:'Unable to save shared ticket'}).waitFor();
 assert.equal(await page.evaluate(()=>window.resetCalls),0);assert.equal(await save(page).isEnabled(),true);assert.equal(await page.locator('[data-fixture-receipt]').innerText(),'Manicure / Nene / $25.00');
 assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:footer-fixture')),null,'shared failure never creates a device-only replacement');
 await save(page).click();await page.waitForFunction(()=>window.parkCalls===2);assert.equal(await page.evaluate(()=>window.resetCalls),0);
 await page.evaluate(()=>window.finishSave({value:{customer:'Jamie',lines:[{service:'Manicure',amount:25}]}}));await page.getByText('Empty receipt',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.resetCalls),1);assert.equal(await save(page).count(),0);assert.equal(await page.evaluate(()=>window.parkCalls),2);
}));

test('default compact Owner controls retain their inline Save action and original acknowledgement path',{timeout:30000},()=>fixture({external:false},async page=>{
 await save(page).waitFor();assert.equal(await page.locator('[data-pos-customer-shortcuts] [data-pos-saved-save]').count(),1);assert.equal(await page.locator('[data-pos-save-action-outlet] [data-pos-saved-save]').count(),0);
 assert.equal((await save(page).innerText()).trim(),'Save');await save(page).click();await page.waitForFunction(()=>window.parkCalls===1);assert.equal(await page.evaluate(()=>window.resetCalls),0);
 await page.evaluate(()=>window.finishSave(true));await page.getByText('Empty receipt',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.resetCalls),1);
}));

test('real mobile receipt Save proxy discovers the single hidden engine footer action and uses the same save handler',{timeout:30000},()=>fixture({external:true,mobile:true},async page=>{
 await save(page).waitFor({state:'attached'});assert.equal(await save(page).count(),1);assert.equal(await save(page).isVisible(),false);
 assert.equal(await page.locator('[data-pos-rapid-engine] [data-pos-save-action-outlet] [data-pos-saved-save]').count(),1);
 await page.locator('[data-pos-rapid-total]').waitFor();await page.locator('[data-pos-rapid-total]').click();
 const proxy=page.getByRole('button',{name:'Save for later',exact:true}).filter({visible:true});await proxy.waitFor();assert.equal(await proxy.isEnabled(),true);await proxy.click();
 await page.waitForFunction(()=>window.parkCalls===1);assert.equal(await page.evaluate(()=>window.resetCalls),0);
 await page.evaluate(()=>window.finishSave(true));await page.waitForFunction(()=>window.resetCalls===1);
 await save(page).waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>window.parkCalls),1);assert.equal(await save(page).count(),0);
}));
