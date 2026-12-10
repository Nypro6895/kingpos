import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const token='a'.repeat(64), id='00000000-0000-4000-8000-000000000123';
const data={ok:true,slots:[],booking:{booking:{id,salonId:'salon',startAt:'2099-10-03T14:00:00Z',endAt:'2099-10-03T14:30:00Z',timezone:'America/Chicago',status:'confirmed',canChange:true},salon:{name:'Fixture Salon',phone:'4145550100'},customer:{name:'Saved Customer',email:'saved@example.invalid',phone:'+14145550123'},lines:[]}};
const pageStubs={
  '@/components/experience-page':'export const withExperiencePage=page=>page;',
  '@/lib/public-booking':'export const getGuestManagePageData=async token=>{globalThis.hostedEntryFixture.lookups.push(token);return globalThis.hostedEntryFixture.data};',
  '@/lib/users/current-user':'export const getCurrentKingUser=async()=>globalThis.hostedEntryFixture.user;',
  '@/app/booking/manage/[token]/guest-manage-client':'import React from"react";export const GuestManageClient=({data})=>React.createElement("p",null,data.ok?"Full manage view":"Link unavailable");',
  'next/navigation':'export const redirect=path=>{throw Object.assign(Error("Redirect"),{redirect:path})};export const useRouter=()=>({replace(){},refresh(){}});',
  '@/components/security-challenge':'export const SecurityChallenge=()=>null;',
};

test('hosted password-only entry validates token and never claims during page GET',async()=>{
  const {renderToStaticMarkup}=await import('react-dom/server');
  globalThis.hostedEntryFixture={lookups:[],data,user:null};
  const built=await build({entryPoints:['app/(app)/booking/manage/[token]/page.tsx'],bundle:true,write:false,outdir:'fixture',platform:'node',format:'esm',jsx:'automatic',external:['react','react/jsx-runtime'],plugins:[{name:'mock-read-boundaries',setup(b){
    b.onResolve({filter:/^@\/|^next\//},args=>args.path in pageStubs?{path:args.path,namespace:'stub'}:undefined);
    b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:pageStubs[args.path],resolveDir:process.cwd()}));
  }}]});
  await mkdir('artifacts/post-booking-account-r2',{recursive:true});const file='artifacts/post-booking-account-r2/hosted-entry-fixture.mjs';await writeFile(file,built.outputFiles.find(f=>f.path.endsWith('.js')).text);
  try{
    const{pathToFileURL}=await import('node:url');const{resolve}=await import('node:path');const{default:Page}=await import(pathToFileURL(resolve(file)).href);
    const props={params:Promise.resolve({token}),searchParams:Promise.resolve({account:'1',email:'wrong@example.invalid'})};
    const html=renderToStaticMarkup(await Page(props));assert.match(html,/Your appointment is saved/);assert.match(html,/saved@example.invalid/);assert.doesNotMatch(html,/wrong@example.invalid|name="email"|name="phone"|name="display_name"/);assert.equal((html.match(/<input/g)??[]).length,1);assert.match(html,/name="password"/);assert.deepEqual(globalThis.hostedEntryFixture.lookups,[token]);
    globalThis.hostedEntryFixture.user={id:'signed-account'};await assert.rejects(Page(props),error=>error.redirect===`/booking/manage/${token}?claim=1`);
    globalThis.hostedEntryFixture.user=null;globalThis.hostedEntryFixture.data={ok:false,message:'Invalid'};const invalid=renderToStaticMarkup(await Page(props));assert.match(invalid,/Link unavailable/);assert.doesNotMatch(invalid,/password|saved@example.invalid/);
  }finally{const{unlink}=await import('node:fs/promises');await unlink(file);delete globalThis.hostedEntryFixture;}
});

