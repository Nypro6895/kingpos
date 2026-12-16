import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {build} from 'esbuild';

const actor='40000000-0000-4000-8000-000000000001',notice='40000000-0000-4000-8000-000000000002',salon='40000000-0000-4000-8000-000000000003';
const bundle=(await build({stdin:{contents:"export{installAppLocalPersonalHttpClient}from'./lib/app-local-personal-http-client';export{readRetainedNotificationPreview}from'./lib/notification-preview-client';",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'native-host-boundary',setup(api){api.onResolve({filter:/app-local-host$/},()=>({path:'host',namespace:'fixture'}));api.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const getAppLocalHost=()=>globalThis.nativeHost;'}));}}]})).outputFiles[0].text;
function fixture(){
 const module={exports:{}},calls=[],original=[],context={module,exports:module.exports,crypto:webcrypto,location:new URL('reylumi://app/notifications'),URL,URLSearchParams,Headers,Request,Response,AbortController,DOMException,Uint8Array,Date,setTimeout,clearTimeout};
 let scope='native_staff_scope',hold;
 context.window=context;context.fetch=async(...args)=>{original.push(args);throw Error('Unexpected raw/custom-scheme fetch');};
 context.nativeHost={isNative:true,read:async(name,args,options)=>{
  calls.push({name,args,options});if(hold)await hold;
  const payload={schemaVersion:2,viewerId:actor,requestBinding:{id:args.requestId,originScope:args.originScope},scopeKey:actor+':manage:'+salon,authorizationScope:'fresh_sql_target',presentation:'popup',target:{workspaceId:'manage:'+salon,salonId:salon,recipientKind:'owner_manager'},
   item:{id:'app:'+notice,source:'app',title:'Native authorized summary',body:null,meta:'Just now',action:{type:'open-app',notificationId:notice,href:'/bookings',workspaceId:'manage:'+salon}},destination:{href:'/bookings',workspaceId:'manage:'+salon}};
  return{schemaVersion:1,status:200,scope:options.scope,etag:'outer-nonce-specific',updatedAt:Date.now(),data:{status:args.ifNoneMatch?304:200,body:args.ifNoneMatch?'':JSON.stringify(payload),headers:{'content-type':'application/json',etag:'"current"','x-reylumi-notification-viewer':actor,'x-reylumi-notification-request':args.requestId,'x-reylumi-notification-origin-scope':args.originScope}}};
 }};
 vm.runInNewContext(bundle,context);context.module.exports.installAppLocalPersonalHttpClient(()=>scope);
 return{calls,original,context,api:module.exports,setScope:value=>{scope=value;},hold:value=>{hold=value;},read:()=>module.exports.readRetainedNotificationPreview({id:notice,viewerId:actor,scope,signal:new AbortController().signal})};
}
test('native retained popup bridges nonce/origin/conditional version and preserves fresh inner304 proof headers',async()=>{
 const f=fixture();assert.equal((await f.read()).item.title,'Native authorized summary');assert.equal((await f.read()).item.title,'Native authorized summary');
 assert.equal(f.calls.length,2);assert.equal(f.calls[0].name,'http.notifications.preview');assert.equal(f.calls[0].args.v,'2');
 assert.equal(f.calls[1].args.ifNoneMatch,'"current"');assert.equal(f.calls[1].args.originScope,'native_staff_scope');assert.notEqual(f.calls[0].args.requestId,f.calls[1].args.requestId);
 assert.equal(f.calls[1].options.etag,undefined,'Outer transport must not discard correlated inner304 headers');assert.deepEqual(f.original,[]);
});
test('native outer denial reaches the fixed hosted fallback but transport failures remain retryable',async()=>{
 for(const status of [400,401,403,404,409,503]){
  const f=fixture();f.context.nativeHost.read=async()=>{throw Object.assign(new Error('No envelope'),{status})};
  await assert.rejects(f.read(),err=>err.status===status && (status!==503 || err.kind==='network'));
  assert.deepEqual(f.original,[]);
 }
});
test('native account/scope change during a preview read rejects the old private response',async()=>{
 const f=fixture();let release;f.hold(new Promise(resolve=>{release=resolve;}));const pending=f.read();while(!f.calls.length)await new Promise(resolve=>setTimeout(resolve,0));
 f.setScope('different_scope');release();await assert.rejects(pending);assert.deepEqual(f.original,[]);
});
test('native preview rejects duplicate filters and mismatched origin scope before reaching the host',async()=>{
 const f=fixture();const headers={'x-reylumi-notification-request':'request-nonce-123','x-reylumi-notification-origin-scope':'wrong_scope'};
 await assert.rejects(f.context.fetch('/api/notifications/preview?id='+notice+'&v=2',{headers}));
 headers['x-reylumi-notification-origin-scope']='native_staff_scope';await assert.rejects(f.context.fetch('/api/notifications/preview?id='+notice+'&v=2&v=2',{headers}));assert.equal(f.calls.length,0);
});
