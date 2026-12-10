import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{OwnerDeviceConnections}from'./app/pos/settings/owner-device-connections';import{WorkstationDevices}from'./app/pos/portable/workstation-devices';
 window.fixtureCalls=[];window.fixtureState={device:{label:'Front iPad',lastSeenAt:'2026-11-30T12:00:00Z',revoked:false},counters:[],customers:[{id:'screen-one',label:'Guest iPad',canInteract:true,lastSeenAt:'2026-11-30T12:00:00Z'}]};
 window.fixtureSession={current:{id:'station',label:'Front counter',connections:[{id:'screen-one',label:'Guest iPad',canInteract:true,lastSeenAt:'2026-11-30T12:00:00Z'},{id:'screen-two',label:'Wall screen',canInteract:false,lastSeenAt:'2026-11-30T12:00:00Z'}]}};
 createRoot(document.getElementById('root')).render(new URL(location.href).searchParams.has('staff')?<WorkstationDevices/>:<OwnerDeviceConnections keyId="fixture-id"/>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'isolated-settings',setup(b){
 b.onResolve({filter:/^\.\/actions$|^@\/components\/workspace-language$|^@\/components\/overlay-dismissal$|^@\/lib\/portable-workstation-client$|\.module\.css$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('.css')?'export default new Proxy({}, {get:(_,key)=>key});':path==='./actions'?`export async function managePortableDeviceAction(action,key,label,id){window.fixtureCalls.push({action,key,label,id});const s=window.fixtureState;if(action==='release')s.device.revoked=true;if(action==='removeCustomer')s.customers=s.customers.filter(x=>x.id!==id);return{data:structuredClone(s)}}`:path.endsWith('workspace-language')?`export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;`:path.endsWith('overlay-dismissal')?`export const useNativeDialogNavigation=()=>{};`:`export const workstationChanged=()=>{};export async function workstationRequest(input){window.fixtureCalls.push(input??{action:'read'});return{...structuredClone(window.fixtureSession),...(input?.action==='code'?{code:'12345678',expiresAt:'2026-12-02T12:00:00Z'}:{})}}`}));
 }}]});

test('device settings separates registration from activity, preserves edited names and confirms revocation',{timeout:30000},async()=>{
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:768,height:1024}});await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByText('Registered device: Front iPad',{exact:true}).waitFor();await page.getByText('Last contact does not confirm that POS is open now.',{exact:true}).waitFor();
  await page.getByRole('textbox',{name:'Device name'}).fill('Edited device name');await page.getByRole('button',{name:'Refresh status'}).click();assert.equal(await page.getByRole('textbox',{name:'Device name'}).inputValue(),'Edited device name');
  await page.getByRole('button',{name:'Release registration',exact:true}).click();await page.getByRole('alertdialog',{name:'Release POS registration'}).waitFor();assert.equal(await page.evaluate(()=>window.fixtureCalls.some(x=>x.action==='release')),false);
  await page.getByRole('alertdialog').getByRole('button',{name:'Cancel'}).click();await page.getByRole('button',{name:'Remove Guest iPad'}).click();assert.equal(await page.evaluate(()=>window.fixtureCalls.some(x=>x.action==='removeCustomer')),false);
  await page.getByRole('alertdialog',{name:'Remove customer screen'}).getByRole('button',{name:'Remove screen'}).click();assert.deepEqual(await page.evaluate(()=>window.fixtureCalls.filter(x=>x.action==='removeCustomer').map(x=>x.id)),['screen-one']);
  await page.getByRole('button',{name:'Release registration',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Release registration',exact:true}).click();await page.getByText('No device registered',{exact:true}).waitFor();
  await page.goto(`http://127.0.0.1:${server.address().port}/?staff=1`);await page.getByRole('button',{name:'Device pair',exact:true}).click();
  const pair=page.getByRole('dialog',{name:'Device pair',exact:true});await pair.getByText('POS session in use',{exact:true}).waitFor();await pair.getByText('Customer screen connected',{exact:true}).waitFor();
  await pair.getByText('Manage this ID in the Owner app.',{exact:false}).waitFor();
  for(const name of ['Use this screen for interaction','Replace screen','Sign out this ID','Change passcode','Delete ID'])assert.equal(await pair.getByRole('button',{name,exact:true}).count(),0,'staff status cannot mutate pair ownership: '+name);
  await pair.getByRole('button',{name:'Refresh status',exact:true}).click();assert.ok((await page.evaluate(()=>window.fixtureCalls)).every(call=>call.action==='read'),'Device pair performs only actual status reads');

 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
