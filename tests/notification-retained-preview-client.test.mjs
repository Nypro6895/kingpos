import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {build} from 'esbuild';

const id=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor=id(1),notice=id(2),salon=id(3),booking=id(4),scope='staff_verified_scope';
const compiled=(await build({entryPoints:['lib/notification-preview-client.ts'],bundle:true,write:false,platform:'node',format:'cjs'})).outputFiles[0].text;
function fixture() {
  const module={exports:{}}, calls=[],window=new EventTarget(),location=new URL('https://fixture.invalid/staff/appointments?date=2026-12-16#list');
  let handler;
  vm.runInNewContext(compiled,{module,exports:module.exports,crypto:webcrypto,window,location,URL,URLSearchParams,Headers,Request,Response,AbortController,DOMException,Uint8Array,Date,setTimeout,clearTimeout,
    fetch:async(url,options)=>{const call={url:String(url),headers:new Headers(options.headers),signal:options.signal};calls.push(call);return handler(call);}});
  const body=call=>({schemaVersion:2,viewerId:actor,requestBinding:{id:call.headers.get('x-reylumi-notification-request'),originScope:scope},
    scopeKey:actor+':manage:'+salon,authorizationScope:'target_server_authority',presentation:'popup',target:{workspaceId:'manage:'+salon,salonId:salon,recipientKind:'owner_manager'},
    item:{id:'app:'+notice,source:'app',title:'Fresh authorized appointment',body:'Private current summary',meta:'Just now',notificationType:'booking_change',
      booking:{id:booking,updatedAt:'2026-12-16T10:00:00.000001Z',recipientKind:'owner_manager',actionable:true},
      action:{type:'open-app',notificationId:notice,href:'/bookings?date=2026-12-16',workspaceId:'manage:'+salon}},
    destination:{href:'/bookings?date=2026-12-16',workspaceId:'manage:'+salon}});
  const headers=(call,extra={})=>({'etag':'"revision-one"','x-reylumi-notification-viewer':actor,'x-reylumi-notification-request':call.headers.get('x-reylumi-notification-request'),
    'x-reylumi-notification-origin-scope':call.headers.get('x-reylumi-notification-origin-scope'),...extra});
  handler=call=>Response.json(body(call),{headers:headers(call)});
  return {api:module.exports,calls,body,headers,setHandler:value=>{handler=value;},read:(extra={})=>module.exports.readRetainedNotificationPreview({id:notice,viewerId:actor,scope,signal:new AbortController().signal,...extra})};
}

test('a target-authorized Owner summary opens under the retained Staff scope with one bounded v2 read',async()=>{
  const f=fixture(),data=await f.read();assert.equal(data.target.workspaceId,'manage:'+salon);assert.equal(data.requestBinding.originScope,scope);
  assert.equal(f.calls.length,1);assert.equal(new URL(f.calls[0].url,'https://fixture.invalid').searchParams.get('v'),'2');
  assert.ok(f.calls[0].headers.get('x-reylumi-notification-request'));assert.equal(f.calls[0].headers.has('if-none-match'),false);
});
test('a cached body waits for a fresh correlated304; changed data replaces it with200',async()=>{
  const f=fixture();await f.read();let release;
  f.setHandler(call=>new Promise(resolve=>{release=()=>resolve(new Response(null,{status:304,headers:f.headers(call)}));}));
  let resolved=false;const pending=f.read().then(value=>{resolved=true;return value;});
  while(!release)await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(resolved,false);assert.equal(f.calls[1].headers.get('if-none-match'),'"revision-one"');release();
  assert.equal((await pending).item.title,'Fresh authorized appointment');
  f.setHandler(call=>Response.json({...f.body(call),item:{...f.body(call).item,title:'Changed appointment'}},{headers:f.headers(call,{'etag':'"revision-two"'})}));
  assert.equal((await f.read()).item.title,'Changed appointment');
});
test('revoked authority and foreign or malformed304 correlation never release a cached private body',async()=>{
  for(const denial of ['revoked','viewer','nonce','origin','etag']){
    const f=fixture();await f.read();f.setHandler(call=>denial==='revoked'?Response.json({error:'unavailable'},{status:404}):new Response(null,{status:304,headers:f.headers(call,{
      ...(denial==='viewer'?{'x-reylumi-notification-viewer':id(9)}:{}),...(denial==='nonce'?{'x-reylumi-notification-request':'stale-request'}:{}),
      ...(denial==='origin'?{'x-reylumi-notification-origin-scope':'other_scope'}:{}),...(denial==='etag'?{'etag':'"other"'}:{})})}));
    await assert.rejects(f.read(),error=>[404,409].includes(error.status));
  }
});
test('identity reset rejects a late ignored-abort result and removes conditional private-body state',async()=>{
  const f=fixture();await f.read();let release;
  f.setHandler(call=>new Promise(resolve=>{release=()=>resolve(Response.json(f.body(call),{headers:f.headers(call)}));}));
  const pending=f.read();while(!release)await new Promise(resolve=>setTimeout(resolve,0));
  f.api.resetRetainedNotificationPreviews();release();await assert.rejects(pending,error=>error.name==='AbortError');
  f.setHandler(call=>Response.json(f.body(call),{headers:f.headers(call)}));await f.read();assert.equal(f.calls.at(-1).headers.has('if-none-match'),false);
});
test('popup state retains the exact location and rejects malformed IDs, duplicate opens and late closes',()=>{
  const f=fixture();assert.equal(f.api.openRetainedNotificationPreview({id:notice,viewerId:actor,scope}),true);
  const first=f.api.getRetainedNotificationOpen();assert.equal(first.location,'/staff/appointments?date=2026-12-16#list');
  f.api.openRetainedNotificationPreview({id:notice.toUpperCase(),viewerId:actor,scope});assert.equal(f.api.getRetainedNotificationOpen(),first);
  f.api.openRetainedNotificationPreview({id:id(8),viewerId:actor,scope});f.api.closeRetainedNotificationPreview(first);assert.equal(f.api.getRetainedNotificationOpen().id,id(8));
  assert.equal(f.api.openRetainedNotificationPreview({id:'bad',viewerId:actor,scope}),false);f.api.resetRetainedNotificationPreviews();assert.equal(f.api.getRetainedNotificationOpen(),null);
});
