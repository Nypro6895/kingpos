import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

test('service deletion action checks permission and salon, separates preview/confirmation, and retains staff history protection',async()=>{
 const stubs={
  '@/lib/settings-target-context':`export const withSettingsTarget=async(salon,fn)=>fn();`,
  '@/lib/current-context':`export const getCurrentBusinessContext=async()=>({user:globalThis.__deletion.user,currentSalon:{id:globalThis.__deletion.salon}});export const isSalonManageContext=()=>globalThis.__deletion.manage;`,
  '@/lib/permissions':`export const requirePermission=async p=>{globalThis.__deletion.permission=p;if(!globalThis.__deletion.allowed)throw Error('Not allowed');};`,
  '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>({rpc:async(name,args)=>{globalThis.__deletion.calls.push({name,args});return globalThis.__deletion.error?{error:globalThis.__deletion.error}:{data:args.p_confirm?{ok:true}:{requires_confirmation:true,booking_count:2}};}});`,
  '@/lib/pos-staff-realtime-server':`export const broadcastPosStaffChange=async(salon,type)=>globalThis.__deletion.broadcasts.push({salon,type});`,
  'next/cache':`export const revalidatePath=p=>globalThis.__deletion.paths.push(p);`,
 };
 const result=await build({entryPoints:['app/settings/delete-unused-action.ts'],platform:'node',format:'esm',bundle:true,write:false,plugins:[{name:'boundary',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path]}));}}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 const state=globalThis.__deletion={salon:id(1),user:{id:id(90)},manage:true,allowed:true,calls:[],broadcasts:[],paths:[]};
 try{
 let r=await api.deleteUnusedRecordAction('services',[],id(1));assert.equal(r.ok,false);assert.equal(state.calls.length,0);
 r=await api.deleteUnusedRecordAction('services',[id(3),'invalid'],id(1));assert.equal(r.ok,false);assert.equal(state.calls.length,0);
 state.allowed=false;r=await api.deleteUnusedRecordAction('services',id(3),id(1),true);assert.equal(r.ok,false);assert.equal(state.permission,'services.manage');assert.equal(state.calls.length,0);
 state.allowed=true;r=await api.deleteUnusedRecordAction('services',id(3),id(2),true);assert.equal(r.ok,false);assert.equal(state.calls.length,0);
 state.user=null;r=await api.deleteUnusedRecordAction('services',id(3),id(1),true);assert.equal(r.ok,false);assert.equal(state.calls.length,0);state.user={id:id(90)};
 r=await api.deleteUnusedRecordAction('services',[id(3),id(4)],id(1));assert.equal(r.requiresConfirmation,true);assert.equal(r.bookingCount,2);assert.equal(state.paths.length,0);assert.equal(state.broadcasts.length,0);
 assert.deepEqual(state.calls.at(-1),{name:'delete_services_catalog',args:{p_salon_id:id(1),p_ids:[id(3),id(4)],p_confirm:false}});
 r=await api.deleteUnusedRecordAction('services',[id(3),id(4)],id(1),true);assert.equal(r.ok,true);assert.deepEqual(r.serviceIds,[id(3),id(4)]);assert.equal(state.calls.at(-1).args.p_confirm,true);assert.ok(state.paths.includes('/services'));assert.deepEqual(state.broadcasts.at(-1),{salon:id(1),type:'catalog'});
 state.error={code:'23503',details:'booking_history'};r=await api.deleteUnusedRecordAction('staff',id(3),id(1));assert.equal(r.ok,false);assert.match(r.message,/used by a booking/);assert.equal(state.calls.at(-1).name,'delete_unused_salon_record');
 }finally{delete globalThis.__deletion;}
});
