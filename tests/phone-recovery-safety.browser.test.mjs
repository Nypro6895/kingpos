import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

test('actual MFA, recovery, support and deletion help controls across required viewports', {timeout:180000}, async()=>{
 const stubs={
  'next/link': 'import React from "react";export default function Link({children,...props}){return <a {...props}>{children}</a>}',
  'next/navigation':'export const useRouter=()=>({push:path=>window.destination=path,replace:path=>window.destination=path,refresh(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);',
  '@/components/workspace-language':'import React from "react";export const WorkspaceText=({text})=><>{text}</>;export const useWorkspaceTranslation=()=>x=>x;',
  '@/app/pos/portable/touch-keyboard':'export const PortableTouchKeyboard=()=>null;',
  '@/app/pos/portable/device-input-settings':'export const DeviceInputSettingsButton=()=>null;',
  '@/app/account-recovery/actions':'export const redeemRecoveryCodeAction=async input=>{window.calls.push(Object.fromEntries(input));if(window.scenario==="pending")return new Promise(resolve=>window.finish=()=>resolve({error:null,message:"If the account and recovery code match, a recovery case has been sent for support review."}));if(window.scenario==="error")return {error:"Account recovery is temporarily unavailable. Please try again later."};return {error:null,message:"If the account and recovery code match, a recovery case has been sent for support review."};};',
  '@/app/settings/login-security/actions': ['beginPhoneMfaEnrollmentAction','beginTotpEnrollmentAction','changeAccountPasswordAction','createRecoveryRequestAction','disableMfaFactorAction','generateRecoveryCodesAction','logOutAllSessionsAction','logOutCurrentSessionAction','removeTrustedDeviceAction','revokeLoginSessionAction','secureMyAccountAction','trustCurrentDeviceAction','updateLoginSecurityPreferencesAction','verifyPhoneMfaEnrollmentAction','verifyTotpEnrollmentAction'].map(name=>`export const ${name}=async()=>({error:null});`).join('\n'),
 };
 const contents=`import React from 'react';import{createRoot}from'react-dom/client';
 import{LoginForm}from'./app/login/login-form';import{AccountRecoveryForm}from'./app/account-recovery/account-recovery-form';
 import{ContactSupportForm}from'./app/(legal)/contact-support/contact-form';import{AccountDeletionRecoveryPanel}from'./app/account-deletion/recovery/recovery-panel';
 import{LoginSecurityPanel}from'./app/settings/login-security/login-security-panel';import{SettingsChildPages}from'./app/settings/settings-child-pages';
 window.calls=[];window.scenario='success';window.currentMethod='phone';
 const phone='10000000-0000-4000-8000-000000000001',totp='10000000-0000-4000-8000-000000000002';
 const challenge=()=>({challengeId:'20000000-0000-4000-8000-000000000001',factorId:window.currentMethod==='phone'?phone:totp,factorType:window.currentMethod,phone:window.currentMethod==='phone'?'0123':null,methods:[{factorId:phone,factorType:'phone',phone:'0123'},{factorId:totp,factorType:'totp',phone:null}]});
 window.fetch=async(url,options={})=>{window.calls.push({url,body:options.body instanceof FormData?Object.fromEntries(options.body):options.body?JSON.parse(options.body):null,headers:options.headers});
  if(url==='/api/auth/mfa/challenge'&&options.method==='GET')return Response.json({continuationId:'a'.repeat(64)});
  if(window.scenario==='error')return Response.json({error:'Verification is temporarily unavailable.'},{status:503});
  if(url==='/api/auth/mfa/challenge'){window.currentMethod=options.headers['X-Reylumi-Mfa-Factor']===totp?'totp':'phone';return Response.json({mfa:challenge()})}
  if(url==='/api/auth/mfa/verify')return Response.json({redirectTo:'/explore'});
  if(url==='/api/contact-support')return Response.json({ok:true,reference:'FIXTURE',acknowledgement:'unavailable',conversationUrl:'/support/guest/fixture'});
  throw Error('Unexpected request');};
 const mode=new URLSearchParams(location.search).get('mode');
 const overview={account:{email:'original@example.invalid',phone:'+15035550123',id:'original',status:'active',lastLoginAt:null},activity:[],currentRequest:{},currentSessionId:null,dataUnavailableReason:null,mfa:{factors:[{id:phone,factorType:'phone',status:'verified',phone:'+15035550123',friendlyName:'SMS'},{id:totp,factorType:'totp',status:'verified',phone:null,friendlyName:'Authenticator'}],currentLevel:'aal2',nextLevel:'aal2',unavailableReason:null},preferences:{recoveryEmail:null,recoveryPhone:null,loginAlertsEnabled:true,smsLoginAlertsEnabled:false},recoveryCodes:{total:0,unused:0,used:0},recoveryRequests:[],sessions:[],smsLoginAlerts:{configured:false,provider:'twilio'},trustedDevices:[]};
 createRoot(document.getElementById('root')).render(mode==='deletion'?<AccountDeletionRecoveryPanel recovery={null}/>:<main className='mx-auto w-full max-w-2xl px-5 py-8'><section className='rounded-2xl border border-border-subtle bg-white p-5'><h1 className='text-2xl font-semibold'>{mode==='mfa'?'Sign in securely':mode==='support'?'Contact Support':mode==='security'?'Login Security':'Recover account'}</h1>{mode==='security'?<SettingsChildPages><LoginSecurityPanel overview={overview} contactEditor={<label className='grid gap-2'>Account phone editor<input className='!min-h-11 w-full' defaultValue='+15035550123'/></label>}/></SettingsChildPages>:mode==='mfa'?<LoginForm resumeMfa/>:mode==='support'?<ContactSupportForm recovery initialIssue='pending-deletion'/>:<AccountRecoveryForm initialIssue='lost-mfa'/>}</section></main>);`;
 const bundle=await build({stdin:{contents,loader:'tsx',resolveDir:process.cwd()},outdir:'fixture',bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-boundaries',setup(api){for(const name of Object.keys(stubs))api.onResolve({filter:new RegExp('^'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')},()=>({path:name,namespace:'fixture'}));api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'tsx',resolveDir:process.cwd()}));}}]});
 const css=(await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(bundle.outputFiles.find(file=>file.path.endsWith('.js')).text)}else if(req.url==='/fixture.css'){res.setHeader('content-type','text/css');res.end(css+'\n'+bundle.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n'))}else{res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>')}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const output='artifacts/phone-recovery-safety-ui';await mkdir(output,{recursive:true});const results=[];
 const matrix=[[320,900],[360,900],[375,812],[390,844],[414,896],[430,932],[900,320],[900,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,900],[1366,900],[1440,900],[1920,1080],[900,650]];
 const url=mode=>`http://127.0.0.1:${server.address().port}/?mode=${mode}`;
 try{
  for(const mode of ['mfa','recovery','support','deletion','security'])for(const [width,height]of matrix){
   const page=await browser.newPage({viewport:{width,height}}),errors=[];
   page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text())});
   await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
   await page.goto(url(mode));await page.getByRole('heading',{level:1}).waitFor();
   if(mode==='mfa')await page.getByRole('button',{name:'Use authenticator app',exact:true}).waitFor();
   if(mode==='security'){await page.getByRole('button',{name:'Account phone',exact:false}).click();await page.getByRole('button',{name:'Manage account phone',exact:true}).click();await page.getByRole('dialog',{name:'Manage account phone',exact:true}).waitFor();await page.getByLabel('Account phone editor',{exact:true}).waitFor();}
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${mode} ${width}`);
   for(const control of await page.locator(mode==='security'?'[role=dialog] button,[role=dialog] input':'button,input:not([type=hidden]):not([name=website]),select,textarea').all()){
    const box=await control.boundingBox();assert.ok(box&&box.height>=44,`${mode} control height ${width} ${await control.textContent()} ${JSON.stringify(box)}`);assert.ok(box.x>=-1&&box.x+box.width<=width+1,`${mode} control bounds ${width}`);
   }
   if([320,390,820,1366].includes(width))await page.screenshot({path:`${output}/${mode}-${width}x${height}.png`,fullPage:true});
   assert.deepEqual(errors,[]);results.push({mode,width,height,noHorizontalOverflow:true,controlsAtLeast44px:true,consoleErrors:0});await page.close();
  }
  const page=await browser.newPage({viewport:{width:320,height:568}});await page.goto(url('mfa'));
  await page.getByRole('button',{name:'Use authenticator app',exact:true}).click();await page.getByText('Use the 6-digit code from your authenticator app.',{exact:true}).waitFor();
  await page.getByLabel('Security code',{exact:true}).fill('123456');await page.evaluate(()=>window.scenario='error');
  await page.getByRole('button',{name:'Use SMS to *** *** 0123',exact:true}).click();await page.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel('Security code',{exact:true}).inputValue(),'123456');assert.equal(await page.getByText('Use the 6-digit code from your authenticator app.',{exact:true}).count(),1);
  await page.evaluate(()=>window.scenario='success');await page.getByRole('button',{name:'Verify and log in',exact:true}).click();await page.waitForFunction(()=>window.destination==='/explore');
  await page.goto(url('recovery'));await page.getByLabel('Account email or profile phone',{exact:true}).fill('original@example.invalid');await page.getByLabel('Recovery code',{exact:true}).fill('RL-EXAMPLEA-EXAMPLEB');await page.getByLabel('Safe contact email',{exact:true}).fill('safe@example.invalid');
  await page.evaluate(()=>window.scenario='pending');await page.getByRole('button',{name:'Submit recovery case',exact:true}).click();await page.getByRole('button',{name:'Submitting...',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Submitting...',exact:true}).isDisabled(),true);
  await page.evaluate(()=>window.finish());await page.getByRole('status').waitFor();assert.equal(await page.evaluate(()=>window.calls[0].access_issue),'lost-mfa');
  await page.locator('#recovery_issue').selectOption('pending-deletion');assert.match(await page.getByRole('link',{name:'Contact support without signing in',exact:true}).getAttribute('href'),/issue=pending-deletion/);
  await page.goto(url('support'));await page.getByLabel('Your name').fill('Person');await page.getByLabel('Email address',{exact:false}).fill('safe@example.invalid');await page.getByLabel('How can we help?',{exact:false}).fill('I lost access before my scheduled deletion date.');await page.getByRole('button',{name:'Send to support',exact:true}).click();await page.getByRole('heading',{name:'Message received'}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls[0].body.accessIssue),'pending-deletion');assert.equal(await page.getByRole('link',{name:'Open your support conversation',exact:true}).count(),1);await page.close();
  await writeFile(`${output}/results.json`,JSON.stringify({passed:true,results,functional:['enrolled TOTP switch','provider failure preserves current method and typed code','MFA verify original account','recovery pending disabled','generic submitted state','issue-specific support link','urgent assistance issue preserved','private support conversation'],limits:['Real React controls and project Tailwind styles; isolated synthetic provider/action boundaries only.','No production network, emails or SMS. Chromium viewport checks are not physical touch/keyboard, Windows Electron or native iOS acceptance.']},null,2));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
});
