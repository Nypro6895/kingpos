import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const state=globalThis.notificationRouteBoundaryFixture={calls:[],signedIn:true,unavailable:false,headerUnavailable:false,owner:true};
const dependencies={
  '@/lib/supabase/server':`const s=globalThis.notificationRouteBoundaryFixture;export const getAccessTokenFromRequest=async()=> 'header.'+Buffer.from(JSON.stringify({session_id:'${id(90)}'})).toString('base64url')+'.signature';export async function createAuthenticatedSupabaseServerClient(){s.calls.push({boundary:'client'});if(s.unavailable)throw Error('Unavailable');if(!s.signedIn)return null;return{rpc:async(name,args)=>{s.calls.push({name,args});return{data:name==='current_public_user_id'?'${id(1)}':name==='reylumi_account_session_state'?{allowed:true,registered:true,session_id:'${id(92)}'}:name==='mark_visible_notifications'?args.p_ids:{ok:true},error:null}}}}`,
  '@/lib/current-context':`const s=globalThis.notificationRouteBoundaryFixture;export const getCurrentBusinessContext=async()=>({user:s.signedIn?{id:'${id(1)}'}:null,currentSalon:{id:'${id(10)}'},currentMembership:{owner:s.owner},currentWorkspace:{id:'workspace-a'},workspaceOptions:[]});export const isOwnerMembership=m=>m.owner;export const isSalonStaffContext=()=>false;`,
  'next/headers':`const s=globalThis.notificationRouteBoundaryFixture;export const headers=async()=>new Headers(s.headerUnavailable?{'x-reylumi-auth-unavailable':'1'}:{});export const cookies=async()=>({get:()=>({value:'${id(91)}'})});`,
  '@supabase/supabase-js':`export function createClient(){const s=globalThis.notificationRouteBoundaryFixture;return{rpc:async(name,args)=>{s.calls.push({name,args});return{data:{ok:true},error:null}}}}`,
  '@/lib/notification-center':`export const loadNotificationPage=async()=>({items:[],unreadCount:3,cursor:null});export const loadNotificationDigest=async()=>({items:[],unreadCount:0,cursor:null});export const readAccountNotificationPage=loadNotificationPage;`,
  '@/lib/workspace-pending':`export function getAppNotificationScopeForContext(){throw Error('Legacy blanket mark-all is outside this visible-row fixture')}`,
  '@/lib/owner-financial-attention':`export function readOwnerFinancialAttention(){throw Error('Read-only API not invoked in mutation boundary fixture')}`,
};
async function load(entry){
  const result=await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'canonical-io-only',setup(api){api.onResolve({filter:/.*/},args=>Object.hasOwn(dependencies,args.path)?{path:args.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:dependencies[args.path],loader:'js'}));}}]});
  const module={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(module,module.exports,require);return module.exports;
}
const routes=[
  {name:'preferences',url:'/api/notifications/preferences',maximum:8192,api:await load('app/api/notifications/preferences/route.ts')},
  {name:'notifications',url:'/api/notifications',maximum:64000,api:await load('app/api/notifications/route.ts')},
  {name:'attention',url:'/api/owner-attention',maximum:128000,api:await load('app/api/owner-attention/route.ts')},
  {name:'devices',url:'/api/notifications/devices',maximum:4096,api:await load('app/api/notifications/devices/route.ts')},
];
const request=(route,body,options={})=>new Request('https://reylumi.com'+route.url,{method:options.method??'POST',headers:{origin:options.origin??'https://reylumi.com','content-type':'application/json',...options.headers},body:typeof body==='string'?body:JSON.stringify(body)});
function reset(){state.calls.length=0;state.signedIn=true;state.unavailable=false;state.headerUnavailable=false;state.owner=true;}

