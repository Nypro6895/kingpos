import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

// Render the production controls. Only host storage, translation and navigation
// are isolated. No production API or salon transaction is contacted.
const stubs={
 '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>text=>text;',
 '@/components/overlay-dismissal':'export function useTransientOverlay(){}',
 '@/lib/portable-device-storage':'export const portableDeviceStorage={getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)};',
};
const bundled=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {PortableDraftControls} from './app/pos/portable/portable-draft-controls';
 const root=createRoot(document.getElementById('root'));
 window.events=[];window.savedValues=[];window.mode='ok';window.loadFails=false;window.unmountFixture=()=>root.unmount();
 function App(){
  const [value,setValue]=useState({id:'current',note:'Unfinished Manicure',lines:[{amount:25}]}),[active,setActive]=useState(true),[disabled,setDisabled]=useState(false);
  window.disableControls=value=>setDisabled(value);window.replaceCurrentNote=note=>setValue(current=>({...current,note}));
  async function save(){window.events.push('save');window.savedValues.push(structuredClone(value));if(window.mode==='defer')await new Promise(resolve=>window.finishSave=resolve);if(window.mode==='fail')return false;return {value:{...value,revision:'saved'}};}
  async function reset(){window.events.push('reset');setValue({id:'empty',note:'',lines:[]});setActive(false);return true;}
  function restore(next){window.events.push('restore:'+next.id);setValue(next);setActive(true);return true;}
  const load=async()=>{window.events.push('load');if(window.loadFails)throw Error('Fixture load failed');return {id:'other',note:'Saved Pedicure',lines:[{amount:40}]};};
  return <main className="p-4"><output aria-label="Current ticket">{JSON.stringify(value)}</output><PortableDraftControls scope="explicit-save" active={active} menuBar disabled={disabled} activity={value.note} idleMinutes={0.0001} warningSeconds={0.001} value={value} label="Current ticket" reset={reset} restore={restore} parkShared={save} sharedOnly sharedSummary={{open:1,active:1}}
   sharedTickets={open=><div className="flex flex-wrap gap-2 py-4"><button className="min-h-11 rounded border px-3" onClick={()=>void open(load)}>Open other</button><button className="min-h-11 rounded border px-3" onClick={()=>void open(load,{currentPreserved:true})}>Refresh current</button></div>}/></main>;
 }root.render(<App/>);
