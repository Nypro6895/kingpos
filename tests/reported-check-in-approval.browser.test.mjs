import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('actual check-in approval UI handles explicit consent, stale reads, account changes and responsive states', {timeout:180000}, async()=>{
 const contents=`import React from'react';import{createRoot}from'react-dom/client';import{ReportedCheckInApprovalClient}from'./components/check-in/reported-check-in-approval-client';import{WorkspaceLanguageProvider}from'./components/workspace-language';
  window.calls=[];window.intervalCallbacks=[];const originalSetInterval=window.setInterval;window.setInterval=(fn,ms,...args)=>ms===3000?(window.intervalCallbacks.push(fn),9000+window.intervalCallbacks.length):originalSetInterval(fn,ms,...args);window.tick=()=>window.intervalCallbacks.forEach(fn=>fn());
  window.clockOffset=0;const originalNow=Date.now;Date.now=()=>originalNow()+window.clockOffset;
  window.serverAttempt={id:'${id(1)}',status:new URLSearchParams(location.search).get('status')||'pending',expiresAt:new Date(Date.now()+180000).toISOString(),requestedAt:new Date().toISOString(),salonName:new URLSearchParams(location.search).has('sample')?'Sample Nails':'Synthetic Nail Studio with a long salon name for small screens'};
  window.fetch=async(url,options={})=>{const method=options.method||'GET';const body=options.body?JSON.parse(options.body):null;window.calls.push({url,method,body});
   if(window.failRead&&method==='GET')return Response.json({ok:false},{status:403});
   if(method==='GET'){const snapshot={...window.serverAttempt};if(window.holdGet)return new Promise(resolve=>window.finishGet=()=>resolve(Response.json({ok:true,attempt:snapshot})));return Response.json({ok:true,attempt:snapshot});}
   if(window.losePost){window.losePost=false;throw Error('Synthetic lost reply');}
   const result={...window.serverAttempt,status:body.accept?'approved':'declined'};window.serverAttempt=result;
   if(window.loseAcceptedPost){window.loseAcceptedPost=false;throw Error('Synthetic accepted reply lost');}
   if(window.holdPost)return new Promise(resolve=>window.finishPost=()=>resolve(Response.json({ok:true,attempt:result})));
   return Response.json({ok:true,attempt:result});};
  createRoot(document.getElementById('root')).render(<WorkspaceLanguageProvider enabled={new URLSearchParams(location.search).get('lang')==='vi'} portableEnabled={false} expiresAt={null}><ReportedCheckInApprovalClient attemptId='${id(1)}' viewerId='${id(2)}'/></WorkspaceLanguageProvider>);`;
 const built=await build({stdin:{contents,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,outdir:'fixture',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'language-framework-context-only',setup(b){b.onResolve({filter:/^(next\/navigation|@\/components\/salon-language-context)$/},a=>({path:a.path,namespace:'language-context'}));b.onLoad({filter:/.*/,namespace:'language-context'},a=>({contents:a.path==='next/navigation'?`export const usePathname=()=>location.pathname;`:`export const useSalonLanguage=()=>null;`,loader:'js'}));}}]});
 const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(js);}else if(req.url==='/fixture.css'){res.setHeader('Content-Type','text/css');res.end(css);}else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#fbf9f7;color:#353432;font-family:Arial,sans-serif}button{font-family:inherit}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_PATH??'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
 const output='artifacts/reported-check-in-automation/approval-ui';await mkdir(output,{recursive:true});const results=[];
 async function open(width=390,height=844,status='pending',query=''){
  const page=await browser.newPage({viewport:{width,height}}),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():(external.push(route.request().url()),route.abort()));
  await page.goto(origin+'/?status='+status+query);await page.getByRole('heading',{name:query.includes('sample=')?'Sample Nails':'Synthetic Nail Studio with a long salon name for small screens'}).waitFor();
  if(query.includes('lang=vi'))await page.waitForFunction(()=>document.documentElement.lang==='vi');
  return {page,errors,external};
 }
 async function verifyClose(view,name){assert.deepEqual(view.errors,[],name);assert.deepEqual(view.external,[],name);await view.page.close();}
 try{
  const matrix=[[320,740],[360,800],[375,812],[390,844],[414,896],[430,932],[740,320],[800,360],[812,375],[844,390],[896,414],[932,430],[768,1024],[1024,768],[820,1180],[1180,820],[1024,1366],[1366,1024],[1280,800],[1366,768],[1440,900],[1920,1080],[800,600]];
  for(const [width,height]of matrix){const view=await open(width,height),{page}=view;
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   for(const control of await page.locator('button,a').all()){const box=await control.boundingBox();assert.ok(box.height>=44&&box.width>=44,`${width} touch target`);}
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),0,'opening is read only');
   await page.screenshot({path:`${output}/pending-${width}x${height}.png`,fullPage:true});results.push({scenario:'pending',width,height,minimumTouchTarget:44,overflow:false,errors:[]});await verifyClose(view,'matrix');
  }
  for(const status of ['approved','declined','expired','cancelled','completed']){const view=await open(320,740,status),{page}=view;
   assert.equal(await page.getByRole('button',{name:'Yes, it’s me',exact:true}).count(),0);
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),0);
   if(status==='approved'){await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();assert.equal(await page.getByText('Your check-in is complete.',{exact:true}).count(),0);}
   await page.screenshot({path:`${output}/${status}-320.png`,fullPage:true});results.push({scenario:status,width:320,height:740});await verifyClose(view,status);
  }
  for(const language of ['en','vi']){const view=await open(390,844,'pending','&sample=1&lang='+language),{page}=view;
   await page.getByRole('button',{name:language==='vi'?'Đó là tôi':'Yes, it’s me',exact:true}).waitFor();
   await page.getByRole('button',{name:language==='vi'?'Không phải tôi':'Not me',exact:true}).waitFor();
   assert.equal(await page.getByRole('heading',{name:'Sample Nails',exact:true}).count(),1,'salon name is never translated');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.screenshot({path:`${output}/sample-nails-${language}-390.png`,fullPage:true});
   await page.getByRole('button',{name:language==='vi'?'Đó là tôi':'Yes, it’s me',exact:true}).click();
   await page.getByText(language==='vi'?'Đã ghi nhận xác nhận của bạn. Quay lại màn hình salon để hoàn tất check-in.':'Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);
   results.push({scenario:'actual-language-provider-'+language+'-sample-salon',width:390,height:844});await verifyClose(view,'language '+language);
  }
  {const view=await open(),{page}=view;await page.evaluate(()=>window.holdPost=true);await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();
   await page.getByRole('button',{name:'Saving response…',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Not me',exact:true}).isDisabled(),true);
   await page.evaluate(()=>document.querySelector('button').click());assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);
   await page.evaluate(()=>window.finishPost());await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();
   await page.evaluate(()=>{window.serverAttempt.status='completed';window.tick();});await page.getByText('Your check-in is complete.',{exact:true}).waitFor();results.push({scenario:'approve-then-terminal-completion-doubleclick-fenced'});await verifyClose(view,'approve');}
  {const view=await open(),{page}=view;await page.getByRole('button',{name:'Not me',exact:true}).click();await page.getByText('You marked this request as not yours. The salon screen cannot use this approval.').waitFor();assert.equal(await page.evaluate(()=>window.calls.find(c=>c.method==='POST').body.accept),false);results.push({scenario:'explicit-decline'});await verifyClose(view,'decline');}
  {const view=await open(),{page}=view;await page.evaluate(()=>window.losePost=true);await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();await page.getByRole('alert').waitFor();
   assert.equal(await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').count(),0);
   const first=await page.evaluate(()=>window.calls.find(c=>c.method==='POST').body.requestId);await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();
   assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').at(-1).body.requestId),first);results.push({scenario:'lost-response-explicit-retry-stable-id'});await verifyClose(view,'retry');}
  {const view=await open(),{page}=view;await page.evaluate(()=>window.loseAcceptedPost=true);await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();await page.getByRole('alert').waitFor();await page.getByRole('button',{name:'Refresh request',exact:true}).click();await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);results.push({scenario:'lost-success-refresh-no-replay'});await verifyClose(view,'lost success');}
  {const view=await open(),{page}=view;await page.evaluate(()=>{window.holdGet=true;window.tick();});await page.waitForFunction(()=>typeof window.finishGet==='function');
   await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();await page.evaluate(()=>window.finishGet());await page.waitForTimeout(50);await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();results.push({scenario:'old-poll-cannot-replace-response'});await verifyClose(view,'stale GET');}
  {const view=await open(),{page}=view;await page.evaluate(()=>{window.holdGet=true;window.serverAttempt.status='approved';window.tick();});await page.waitForFunction(()=>typeof window.finishGet==='function');const reads=await page.evaluate(()=>window.calls.filter(c=>c.method==='GET').length);
   await page.evaluate(()=>{for(let n=0;n<8;n++)window.tick();});assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='GET').length),reads);await page.evaluate(()=>window.finishGet());await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').waitFor();results.push({scenario:'slow-poll-single-flight-no-starvation'});await verifyClose(view,'single flight');}
  {const view=await open(),{page}=view;await page.evaluate(()=>window.holdPost=true);await page.getByRole('button',{name:'Yes, it’s me',exact:true}).click();await page.waitForFunction(()=>typeof window.finishPost==='function');await page.evaluate(()=>{window.dispatchEvent(new CustomEvent('reylumi:app-local-context',{detail:{context:{authenticated:true,viewerId:'${id(9)}'}}}));window.finishPost();});
   await page.getByText('Your account changed. Reopen notifications to review this request.').waitFor();assert.equal(await page.getByText('Synthetic Nail Studio with a long salon name for small screens',{exact:true}).count(),0);assert.equal(await page.getByText('Your approval is recorded. Return to the salon screen to finish check-in.').count(),0);results.push({scenario:'account-switch-fences-late-post-and-clears-contact'});await verifyClose(view,'scope');}
  {const view=await open(),{page}=view;await page.evaluate(()=>{window.clockOffset=240000;window.tick();});await page.getByText('This request expired. Ask the salon to start again.').waitFor();assert.equal(await page.getByRole('button',{name:'Yes, it’s me',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),0);results.push({scenario:'local-expiry-no-confirm'});await verifyClose(view,'expiry');}
  {const view=await open(),{page}=view;await page.evaluate(()=>{window.failRead=true;window.tick();});await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('button',{name:'Yes, it’s me',exact:true}).count(),0);await page.evaluate(()=>window.failRead=false);await page.getByRole('button',{name:'Refresh request',exact:true}).click();await page.getByRole('button',{name:'Yes, it’s me',exact:true}).waitFor();results.push({scenario:'authorization-loss-clears-action-then-explicit-refresh'});await verifyClose(view,'auth loss');}
  await writeFile(`${output}/results.json`,JSON.stringify({passed:true,results,limits:['Actual React client and CSS; synthetic same-origin transport only.','No customer data, real check-in, production/provider requests or physical iOS acceptance.','Native notification route separately tested against pinned build113 navigation source.']},null,2));
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
