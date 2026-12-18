import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const widths=[...[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]].flatMap(([w,h])=>[[w,h],[h,w]]),
 [768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,650]];
const output='artifacts/phone-history-safety-ui';
test('actual counter profile choices preserve explicit selection/new-person actions across viewport matrix',{timeout:180000},async()=>{
 const bundle=await build({stdin:{contents:`import React,{useState} from 'react';import{createRoot}from'react-dom/client';
  import{AccountSelectionPanel}from'./app/pos/customer-display/check-in-panels';
  window.chosen=[];window.back=0;
  function Fixture(){const[disabled,setDisabled]=useState(false);const[candidates,setCandidates]=useState([
   {id:'alice',label:'Alice',phoneHint:'••• 0101',reason:'Separate customer profile'},
   {id:'bob',label:'Bob',phoneHint:'••• 0101',reason:'Separate customer profile'}]);
   window.busy=setDisabled;window.names=setCandidates;
   return <main className="h-dvh min-w-0 bg-stone-50 p-4"><AccountSelectionPanel candidates={candidates} disabled={disabled}
    onChoose={id=>window.chosen.push(id)} onBack={()=>window.back++}/></main>;
  }createRoot(document.getElementById('root')).render(<Fixture/>);`,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-language-provider',setup(builder){
   builder.onResolve({filter:/components\/workspace-language$/},()=>({path:'language',namespace:'fixture'}));
   builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const WorkspaceText=({text})=>text;',loader:'jsx'}));
  }}]});
 const cssPath=resolve('app/globals.css'),css=(await postcss([tailwind()]).process(await readFile(cssPath,'utf8'),{from:cssPath})).css;
 const server=createServer((request,response)=>{
  response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript':request.url==='/fixture.css'?'text/css':'text/html');
  response.end(request.url==='/fixture.js'?bundle.outputFiles[0].text:request.url==='/fixture.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');
 });
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const origin=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 await mkdir(output,{recursive:true});const matrix=[];
 try{
  for(const[width,height]of widths){
   const page=await browser.newPage({viewport:{width,height}}),errors=[],external=[];
   page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(origin))external.push(r.url());});
   await page.goto(origin);const newPerson=page.getByRole('button',{name:'Continue as a new customer',exact:true});
   await newPerson.waitFor();
   for(const button of await page.getByRole('button').all())assert.ok((await button.boundingBox()).height>=44);
   await page.getByRole('button',{name:'Bob',exact:false}).click();await newPerson.click();
   assert.deepEqual(await page.evaluate(()=>window.chosen),['bob',null]);
   await page.evaluate(()=>window.busy(true));await page.waitForFunction(()=>[...document.querySelectorAll('button')].every(b=>b.disabled));
   await page.evaluate(()=>{window.busy(false);window.names(Array.from({length:20},(_,i)=>({id:'long-'+i,label:i===0?'VeryLongUnbrokenCustomerName'.repeat(5):'Family member '+i,phoneHint:'••• 0101',reason:'Separate customer profile'})));});
   await page.getByRole('button',{name:'Family member 19',exact:false}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`no horizontal overflow at ${width}`);
   await newPerson.scrollIntoViewIfNeeded();await newPerson.focus();await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>window.chosen.at(-1)),null);
   if(width===390&&height===844||width===1920)await page.screenshot({path:`${output}/choices-${width}.png`,fullPage:true});
   await page.evaluate(()=>window.names([]));await page.getByRole('region',{name:'Choose your profile'}).waitFor({state:'hidden'}).catch(async()=>assert.equal(await page.locator('section').count(),0));
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);matrix.push({width,height,passed:true});await page.close();
  }
  await writeFile(`${output}/matrix.json`,JSON.stringify({matrix,browser:'Chrome; isolated actual component',physicalDeviceAcceptance:false},null,2));
 }finally{await browser.close();await new Promise(done=>server.close(done));}
});
