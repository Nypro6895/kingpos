import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const actor='d29a8386-1442-4423-9a84-910b318a310e';
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
async function compile(file,fixture,mocks={}){
  const bundle=await build({entryPoints:[file],platform:'node',format:'cjs',bundle:true,write:false,plugins:[{name:'read-boundary',setup(api){
    api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:process.cwd()}));
  }}]});
  const module={exports:{}};
  new Function('module','exports','require','fixture',bundle.outputFiles[0].text)(module,module.exports,require,fixture);
  return module.exports;
}
const f={};
const route=await compile('app/api/notifications/route.ts',f,{
  'server-only':'',
  'next/headers':'export const headers=async()=>new Headers();',
  '@/lib/request-origin':'export const isSameOriginMutation=()=>true;',
  '@/lib/current-context':'export const getCurrentBusinessContext=async()=>{fixture.contexts++;return {user:{id:fixture.actor},currentWorkspace:{id:"staff:salon"}}};',
  '@/lib/workspace-pending':'export const getAppNotificationScopeForContext=()=>({recipientKind:"staff",salonId:"salon"});',
  '@/lib/notification-feed-items':'export const appNotificationToFeedItem=row=>row;',
  '@/lib/salon-profile':'export const getSalonProfileMediaUrl=p=>p;',
  '@/lib/beauty-media':'export const getBeautyMediaPublicUrl=o=>o.path;',
  '@/lib/supabase/server':'export const getSupabaseConfig=()=>({supabaseUrl:"https://fixture.invalid"});export const createAuthenticatedSupabaseServerClient=async()=>fixture.allowed?fixture.client:null;',
});
function reset(){
  Object.assign(f,{actor,contexts:0,allowed:true,items:[],calls:[],queries:[],count:3,accepted:[id(1)],client:{
    async rpc(name,args){
      f.calls.push({name,args});
      if(name==='current_public_user_id')return {data:f.actor};
      if(name==='notification_feed')return {data:{items:f.items,unreadCount:f.count}};
      if(name==='mark_visible_notifications')return {data:f.accepted};
      throw Error(name);
    },
    from(table){
      const q={table};f.queries.push(q);
      return {select(){return this},in(k,ids){q.ids=ids;return this},order(order){q.order=order;return this},limit(){return this},then(resolve){resolve({data:q.ids.flatMap(key=>key===id(40)?[]:[{id:key,post_id:key,object_path:'post-'+key,media_path:'media-'+key},{post_id:key,object_path:'other'}])})}};
    },
  }});
}
const url='https://fixture.invalid/api/notifications';
const get=(suffix='')=>route.GET(new Request(url+suffix,{headers:{'x-reylumi-inbox':'actor-v1'}}));
const post=body=>route.POST(new Request(url,{method:'POST',body:JSON.stringify(body)}));
test('authorized inbox uses the authenticated actor, batches repeated media per table and preserves row/cursor order', async()=>{
  reset();
  f.items=['posts','looks','posts','updates','posts','looks','updates','posts'].map((t,i)=>({id:id(i+1),href:'/explore/'+t+'/'+id(i===2?10:i===6?40:10+i),created_at:'2026-12-16T00:00:00Z'}));
  const reply=await get('?limit=7&filter=unread');const page=await reply.json();
  assert.equal(reply.status,200);assert.equal(f.contexts,0);assert.equal(page.scopeKey,actor+':inbox');
  assert.deepEqual(page.items.map(r=>r.id),f.items.slice(0,7).map(r=>r.id));assert.equal(page.cursor.id,id(7));
  assert.equal(f.queries.length,3);assert.deepEqual(f.queries.find(q=>q.table==='beauty_post_media').ids,[id(10),id(14)]);
  assert.equal(page.items[0].thumbnail_url,'post-'+id(10));assert.equal(page.items[2].thumbnail_url,page.items[0].thumbnail_url);
  assert.equal(page.items[6].thumbnail_url,undefined);assert.equal(f.calls.find(c=>c.name==='notification_feed').args.p_unread,true);
});
test('read ACK keeps only server accepted IDs, skips workspace and enrichment, rejects malformed totals and preserves legacy semantics',async()=>{
  reset();
  const body={ids:[id(1),id(2)],receipt:'actor-v1',viewerId:id(3)};
  assert.deepEqual(await (await post(body)).json(),{ids:[id(1)],scopeKey:actor+':inbox',unreadCount:3});
  assert.equal(f.contexts,0);assert.equal(f.queries.length,0);assert.equal(f.calls.at(-1).name,'notification_feed');
  assert.deepEqual(f.calls.at(-1).args,{p_unread:true,p_limit:1});
  f.count=-1;assert.equal((await (await post(body)).json()).unreadCount,undefined);
  f.count=3;const legacy=await (await post({ids:[id(1)]})).json();assert.equal(legacy.scopeKey,actor+':staff:salon');assert.equal(f.contexts,1);
  f.allowed=false;assert.equal((await post(body)).status,401);assert.equal((await get()).status,401);
  f.allowed=true;f.actor=null;assert.equal((await get()).status,401);assert.equal((await post(body)).status,401);
  assert.equal((await post({ids:['wrong'],receipt:'actor-v1'})).status,400);
});
test('bounded provider work serializes each recipient and waits for outstanding claims on failure',async()=>{
  const {deliverClaimedMessages}=await compile('lib/deliver-claimed-messages.ts',{});
  const order=[],busy=new Set();let peak=0;
  await deliverClaimedMessages(['a1','b1','a2','c1','b2'],v=>v[0],async v=>{
    assert.ok(!busy.has(v[0]));busy.add(v[0]);peak=Math.max(peak,busy.size);
    await new Promise(r=>setImmediate(r));order.push(v);busy.delete(v[0]);
  });
  assert.equal(peak,2);assert.ok(order.indexOf('a1')<order.indexOf('a2'));assert.ok(order.indexOf('b1')<order.indexOf('b2'));
  const sent=[];
  await assert.rejects(deliverClaimedMessages(['a','b','c'],s=>s,async s=>{
    if(s==='a')throw Error('receipt failed');
    await new Promise(r=>setImmediate(r));sent.push(s);
  }),/receipt failed/);
  assert.deepEqual(sent,['b']);
});
test('Settings renders each target grant once, preserving role separation and excluding unused owner rosters',async()=>{
  const target={user:{id:actor},currentMembership:{owner:false,role_id:id(11)},currentSalon:{status:'active'},permissionCodes:['booking.view']};
  const salons=[1,2,3].map(n=>({id:id(n),name:'Salon',account_id:id(n+10),status:'active'}));
  const fixture={targets:[target,{...target,permissionCodes:['services.view']},{...target,currentMembership:{owner:true}}],calls:0,
    ctx:{...target,availableManageSalons:salons,availableStaffSalons:[],availableAccounts:[],workspaceOptions:[],accountMemberships:[]}};
  const {loadSettingsHub}=await compile('app/settings/settings-hub-actions.ts',fixture,{
    'server-only':'','@/lib/current-context':'export const getCurrentBusinessContext=async()=>fixture.ctx;export const isOwnerMembership=m=>!!m?.owner;',
    '@/lib/settings-target-context':'export const resolveSettingsTarget=async id=>{fixture.calls++;return fixture.targets[fixture.ctx.availableManageSalons.findIndex(s=>s.id===id)]};',
    '@/lib/owner-transfer':'export const getSalonOwnerRoster=async()=>{throw Error("Do not preload the roster")};',
    '@/lib/supabase/server':'export const createAuthenticatedSupabaseServerClient=async()=>({from(name){if(name!=="salon_settings")throw Error(name);return{select(){return this},in:async()=>({data:[]})}}});',
  });
  const result=await loadSettingsHub();assert.equal(fixture.calls,3);
  const [a,b,owner]=result.managed;
  assert.equal(a.permissions['booking.view'],true);assert.equal(a.permissions['services.view'],false);
  assert.equal(b.permissions['booking.view'],false);assert.equal(b.permissions['services.view'],true);
  assert.equal(owner.permissions['staff.manage'],true);assert.deepEqual(owner.owners,[]);assert.equal(owner.ownersError,null);
});
