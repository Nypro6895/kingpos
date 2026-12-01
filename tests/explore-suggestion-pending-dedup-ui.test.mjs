import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium,webkit,devices} from 'playwright-core';

test('suggestion dedup shares only equivalent pending wire requests and retains explicit retry/cancellation on desktop and iPhone WebKit',{timeout:120000},async t=>{
 const bundle=await build({
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
   import React,{useState}from'react';import{createRoot}from'react-dom/client';
   import{ExploreSearchInput}from'./app/explore/explore-search-input';
   window.metadataCalls=[];window.liveSearches=[];window.chosen=[];window.submits=0;window.metadataTimers=[];
   const originalTimeout=window.setTimeout.bind(window);
   window.setTimeout=(callback,ms,...args)=>{if(ms===280||ms===4500)window.metadataTimers.push(ms);return originalTimeout(callback,ms,...args)};
   window.fetch=(url,options)=>new Promise((resolve,reject)=>{
    const parsed=new URL(url,location.href);
    if(parsed.pathname!=='/api/explore/suggestions')throw Error('Unexpected fixture request');
    const call={q:parsed.searchParams.get('q'),category:parsed.searchParams.get('category'),location:parsed.searchParams.get('location'),aborted:false,done:false};
    call.complete=(label,status=200)=>{call.done=true;resolve(new Response(JSON.stringify({suggestions:[{id:label,kind:'salon',label,query:label,detail:'Milwaukee, WI',target:'salons'}]}),{status}))};
    call.fail=()=>{call.done=true;reject(Error('Fixture network failure'))};
    options.signal.addEventListener('abort',()=>{call.aborted=true;if(!window.ignoreMetadataAborts)reject(new DOMException('Cancelled','AbortError'))});
    window.metadataCalls.push(call);
   });
   function App(){
    const[query,setQuery]=useState(''),[category,setCategory]=useState('Nails'),[location,setLocation]=useState('53222'),[mounted,setMounted]=useState(true);
    window.setMetadataContext=(category,location)=>{setCategory(category);setLocation(location)};window.mountSearch=setMounted;
    return <><button id="outside" type="button">Outside</button><form onSubmit={event=>{event.preventDefault();window.submits++}}>
     {mounted?<ExploreSearchInput id="audit-search" defaultValue={query} category={category} location={location}
      className="search" placeholder="Search" onLiveSearch={value=>{window.liveSearches.push(value);setQuery(value)}}
      onSuggestionSelect={option=>{window.chosen.push(option.query);setQuery(option.query)}}/>:null}
    </form></>;
   }
   createRoot(document.getElementById('root')).render(<App/>);
  `},bundle:true,write:false,format:'iife',jsx:'automatic',alias:{'@':process.cwd()},
  plugins:[{name:'language-fixture',setup(builder){builder.onResolve({filter:/^@\/components\/workspace-language$/},args=>({path:args.path,namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'tsx',contents:'export const WorkspaceText=({text})=>text;'}));}}],
 });
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'application/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {
  for(const[name,engine,options]of[['desktop',chromium,{viewport:{width:1440,height:1000}}],['iPhone WebKit',webkit,devices['iPhone 13']]]) await t.test(name,async()=>{
   const browser=await engine.launch({headless:true,...(engine===chromium?{channel:'chrome'}:{})});
   try {
    const page=await browser.newPage(options),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`,{waitUntil:'load'});
    const input=page.locator('#audit-search');await input.waitFor();
    const count=()=>page.evaluate(()=>window.metadataCalls.length);
    const next=async(n)=>{await page.waitForFunction(n=>window.metadataCalls.length===n,n);return n-1};
    const state=index=>page.evaluate(index=>{const c=window.metadataCalls[index];return{q:c.q,category:c.category,location:c.location,aborted:c.aborted,done:c.done}},index);
    const complete=(index,label,status=200)=>page.evaluate(({index,label,status})=>window.metadataCalls[index].complete(label,status),{index,label,status});

    await input.fill('king');await input.fill('king ');
    assert.equal(await page.evaluate(()=>window.metadataTimers.filter(ms=>ms===280).length),1,'equivalent pending debounce is retained');
    await next(1);await input.fill('king  ');await input.evaluate(el=>el.setSelectionRange(1,3));
    await page.waitForTimeout(350);
    assert.equal(await count(),1);assert.equal((await state(0)).aborted,false);
    assert.deepEqual(await input.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd,el===document.activeElement]),['king  ',1,3,true]);
    await complete(0,'King Pending');await page.getByRole('option',{name:'King Pending'}).waitFor();
    await input.fill('king   ');await next(2);
    assert.equal((await state(1)).q,'king','completion is not a permanent duplicate-suppression cache');
    await complete(1,'King Fresh');await page.getByRole('option',{name:'King Fresh'}).waitFor();

    await page.evaluate(()=>{window.ignoreMetadataAborts=true});
    const long='x'.repeat(80);await input.fill(long+'a');await next(3);await input.fill(long+'bc');
    await page.waitForTimeout(350);assert.equal(await count(),3);assert.equal((await state(2)).q,long);assert.equal((await state(2)).aborted,false);
    assert.equal(await input.inputValue(),long+'bc');
    await input.fill('y'+long);await next(4);assert.equal((await state(2)).aborted,true);
    await complete(3,'Current Prefix');await page.getByRole('option',{name:'Current Prefix'}).waitFor();
    await complete(2,'Stale Prefix');await page.waitForTimeout(50);
    assert.equal(await page.getByRole('option',{name:'Stale Prefix'}).count(),0,'late ignored-abort response cannot replace current metadata');

    await input.fill('king');await next(5);
    await page.evaluate(()=>window.setMetadataContext('Nails','53218'));await next(6);assert.equal((await state(4)).aborted,true);
    await page.evaluate(()=>window.setMetadataContext('Hair','53218'));await next(7);assert.equal((await state(5)).aborted,true);
    await page.evaluate(()=>window.setMetadataContext('Hair','53222'));await next(8);assert.equal((await state(6)).aborted,true);
    assert.deepEqual(await state(7),{q:'king',category:'Hair',location:'53222',aborted:false,done:false});
    await complete(7,'Current Context');await page.getByRole('option',{name:'Current Context'}).waitFor();
    await complete(5,'Stale Context');await page.waitForTimeout(50);assert.equal(await page.getByRole('option',{name:'Stale Context'}).count(),0);
    await page.evaluate(()=>{window.ignoreMetadataAborts=false});

    await input.fill('poly');await next(9);await input.dispatchEvent('compositionstart');await input.fill('poly ');
    await page.waitForTimeout(350);assert.equal((await state(8)).aborted,true);assert.equal(await count(),9,'unfinished IME creates no metadata request');
    await input.dispatchEvent('compositionend',{data:'poly '});await next(10);
    await input.press('Escape');assert.equal((await state(9)).aborted,true);await input.fill('poly  ');await next(11);
    await page.evaluate(()=>window.metadataCalls[10].fail());await page.waitForTimeout(20);
    await input.fill('poly   ');await next(12);await complete(11,'Ignored Error',503);await page.waitForTimeout(20);
    await input.fill('poly    ');await next(13);
    await page.waitForFunction(()=>window.metadataCalls[12].aborted,{},{timeout:6000});
    await input.fill('poly     ');await next(14);assert.equal((await state(13)).aborted,false,'wire-equivalent edit retries after the unchanged 4.5s deadline');

    await page.locator('#outside').click();assert.equal((await state(13)).aborted,true);
    await input.focus();await next(15);await input.press('Enter');
    assert.equal((await state(14)).aborted,true);assert.equal(await page.evaluate(()=>window.submits),1);assert.equal(await input.evaluate(el=>el===document.activeElement),false);
    await input.focus();await next(16);await page.getByRole('button',{name:'Clear search'}).click();
    await page.waitForTimeout(350);assert.equal((await state(15)).aborted,true);assert.equal(await input.inputValue(),'');assert.equal(await count(),16);

    await input.fill('choose');await next(17);await complete(16,'Chosen Salon');await page.getByRole('option',{name:'Chosen Salon'}).waitFor();
    await input.press('ArrowDown');await input.press('Enter');
    assert.deepEqual(await page.evaluate(()=>window.chosen),['Chosen Salon']);assert.equal(await input.inputValue(),'Chosen Salon');
    await input.focus();await next(18);await page.evaluate(()=>window.mountSearch(false));
    await input.waitFor({state:'detached'});await page.waitForFunction(()=>window.metadataCalls[17].aborted);
    assert.equal((await state(17)).aborted,true,'unmount retains explicit cleanup despite removing per-edit cleanup');
    assert.deepEqual(errors,[]);
   } finally {await browser.close()}
  });
 } finally {await new Promise(resolve=>server.close(resolve))}
});
