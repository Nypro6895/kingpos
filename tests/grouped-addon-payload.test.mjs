import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

test('grouped draft payload retains group/price/time and validates inputs without changing legacy saves',async()=>{
 const stubs={
  'server-only':'',
  '@/lib/current-context':`export const getCurrentBusinessContext=async()=>({user:{id:'user'},currentAccount:{id:'account'},currentSalon:{id:'salon'}});export const isSalonManageContext=()=>true;`,
  '@/lib/permissions':`export const hasPermission=async()=>true;export const requirePermission=async()=>{if(!globalThis.__grouped.allowed)throw Error('Permission denied')};`,
  '@/lib/staff':`export const STAFF_SELECT='';`,
  '@/lib/staff-profile':`export const getStaffPresentationsByStaffId=async()=>new Map();`,
  '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>({rpc:async(name,args)=>{globalThis.__grouped.calls.push({name,args});return{data:{ok:true,service_ids:['parent']},error:null}}});`,
 };
 const outputs=await build({stdin:{contents:`export {saveServiceConfigurations} from './lib/services';export {validateServiceConfig} from './lib/service-contract';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'external-boundaries',setup(b){b.onResolve({filter:/.*/},a=>a.path in stubs?{path:a.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path]}));}}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(outputs.outputFiles[0].text).toString('base64'));
 const config={serviceId:'parent',name:'Pedi',category:'Pedicure',basePrice:40,durationMinutes:45,isActive:true,onlineBookingEnabled:true,bookingStaffIds:['staff'],addOnServiceIds:['existing'],newAddOns:[{name:' Gel ',basePrice:0,durationMinutes:10,group:'one'},{name:'Massage',basePrice:10,durationMinutes:15,group:'many'}]};
 globalThis.__grouped={allowed:true,calls:[]};try{
 assert.equal(api.validateServiceConfig(config).valid,true);
 for(const patch of [{group:'invalid'},{durationMinutes:0},{durationMinutes:1.5},{basePrice:Infinity},{serviceId:'existing'}])assert.equal(api.validateServiceConfig({...config,newAddOns:[{...config.newAddOns[0],...patch}]}).valid,false);
 assert.equal(api.validateServiceConfig({...config,category:'Add-ons'}).valid,false,'extras cannot contain nested newly created extras');
 await api.saveServiceConfigurations([config]);const sent=globalThis.__grouped.calls.at(-1);
 assert.equal(sent.name,'save_shared_service_config_batch');assert.equal(sent.args.p_salon_id,'salon');
 assert.deepEqual(sent.args.p_configs[0].add_on_service_ids,['existing']);
 assert.deepEqual(sent.args.p_configs[0].new_add_ons,[{name:'Gel',base_price:0,duration_minutes:10,selection_group:'one'},{name:'Massage',base_price:10,duration_minutes:15,selection_group:'many'}]);
 await api.saveServiceConfigurations([{...config,newAddOns:[]}]);assert.equal('new_add_ons' in globalThis.__grouped.calls.at(-1).args.p_configs[0],false);
 globalThis.__grouped.allowed=false;const before=globalThis.__grouped.calls.length;await assert.rejects(api.saveServiceConfigurations([config]),/Permission denied/);assert.equal(globalThis.__grouped.calls.length,before);
 }finally{delete globalThis.__grouped;}
});
