import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);

test('Attention API validates owner, salon, account, CSRF and exact selection; exposes no financial or queue mutation',async()=>{
 const salon='00000000-0000-4000-8000-000000000011',viewer='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000051';
 const fixture={context:{user:{id:viewer},currentSalon:{id:salon},currentMembership:{role:'owner'}},calls:[]};globalThis.attentionApiFixture=fixture;
 const stubs={
  '@/lib/current-context':`export const getCurrentBusinessContext=async()=>globalThis.attentionApiFixture.context;export const isOwnerMembership=m=>m?.role==='owner';`,
  '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>({rpc:async(name,args)=>{globalThis.attentionApiFixture.calls.push({name,args});return{data:{snapshotId:'${id}',count:62},error:null}}});`,
  '@/lib/owner-financial-attention':`export const readOwnerFinancialAttention=async()=>({items:[],total:0});`,
 };
 try{
  const bundled=await build({entryPoints:['app/api/owner-attention/route.ts'],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'stubs',setup(b){b.onResolve({filter:/^@\/lib\/(current-context|supabase\/server|owner-financial-attention)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:stubs[a.path]}));}}]});
  const module={exports:{}};new Function('require','module','exports',bundled.outputFiles[0].text)(require,module,module.exports);
  const post=async(body,origin='https://fixture.invalid')=>{const request=new Request('https://fixture.invalid/api/owner-attention',{method:'POST',headers:{'content-type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(body)});request.nextUrl=new URL(request.url);return module.exports.POST(request);};
  const valid={salonId:salon,viewerId:viewer,op:'selection',requestId:id};
  assert.equal((await post(valid,null)).status,403);assert.equal((await post(valid,'https://other.invalid')).status,403);assert.equal((await post(null)).status,400);
  fixture.context.user=null;assert.equal((await post(valid)).status,401);fixture.context.user={id:viewer};
  fixture.context.currentMembership={role:'manager'};assert.equal((await post(valid)).status,403);fixture.context.currentMembership={role:'owner'};
  assert.equal((await post({...valid,salonId:id})).status,409);assert.equal((await post({...valid,viewerId:id})).status,409);
  assert.equal(fixture.calls.length,0,'No RPC before boundary validation');
  const selection=await post(valid);assert.equal(selection.status,200);assert.equal(selection.headers.get('cache-control'),'private, no-store');assert.deepEqual(fixture.calls.at(-1),{name:'owner_attention_create_selection',args:{p_salon:salon,p_request:id}});
  const ignore={...valid,op:'ignore-selection',snapshotId:id,all:true,items:[]};assert.equal((await post(ignore)).status,200);assert.equal(fixture.calls.at(-1).name,'owner_attention_ignore_selection');
  assert.equal((await post({...ignore,all:false})).status,400);assert.equal((await post({...ignore,items:[{key:'ticket',revision:'wrong'}]})).status,400);
  const count=fixture.calls.length;assert.equal((await post({...valid,op:'review_closing',item:'closing:day'})).status,400);assert.equal(fixture.calls.length,count);
  assert.equal((await post({...valid,op:'ignore-waiting',visitId:id,revision:'a'.repeat(32)})).status,200);assert.equal(fixture.calls.at(-1).name,'owner_waiting_ignore_reminder');
  assert.equal((await post({...valid,op:'undo',operationId:id})).status,200);assert.equal(fixture.calls.at(-1).name,'owner_attention_undo');
  const request=new Request('https://fixture.invalid/api/owner-attention?salonId='+salon+'&page=0&page=1');request.nextUrl=new URL(request.url);assert.equal((await module.exports.GET(request)).status,400);
  assert.ok(fixture.calls.every(call=>['owner_attention_create_selection','owner_attention_ignore_selection','owner_waiting_ignore_reminder','owner_attention_undo'].includes(call.name)));
 }finally{delete globalThis.attentionApiFixture;}
});
