import assert from 'node:assert/strict';import test from 'node:test';import{build}from'esbuild';
const output=await build({entryPoints:['lib/notification-viewed-queue.ts'],bundle:true,platform:'node',format:'esm',write:false});
const{createNotificationViewedQueue}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('retry retains failed IDs, emits only server acknowledgements and fences delayed old-account responses',async()=>{
 const calls=[],acks=[];let fail=true,finish;
 const queue=createNotificationViewedQueue({delay:1,retryDelays:[1],available:()=>true,send:async(ids,signal)=>{calls.push(ids);if(fail){fail=false;throw Error('offline');}return{ids:[ids[0],'not-requested'],unreadCount:3,scopeKey:'person:workspace'}},acknowledge:result=>acks.push(result)});
 queue.enqueue('one');queue.enqueue('two');await wait(35);
 assert.deepEqual(calls,[['one','two'],['one','two']]);assert.deepEqual(acks[0].ids,['one']);
 queue.enqueue('one');await wait(10);assert.equal(calls.length,2,'confirmed IDs are not sent repeatedly');queue.reset();
 const guarded=createNotificationViewedQueue({delay:1,available:()=>true,send:(ids,signal)=>new Promise(resolve=>{finish=resolve}),acknowledge:result=>acks.push(result)});
 guarded.enqueue('old');await wait(8);guarded.reset();finish({ids:['old']});await wait(8);assert.equal(acks.length,1,'account reset rejects late data');guarded.reset();
});