test('actual native host/public fetch adapter hands off before password entry; hosted and native viewport matrix',{timeout:180000},async()=>{
  const contents=`import React from'react';import{createRoot}from'react-dom/client';import Page from'./app/(app)/booking/manage/[token]/page';import{PostBookingAccount}from'./components/booking-ui/post-booking-account';import{createAppLocalPublicHttpFetch}from'./lib/app-local-public-http-client';
    window.calls={bridge:[],fallback:[],signup:[],navigation:[],console:[]};window.hostedEntryFixture={lookups:[],data:${JSON.stringify(data)},user:null};const mode=new URLSearchParams(location.search).get('mode');
    if(mode==='native'){window.__reylumiAppLocalContext={version:1,nonce:'fixture',scopeEpoch:0,generation:'fixture-generation'};window.__reylumiAppLocalTransport={request:async request=>{window.calls.bridge.push({kind:request.kind,name:request.name,args:request.args});if(request.kind!=='online')throw Error('Unexpected native credential transport');}};}
    window.fetch=createAppLocalPublicHttpFetch({scope:()=> 'fixture-scope',fetch:async(url,options)=>{window.calls.fallback.push(String(url));throw Error('Fixture native scheme rejects POST; no backend allowed');}});
    const root=createRoot(document.getElementById('root'));if(mode==='native')root.render(<main className='fixture'><h1>Your appointment is confirmed</h1><PostBookingAccount token='${token}' contact={window.hostedEntryFixture.data.booking.customer} salonPhone='4145550100'/></main>);else Page({params:Promise.resolve({token:'${token}'}),searchParams:Promise.resolve({account:'1'})}).then(view=>root.render(view));`;
  const stubs={...pageStubs,'@/lib/app-local-command-client':'export const getAppLocalCommandScope=()=>"fixture-scope";', 'next/navigation':'export const redirect=path=>{window.calls.navigation.push(path)};export const useRouter=()=>({replace:path=>window.calls.navigation.push(path),refresh(){}});'};
  const built=await build({stdin:{contents,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture-boundaries',setup(b){b.onResolve({filter:/^@\/|^next\//},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],resolveDir:process.cwd()}));}}]});
  const script=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=(await postcss([tailwind({base:process.cwd()})]).process(await readFile('app/globals.css','utf8'),{from:process.cwd()+'/app/globals.css'})).css+'\n'+built.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(script);}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);}else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:Arial,sans-serif;background:#fbf9f7}.fixture{box-sizing:border-box;width:100%;max-width:520px;margin:auto;padding:24px 20px}h1{font-size:24px}.fixture>section{background:#fff}a,button,input{font-family:inherit}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
  const output='artifacts/post-booking-account-r2';await mkdir(output,{recursive:true});const records=[];
  const matrix=[[320,900],[360,900],[375,812],[390,844],[414,896],[430,932],[900,320],[900,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,900],[1366,900],[1440,900],[1920,1080]];
  try{
    for(const mode of ['hosted','native'])for(const[width,height]of matrix){const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text())});await page.goto(`http://127.0.0.1:${server.address().port}/?mode=${mode}`);await page.getByTestId('post-booking-account').waitFor();assert.equal(await page.getByRole('textbox',{name:'Email',exact:true}).count(),0);assert.match(await page.getByTestId('post-booking-account').textContent(),/saved@example.invalid/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,mode+width+' overflow');
      assert.ok(await page.getByRole('button',{name:'Create account',exact:true}).evaluate(e=>e.getBoundingClientRect().height)>=44);await page.screenshot({path:`${output}/${mode}-${width}x${height}.png`,fullPage:true});
      if(mode==='native'){assert.equal(await page.locator('input[type=password],input[name=password]').count(),0);await page.getByRole('button',{name:'Create account',exact:true}).click();await page.waitForFunction(()=>window.calls.bridge.length===1);const calls=await page.evaluate(()=>window.calls);assert.deepEqual(calls.bridge,[{kind:'online',name:'open',args:{path:`/booking/manage/${token}?account=1`}}]);assert.deepEqual(calls.fallback,[]);assert.equal(calls.bridge.some(call=>call.kind==='command'),false);}
      else{assert.equal(await page.locator('input[name=password]').count(),1);assert.equal(await page.getByLabel('Password',{exact:true}).evaluate(e=>getComputedStyle(e).fontSize),'16px');}
      assert.deepEqual(errors,[]);records.push({mode,width,height,passed:true,consoleErrors:0,passwordFields:mode==='native'?0:1});await page.close();}
    {
      const page=await browser.newPage({viewport:{width:320,height:900}});
      await page.goto(`http://127.0.0.1:${server.address().port}/?mode=native`);
      await page.getByTestId('post-booking-account').waitFor();
      await page.evaluate(()=>{window.__reylumiAppLocalTransport.request=async()=>{throw Error('Fixture transport unavailable');};});
      await page.getByRole('button',{name:'Create account',exact:true}).click();
      await page.getByRole('alert').waitFor();
      assert.match(await page.getByRole('alert').textContent(),/Reconnect and try again/);
      assert.equal(await page.getByRole('button',{name:'Create account',exact:true}).isEnabled(),true);
      assert.equal(await page.locator('input[name=password]').count(),0);
      await page.evaluate(()=>{window.__reylumiAppLocalTransport.request=async request=>{window.calls.bridge.push({kind:request.kind,name:request.name,args:request.args});};});
      await page.getByRole('button',{name:'Already have an account? Sign in',exact:true}).click();
      await page.waitForFunction(()=>window.calls.bridge.length===1);
      assert.deepEqual(await page.evaluate(()=>window.calls.bridge),[{kind:'online',name:'open',args:{path:`/login?next=${encodeURIComponent(`/booking/manage/${token}?claim=1`)}`}}]);
      assert.deepEqual(await page.evaluate(()=>window.calls.fallback),[]);
      await page.close();
    }
    const scheme=await readFile('ios/Reylumi/ReylumiLocalBundle.swift','utf8');assert.match(scheme,/guard urlSchemeTask\.request\.httpMethod == "GET"/);
    await writeFile(`${output}/results.json`,JSON.stringify({passed:true,records,actualNativeHost:true,actualNativePublicFetchAdapter:true,nativeFailureRetry:true,nativeSigninKeepsToken:true,credentialBridgeCommands:0,rawSignupFetches:0,hostedEntryTokenValidation:'covered by server test',limits:['Synthetic read boundaries, no provider or live signup calls.','Real JavaScript native host/fetch adapters with simulated WK bridge; Swift scheme guard source checked, not executed on physical iOS.','Screenshots show real compact hosted entry and native account component, not production acceptance.']},null,2));
  }finally{await browser.close();await new Promise(r=>server.close(r));}
});
