import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';

const out='qa-evidence/settings-regression-audit/nav';
const chrome=process.env.TEST_BROWSER_PATH??['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const fixture=String.raw`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{SettingsChildPages,SettingsChildPage}from'./app/settings/settings-child-pages';
import{CompactSettingsWorkspace,CompactSettingsPane}from'./app/settings/compact-settings-workspace';
import{SettingsEditSection,InlineForm,Field}from'./app/settings/direct-settings-ui';
import{SettingContent}from'./app/settings/setting-content';
const sections=<><SettingsChildPage inline id="contact" title="Contact details"><label>Name<input aria-label="Name" defaultValue="Owner"/></label><SettingsChildPage inline id="address" title="Address"><label>City<input aria-label="City" defaultValue="Milwaukee"/></label></SettingsChildPage></SettingsChildPage><SettingsChildPage inline id="hours" title="Opening hours"><label>Opens<input aria-label="Opens" defaultValue="09:00"/></label></SettingsChildPage><SettingsChildPage id="advanced" title="Advanced settings"><SettingsChildPage inline id="record" title="Record details"><label>Record<input aria-label="Record" defaultValue="Draft"/></label></SettingsChildPage></SettingsChildPage><SettingsEditSection inline id="editable" title="Editable"><InlineForm save={async()=>({ok:true})} onSaved={()=>{}}><Field name="value" label="Editable value" value="Original"/><SettingsChildPage inline defer id="extra" title="Extra detail"><Field name="detail" label="Extra value" value="Original detail"/></SettingsChildPage></InlineForm></SettingsEditSection></>;
const mode=new URLSearchParams(location.search).get('mode');
function App(){const[key,setKey]=useState('first');const[active,setActive]=useState(true);window.qaResetRoot=setKey;window.qaSetActive=setActive;return mode==='salon'?<CompactSettingsWorkspace items={[{id:'general',label:'General',group:'Salon'},{id:'services',label:'Services',group:'Salon'}]} name="Synthetic" initialPage="general"><CompactSettingsPane id="general">{sections}</CompactSettingsPane><CompactSettingsPane id="services"><SettingsChildPage inline id="service-extra" title="Service extra"><label>Service name<input aria-label="Service name" defaultValue="Pedicure"/></label></SettingsChildPage></CompactSettingsPane></CompactSettingsWorkspace>:<SettingContent active={active}><SettingsChildPages showTitle resetKey={key}>{sections}</SettingsChildPages></SettingContent>}
createRoot(document.getElementById('root')).render(<App/>);`;
const stubs={
 '@/components/workspace-language':`export const WorkspaceText=({text})=>text;`,
 '@/components/contextual-support':`export const ContextualSupport=()=>null;`
};

test('Settings child navigation matches disclosures and never leaves the current Settings document',{timeout:90000},async t=>{
 mkdirSync(out,{recursive:true});
 const bundle=await build({stdin:{contents:fixture,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'synthetic-read-only-boundaries',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':req.url==='/bundle.css'?'text/css':'text/html');res.end(req.url==='/bundle.js'?js:req.url==='/bundle.css'?css:req.url==='/before'?'<title>Previous document</title><h1>Previous document</h1>':'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:chrome,headless:true});const findings=[];
 const context=await browser.newContext({viewport:{width:390,height:844}});const page=await context.newPage();
 const external=[],errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>{if(new URL(route.request().url()).hostname!=='127.0.0.1'){external.push(route.request().url());return route.abort();}return route.continue();});
 const snapshot=async()=>page.evaluate(()=>({url:location.href,historyLength:history.length,state:history.state,open:[...document.querySelectorAll('[data-settings-in-path="true"]')].map(el=>el.id),selected:document.querySelector('.salon-compact-workspace')?.getAttribute('data-page'),heading:document.querySelector('h1')?.textContent}));
 try{
 await t.test('collapsing a sibling disclosure does not reopen the previously closed sibling',async()=>{
  await page.goto(url);await page.getByRole('button',{name:'Contact details',exact:true}).click();await page.getByLabel('Name',{exact:true}).fill('Unsaved owner');await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.waitForTimeout(200);const actual=await snapshot();findings.push({case:'collapse-sibling',actual,expectedOpen:[]});await page.screenshot({path:`${out}/collapse-sibling.png`});assert.deepEqual(actual.open,[]);
 });
 await t.test('Back from a deep-linked dedicated parent with one inline descendant stays in Settings',async()=>{
  await page.goto(url+'/before');await page.goto(url+'/?deep=1#advanced');await page.getByRole('button',{name:'Record details',exact:true}).click();await page.locator('.settings-child-back').click();await page.waitForTimeout(300);const actual=await snapshot();findings.push({case:'deep-link-parent-back',actual,expectedPath:'/?deep=1',expectedOpen:[]});await page.screenshot({path:`${out}/deep-link-parent-back.png`});assert.equal(new URL(actual.url).pathname,'/');assert.deepEqual(actual.open,[]);
 });
 await t.test('Back/Forward preserves the selected salon pane and its child',async()=>{
  await page.goto(url+'/?mode=salon#services');await page.getByRole('button',{name:'Service extra',exact:true}).click();await page.getByLabel('Service name',{exact:true}).fill('Draft service');await page.goBack();await page.goForward();await page.waitForTimeout(150);const actual=await snapshot();findings.push({case:'salon-back-forward',actual,expectedSelected:'services',expectedOpen:['service-extra']});assert.equal(actual.selected,'services');assert.deepEqual(actual.open,['service-extra']);assert.equal(await page.getByLabel('Service name',{exact:true}).inputValue(),'Draft service');
 });
 await t.test('a rapid close then open honors the last interaction',async()=>{
  await page.goto(url);await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.evaluate(()=>{document.querySelector('#hours > button').click();document.querySelector('#contact > button').click()});await page.waitForTimeout(200);const actual=await snapshot();findings.push({case:'rapid-close-open',actual,expectedOpen:['contact']});assert.deepEqual(actual.open,['contact']);
 });
 await t.test('closing after a deep-linked sibling clears the stale deep link across refresh',async()=>{
  await page.goto(url+'/?refresh=1#contact/address');await page.getByLabel('City',{exact:true}).waitFor();await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.waitForTimeout(150);await page.reload();await page.getByRole('button',{name:'Contact details',exact:true}).waitFor();const actual=await snapshot();findings.push({case:'deep-link-collapse-refresh',actual,expectedOpen:[],expectedHash:''});assert.deepEqual(actual.open,[]);assert.equal(new URL(actual.url).hash,'');
 });
 await t.test('an unrelated parent pushState starts a fresh owned boundary',async()=>{
  await page.goto(url);await page.getByRole('button',{name:'Contact details',exact:true}).click();await page.evaluate(()=>{history.pushState(null,'','/?parent=second');window.qaResetRoot('second')});await page.waitForTimeout(100);await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.waitForTimeout(150);const actual=await snapshot();findings.push({case:'new-parent-boundary',actual,expectedOpen:[],expectedSearch:'?parent=second'});assert.deepEqual(actual.open,[]);assert.equal(new URL(actual.url).search,'?parent=second');
 });
 await t.test('interrupting a pending close with parent navigation does not lock later opens',async()=>{
  await page.goto(url);await page.getByRole('button',{name:'Opening hours',exact:true}).click();await page.evaluate(()=>{document.querySelector('#hours > button').click();window.qaSetActive(false)});await page.waitForTimeout(100);await page.evaluate(()=>{history.pushState(null,'','/?parent=interrupted');window.qaResetRoot('interrupted');window.qaSetActive(true)});await page.waitForTimeout(100);const interrupted=await snapshot();await page.getByRole('button',{name:'Contact details',exact:true}).click();await page.waitForTimeout(100);const actual=await snapshot();findings.push({case:'interrupted-close-liveness',interrupted,actual,expectedOpen:['contact']});assert.deepEqual(actual.open,['contact']);
 });
 await t.test('Forward can remount deferred ancestors after Cancel reset without restoring cancelled input',async()=>{
  await page.goto(url);await page.getByRole('button',{name:'Editable',exact:true}).click();await page.getByLabel('Editable value',{exact:true}).fill('Cancelled draft');await page.getByRole('button',{name:'Extra detail',exact:true}).click();await page.getByLabel('Extra value',{exact:true}).fill('Cancelled nested draft');await page.locator('#editable').getByRole('button',{name:'Cancel',exact:true}).click();await page.waitForTimeout(100);await page.evaluate(()=>history.go(2));await page.waitForTimeout(150);const actual=await snapshot();findings.push({case:'deferred-forward-after-cancel',actual,expectedOpen:['editable','extra']});assert.deepEqual(actual.open,['editable','extra']);assert.equal(await page.getByLabel('Editable value',{exact:true}).inputValue(),'Original');assert.equal(await page.getByLabel('Extra value',{exact:true}).inputValue(),'Original detail');
 });
 }finally{writeFileSync(`${out}/results.json`,JSON.stringify({scope:'Actual SettingsChildPages and CompactSettingsWorkspace; synthetic local labels/inputs, no server actions or external requests',findings,external,errors},null,2));await browser.close();await new Promise(r=>server.close(r));}
});
