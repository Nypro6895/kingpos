import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
import {execFileSync} from 'node:child_process';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fixture({source=readFileSync('lib/beauty-relationship.ts','utf8'),permission=true,validContext=true,batchError,batchThrow,mutateBatch}={}){
 const calls=[],permissions=[],clients=[];
 const payload=customer=>({ok:true,state:customer===id(2)?'private':'public',profile:{id:id(1000+Number.parseInt(customer.slice(-3),16)),displayName:'Synthetic '+customer.slice(-2),visibility:customer===id(2)?'self':'public',bio:'Private content must be stripped',coverMediaPath:null,avatarUrl:'https://example.invalid/avatar',createdAt:'2026-12-01T12:00:00Z',access:customer===id(2)?'salon_customer':'public'}});
 const db={rpc:async(name,args)=>{
  calls.push({name,args});
  if(name==='resolve_beauty_profile_for_salon_customer')return{data:args.p_customer_id===id(3)?{ok:true,state:'unlinked',profile:null}:payload(args.p_customer_id),error:null};
  if(batchThrow&&args.p_customer_ids.includes(batchThrow))throw Error('Synthetic unavailable batch');
  if(batchError&&(!batchError.customer||args.p_customer_ids.includes(batchError.customer)))return{data:null,error:batchError};
  let data=args.p_customer_ids.map(customer_id=>({customer_id,payload:customer_id===id(3)?{ok:true,state:'unlinked',profile:null}:payload(customer_id)}));
  if(mutateBatch)data=mutateBatch(data);return{data,error:null};
 }};
 const dependencies={'server-only':{},'@/lib/current-context':{isSalonManageContext:()=>validContext},'@/lib/permissions':{hasPermission:async code=>{permissions.push(code);return permission;}},'@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>{clients.push('client');return db;},getSupabaseConfig:()=>null},'@/lib/beauty-media':{normalizeBeautyMediaPath:path=>path,getBeautyMediaPublicUrl:()=>null}};
 const module={exports:{}};new Function('module','exports','require',transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code)(module,module.exports,name=>dependencies[name]??{});
 return{calls,permissions,clients,read:ids=>module.exports.resolveBeautyProfilesForSalonCustomers({context:{user:{id:id(100)},currentSalon:{id:id(10)}},customerIds:ids})};
}
const entries=map=>[...map.entries()].sort(([left],[right])=>left.localeCompare(right));
test('one checked context/client and batch preserve the exact original mapped public/private profiles',async()=>{
 const ids=[id(1),id(2),id(3),id(1),'invalid',''];
 const old=fixture({source:execFileSync('git',['show','5e27933:lib/beauty-relationship.ts'],{encoding:'utf8'})}),current=fixture();
 assert.deepEqual(entries(await current.read(ids)),entries(await old.read(ids)));
 assert.equal(current.clients.length,1);assert.deepEqual(current.permissions,['customers.view']);assert.equal(current.calls.length,1);assert.equal(current.calls[0].name,'resolve_beauty_profiles_for_salon_customers');
 assert.equal((await current.read([id(2)])).get(id(2)).bio,null);
});
test('empty/invalid input and denied scope/permission cannot request private profiles',async()=>{
 const empty=fixture();assert.equal((await empty.read(['bad',''])).size,0);assert.equal(empty.calls.length,0);assert.equal(empty.permissions.length,0);
 for(const options of [{permission:false},{validContext:false}]){const f=fixture(options);assert.equal((await f.read([id(1)])).size,0);assert.equal(f.calls.length,0);assert.equal(f.clients.length,0);}
});
test('large customer lists use bounded chunks and isolate failed chunks without losing valid siblings',async()=>{
 const ids=Array.from({length:205},(_,index)=>id(200+index)),f=fixture({batchError:{code:'XX000',message:'Synthetic unavailable batch',customer:id(301)}}),result=await f.read(ids);
 assert.equal(f.calls.length,3);assert.deepEqual(f.calls.map(call=>call.args.p_customer_ids.length),[100,100,5]);assert.equal(f.clients.length,1);assert.equal(f.permissions.length,1);
 assert.equal(result.size,105);assert.ok(result.has(id(200)));assert.ok(result.has(id(404)));assert.equal(result.has(id(301)),false);
});
test('unexpected, duplicate and unrelated response rows never add an unrequested profile',async()=>{
 const f=fixture({mutateBatch:rows=>[...rows,{customer_id:id(999),payload:rows[0].payload},rows[0],{customer_id:id(2),payload:'invalid'}]}),result=await f.read([id(1)]);
 assert.equal(result.size,1);assert.ok(result.has(id(1)));assert.equal(result.has(id(999)),false);assert.equal(result.has(id(2)),false);
});
test('missing additive RPC falls back to the unchanged single-customer resolver with one permission/client',async()=>{
 const f=fixture({batchError:{code:'PGRST202',message:'Missing synthetic migration'}}),result=await f.read([id(1),id(2)]);
 assert.equal(result.size,2);assert.deepEqual(f.calls.map(call=>call.name),['resolve_beauty_profiles_for_salon_customers','resolve_beauty_profile_for_salon_customer','resolve_beauty_profile_for_salon_customer']);assert.equal(f.clients.length,1);assert.equal(f.permissions.length,1);
});
test('canonical lowercase SQL UUID rows preserve original uppercase map keys and customer links',async()=>{
 const lower='00000000-0000-4000-8000-0000000000ab',upper=lower.toUpperCase();
 const canonical=rows=>rows.map(row=>({...row,customer_id:row.customer_id.toLowerCase(),payload:{...row.payload,state:'private',profile:{...row.payload.profile,visibility:'self'}}}));
 const f=fixture({mutateBatch:canonical}),result=await f.read([upper,lower]);
 assert.ok(result.has(upper));assert.ok(result.has(lower));assert.equal(result.size,2);
 assert.equal(result.get(upper).id,result.get(lower).id);
 assert.ok(result.get(upper).href.includes(upper));assert.ok(result.get(lower).href.includes(lower));
});