test('all four actual notification mutations reject another origin before touching body or identity',async()=>{
  for(const route of routes){reset();const input=request(route,{}, {origin:'https://untrusted.invalid'});let accessed=false;
    const fenced=new Proxy(input,{get(target,key){if(['body','json','text','arrayBuffer'].includes(key)){accessed=true;throw Error('Body must not be accessed')}const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
    assert.equal((await route.api.POST(fenced)).status,403,route.name);assert.equal(accessed,false,route.name);assert.deepEqual(state.calls,[],route.name);
  }
});
test('actual streamed byte bounds reject oversized declared and chunked UTF-8 bodies before context/provider work',async()=>{
  for(const route of routes){
    for(const declared of [false,true]){reset();const body='{"padding":"'+'ạ'.repeat(Math.ceil(route.maximum/2))+'"}';
      assert.ok(body.length<route.maximum,'UTF-16 character length alone would miss this payload');
      const response=await route.api.POST(request(route,body,{headers:declared?{'content-length':String(new TextEncoder().encode(body).length)}:{}}));
      assert.equal(response.status,413,route.name+' declared='+declared);assert.deepEqual(state.calls,[],route.name);
    }
  }
});
test('malformed or nonobject notifications and device bodies fail as input errors without data access',async()=>{
  for(const name of ['notifications','devices'])for(const value of ['{','null','[]']){reset();const route=routes.find(item=>item.name===name);assert.equal((await route.api.POST(request(route,value))).status,400,name+' '+value);assert.deepEqual(state.calls,[]);}
});
test('preference writes still support exact fine types and explicit false through the authenticated canonical RPC',async()=>{
  reset();const route=routes[0],response=await route.api.POST(request(route,{kind:'type',type:'booking_change',channel:'device',enabled:false}));
  assert.equal(response.status,200);assert.deepEqual(state.calls.at(-1),{name:'set_notification_type_preference',args:{p_type:'booking_change',p_channel:'device',p_enabled:false,p_salon:null}});
});
test('viewed notifications acknowledge only supplied IDs and retain the current authenticated badge response',async()=>{
  reset();const route=routes[1],response=await route.api.POST(request(route,{ids:[id(20)]}));
  assert.equal(response.status,200);const body=await response.json();assert.deepEqual(body.ids,[id(20)]);assert.equal(body.unreadCount,3);assert.equal(body.scopeKey,id(1)+':workspace-a');
  assert.deepEqual(state.calls.find(call=>call.name==='mark_visible_notifications').args,{p_ids:[id(20)]});
});
test('Owner Attention selection keeps current owner/salon/viewer gates and never accepts a forwarded actor',async()=>{
  const route=routes[2];reset();state.owner=false;assert.equal((await route.api.POST(request(route,{op:'selection',salonId:id(10),requestId:id(22)}))).status,403);assert.deepEqual(state.calls,[]);
  reset();assert.equal((await route.api.POST(request(route,{op:'selection',salonId:id(10),viewerId:id(2),requestId:id(22)}))).status,409);assert.deepEqual(state.calls,[]);
  reset();const response=await route.api.POST(request(route,{op:'selection',salonId:id(10),viewerId:id(1),requestId:id(22)}));assert.equal(response.status,200);
  assert.deepEqual(state.calls.at(-1),{name:'owner_attention_create_selection',args:{p_salon:id(10),p_request:id(22)}});
});
test('device removal and registration derive person/session identity from the verified request and reject client identity fields',async()=>{
  const route=routes[3];reset();assert.equal((await route.api.DELETE(request(route,{installationId:id(30)},{method:'DELETE'}))).status,200);assert.equal(state.calls.at(-1).name,'notification_remove_device');
  reset();assert.equal((await route.api.POST(request(route,{installationId:id(30),userId:id(2)}))).status,400);assert.deepEqual(state.calls,[]);
  const prior={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY};
  try{process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='synthetic-not-a-secret';reset();
    assert.equal((await route.api.POST(request(route,{installationId:id(30),token:'A'.repeat(64),environment:'development',authorization:'authorized'}))).status,200);
    const call=state.calls.at(-1);assert.equal(call.name,'notification_register_device');assert.equal(call.args.p_user,id(1));assert.equal(call.args.p_auth_session,id(90));assert.equal(call.args.p_login_session,id(92));assert.notEqual(call.args.p_login_session,id(91),'tracking cookie cannot choose the registered verified login');assert.equal(call.args.p_token,'a'.repeat(64));
  }finally{for(const [key,value]of Object.entries({NEXT_PUBLIC_SUPABASE_URL:prior.url,SUPABASE_SERVICE_ROLE_KEY:prior.key})){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
test('missing or unavailable identities stay denied after bounded parsing without registering or mutating domain state',async()=>{
  for(const route of [routes[0],routes[1],routes[3]]){reset();state.signedIn=false;const body=route.name==='preferences'?{kind:'type',type:'booking_change',channel:'device',enabled:false}:route.name==='notifications'?{ids:[id(20)]}:{installationId:id(30)};
    assert.equal((await(route.name==='devices'?route.api.DELETE(request(route,body,{method:'DELETE'})):route.api.POST(request(route,body)))).status,401,route.name);assert.ok(!state.calls.some(call=>call.name&&call.name!=='current_public_user_id'));
  }
  reset();state.unavailable=true;const route=routes[0];assert.equal((await route.api.POST(request(route,{kind:'type',type:'booking_change',channel:'device',enabled:false}))).status,503);
  reset();
});
