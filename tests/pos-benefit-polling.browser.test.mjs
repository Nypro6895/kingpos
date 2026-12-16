import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {transformAsync} from '@babel/core';
import compiler from 'babel-plugin-react-compiler';
import {chromium} from 'playwright-core';
const old=path=>execFileSync('git',['show','d061779:'+path],{cwd:process.cwd(),encoding:'utf8'});
async function bundle(before){
 const entry=`import React,{useState,useCallback}from'react';import{createRoot}from'react-dom/client';import{OwnerCartBenefits}from'./components/rewardlumi/owner-cart-benefits';
 const f=window.f={calls:[],checkout:null,status:'open',revision:1,expired:false,receipt:{lines:[{staffId:'staff',total:40}],tipAmount:0}};
 const session=()=>({id:'synthetic-gift-session',revision:f.revision,status:f.status,expires:new Date(Date.now()+(f.expired?-1000:600000)).toISOString(),total:4000,purchase:0,amount:0,approved:false,qrVisible:false,collected:false,prompt:0});
 f.reward=async(op,args)=>{f.calls.push({domain:'reward',op,args});return{token:'synthetic-owner-token',view:null}};
 f.gift=async(op,args)=>{f.calls.push({domain:'gift',op,args});if(op==='sync'&&f.status!=='completed'&&(f.status!=='open'||f.expired)){f.status='open';f.expired=false;f.revision++}return{installed:false,session:session()}};
 function App(){const[state,setState]=useState({active:false,section:'reward'});f.configure=setState;const onView=useCallback(()=>{},[]),register=useCallback(value=>{f.checkout=value},[]);return <><input aria-label="Retained draft" defaultValue="Keep original draft"/><OwnerCartBenefits cartId="synthetic-cart" receipt={f.receipt} active={state.active} section={state.section} onView={onView} onCheckout={register}/></>};createRoot(document.getElementById('root')).render(<App/>);`;
 const mocks={
  '@/lib/rewardlumi-client':`export const rewardTransport=()=>async(...args)=>window.f.reward(...args);`,
  './gift-api':`export const giftApi=()=>async(...args)=>window.f.gift(...args);`,
  '@/components/gift-card/gift-api':`export const giftApi=()=>async(...args)=>window.f.gift(...args);`,
  '@/components/workspace-language':`import React from'react';export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceTranslation=()=>text=>text;`,
  '@/components/overlay-dismissal':`export const useNativeDialogNavigation=()=>{};export const useTransientOverlay=()=>{};export const useOverlayPortalHost=()=>document.body;`,
  'next/navigation':`export const useRouter=()=>({refresh:()=>{throw Error('No whole-page refresh')}});export const usePathname=()=>'/pos';export const useSearchParams=()=>new URLSearchParams();`,
 };
 const compile=async(source,filename)=>(await transformAsync(source,{filename,babelrc:false,configFile:false,parserOpts:{plugins:['typescript','jsx']},plugins:[[compiler,{target:'19'}]]})).code;
 const result=await build({stdin:{contents:await compile(entry,'pos-benefit-fixture.tsx'),resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,outdir:'fixture',format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'bounded-benefit-boundaries',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'tsx',resolveDir:process.cwd()}));api.onLoad({filter:/(?:owner-cart-benefits|visit-rewards|pos-gift-card)\.tsx$/},async args=>{const relative=args.path.replaceAll('\\','/').slice(process.cwd().replaceAll('\\','/').length+1);return{contents:await compile(before?old(relative):fs.readFileSync(args.path,'utf8'),args.path),loader:'tsx'};});}}]});
 return result.outputFiles.find(file=>file.path.endsWith('.js')).text;
}
test('actual compiled Owner controllers reduce hidden reads, repair expiry, retain drafts and still reconcile every checkout',{timeout:60000},async()=>{
 const bundles={before:await bundle(true),after:await bundle(false)},server=createServer((request,response)=>{response.setHeader('content-type','text/html');response.end('<div id="root"></div><script>'+bundles[request.url.includes('before')?'before':'after']+'</script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({headless:true,channel:'msedge'});
 try{
  const counts={};
  for(const mode of['before','after']){
   const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));await page.clock.install();await page.goto('http://127.0.0.1:'+server.address().port+'/'+mode);await page.clock.runFor(600);await page.waitForFunction(()=>typeof f.checkout==='function');await page.evaluate(()=>{f.calls=[];window.draftNode=document.querySelector('input')});
   await page.clock.runFor(30000);counts[mode]=await page.evaluate(()=>({reward:f.calls.filter(row=>row.domain==='reward').length,gift:f.calls.filter(row=>row.domain==='gift').length}));
   if(mode==='after'){
    assert.ok(counts.after.reward<=3);assert.ok(counts.after.gift<=3);
    await page.evaluate(()=>{f.calls=[];f.status='expired';f.expired=true});await page.clock.runFor(15001);assert.equal(await page.evaluate(()=>f.status),'open','hidden display expiry is repaired within a bounded poll');assert.ok(await page.evaluate(()=>f.calls.some(row=>row.domain==='gift'&&row.op==='sync')));
    await page.evaluate(()=>{f.calls=[];f.status='completed';f.revision++});await page.clock.runFor(15001);await page.evaluate(()=>{f.calls=[]});await page.clock.runFor(30001);assert.equal(await page.evaluate(()=>f.calls.filter(row=>row.domain==='gift'&&row.op==='sync').length),0,'unchanged completed receipt polling stays passive after its exact change hint settles');
    await page.evaluate(()=>{f.calls=[];f.configure({active:true,section:'gift'})});await page.clock.runFor(1);assert.ok(await page.evaluate(()=>f.calls.some(row=>row.domain==='gift')),'revealing panel checks immediately');assert.equal(await page.evaluate(()=>document.querySelector('input')===draftNode),true);
    await page.evaluate(()=>{f.status='open';f.expired=false;f.calls=[]});await page.clock.runFor(1201);await page.evaluate(()=>{f.calls=[]});await page.evaluate(()=>f.checkout());assert.ok(await page.evaluate(()=>f.calls.some(row=>row.domain==='gift'&&row.op==='sync')),'zero selected Gift amount still performs fresh checkout reconciliation');
   }
   assert.deepEqual(errors,[]);await page.close();
  }
  assert.ok(counts.before.reward>=10);assert.ok(counts.before.gift>=20);assert.ok(counts.after.reward<counts.before.reward);assert.ok(counts.after.gift<counts.before.gift);console.log('Controlled30s hidden-panel request counts '+JSON.stringify(counts));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
