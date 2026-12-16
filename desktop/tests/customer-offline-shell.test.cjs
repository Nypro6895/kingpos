'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs'),{tmpdir}=require('node:os'),{join}=require('node:path');
const {OfflineShell}=require('../offline-shell.cjs');
const codec={encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()};
test('Customer shell stages its actual isolated route and never falls back to the employee POS root',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'portable-customer-shell-'));let offline=false;const paths=[];
 const shell=new OfflineShell(directory,codec,'https://fixture.invalid',async request=>{paths.push(new URL(request.url).pathname);if(offline)throw Error('Offline');return new Response('<div data-desktop-customer-shell><script src="/_next/static/fixture.js"></script></div>',{headers:{'content-type':'text/html'}});},{screenOnly:true,authorized:scope=>scope==='exact-screen'});
 try{
  await shell.prepare('exact-screen');assert.equal(shell.cached('/pos/portable'),null);assert.ok(shell.cached('/pos/portable/display'));assert.ok(shell.cached('/_next/static/fixture.js'));
  offline=true;const before=paths.length,response=await shell.handle(new Request('https://fixture.invalid/pos/portable/display',{headers:{Accept:'text/html'}}));assert.equal(response.status,200);assert.equal(paths.length,before,'exact Customer shell opens locally without a network wait');assert.match(await response.text(),/data-desktop-customer-shell/);
  await assert.rejects(shell.handle(new Request('https://fixture.invalid/pos/portable',{headers:{Accept:'text/html'}})),/Offline/);
 }finally{shell.close();rmSync(directory,{recursive:true,force:true});}
});
test('local-first POS requires exact admitted authority and a bare route; fresh handoff and API requests reach server',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'portable-pos-shell-'));let allowed=true,calls=0;
 const shell=new OfflineShell(directory,codec,'https://fixture.invalid',async request=>{calls++;return new Response(new URL(request.url).pathname==='/pos/portable'?'<main data-portable-pos-shell></main>':'live',{headers:{'content-type':'text/html'}});},{authorized:(scope,authority)=>allowed&&scope==='salon:key'&&authority?.generation==='G1'});
 try{
  await shell.prepare('salon:key');shell.setMeta('authority',{generation:'G1'});const before=calls;
  await shell.handle(new Request('https://fixture.invalid/pos/portable',{headers:{Accept:'text/html'}}));assert.equal(calls,before);
  await shell.handle(new Request('https://fixture.invalid/pos/portable?portable_handoff=new',{headers:{Accept:'text/html'}}));assert.equal(calls,before+1);
  await shell.handle(new Request('https://fixture.invalid/api/pos/portable/operations'));assert.equal(calls,before+2);
  allowed=false;await shell.handle(new Request('https://fixture.invalid/pos/portable',{headers:{Accept:'text/html'}}));assert.equal(calls,before+3);
 }finally{shell.close();rmSync(directory,{recursive:true,force:true});}
});
test('locked Customer reload never serves a previously serialized receipt before hydration',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'portable-customer-lock-'));let authorized=true,calls=0;
 const shell=new OfflineShell(directory,codec,'https://fixture.invalid',async()=>{calls++;return new Response('<div data-desktop-customer-shell>old private receipt</div>',{headers:{'content-type':'text/html'}});},{screenOnly:true,authorized:()=>authorized,blockedDocument:()=>'<main data-desktop-customer-welcome>Welcome</main>'});
 try{await shell.prepare('customer-scope');authorized=false;const before=calls;const response=await shell.handle(new Request('https://fixture.invalid/pos/portable/display',{headers:{Accept:'text/html'}}));assert.equal(calls,before);assert.match(await response.text(),/Welcome/);assert.equal((await shell.handle(new Request('https://fixture.invalid/pos/portable/display',{headers:{Accept:'text/html'}}))).headers.get('cache-control'),'no-store');assert.ok(shell.cached('/pos/portable/display'),'queued native cache is preserved but inaccessible while locked');}
 finally{shell.close();rmSync(directory,{recursive:true,force:true});}
});

test('same-ID generation change retires HTML and fences a pending old capture while preserving immutable app files and cookies',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'portable-pos-generation-'));let generation='G1',release,pending=false,offline=false;
 const shell=new OfflineShell(directory,codec,'https://fixture.invalid',async request=>{
  if(offline)throw Error('Offline');
  if(new URL(request.url).pathname.startsWith('/_next/'))return new Response('immutable app');
  const value=generation;if(pending)await new Promise(resolve=>{release=resolve;});
  return new Response('<main data-portable-pos-shell data-generation="'+value+'"><script src="/_next/static/app.js"></script></main>',{headers:{'content-type':'text/html'}});
 },{authorized:(scope,authority)=>scope==='salon:key'&&authority?.generation==='G2'});
 try{
  await shell.prepare('salon:key');shell.setMeta('authority',{scope:'salon:key',generation:'G1'});shell.setMeta('cookie:private',{fixture:'kept'});
  shell.setMeta('prepared',null);pending=true;const oldCapture=shell.prepare('salon:key');while(!release)await new Promise(resolve=>setImmediate(resolve));
  shell.retireAuthority();generation='G2';pending=false;release();await oldCapture;
  assert.equal(shell.cached('/pos/portable'),null,'old in-flight HTML cannot repopulate the new authority');
  assert.equal(shell.meta('authority'),null);assert.equal(shell.meta('prepared'),null);assert.deepEqual(shell.meta('cookie:private'),{fixture:'kept'});assert.ok(shell.cached('/_next/static/app.js'));
  await shell.prepare('salon:key');shell.setMeta('authority',{scope:'salon:key',generation:'G2'});offline=true;
  assert.match(await (await shell.handle(new Request('https://fixture.invalid/pos/portable',{headers:{Accept:'text/html'}}))).text(),/data-generation="G2"/);
  const reopened=new OfflineShell(directory,codec,'https://fixture.invalid',async()=>{throw Error('Offline');},{authorized:(scope,authority)=>scope==='salon:key'&&authority?.generation==='G2'});
  try{assert.match(await (await reopened.handle(new Request('https://fixture.invalid/pos/portable',{headers:{Accept:'text/html'}}))).text(),/data-generation="G2"/,'a newly opened SQLite shell restores the exact prepared generation without a network');}finally{reopened.close();}
 }finally{shell.close();rmSync(directory,{recursive:true,force:true});}
});
