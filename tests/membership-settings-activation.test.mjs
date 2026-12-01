import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
function load(file,modules){const exports={};const output=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',output)(name=>modules[name]??{},exports);return exports;}
test('Phone Checkin and Payroll recognize automatic membership activation in Settings without a Market install',async()=>{
 const f={membership:{active:true,managed:true,ends_at:new Date(Date.now()+60000).toISOString(),plugins:['service-relay','payroll-data-download'],balances:[]},manual:false};
 const client={from(){return{select(){return this},eq(){return this},async maybeSingle(){return{data:f.manual?{plugin_id:'fixture'}:null,error:null}}}}};
 const helpers=load('lib/reylumi-membership-runtime.ts',{react:{cache:fn=>fn}});
 const modules={
  '@/lib/reylumi-membership-runtime':{...helpers,reylumiMembershipRuntime:async()=>f.membership},
  '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client},
  '@/lib/market-target-context':{resolveMarketTarget:async(target)=>{if(target && target!=='salon-a')throw Error('Owner access required');return{currentSalon:{id:'salon-a'},user:{id:'owner-a'}}}},
  '@/types/service-relay':{SERVICE_RELAY_PLUGIN:'service-relay'},
 };
 const payroll=load('lib/market-plugins.ts',modules);modules['@/lib/market-plugins']=payroll;
 const relay=load('app/service-relay/actions.ts',modules);
 modules['@/app/service-relay/actions']=relay;
 modules['@/lib/checkin-receipt-subscription']={checkinReceiptSubscription:async()=>({active:true})};
 modules['@/lib/settings-target-context']={withSettingsTarget:async(_salon,fn)=>fn()};
 const settings=load('app/settings/plugin-market-status-actions.ts',modules);
 let result=await settings.loadPluginMarketStatusAction('salon-a','pos');
 assert.equal(result.error,undefined);
 assert.equal(result.rows.find(row=>row.name==='Phone Checkin').active,true);
 assert.equal(await payroll.payrollDataPluginInstalled(),true);
 await assert.rejects(relay.serviceRelayInstalled('foreign-salon'),/Owner access/);
 f.manual=true;f.membership={...f.membership,active:false};
 result=await settings.loadPluginMarketStatusAction('salon-a','pos');
 assert.equal(result.rows.find(row=>row.name==='Phone Checkin').active,false,'old manual install cannot restore removed membership');
 assert.equal(await payroll.payrollDataPluginInstalled(),false);
 f.membership={...f.membership,managed:false};
 assert.equal(await relay.serviceRelayInstalled('salon-a'),true,'never-enrolled manual installations still work');
 assert.match((await settings.loadPluginMarketStatusAction('salon-b','pos')).error,/Choose this salon/);
});
