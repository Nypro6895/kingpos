import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {transformAsync} from '@babel/core';
import compiler from 'babel-plugin-react-compiler';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const context={scope:'v3:compiler-scoped-receipt',viewerId:id(1),salonId:id(10)};
const before='2026-12-16T10:00:00.000001Z',after='2026-12-16T10:00:00.000002Z';
const receipt={...context,expectedUpdatedAt:before,committedBooking:{id:id(40),status:'confirmed',confirmationStatus:'confirmed',updatedAt:after}};
const row={id:id(40),salon_id:id(10),updated_at:before,status:'pending',normalizedStatus:'pending',confirmation_status:'requested'};
const compile=(source,filename)=>transformAsync(source,{filename,babelrc:false,configFile:false,parserOpts:{plugins:['typescript','jsx']},plugins:[[compiler,{target:'19'}]]});

test('real React Compiler negative control freezes old revision memo; the actual selected snapshot hook updates retained pending rows',{timeout:30000},async()=>{
 const entry=`import React,{useMemo,useSyncExternalStore}from'react';import{createRoot}from'react-dom/client';import{createNotificationBookingCommitStore,useNotificationBookingCommits,publishNotificationBookingCommit,projectNotificationOwnerBookings}from'./lib/notification-booking-commit-client';
 const context=${JSON.stringify(context)},row=${JSON.stringify(row)},oldStore=createNotificationBookingCommitStore();
 // Exact previous hook: Babel removes the void revision from this memo's inputs.
 function useBefore(scope,viewerId,salonId){const revision=useSyncExternalStore(oldStore.subscribe,oldStore.getRevision,()=>0);return useMemo(()=>{void revision;return oldStore.select(scope,viewerId,salonId)},[scope,viewerId,salonId,revision]);}
 function Before(){const values=useBefore(context.scope,context.viewerId,context.salonId);return <output id="before">{projectNotificationOwnerBookings([row],values,'pending').bookings.length}</output>}
 function After(){const values=useNotificationBookingCommits(context.scope,context.viewerId,context.salonId);return <><output id="after">{projectNotificationOwnerBookings([row],values,'pending').bookings.length}</output><output id="count">{values.length}</output></>}
 window.publish=receipt=>{oldStore.publish(receipt);return publishNotificationBookingCommit(receipt)};window.reset=()=>{oldStore.clear();window.dispatchEvent(new Event('reylumi:experience-reset'))};createRoot(document.getElementById('root')).render(<><Before/><After/><input aria-label="Retained draft" defaultValue="Keep my draft"/></>);`;
 const transformed=await compile(entry,'notification-compiler-fixture.tsx');
 const bundled=await build({stdin:{contents:transformed.code,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'real-receipt-hook-compiler',setup(api){api.onLoad({filter:/notification-booking-commit-client\.ts$/},async args=>({contents:(await compile(readFileSync(args.path,'utf8'),args.path)).code,loader:'ts'}));}}]});
 const server=createServer((_request,response)=>{response.setHeader('content-type','text/html');response.end('<div id="root"></div><script>'+bundled.outputFiles[0].text+'</script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch({headless:true,channel:'msedge'});
 try{
  const page=await browser.newPage(),errors=[],consoleErrors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('#after').waitFor();assert.equal(await page.locator('#before').textContent(),'1');assert.equal(await page.locator('#after').textContent(),'1');
  const draft=page.getByRole('textbox',{name:'Retained draft'});await draft.fill('Unsaved appointment draft');await draft.evaluate(node=>{window.originalDraft=node;});
  assert.equal(await page.evaluate(receipt=>window.publish(receipt),receipt),true);await page.waitForFunction(()=>document.querySelector('#after').textContent==='0');
  assert.equal(await page.locator('#before').textContent(),'1','negative control reproduces the compiled stale memo despite a valid acknowledged receipt');assert.equal(await page.locator('#count').textContent(),'1');
  assert.equal(await draft.evaluate(node=>node===window.originalDraft),true);assert.equal(await draft.inputValue(),'Unsaved appointment draft');
  await page.evaluate(()=>window.reset());await page.waitForFunction(()=>document.querySelector('#count').textContent==='0');assert.equal(await page.locator('#after').textContent(),'1');
  assert.equal(await page.evaluate(receipt=>window.publish(receipt),receipt),true);await page.waitForFunction(()=>document.querySelector('#after').textContent==='0');
  assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[],'stable selected snapshots never trigger infinite-store-snapshot render loops');
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
});