`},bundle:true,write:false,format:'iife',jsx:'automatic',plugins:[{name:'explicit-save-inputs',setup(builder){
 builder.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'fixture'}:undefined);
 builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:process.cwd()}));
}}]});
const css=(await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:resolve('app/globals.css')})).css;
async function fixture(work){
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url()==='http://127.0.0.1/explicit-save'?route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}):route.abort('blockedbyclient'));
  await page.goto('http://127.0.0.1/explicit-save');await page.addStyleTag({content:css});await page.addScriptTag({content:bundled.outputFiles[0].text});
  await page.locator('[data-pos-saved-launcher]').waitFor();await work(page);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
async function openOther(page){await page.locator('[data-pos-saved-launcher]').click();await page.getByRole('button',{name:'Open other',exact:true}).click();await page.getByRole('alertdialog',{name:'Save current ticket before opening another?',exact:true}).waitFor();}
const events=page=>page.evaluate(()=>window.events);

test('idle tickets remain open without save, reset, or an automatic countdown',{timeout:30000},()=>fixture(async page=>{
 await page.clock.install();await page.clock.fastForward('10:00');
 assert.deepEqual(await events(page),[]);assert.equal(await page.getByRole('dialog',{name:'Unfinished ticket',exact:true}).count(),0);
 assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Unfinished Manicure/);
 assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:explicit-save')),null);
 assert.equal(await page.locator('[data-pos-saved-count]').innerText(),'1');
 assert.match(await page.locator('[data-pos-saved-launcher]').getAttribute('aria-label'),/Saved tickets \(1\).*1 in progress/);
}));

test('Keep editing and Escape never save or open another ticket',{timeout:30000},()=>fixture(async page=>{
 await openOther(page);assert.deepEqual(await events(page),[]);
 await page.getByRole('button',{name:'Keep editing',exact:true}).click();await page.locator('[data-pos-saved-drawer]').waitFor({state:'hidden'});
 assert.deepEqual(await events(page),[]);assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Unfinished Manicure/);
 await openOther(page);await page.keyboard.press('Escape');await page.getByRole('alertdialog').waitFor({state:'hidden'});assert.deepEqual(await events(page),[]);
 assert.equal(await page.locator('[data-pos-saved-launcher]').evaluate(node=>node===document.activeElement),true);
}));

test('becoming busy while confirmation is open keeps the ticket and blocks saving',{timeout:30000},()=>fixture(async page=>{
 await openOther(page);await page.evaluate(()=>window.disableControls(true));
 const save=page.getByRole('button',{name:'Save and open',exact:true});await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Save and open'&&button.disabled));
 assert.equal(await save.isDisabled(),true);assert.deepEqual(await events(page),[]);
 await page.getByRole('button',{name:'Keep editing',exact:true}).click();assert.deepEqual(await events(page),[]);
 assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Unfinished Manicure/);
 assert.equal(await page.locator('[data-pos-saved-launcher]').isDisabled(),true);
}));

test('Save and open waits for one acknowledgement before clearing and loading',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mode='defer');await openOther(page);
 const confirm=page.getByRole('button',{name:'Save and open',exact:true});await confirm.evaluate(node=>{node.click();node.click();});
 await page.waitForFunction(()=>typeof window.finishSave==='function');assert.deepEqual(await events(page),['save']);
 assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Unfinished Manicure/);
 await page.evaluate(()=>window.finishSave());await page.waitForFunction(()=>window.events.includes('restore:other'));
 assert.deepEqual(await events(page),['save','reset','load','restore:other']);assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Saved Pedicure/);
}));

test('confirmation saves the latest current work after an external update',{timeout:30000},()=>fixture(async page=>{
 await openOther(page);await page.evaluate(()=>window.replaceCurrentNote('Changed while confirmation was open'));
 await page.getByLabel('Current ticket',{exact:true}).getByText(/Changed while confirmation was open/).waitFor();
 await page.getByRole('button',{name:'Save and open',exact:true}).click();await page.waitForFunction(()=>window.events.includes('restore:other'));
 assert.equal(await page.evaluate(()=>window.savedValues[0].note),'Changed while confirmation was open');
 assert.deepEqual(await events(page),['save','reset','load','restore:other']);
}));

test('leaving the controls during save acknowledgement cannot clear or replace a later screen',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mode='defer');await openOther(page);await page.getByRole('button',{name:'Save and open',exact:true}).click();
 await page.waitForFunction(()=>typeof window.finishSave==='function');await page.evaluate(()=>window.unmountFixture());await page.evaluate(()=>window.finishSave());
 await page.waitForTimeout(50);assert.deepEqual(await events(page),['save']);
}));

test('failed shared save retains current work and never clears or loads the other ticket',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.mode='fail');await openOther(page);await page.getByRole('button',{name:'Save and open',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Unable to save shared ticket'}).waitFor();assert.deepEqual(await events(page),['save']);
 assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/Unfinished Manicure/);assert.equal(await page.evaluate(()=>localStorage.getItem('kingpos:parked-tickets:v1:explicit-save')),null);
}));

test('failed loading after explicit save restores the acknowledged current version',{timeout:30000},()=>fixture(async page=>{
 await page.evaluate(()=>window.loadFails=true);await openOther(page);await page.getByRole('button',{name:'Save and open',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'Both tickets have been kept'}).waitFor();
 assert.deepEqual(await events(page),['save','reset','load','restore:current']);assert.match(await page.getByLabel('Current ticket',{exact:true}).innerText(),/"revision":"saved"/);
}));

test('already-preserved same-ticket refresh does not prompt or save the stale revision',{timeout:30000},()=>fixture(async page=>{
 await page.locator('[data-pos-saved-launcher]').click();await page.getByRole('button',{name:'Refresh current',exact:true}).click();await page.waitForFunction(()=>window.events.includes('restore:other'));
 assert.deepEqual(await events(page),['load','restore:other']);assert.equal(await page.getByRole('alertdialog').count(),0);
}));

test('explicit-switch confirmation fits mobile, landscape, tablet and desktop widths',{timeout:60000},()=>fixture(async page=>{
 const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[844,390],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,900],[1366,900],[1440,900],[1920,1080]];
 await openOther(page);const dialog=page.getByRole('alertdialog',{name:'Save current ticket before opening another?',exact:true});
 for(const [width,height]of sizes){
  await page.setViewportSize({width,height});const box=await dialog.boundingBox();assert.ok(box&&box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,`${width}x${height}: modal stays within viewport`);
  const controls=dialog.getByRole('button');for(let i=0;i<await controls.count();i++){const button=await controls.nth(i).boundingBox();assert.ok(button.height>=44,`${width}x${height}: touch target`);}
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${width}x${height}: no horizontal overflow`);
  if([390,820,1366].includes(width)){const path=resolve('artifacts/pos-ticket-save-flow-20261210/controls');await mkdir(path,{recursive:true});await page.screenshot({path:resolve(path,`switch-${width}x${height}.png`)});}
 }
 await page.getByRole('button',{name:'Keep editing',exact:true}).focus();await page.keyboard.press('Shift+Tab');assert.equal(await page.getByRole('button',{name:'Save and open',exact:true}).evaluate(node=>node===document.activeElement),true);
 await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Keep editing',exact:true}).evaluate(node=>node===document.activeElement),true);
 assert.deepEqual(await events(page),[]);
}));
