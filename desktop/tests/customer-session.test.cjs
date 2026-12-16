'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {NativeCustomerSession,nativeProof,customerDisplayBounds,assertNativeWorkspace,assertNativeStorage}=require('../customer-session.cjs');
const key='00000000-0000-4000-8000-000000000010',salon='00000000-0000-4000-8000-000000000001',generation='00000000-0000-4000-8000-000000000030',station='00000000-0000-4000-8000-000000000040';
const authority={scope:salon+':'+key,generation};
function fixture(){
 let saved=null,offline=false,locked=false,denied=false;const requests=[],changes=[],cookies=[];
 const options={origin:'https://local.invalid',store:{read:()=>saved,write:value=>{saved=JSON.parse(JSON.stringify(value));}},cookies:async()=>[{name:'kingpos-portable-pos-key-id',value:key},{name:'reylumi-portable-device-secret',value:'a'.repeat(64)},...(locked?[{name:'kingpos-portable-local-lock',value:'1'}]:[])],lockCookie:async()=>{locked=true;},clearCustomer:async()=>cookies.push(null),setCustomer:async value=>cookies.push(value),confirmTransfer:async()=>false,changed:value=>changes.push(value),fetch:async(url,request)=>{
  requests.push({url,request});if(offline)throw Error('Offline');const input=JSON.parse(request.body);
  assert.equal(request.headers['X-Reylumi-Native-Proof'],nativeProof(options.origin,request.body,'a'.repeat(64)));
  if(denied)return Response.json({error:'Replaced'},{status:401});
  return Response.json(input.action==='enroll'?{kind:'ready',workstationId:station,generation:3,salonId:salon}:{ok:true});
 }};
 return{options,create:()=>new NativeCustomerSession(options),requests,cookies,changes,offline(value){offline=value;},denied(value){denied=value;},unlockCookie(){locked=false;},get saved(){return saved;}};
}
test('native open delegates only Customer credentials, no raw device secret or Customer cookie reaches screen state',async()=>{
 const f=fixture(),session=f.create();await session.admit(authority);await session.customer();assert.match(f.cookies.at(-1),new RegExp('^'+station+'\\.[a-f0-9]{64}$'));
 const publicState=JSON.stringify(session.publicState());assert.equal(publicState.includes('secret'),false);assert.equal(publicState.includes('a'.repeat(64)),false);assert.equal(session.publicState().locked,false);
 const request=f.requests.at(-1);assert.equal(request.request.redirect,'error');assert.equal(request.url,'https://local.invalid/api/pos/portable/native-customer');assert.equal(JSON.stringify(request).includes('owner-cookie'),false);
});
test('offline logout persists lock and an exact-generation exit without losing Customer or draft stores; retry drains once',async()=>{
 const f=fixture(),session=f.create();await session.admit(authority);await session.customer();f.offline(true);await session.lock(authority);await new Promise(r=>setTimeout(r,10));
 const state=session.publicState();assert.equal(state.locked,true);assert.equal(state.exitPending,true);assert.equal(state.customer.workstationId,station);
 const reopened=f.create();await assert.rejects(reopened.admit(authority),/passcode/);await assert.rejects(reopened.customer(),/Sign in/);assert.equal(f.saved.exit.authority.generation,generation);
 f.offline(false);await reopened.flushExit();assert.equal(reopened.publicState().exitPending,false);const count=f.requests.length;await reopened.flushExit();assert.equal(f.requests.length,count);
});
test('only existing unlocked authority can resume offline; explicit server denial fences old authority',async()=>{
 const f=fixture(),session=f.create();await session.admit(authority);await session.customer();f.offline(true);assert.equal((await f.create().admit(authority)).locked,false);
 await assert.rejects(f.create().admit({...authority,generation:'00000000-0000-4000-8000-000000000031'}),/Offline/);
 f.offline(false);f.denied(true);await session.admit(authority);await new Promise(r=>setTimeout(r,10));assert.equal(session.publicState().locked,true,'a confirmed background denial fences the exact admitted generation');
});
test('proof includes origin, route and exact generation/body; monitor preference survives hotplug and metrics changes',()=>{
 const body=JSON.stringify({generation});assert.notEqual(nativeProof('https://a.invalid',body,'a'.repeat(64)),nativeProof('https://b.invalid',body,'a'.repeat(64)));assert.notEqual(nativeProof('https://a.invalid',body,'a'.repeat(64)),nativeProof('https://a.invalid',body+' ','a'.repeat(64)));
 const primary={id:1,workArea:{x:0,y:0,width:1440,height:900}},second={id:2,workArea:{x:-1024,y:0,width:1024,height:768}},third={id:3,workArea:{x:1440,y:0,width:1920,height:1080}};
 const matching=()=>primary;
 assert.equal(customerDisplayBounds([primary,second,third],{},3,matching).displayId,3);
 assert.deepEqual(customerDisplayBounds([primary,second],{},3,matching).bounds,second.workArea);
 assert.equal(customerDisplayBounds([primary],{},3,matching).secondary,false);
 assert.equal(customerDisplayBounds([primary,second,third],{},3,matching).displayId,3);
});
test('native storage and queue IPC deny locked/cross-ID work but keep prior generation recovery readable after same-ID admission',()=>{
 const state={locked:false,authority,legacyTokens:['retired-allowed-token']};
 const key='kingpos:portable-draft:v1:'+authority.scope+':desktop:old-generation';
 assert.doesNotThrow(()=>assertNativeWorkspace(state,authority.scope));assert.doesNotThrow(()=>assertNativeStorage(state,key,'get'));assert.doesNotThrow(()=>assertNativeStorage(state,key,'set'));
 const other=salon+':00000000-0000-4000-8000-000000000011';
 assert.throws(()=>assertNativeWorkspace(state,other),/Unlock/);assert.throws(()=>assertNativeStorage(state,'kingpos:parked-tickets:v1:'+other,'get'),/another POS/);
 const legacy='kingpos:portable-draft:v1:'+salon+':retired-allowed-token:native';
 assert.doesNotThrow(()=>assertNativeStorage(state,legacy,'get'));assert.throws(()=>assertNativeStorage(state,legacy,'set'),/another POS/);
 state.locked=true;for(const method of ['get','set','remove'])assert.throws(()=>assertNativeStorage(state,key,method),/Unlock/);assert.throws(()=>assertNativeWorkspace(state,authority.scope),/Unlock/);
 state.locked=false;state.authority={...authority,generation:'00000000-0000-4000-8000-000000000031'};assert.doesNotThrow(()=>assertNativeStorage(state,key,'get'),'old source bytes remain recoverable by this same POS ID');
});
