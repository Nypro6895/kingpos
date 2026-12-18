import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const matrix=[...[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]].flatMap(([w,h])=>[[w,h],[h,w]]),[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,650]];

test('existing admin case review control requires explicit scoped confirmation and fits every required viewport',{timeout:180000},async()=>{
 const stubs={
  'next/link':'import React from"react";export default({children,...props})=><a {...props}>{children}</a>;',
  '@/components/time-zone-select':'export const TimeZoneSelect=()=>null;',
  '../_components/entity-picker':'export const EntityPicker=()=>null;',
  './workspace-actions':'export const userWorkspaceAction=async form=>{window.calls.push(Object.fromEntries(form));if(window.pending)return new Promise(resolve=>window.finish=resolve);return {ok:false,message:"This phone hold changed. Refresh before reviewing."};};',
 };
 const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';
 import{UserDrawerContent}from'./app/(app)/admin/users/user-drawer-content';import styles from'./app/(app)/admin/users/users.module.css';import{PLATFORM_ADMIN_PERMISSIONS as P}from'./types/platform-admin';
 window.calls=[];window.pending=false;
 const data={user:{id:'00000000-0000-4000-8000-000000000012',display_name:'Original owner',status:'active',email:'owner@example.invalid',phone:'+14695550101'},permissions:Object.values(P),ownAccount:false,identityReady:true,identity_jobs:[],authentication:{factors:[]},cases:[{id:'00000000-0000-4000-8000-000000000030',reference:'CASE 104',category:'lost_access',description:'Original owner needs phone review',status:'under_review',created_at:'2026-12-17T12:00:00Z',updated_at:'2026-12-17T12:00:00Z',context:{identity_verified:true,recovery_state:{contact_verified:true},verification_evidence:'Independent verification is documented.'}}],assignees:[],phone_holds:[{id:'00000000-0000-4000-8000-000000000050',suffix:'0101',state:'disputed',updated_at:'2026-12-17T12:00:00Z'}]};
 function Fixture(){const[result,setResult]=useState(null);return<main className={styles.workspace} style={{maxWidth:540,margin:'0 auto',padding:16}}><UserDrawerContent data={data} tab="security" caseId={data.cases[0].id} setCaseId={()=>{}} onResult={setResult}/>{result&&<p role="status">{result.message}</p>}</main>};createRoot(document.getElementById('root')).render(<Fixture/>);`},
  bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-admin-boundaries',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
 const globals=(await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const css=globals+'\n'+await readFile('app/(app)/admin/admin.css','utf8')+'\n'+bundle.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n');
 const server=createServer((req,res)=>{res.setHeader('content-type',req.url==='/fixture.js'?'text/javascript':req.url==='/fixture.css'?'text/css':'text/html');res.end(req.url==='/fixture.js'?bundle.outputFiles.find(f=>f.path.endsWith('.js')).text:req.url==='/fixture.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body class="admin-workspace"><div id="root"></div><script src="/fixture.js"></script></body>')});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const output='artifacts/phone-review-safety-ui';await mkdir(output,{recursive:true});const results=[];
 try{
  for(const[width,height]of matrix){
   const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   await page.goto(origin);const section=page.locator('[data-phone-protection-review]');await section.waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`no overflow ${width}`);
   for(const control of await section.locator('button,select,textarea').all()){const box=await control.boundingBox();assert.ok(box.height>=44);assert.ok(box.x>=0&&box.x+box.width<=width+1);}
   await section.getByLabel('Independent verification and decision reason').fill('Independent proof checked against original owner case.');
   await section.getByRole('button',{name:'Record phone review',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.calls),[]);
   await section.getByRole('button',{name:'Confirm',exact:true}).click();await page.getByRole('status').filter({hasText:'This phone hold changed.'}).waitFor();
   const call=await page.evaluate(()=>window.calls[0]);assert.equal(call.operation,'phone_hold_review');assert.equal(call.decision,'retain');assert.equal(call.hold_id,'00000000-0000-4000-8000-000000000050');assert.equal(call.case_id,'00000000-0000-4000-8000-000000000030');
   if(width===390&&height===844||width===1920)await page.screenshot({path:`${output}/review-${width}.png`,fullPage:true});
   assert.deepEqual(errors,[]);results.push({width,height,passed:true});await page.close();
  }
  await writeFile(`${output}/matrix.json`,JSON.stringify({results,actualAdminCaseComponent:true,realProviders:false},null,2));
 }finally{await browser.close();await new Promise(done=>server.close(done));}
});
