import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';

const sizes=[...[[320,568],[360,800],[375,812],[390,844],[414,896],[430,932]].flatMap(([w,h])=>[[w,h],[h,w]]),
 [768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[900,650]];
const dir='artifacts/phone-access-ui';
const stubs={
 'next/navigation':'export const useRouter=()=>({refresh(){},push(){},replace(){}})',
 'next/link':'export default ({children,...props})=><a {...props}>{children}</a>',
 '@/components/overlay-dismissal':'export const useOverlayPortalHost=()=>document.body;export const useTransientOverlay=()=>{};',
 '@/components/workspace-language':'export const WorkspaceText=({text})=>text;export const useWorkspaceTranslation=()=>x=>x;',
 '@/components/time-zone-select':'export const TimeZoneSelect=()=>null',
 '@/components/salon-language-preferences':'export const LanguageSetting=()=>null',
 '@/app/my-place/staff-link-code-dialog':'export const StaffLinkCodeDialog=()=>null',
 '@/app/staff/staff-link-code-actions':'export const listStaffLinkCodeCandidates=()=>[]',
 './actions':'export const loadSignupHistoryAction=()=>({profiles:[]});export const finishSignupPhoneAction=()=>({redirectTo:"/activity"})',
 '@/app/account/phone-change-actions':`export async function authorizePhoneChangeAction(input){
  window.calls.push(input);
  if(input.command==='list'){
   const changed=window.calls.some(c=>c.purpose==='dispute'&&c.code==='123456');
   const paused=window.calls.some(c=>c.purpose==='lost'&&c.code==='123456');
   return {phone:changed?'+12125550123':'+12025550123',canReportLost:!paused,
    requests:[{state:changed?'disputed':'review',id:'case',suffix:'0123',incoming:true}]};
  }
  if(!input.code)return {error:null,challenge:'bound',sent:true};
  if(input.code!=='123456'||input.challenge!=='bound')return {error:'Incorrect code'};
  return {error:null,verified:true};
 }`,
 '@/app/account/actions':`export const getAccountAvatarUploadSessionAction=()=>null;
 export const updateAccountProfileAction=({phone})=>({phoneClaim:{status:'verification_required',normalizedPhone:phone,canSendOtp:true}});
 export const sendAccountPhoneVerificationOtpAction=async()=>({code:'phone_conflict',error:'This number needs review.'});
 export const verifyAccountPhoneOtpAction=async()=>{throw Error('Wrong purpose')};`,
};
test('actual signup and Profile require scoped proof and separate consent at all supported sizes', {timeout:210000}, async()=>{
 const out=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {SignupPhoneForm} from './app/signup/phone/signup-phone-form';
 import {AccountProfileEditor} from './app/account/account-profile-editor';
 window.calls=[];
 const user={id:'a',auth_user_id:'auth',email:'fixture12345678901234567890@example.invalid',phone:null,first_name:'Fixture',last_name:'One',display_name:'Fixture',timezone:'America/Chicago'};
 createRoot(document.getElementById('root')).render(location.pathname==='/profile'?
 <main className="settings-style settings-hub settings-compact-v2"><AccountProfileEditor user={user} createdAtLabel="2026" embedded phoneOnly/></main>:
 <main className="mx-auto w-full max-w-md px-5"><SignupPhoneForm initialPhone="+12025550123" initiallyVerified={false} nextPath="/activity" offerStaffLink={false}/></main>);`,
 resolveDir:process.cwd(),loader:'tsx'},write:false,outdir:'fixture',bundle:true,jsx:'automatic',
 define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_SUPABASE_URL':'""'},plugins:[{name:'local-only',setup(b){
  b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path],loader:'jsx',resolveDir:process.cwd()}));
 }}]});
 const globals=(await postcss([tailwind()]).process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css;
 const css=globals+'\n'+(await Promise.all(['components/settings-style.css','app/settings/settings-hub.css','app/settings/compact-settings.css'].map(p=>readFile(p,'utf8')))).join('\n')+'\n'+out.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const js=out.outputFiles.find(f=>f.path.endsWith('.js')).text;
 const server=createServer((req,res)=>{
  res.setHeader('Content-Type',req.url==='/ui.js'?'text/javascript':req.url==='/ui.css'?'text/css':'text/html');
  res.end(req.url==='/ui.js'?js:req.url==='/ui.css'?css:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/ui.css"><div id="root"></div><script src="/ui.js"></script>');
 });
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const url='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.TEST_BROWSER_PATH?{executablePath:process.env.TEST_BROWSER_PATH}:{channel:'chrome'})});
 await mkdir(dir,{recursive:true});
 const results=[];
 try {
  const page=await browser.newPage(), errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith(url))errors.push('Unexpected network request');});
  const button=name=>page.getByRole('button',{name,exact:true});
  for(const [width,height] of sizes){
   await page.setViewportSize({width,height});
   const check=async screen=>{
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const audit=await page.evaluate(()=>({
      overflow:document.documentElement.scrollWidth-innerWidth,
      cutoff:[...document.querySelectorAll('dialog,[role=dialog],details[open],input:not([type=file])')].filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.tagName),
      small:[...document.querySelectorAll('details button,details a,form button,form input,[role=dialog] button:not([aria-label]),[role=dialog] input')].filter(e=>e.offsetWidth&&e.offsetHeight<44).map(e=>e.textContent),
    }));
    if(audit.cutoff.length||audit.small.length||audit.overflow)await page.screenshot({path:dir+'/failure.png',fullPage:true});
    assert.deepEqual(audit,{overflow:0,cutoff:[],small:[]},JSON.stringify({width,height,screen,audit}));
    assert.deepEqual(errors,[]);
    if(width===390||width===1920)await page.screenshot({path:dir+'/'+screen+'-'+width+'.png',animations:'disabled'});
    results.push({width,height,screen});
   };
   await page.goto(url+'/signup');
   await button('Send email code').click();
   await page.getByLabel('Email code').fill('123456');
   await button('Verify account email').click();
   await button('Send verification code').click();
   await button('Send request code').click();
   await page.getByLabel('SMS request code').fill('012345');
   await button('Request release by SMS').click();
   await page.getByText('Incorrect code').waitFor();
   await check('request');
   await page.getByLabel('SMS request code').fill('123456');
   await button('Request release by SMS').click();
   await page.getByText(/Request received/).waitFor();
   assert.deepEqual(await page.evaluate(()=>window.calls.map(c=>c.purpose)),[undefined,undefined,'request','request','request']);
   await page.goto(url+'/profile');
   await page.locator('summary').click();
   await button('Dispute this request').click();
   await button('Send email code').click();
   await page.getByLabel('Email code').fill('123456');
   await check('dispute');
   await button('Dispute this request').click();
   await page.getByText(/Request updated/).waitFor();
   assert.ok(await page.evaluate(()=>window.calls.some(c=>c.requestId==='case'&&c.purpose==='dispute'&&c.code==='123456')));
   await page.getByText(/Contact paused/).waitFor();
   await button('Report a lost number').click();
   await button('Send email code').click();
   await page.getByLabel('Email code').fill('123456');
   await check('lost-replacement');
   await button('Report a lost number').click();
   await page.getByText(/Current phone/).waitFor({state:'detached'});
   assert.ok(await page.evaluate(()=>window.calls.some(c=>c.purpose==='lost'&&c.phone==='+12125550123'&&c.code==='123456')));
   await page.locator('summary').click();
   await page.getByLabel('Phone',{exact:true}).fill('+12025550123');
   await button('Save profile').click();
   await page.getByRole('dialog',{name:'Verify phone change'}).waitFor();
   await button('Send email code').click();
   await page.getByLabel('Email code').fill('123456');
   await check('profile-email');
   await button('Verify').click();
   await button('Save profile').click();
   await button('Send code').click();
   await button('Send request code').waitFor();
   await check('profile-conflict');
  }
  await writeFile(dir+'/results.json',JSON.stringify(results));
 } finally {await browser.close();server.close();}
});
