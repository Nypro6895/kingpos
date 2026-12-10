import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const viewer='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',scope=viewer+':personal';
globalThis.window=new EventTarget();
globalThis.notificationPendingFixture={};
const fixture=()=>globalThis.notificationPendingFixture;
const modules={
 'react':'export const useEffect=()=>{};export const useMemo=f=>f();export const useSyncExternalStore=()=>{};',
 '@/lib/experience-resource-cache':'export const experienceResourceCache={stats:()=>({suspended:globalThis.notificationPendingFixture.suspended})};',
 '@/lib/notification-read-sync':`export const NOTIFICATIONS_SEED='seed',NOTIFICATIONS_REFRESH='refresh',NOTIFICATIONS_VIEWED='viewed',NOTIFICATIONS_COUNT='count';export const queueViewedNotification=()=>{};export const confirmedNotificationItems=x=>x;export const replayNativeNotificationCount=async()=>{};export const notificationReadState={count:()=>({count:globalThis.notificationPendingFixture.ledger}),identity:()=>({...globalThis.notificationPendingFixture.identity})};export const publishNotificationCount=(count,scope)=>globalThis.notificationPendingFixture.published.push({count,scope});`,
};
const source=readFileSync('lib/notification-client.ts','utf8');
const built=await build({stdin:{contents:source+'\nexport{createNotificationStore,listenForReset};',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'controlled-account-and-read-boundaries',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(modules,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:modules[args.path]}));}}]});
const module={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(module,module.exports,require);
const {createNotificationStore,listenForReset}=module.exports;
listenForReset();
let identityGeneration=0;
function setup(){Object.assign(fixture(),{identity:{viewerId:viewer,scope:'verified-A',generation:++identityGeneration,acknowledgementRevision:0},suspended:false,ledger:2,serverCount:2,published:[],requests:[]});globalThis.fetch=(_url,init)=>new Promise((resolve,reject)=>fixture().requests.push({signal:init.signal,captured:fixture().serverCount,resolve:(count,person=viewer)=>resolve(Response.json({scopeKey:person+':personal',unreadCount:count,items:[]})),reject}));const initial={previewItems:[],bookingNotifications:3,total:3};return {store:createNotificationStore(initial,scope),initial};}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('forced arrival during a captured old read queues one authoritative follow-up, coalescing a burst',async()=>{
 const {store,initial}=setup();const first=store.refresh(true);await tick();assert.equal(fixture().requests.length,1);
 fixture().serverCount=3;store.seed(initial,scope);for(let i=0;i<20;i++)assert.equal(store.refresh(true),first);
 fixture().requests[0].resolve(2);await first;await tick();assert.equal(fixture().requests.length,2);assert.equal(fixture().requests[1].captured,3);
 const followup=store.refresh(false);fixture().requests[1].resolve(3);await followup;await tick();assert.equal(store.snapshot().total,3);assert.equal(fixture().requests.length,2);store.dispose();
});
test('ordinary refresh calls during a flight do not schedule another read',async()=>{
 const {store}=setup();const first=store.refresh(true);await tick();for(let i=0;i<5;i++)assert.equal(store.refresh(false),first);fixture().requests[0].resolve(2);await first;await tick();assert.equal(fixture().requests.length,1);assert.equal(store.refresh(false),null);store.dispose();
});
test('an accepted current-account ACK discards its older response and still drains its explicit fresh request',async()=>{
 const {store}=setup();const first=store.refresh(true);await tick();fixture().identity.acknowledgementRevision++;fixture().ledger=1;store.count(1,scope);store.refresh(true);fixture().requests[0].resolve(2);await first;await tick();assert.deepEqual(fixture().published,[]);assert.equal(fixture().requests.length,2);const followup=store.refresh(false);fixture().requests[1].resolve(1);await followup;assert.equal(store.snapshot().total,1);assert.deepEqual(fixture().published.map(x=>x.count),[1]);store.dispose();
});
test('account or context generation changes discard a queued follow-up and never publish a late prior-person count',async()=>{
 for(const change of [()=>{fixture().identity={...fixture().identity,viewerId:other,generation:++identityGeneration};window.dispatchEvent(new Event('reylumi:experience-reset'));},()=>{fixture().identity.generation=++identityGeneration;},()=>window.dispatchEvent(new Event('reylumi:app-local-reset'))]){
  const {store}=setup();const first=store.refresh(true);await tick();store.refresh(true);change();fixture().requests[0].resolve(2);await first;await tick();assert.equal(fixture().requests.length,1);assert.deepEqual(fixture().published,[]);store.dispose();
 }
});
test('suspension and unmount clear pending intent; a later explicit active read remains possible',async()=>{
 const {store}=setup();const first=store.refresh(true);await tick();store.refresh(true);fixture().suspended=true;fixture().requests[0].resolve(2);await first;await tick();assert.equal(fixture().requests.length,1);assert.deepEqual(fixture().published,[]);fixture().suspended=false;const active=store.refresh(true);await tick();store.refresh(true);store.dispose();fixture().requests[1].resolve(3);await active;await tick();assert.equal(fixture().requests.length,2);assert.deepEqual(fixture().published,[]);
});
test('effect cleanup/reactivation uses a new controller and stale finally cannot clear the newer flight',async()=>{
 const {store}=setup();const old=store.refresh(true);await tick();store.refresh(true);const oldSignal=fixture().requests[0].signal;store.dispose();store.activate();const current=store.refresh(true);await tick();assert.equal(oldSignal.aborted,true);assert.equal(fixture().requests[1].signal.aborted,false);fixture().requests[0].resolve(9);await old;assert.equal(store.refresh(false),current);fixture().requests[1].resolve(3);await current;await tick();assert.equal(fixture().requests.length,2);assert.deepEqual(fixture().published.map(x=>x.count),[3]);assert.equal(store.snapshot().total,3);store.dispose();
});
test('an explicit queued force survives one failed read but a second failure does not create a retry loop',async()=>{
 const {store}=setup();const first=store.refresh(true);await tick();store.refresh(true);fixture().requests[0].reject(Error('Synthetic unavailable'));await first;await tick();assert.equal(fixture().requests.length,2);const followup=store.refresh(false);fixture().requests[1].reject(Error('Synthetic unavailable again'));await followup;await tick();await tick();assert.equal(fixture().requests.length,2);assert.deepEqual(fixture().published,[]);store.dispose();
});
test('a synchronous fetch failure releases the flight; an unrelated later force can retry once',async()=>{
 const {store}=setup();let calls=0;globalThis.fetch=()=>{calls++;throw Error('Synthetic synchronous failure');};await store.refresh(true);await tick();assert.equal(calls,1);await store.refresh(true);await tick();assert.equal(calls,2);store.dispose();
});
