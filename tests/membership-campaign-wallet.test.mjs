import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
function load(file, modules) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(file,'utf8'), { compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022} }).outputText;
  new Function('require','exports',code)(name=>modules[name]??{},exports);
  return exports;
}
const now=Date.now(),past=new Date(now-60000).toISOString(),periodEnd=new Date(now+86400000).toISOString(),termEnd=new Date(now+30*86400000).toISOString();
function fixture() {
  const state={denied:false,error:null,row:{available_credits:25,reserved_credits:10,installed:true,payment_owner:'owner',stripe_payment_method:'pm_fixture',auto_topup_enabled:false},calls:[],membership:{active:true,managed:true,plugins:['campaigns'],ends_at:termEnd,balances:[{resource:'campaign',amount:40,balance:40,starts_at:past,ends_at:periodEnd}]}};
  const runtime=load('lib/reylumi-membership-runtime.ts',{react:{cache:fn=>fn}});
  const client={from(name){state.calls.push(name);return {select(){return this;},eq(_key,value){state.calls.push(value);return this;},async maybeSingle(){return {data:state.row,error:state.error};}};}};
  const actions=load('app/campaigns/credit-actions.ts',{
    '@/lib/owner-campaigns':{requireCampaignOwner:async()=>{if(state.denied)throw Error('Owner access required');return {client,salonId:'salon-a',userId:'owner'};}},
    '@/lib/reylumi-membership-runtime':{...runtime,reylumiMembershipRuntime:async salon=>{state.calls.push(['membership',salon]);return state.membership;}},
    '@/lib/campaign-payments':{campaignPaymentReady:async()=>false},
  });
  return {state,read:actions.campaignWalletAction};
}
test('Campaigns exposes spendable package credits and keeps purchased balance and expiry separate',async()=>{
  const {state,read}=fixture();
  const result=await read();
  assert.equal(result.available_credits,65);
  assert.equal(result.purchased_credits,25);
  assert.equal(result.membership_credits,40);
  assert.equal(result.membership_credit_ends_at,periodEnd,'monthly bucket expiration must not become the longer term expiration');
  assert.equal(result.reserved_credits,10);
  assert.equal(result.has_payment_method,true);
  assert.deepEqual(state.calls,['campaign_wallets','salon-a',['membership','salon-a']]);
});
test('Membership activates Campaigns without automatic purchases or a wallet record',async()=>{
  const {state,read}=fixture();state.row=null;
  const result=await read();
  assert.equal(result.available_credits,40);assert.equal(result.purchased_credits,0);
  assert.equal(result.installed,true);assert.equal(result.auto_topup_enabled,false);assert.equal(result.has_payment_method,false);
});
test('Expired and cancelled package credits disappear while independently purchased funds remain',async()=>{
  const {state,read}=fixture();state.membership.active=false;
  assert.equal((await read()).available_credits,25);
  state.membership.active=true;state.membership.balances[0].ends_at=past;
  const result=await read();assert.equal(result.available_credits,25);assert.equal(result.membership_credit_ends_at,null);
});
test('Existing Owner authorization and failed wallet reads stop before membership lookup',async()=>{
  const {state,read}=fixture();state.denied=true;
  await assert.rejects(read(),/Owner access/);assert.deepEqual(state.calls,[]);
  state.denied=false;state.error={code:'denied'};
  await assert.rejects(read(),/Credits are being prepared/);
  assert.equal(state.calls.some(item=>Array.isArray(item)&&item[0]==='membership'),false);
});
