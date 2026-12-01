import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useEffect} from 'react';import{createRoot}from'react-dom/client';import{SingleWorkspaceWindow}from'./app/pos/single-workspace-window';
 function Desk(){useEffect(()=>{window.deskMounted=true;const flush=e=>{e.detail.busy=!!window.testBusy;e.detail.saved=!window.testStorageFailure;localStorage.setItem('saved-ticket','unchanged-ticket');};window.addEventListener('kingpos:desktop-flush',flush);return()=>{window.deskMounted=false;window.removeEventListener('kingpos:desktop-flush',flush)}},[]);return <p>Employee desk active</p>}
 createRoot(document.getElementById('root')).render(<SingleWorkspaceWindow id={new URL(location.href).searchParams.has('owner')?'owner-workspace':'portable-pos'}><Desk/></SingleWorkspaceWindow>);
`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'language',setup(b){b.onResolve({filter:/^@\/components\/workspace-language$/},()=>({path:'language',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const WorkspaceText=({text})=>text;'}));}}]});
test('browser ownership stays local; handoff checkpoints before releasing and refuses busy or unsaved work',{timeout:30000},async()=>{
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const url=`http://127.0.0.1:${server.address().port}`;
  const ctx=await browser.newContext();const a=await ctx.newPage(),b=await ctx.newPage();
  await a.goto(url);await a.getByText('Employee desk active').waitFor();
  await b.goto(url);await b.getByRole('button',{name:'Use POS here'}).waitFor();
  // A different browser environment represents another iPad. No shared lock.
  const independent=await browser.newContext();const c=await independent.newPage();await c.goto(url);await c.getByText('Employee desk active').waitFor();
  await a.evaluate(()=>window.testBusy=true);await b.getByRole('button',{name:'Use POS here'}).click();
  await b.getByRole('button',{name:'Use POS here'}).waitFor();assert.equal(await a.evaluate(()=>window.deskMounted),true);
  await a.evaluate(()=>{window.testBusy=false;window.testStorageFailure=true;});await b.getByRole('button',{name:'Use POS here'}).click();
  await b.getByRole('button',{name:'Use POS here'}).waitFor();assert.equal(await a.evaluate(()=>window.deskMounted),true);
  await a.evaluate(()=>window.testStorageFailure=false);await b.getByRole('button',{name:'Use POS here'}).click();
  await b.getByText('Employee desk active').waitFor();assert.equal(await a.evaluate(()=>window.deskMounted),false);
  assert.equal(await b.evaluate(()=>localStorage.getItem('saved-ticket')),'unchanged-ticket');
  assert.equal(await c.evaluate(()=>window.deskMounted),true);
  await a.getByRole('button',{name:'Use POS here'}).click();await a.getByText('Employee desk active').waitFor();assert.equal(await b.evaluate(()=>window.deskMounted),false);
  const ownerA=await ctx.newPage(),ownerB=await ctx.newPage();await ownerA.goto(url+'?owner=1');await ownerA.getByText('Employee desk active').waitFor();await ownerB.goto(url+'?owner=1');
  await ownerB.getByRole('button',{name:'Open here'}).waitFor();await ownerB.getByRole('button',{name:'Open here'}).click();await ownerB.getByRole('button',{name:'Open here'}).waitFor();
  assert.equal(await ownerA.evaluate(()=>window.deskMounted),true,'Owner behavior was not changed by Portable handoff');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
