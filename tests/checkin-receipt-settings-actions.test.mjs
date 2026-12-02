import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import vm from 'node:vm';

async function fixture() {
 const state={active:true,denied:false,writes:[],settings:{enabled:true,paperWidth:80,footer:'Saved message',showCustomerName:true}};
 const result=await build({entryPoints:['app/settings/checkin-receipt-settings-actions.ts'],bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^(next\/cache|@\/lib\/(market-plugins|market-target-context|checkin-receipt-subscription|checkin-receipt-settings-server))$/},args=>({path:args.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='next/cache'?'export const revalidatePath=()=>{}':path.endsWith('market-target-context')?'export async function withMarketTarget(id,run){if(state.denied||id!=="owned")throw Error("Owner access required");return run()}':path.endsWith('market-plugins')?'export async function marketPluginContext(id){return {salonId:id}}':path.endsWith('checkin-receipt-subscription')?'export async function checkinReceiptSubscription(){return {active:state.active}}':'export async function loadCheckinReceiptPrintSettings(){return {...state.settings}};export async function saveCheckinReceiptPrintSettings(id,settings){state.writes.push({id,settings});return settings}'}));
 }}]});
 const module={exports:{}};vm.runInNewContext(result.outputFiles[0].text,{module,exports:module.exports,state});
 return {state,api:module.exports};
}
test('receipt actions deny foreign salons and malformed edits without writing',async()=>{
 const {state,api}=await fixture();
 assert.match((await api.loadCheckinReceiptSettingsAction('other')).error,/Owner/);
 assert.match((await api.saveCheckinReceiptSettingsAction('other',state.settings)).error,/Owner/);
 assert.match((await api.saveCheckinReceiptSettingsAction('owned',{...state.settings,paperWidth:72})).error,/58 or 80/);
 assert.equal(state.writes.length,0);
});
test('inactive entitlement cannot enable printing but can turn it off and retain configuration',async()=>{
 const {state,api}=await fixture();state.active=false;
 assert.match((await api.saveCheckinReceiptSettingsAction('owned',state.settings)).error,/Activate/);
 assert.equal(state.writes.length,0);
 const result=await api.saveCheckinReceiptSettingsAction('owned',{...state.settings,enabled:false,paperWidth:58});
 assert.equal(result.settings.enabled,false);assert.equal(result.settings.footer,'Saved message');assert.equal(result.active,false);
 assert.equal(state.writes[0].id,'owned');
});
test('active settings save only print preferences and never invoke billing or check-in mutation',async()=>{
 const {state,api}=await fixture();
 const result=await api.saveCheckinReceiptSettingsAction('owned',{...state.settings,footer:'Thank you!',showCustomerName:false});
 assert.equal(result.settings.footer,'Thank you!');assert.equal(result.settings.showCustomerName,false);
 assert.equal(state.writes.length,1);assert.equal(state.writes[0].id,'owned');
});
