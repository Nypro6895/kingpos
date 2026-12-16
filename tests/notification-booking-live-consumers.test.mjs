import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url),turn=()=>new Promise(resolve=>setImmediate(resolve));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const context={scope:'verified-owner-scope',viewerId:id(1),salonId:id(10)};
const before='2026-12-16T10:00:00.000001Z',after='2026-12-16T10:00:00.000002Z',newer='2026-12-16T10:00:00.000003Z';
const receipt={...context,expectedUpdatedAt:before,committedBooking:{id:id(40),status:'confirmed',confirmationStatus:'confirmed',updatedAt:after}};
const hint=(extra={})=>({salonId:id(10),resource:'booking',ids:[id(40)],bookingUpdatedAt:after,...extra});
const modules={
 'react':`export const useRef=current=>({current});export const useEffect=callback=>globalThis.notificationLiveFixture.effects.push(callback);export const useCallback=callback=>callback;export const useSyncExternalStore=()=>0;`,
 './supabase/browser':`export const createSupabaseBrowserClient=()=>globalThis.notificationLiveFixture.supabase;`,
 './read-refresh-scheduler':`export const canAutomaticallyRefreshRead=()=>true;export const subscribeReadRefresh=callback=>{globalThis.notificationLiveFixture.wake.add(callback);return()=>globalThis.notificationLiveFixture.wake.delete(callback);};`,
};
const output=await build({stdin:{contents:`export{usePosResourceRefresh,subscribePosChanges}from'./lib/pos-workspace-sync';export{useLiveExperienceRefresh}from'./lib/use-live-experience-refresh';export{beginNotificationBookingCommit,publishNotificationBookingCommit}from'./lib/notification-booking-commit-client';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'scoped-realtime-transport',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(modules,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:modules[args.path]}));}}]});

function fixture(scope=context.scope){
 const previousWindow=globalThis.window,previousChannel=globalThis.BroadcastChannel;
 globalThis.window=new EventTarget();globalThis.BroadcastChannel=undefined;
 const effects=[],wake=new Set(),handlers=new Map(),reads={owner:[],staff:[]};
 const channel={on(_kind,filter,callback){handlers.set(filter.event,callback);return this;},subscribe(callback){callback('SUBSCRIBED');return this;}};
 globalThis.notificationLiveFixture={effects,wake,supabase:{channel:()=>channel,removeChannel:async()=>{}}};
 const module={exports:{}};new Function('module','exports','require',output.outputFiles[0].text)(module,module.exports,require);
 const api=module.exports;
 api.usePosResourceRefresh(id(10),'booking',async ids=>{reads.owner.push(ids);},{initialReconcile:false,snapshotAt:Date.now(),freshForMs:60_000,bookingCommitScope:scope});
 api.useLiveExperienceRefresh(id(10),['booking'],async()=>{reads.staff.push('read');},true,{freshForMs:60_000,bookingCommitScope:scope});
 const cleanups=effects.map(callback=>callback()).filter(Boolean);
 return{api,reads,send:payload=>handlers.get('workspace_changed')({payload}),close(){for(const cleanup of cleanups.reverse())cleanup();globalThis.window=previousWindow;globalThis.BroadcastChannel=previousChannel;delete globalThis.notificationLiveFixture;}};
}

test('actual owner/staff refresh hooks suppress the acknowledged transaction hint and retain other revisions/coarse repairs',async()=>{
 const f=fixture();try{
  const finish=f.api.beginNotificationBookingCommit({...context,bookingId:id(40),expectedUpdatedAt:before});
  f.send(hint());await wait(125);assert.deepEqual(f.reads,{owner:[],staff:[]},'pre-ack booking read is held briefly');
  assert.equal(f.api.publishNotificationBookingCommit(receipt),true);finish();await wait(125);assert.deepEqual(f.reads,{owner:[],staff:[]},'exact own version does not refresh retained lists');
  f.send(hint({bookingUpdatedAt:newer}));await wait(125);assert.deepEqual(f.reads,{owner:[[id(40)]],staff:['read']},'different actor/version still reconciles');
  f.send({salonId:id(10),source:'booking'});await wait(125);assert.equal(f.reads.owner.length,2);assert.equal(f.reads.owner[1],undefined);assert.equal(f.reads.staff.length,2,'legacy coarse hint cannot be suppressed');
  f.send(hint({bookingUpdatedAt:undefined}));await wait(125);assert.equal(f.reads.owner.length,3);assert.equal(f.reads.staff.length,3);
  f.send(hint({ids:[id(40),id(41)]}));await wait(125);assert.equal(f.reads.owner.length,4);assert.equal(f.reads.staff.length,4,'multi-booking hints retain full reconciliation');
  f.send(hint({salonId:id(11)}));await wait(125);assert.equal(f.reads.owner.length,4);assert.equal(f.reads.staff.length,4,'foreign-salon hints are discarded by the broker');
 }finally{f.close();}
});
test('other-scope consumers and failed commands reconcile; unmounted consumers discard delayed continuations',async()=>{
 const foreign=fixture('other-verified-scope');try{
  foreign.api.publishNotificationBookingCommit(receipt);foreign.send(hint());await wait(125);assert.equal(foreign.reads.owner.length,1);assert.equal(foreign.reads.staff.length,1);
 }finally{foreign.close();}
 const failed=fixture();try{
  const finish=failed.api.beginNotificationBookingCommit({...context,bookingId:id(40),expectedUpdatedAt:before});failed.send(hint());await turn();finish();await wait(125);assert.equal(failed.reads.owner.length,1);assert.equal(failed.reads.staff.length,1);
 }finally{failed.close();}
 const unmounted=fixture(),finish=unmounted.api.beginNotificationBookingCommit({...context,bookingId:id(40),expectedUpdatedAt:before});
 unmounted.send(hint());await turn();unmounted.close();finish();await wait(125);assert.deepEqual(unmounted.reads,{owner:[],staff:[]});
});
