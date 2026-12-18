import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const browserPath=process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('appointment staff dialog: real component, eligibility, retries, revision, stale replies and responsive sizes',{timeout:120000},async()=>{
 assert.ok(fs.existsSync(browserPath),'A local browser is required for this UI verification');
 const built=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{AppointmentStaffDialog}from'./app/pos/appointment-staff-dialog';
 window.qa={vi:false,loadError:false,saveError:false,hold:false,calls:[],closed:0,loads:0,data:{ticket:null,revision:4,appointmentAssignments:[
 {bookingLineId:'line-1',serviceId:'service-1',serviceName:'Manicure and a very long service name for the smallest phone',staffId:'a',staffName:'Alice'},
 {bookingLineId:'line-2',serviceId:'service-2',serviceName:'Pedicure',staffId:'b',staffName:'Binh'},
 {bookingLineId:'line-3',serviceId:'service-3',serviceName:'Already started',staffId:'a',staffName:'Alice',canReassign:false}],
 staff:[{id:'a',name:'Alice',serviceIds:['service-1','service-3']},{id:'b',name:'Binh',serviceIds:['service-1','service-2']},{id:'c',name:'Unqualified staff',serviceIds:['other']}]}};
 const load=async()=>{window.qa.loads++;if(window.qa.loadError)return{error:'Could not load assigned staff.'};return{data:window.qa.data};};
 const save=async input=>{window.qa.calls.push(input);if(window.qa.hold)await new Promise(resolve=>window.qa.release=resolve);if(window.qa.saveError)return{error:'This ticket changed. Refresh before saving.'};return{data:{...window.qa.data,revision:5}};};
 function App(){const[visit,setVisit]=useState('visit-1');window.qa.changeVisit=()=>setVisit('visit-2');return <AppointmentStaffDialog key={visit} visitId={visit} customerName='Maya A very long customer name on a small mobile phone' load={load} save={save} onSaved={data=>window.qa.saved=data} onClose={()=>window.qa.closed++}/>;}
 createRoot(document.getElementById('root')).render(<App/>);
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',plugins:[{name:'safe-boundaries',setup(b){
 b.onResolve({filter:/overlay-dismissal$/},()=>({path:'overlay',namespace:'qa'}));
 b.onResolve({filter:/workspace-language$/},()=>({path:'language',namespace:'qa'}));
 b.onLoad({filter:/.*/,namespace:'qa'},args=>({resolveDir:process.cwd(),contents:args.path==='overlay'?'export const useNativeDialogNavigation=()=>{};export const useTransientOverlay=()=>{};':`import{translateVietnamese}from${JSON.stringify(path.resolve('lib/vietnamese-dictionary.ts').replaceAll('\\','/'))};export const WorkspaceText=({text})=>translateVietnamese(text,window.qa.vi);export const useWorkspaceTranslation=()=>text=>translateVietnamese(text,window.qa.vi);`}));
 }}]});
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?js:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial}*{box-sizing:border-box}</style><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:browserPath,headless:true});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));await page.goto('http://127.0.0.1:'+server.address().port);
 await page.getByRole('button',{name:'Save',exact:true}).waitFor();
 assert.equal(await page.getByRole('combobox',{name:'Assigned staff',exact:true}).inputValue(),'a');
 assert.deepEqual(await page.getByRole('combobox',{name:'Assigned staff',exact:true}).locator('option').allTextContents(),['Alice','Binh']);
 const sizes=[[320,568],[360,640],[375,667],[390,844],[414,896],[430,932],[568,320],[640,360],[667,375],[844,390],[896,414],[932,430],[768,1024],[820,1180],[1024,1366],[1024,768],[1180,820],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,600],[900,650]];
 for(const[width,height]of sizes){
   await page.setViewportSize({width,height});const box=await page.getByRole('dialog').boundingBox();
   assert.ok(box.x>=-1&&box.y>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height+1,`dialog fits ${width}x${height}`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`no page overflow ${width}`);
   assert.equal(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,`no dialog overflow ${width}`);
   for(const control of await page.getByRole('dialog').locator('button,select').all()){const bounds=await control.boundingBox();assert.ok(bounds.height>=44&&bounds.width>=44,`touch target ${width}`);}
 }
 if(process.env.CAPTURE_APPOINTMENT_STAFF_UI==='1'){
   const output=path.resolve('artifacts/appointment-checkin-assignment/screenshots');fs.mkdirSync(output,{recursive:true});
   for(const[width,height]of[[390,844],[820,1180],[1366,768]]){await page.setViewportSize({width,height});await page.screenshot({path:path.join(output,`change-staff-${width}.png`)});}
   fs.writeFileSync(path.join(output,'viewport-checks.json'),JSON.stringify({sizes,consoleErrors:errors},null,2));
 }
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('combobox',{name:'Service',exact:true}).selectOption('line-2');
 assert.equal(await page.getByRole('combobox',{name:'Assigned staff',exact:true}).inputValue(),'b');
 assert.deepEqual(await page.getByRole('combobox',{name:'Assigned staff',exact:true}).locator('option').allTextContents(),['Binh']);
 await page.getByRole('combobox',{name:'Service',exact:true}).selectOption('line-3');assert.equal(await page.getByRole('button',{name:'Save',exact:true}).isDisabled(),true);
 await page.getByRole('combobox',{name:'Service',exact:true}).selectOption('line-1');await page.getByRole('combobox',{name:'Assigned staff',exact:true}).selectOption('b');
 await page.evaluate(()=>{window.qa.saveError=true;});await page.getByRole('button',{name:'Save',exact:true}).click();
 assert.match(await page.getByRole('alert').textContent(),/Refresh before saving/);assert.equal(await page.evaluate(()=>window.qa.closed),0);
 await page.evaluate(()=>window.qa.loadError=true);await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await page.getByText('Could not load assigned staff.',{exact:true}).waitFor();
 await page.evaluate(()=>{window.qa.loadError=false;window.qa.vi=true;});await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await page.getByRole('heading',{name:'Đổi thợ',exact:true}).waitFor();
 await page.evaluate(()=>window.qa.vi=false);await page.getByRole('combobox',{name:'Dịch vụ',exact:true}).selectOption('line-2');
 await page.getByRole('combobox',{name:'Service',exact:true}).selectOption('line-1');
 await page.getByRole('combobox',{name:'Assigned staff',exact:true}).selectOption('b');
 await page.evaluate(()=>{window.qa.saveError=false;window.qa.hold=true;});await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.getByRole('button',{name:'Saving…',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Saving…',exact:true}).isDisabled(),true);
 assert.deepEqual(await page.evaluate(()=>window.qa.calls.at(-1)),{visitId:'visit-1',bookingLineId:'line-1',staffId:'b',revision:4});
 await page.evaluate(()=>window.qa.changeVisit());await page.getByRole('button',{name:'Save',exact:true}).waitFor();await page.evaluate(()=>window.qa.release());
 assert.equal(await page.evaluate(()=>window.qa.closed),0,'late reply cannot close a different customer dialog');
 await page.evaluate(()=>window.qa.hold=false);await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.waitForFunction(()=>window.qa.closed===1);assert.equal(await page.evaluate(()=>window.qa.saved.revision),5);
 assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
