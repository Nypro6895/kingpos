import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const output='artifacts/booking-account-continuity-r2-20261210/gift-browser',mobile='a'.repeat(64);
mkdirSync(output,{recursive:true});
let browser,server,origin,hostedHtml;
const results=[];
before(async()=>{
  const bundle=await build({entryPoints:['tests/fixtures/gift-approval-browser-entry.tsx'],bundle:true,write:false,outdir:'fixture',platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'}});
  const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text,css=bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text??'';
  hostedHtml=(session={})=>'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{font:14px Arial;margin:0}button,input{font:inherit}'+css+'</style></head><body><div id="root"></div><script>window.process={env:{NODE_ENV:"development"}};window.__giftFixtureSession='+JSON.stringify(session)+';</script><script>'+js+'</script></body></html>';
  server=createServer((req,res)=>{
    if(req.url==='/fixture.js'){res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(js);}
    if(req.url==='/fixture.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(css);}
    if(req.url?.startsWith('/api/')){res.writeHead(500);return res.end('A mocked API escaped the isolated browser fixture');}
    res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>*{box-sizing:border-box}body{font-family:Arial,sans-serif;margin:0;background:#faf8f5;color:#252525}button,input{font:inherit}</style></head><body><div id="root"></div><script>window.process={env:{NODE_ENV:"development"}};</script><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,executablePath:process.env.TEST_BROWSER_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
});
after(async()=>{
  await browser?.close();if(server)await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
  writeFileSync(output+'/results.json',JSON.stringify({actualComponents:['CustomerGiftCards','VisitGiftCards','GiftCheckoutFallback'],actualComponentCss:true,boundaries:['Synthetic Gift transport/network only','Loopback Chrome harness; no production, provider, real customer or wallet','Synthetic HTTPS destination uses the same actual components; no external requests','SQL, API, ledger and financial invariants tested separately','Chromium responsive matrix; not physical-device or Safari acceptance'],results},null,2)+'\n');
});

test('browser fallback preserves the HTTPS mobile fragment and requires an explicit fresh confirmation',{timeout:30000},async t=>{
  const page=await open(t,'/wallet#mobile='+mobile);
  await page.evaluate(()=>window.giftApprovalBrowserFixture.setTotal(7500));await page.getByRole('button',{name:'Confirm for this ticket',exact:true}).click();await total(page).waitFor();
  const expected='https://reylumi.com/gift-cards#mobile='+mobile;
  await page.context().route('https://reylumi.com/gift-cards',route=>route.fulfill({status:200,contentType:'text/html',body:hostedHtml({total:7500,revision:1})}));
  const popupEvent=page.waitForEvent('popup');await page.getByRole('link',{name:'Open this checkout online',exact:true}).click();const popup=await popupEvent;
  await popup.getByRole('button',{name:'Confirm for this ticket',exact:true}).waitFor();assert.equal(popup.url(),expected);await popup.getByText('Ticket total $75.00',{exact:true}).waitFor();
  assert.equal((await approvals(popup)).length,0);await popup.getByRole('button',{name:'Confirm for this ticket',exact:true}).click();await popup.getByText('Gift card authorized. Staff will finish your payment.',{exact:true}).waitFor();
  const sent=await approvals(popup);assert.equal(sent.length,1);assert.equal(sent[0].args.expectedTotal,7500);assert.equal(sent[0].args.expectedRevision,1);await popup.close();
});

test('expired checkout offers new QR recovery without a stale online-confirmation link',{timeout:30000},async t=>{
  const page=await open(t,'/wallet#mobile='+mobile);
  await page.evaluate(()=>{const f=window.giftApprovalBrowserFixture;f.setTotal(7500);f.session.status='expired';f.session.expires=new Date(Date.now()-1000).toISOString();});
  await page.getByRole('button',{name:'Confirm for this ticket',exact:true}).click();await page.getByText(/Ask the salon to reopen gift cards/).waitFor();
  assert.equal(await page.getByRole('link',{name:'Open this checkout online',exact:true}).count(),0);assert.equal((await approvals(page)).length,1);assert.equal(await page.getByRole('button',{name:'Confirm for this ticket',exact:true}).isDisabled(),true);
});

const phoneSizes=[[320,740],[360,800],[375,812],[390,844],[414,896],[430,932]];
const viewports=[...phoneSizes.flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...[ [768,1024],[820,1180],[1024,1366] ].flatMap(([width,height])=>[{width,height},{width:height,height:width}]),...[ [1280,800],[1366,768],[1440,900],[1920,1080],[800,600] ].map(([width,height])=>({width,height}))];
test('actual Gift fallback controls fit the required phone tablet desktop and small-window matrix',{timeout:120000},async t=>{
  for(const viewport of viewports)for(const mode of ['wallet','visit'])await t.test(`${mode} ${viewport.width}x${viewport.height}`,async current=>{
    const page=await open(current,mode==='wallet'?'/wallet#mobile='+mobile:'/visit',viewport);
    await page.evaluate(()=>window.giftApprovalBrowserFixture.setTotal(7500));await page.getByRole('button',{name:mode==='wallet'?'Confirm for this ticket':'Use up to $25.00',exact:true}).click();
    const link=page.getByRole('link',{name:'Open this checkout online',exact:true});await link.waitFor();assert.equal(await link.getAttribute('href'),'https://reylumi.com/gift-cards#mobile='+mobile);
    const bounds=await link.boundingBox();assert.ok(bounds.height>=44&&bounds.width>=44,JSON.stringify(bounds));assert.ok(bounds.x>=0&&bounds.x+bounds.width<=viewport.width+1,JSON.stringify(bounds));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'No horizontal clipping');
    if([[320,740],[390,844],[820,1180],[800,600],[1280,800]].some(([w,h])=>w===viewport.width&&h===viewport.height))await page.screenshot({path:`${output}/${mode}-fallback-${viewport.width}x${viewport.height}.png`,fullPage:true});
    await page.evaluate(()=>{Object.assign(window,{__reylumiAppLocalContext:{version:1,nonce:'synthetic-nonce',scopeEpoch:1,generation:'synthetic-generation'},__reylumiAppLocalTransport:{request:async request=>{window.giftApprovalBrowserFixture.handoffs??=[];window.giftApprovalBrowserFixture.handoffs.push(request);return{ok:true};}}});});
    await link.click();await page.waitForFunction(()=>window.giftApprovalBrowserFixture.handoffs?.length===1);
    const handed=await page.evaluate(()=>window.giftApprovalBrowserFixture.handoffs[0]);assert.equal(handed.kind,'online');assert.equal(handed.args.path,'/gift-cards#mobile='+mobile);assert.equal((await approvals(page)).length,1,'Opening online never repeats approval');
  });
});
async function open(t,path,viewport={width:390,height:844}){
  const context=await browser.newContext({viewport,hasTouch:viewport.width<1100}),page=await context.newPage(),errors=[],consoleErrors=[],external=[];
  page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(external.push(route.request().url()),route.abort('blockedbyclient')));
  t.after(async()=>{results.push({name:t.name,calls:await page.evaluate(()=>window.giftApprovalBrowserFixture?.calls??[]).catch(()=>[]),errors,consoleErrors,external});await context.close();assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);assert.deepEqual(external,[]);});
  await page.goto(origin+path);await page.waitForFunction(()=>window.giftApprovalBrowserFixture);
  if(path.startsWith('/wallet'))await page.getByRole('button',{name:'Confirm for this ticket',exact:true}).waitFor();
  else{await page.getByRole('button',{name:'Use gift card',exact:true}).click();await page.getByRole('button',{name:'Use up to $25.00',exact:true}).waitFor();}
  return page;
}
const approvals=page=>page.evaluate(()=>window.giftApprovalBrowserFixture.calls.filter(call=>['approve','gift-approve'].includes(call.op)));
const tick=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const total=page=>page.getByText(/Ticket total(?: after rewards:)?\s*\$75\.00/);

for(const mode of ['wallet','visit'])test(`actual ${mode} confirmation carries the displayed $25 quote, refreshes changed $75 and waits for another click`,{timeout:30000},async t=>{
  const page=await open(t,mode==='wallet'?'/wallet#mobile='+mobile:'/visit');
  const button=()=>page.getByRole('button',{name:mode==='wallet'?'Confirm for this ticket':'Use up to $25.00',exact:true});
  await page.evaluate(()=>window.giftApprovalBrowserFixture.setTotal(7500));await button().click();
  await page.getByRole('alert').filter({hasText:'Checkout changed'}).waitFor().catch(async()=>{await page.getByText(/Checkout changed\. Refresh/).waitFor();});
  await total(page).waitFor();await tick(page);
  let calls=await approvals(page);assert.equal(calls.length,1);assert.equal(calls[0].args.expectedTotal,2500);assert.equal(calls[0].args.expectedRevision,0);assert.equal(calls[0].args.expectedSessionId,'00000000-0000-4000-8000-000000000001');
  await page.screenshot({path:`${output}/${mode}-changed-review-390.png`,fullPage:true});
  const retry=page.getByRole('button',{name:mode==='wallet'?'Confirm for this ticket':'Use up to $75.00',exact:true});await retry.click();
  await page.getByText(mode==='wallet'?'Gift card authorized. Staff will finish your payment.':'$75.00 gift card authorized for this ticket.',{exact:true}).waitFor();
  calls=await approvals(page);assert.equal(calls.length,2);assert.equal(calls[1].args.expectedTotal,7500);assert.equal(calls[1].args.expectedRevision,1);
});

for(const mode of ['wallet','visit'])test(`actual ${mode} busy confirmation suppresses a second physical click and does not automatically retry a lost reply`,{timeout:30000},async t=>{
  const page=await open(t,mode==='wallet'?'/wallet#mobile='+mobile:'/visit');
  await page.evaluate(()=>{window.giftApprovalBrowserFixture.holdApprovals=true;window.giftApprovalBrowserFixture.loseNextApprovalReply=true;});
  const button=page.getByRole('button',{name:mode==='wallet'?'Confirm for this ticket':'Use up to $25.00',exact:true});const box=await button.boundingBox();await button.click();
  await page.waitForFunction(()=>window.giftApprovalBrowserFixture.approvals.length===1);assert.equal(await button.isDisabled(),true);
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);await tick(page);assert.equal((await approvals(page)).length,1);
  await page.evaluate(()=>window.giftApprovalBrowserFixture.releaseApprovals());
  await page.getByText(/Synthetic connection interrupted after approval/).waitFor();
  await page.getByText(mode==='wallet'?'Gift card authorized. Staff will finish your payment.':'$25.00 gift card authorized for this ticket.',{exact:true}).waitFor();
  await tick(page);assert.equal((await approvals(page)).length,1,'Refreshing a lost reply must not submit another confirmation');
});

test('personal polling cannot replace the displayed quote while confirmation is in flight',{timeout:30000},async t=>{
  const page=await open(t,'/visit');
  await page.evaluate(()=>{const f=window.giftApprovalBrowserFixture;f.holdReads=true;f.poll();});
  await page.waitForFunction(()=>window.giftApprovalBrowserFixture.reads.length===1);
  await page.evaluate(()=>{window.giftApprovalBrowserFixture.holdApprovals=true;});
  const button=page.getByRole('button',{name:'Use up to $25.00',exact:true});await button.click();
  await page.waitForFunction(()=>window.giftApprovalBrowserFixture.approvals.length===1);
  await page.evaluate(()=>{const f=window.giftApprovalBrowserFixture;f.releaseReads({session:{...f.session,total:6500,revision:99},cards:[f.card]});f.poll();});
  await tick(page);assert.equal(await page.getByRole('button',{name:'Use up to $25.00',exact:true}).isVisible(),true);assert.equal(await page.getByText('$65.00',{exact:true}).count(),0);
  const calls=await approvals(page);assert.equal(calls.length,1);assert.equal(calls[0].args.expectedTotal,2500);assert.equal(calls[0].args.expectedRevision,0);
  assert.equal(await page.evaluate(()=>window.giftApprovalBrowserFixture.calls.filter(call=>call.op==='gift-load').length),2,'Polling must pause during confirmation');
  await page.evaluate(()=>window.giftApprovalBrowserFixture.releaseApprovals());await page.getByText('$25.00 gift card authorized for this ticket.',{exact:true}).waitFor();
  await page.screenshot({path:output+'/visit-inflight-poll-390.png',fullPage:true});
});
