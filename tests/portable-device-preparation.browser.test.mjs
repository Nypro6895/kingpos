import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {launchPortableTestBrowser} from './helpers/portable-test-browser.mjs';

const built=await build({stdin:{resolveDir:process.cwd(),loader:'ts',contents:"import{preparePortableDevice}from'./lib/portable-device-preparation';window.prepare=preparePortableDevice;"},bundle:true,write:false,format:'iife',platform:'browser'});
async function fixture(work,mode='normal'){
 let posts=0,gets=0;
 const server=createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(built.outputFiles[0].text);return;}
  if(req.url==='/api/pos/portable/device'){
   if(req.method==='POST'){
    posts++;if(mode==='hang-post')return;
    if(mode!=='blocked-cookies')res.setHeader('Set-Cookie',['prepared-device=1; HttpOnly; SameSite=Lax; Path=/']);
    res.setHeader('Content-Type','application/json');res.end('{"ok":true}');return;
   }
   gets++;if(mode==='hang-get')return;
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:mode!=='blocked-cookies'&&/prepared-device=1/.test(req.headers.cookie??'')}));return;
  }
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><div>Isolated device preparation QA</div><script src="/bundle.js"></script></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await launchPortableTestBrowser();
 try{const context=await browser.newContext();const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await work(page,context,()=>({posts,gets}));assert.deepEqual(errors,[]);}
 finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
async function holdOldPreparation(page){
 await page.evaluate(()=>{void navigator.locks.request('kingpos:prepare-portable-device',async()=>{window.oldLockHeld=true;await new Promise(resolve=>window.releaseOldLock=resolve);});});
 await page.waitForFunction(()=>window.oldLockHeld);
}
test('prepared browser can sign in while a suspended old preparation owns the cross-window lock',()=>fixture(async(page,context,counts)=>{
 await context.addCookies([{name:'prepared-device',value:'1',url:page.url(),httpOnly:true}]);await holdOldPreparation(page);
 assert.equal(await page.evaluate(()=>window.prepare(200).then(()=>'ready',e=>e.message)),'ready');
 assert.equal(counts().posts,0);assert.equal(await page.evaluate(()=>window.oldLockHeld),true);
 await page.evaluate(()=>window.releaseOldLock());
}));
test('queued preparation times out without stealing an old lock, then an explicit retry succeeds',()=>fixture(async(page,_context,counts)=>{
 await holdOldPreparation(page);const before=Date.now();const message=await page.evaluate(()=>window.prepare(150).then(()=>'unexpected',e=>e.message));
 assert.match(message,/timed out.*No sign-in was started/);assert.ok(Date.now()-before<2000);assert.equal(counts().posts,0);
 assert.equal(await page.evaluate(async()=>(await navigator.locks.query()).held.filter(x=>x.name==='kingpos:prepare-portable-device').length),1);
 await page.evaluate(()=>window.releaseOldLock());await page.evaluate(()=>window.prepare(2000));assert.equal(counts().posts,1);
}));
test('two fresh windows share one device preparation and verify received cookies before enrollment',()=>fixture(async(page,_context,counts)=>{
 await page.evaluate(()=>Promise.all([window.prepare(2000),window.prepare(2000)]));assert.equal(counts().posts,1);assert.ok(counts().gets>=4);
 await page.evaluate(()=>window.prepare(2000));assert.equal(counts().posts,1);
}));
test('cookie storage refusal becomes an actionable failure rather than a reload loop',()=>fixture(async(page,_context,counts)=>{
 const message=await page.evaluate(()=>window.prepare(1000).then(()=>'unexpected',e=>e.message));assert.match(message,/could not keep the device cookies/);assert.equal(counts().posts,1);
},'blocked-cookies'));
for(const mode of ['hang-get','hang-post'])test('hung '+mode+' cannot leave device preparation pending indefinitely',()=>fixture(async(page)=>{
 const before=Date.now();assert.match(await page.evaluate(()=>window.prepare(150).then(()=>'unexpected',e=>e.message)),/timed out/);assert.ok(Date.now()-before<2000);
},mode));
