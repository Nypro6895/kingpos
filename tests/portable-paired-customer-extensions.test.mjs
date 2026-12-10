import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {build} from 'esbuild';

const require=createRequire(import.meta.url);
const compiled=await build({entryPoints:['lib/portable-workstation-customer-actions.ts'],bundle:true,write:false,format:'cjs',platform:'node',plugins:[{name:'extension-authority-boundary',setup(b){
 b.onResolve({filter:/^(?:server-only|@\/lib\/supabase\/server|@\/lib\/gift-display-appearance|@\/lib\/checkin-receipt-issue|@\/lib\/reported-check-in-server|@\/app\/service-relay\/actions)$/},({path})=>({path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='server-only'?'':path.endsWith('reported-check-in-server')?'export async function runReportedCheckInApproval(operation,input,token){globalThis.fixture.calls.push({name:"reported-checkin",operation,input,token});return {ok:true,attempt:{id:input.attemptId??input.requestId,status:"pending"}}}':path.endsWith('checkin-receipt-issue')?'export async function issueCheckinReceiptWithSettings(client,token,visitId,reprint){return (await client.rpc(reprint?"read_configured_checkin_receipt":"issue_checkin_receipt",{p_token:token,p_visit:visitId})).data}':path.endsWith('supabase/server')?'export function createSupabaseServerClient(){return globalThis.fixture.client}':path.endsWith('gift-display-appearance')?'export async function getGiftDisplayAppearance(client,token){return {salonName:"Sample Salon",token}}':'export async function issueServiceRelayPass(token,visitId){return {data:{token,visitId}}}'}));
}}]});
function fixture(){const state={calls:[],client:{async rpc(name,args){state.calls.push({name,args});return {data:{ok:true},error:null}}}},module={exports:{}};const context=vm.createContext({module,exports:module.exports,require,Request,URL,fixture:state});vm.runInContext(compiled.outputFiles[0].text,context);return {...module.exports,state};}

test('paired gift and reward requests retain only customer operations and the server-resolved display bearer',async()=>{
 const f=fixture();
 for(const [command,op,rpc]of [['gift','code','gift_card_display'],['gift','buy','gift_card_display'],['gift','amount','gift_card_display'],['rewards','request','reward_display'],['rewards','confirm','reward_display']]){
  const reply=await f.runPairedCustomerExtension(command,{op,args:{token:'gift-credential',scope:'owner'},token:'forged-display'},'server-display');assert.equal(reply.handled,true);
  assert.equal(f.state.calls.at(-1).name,rpc);assert.equal(f.state.calls.at(-1).args.p_token,'server-display');
 }
 const before=f.state.calls.length;
 for(const [command,op]of [['gift','submit'],['gift','collect'],['gift','wallet_request'],['rewards','quote'],['rewards','owner-submit']])await assert.rejects(f.runPairedCustomerExtension(command,{op},'server-display'),/not available/);
 assert.equal(f.state.calls.length,before,'no settlement or employee operation reaches the RPC boundary');
});
test('paired relay and extension origin checks cannot select another POS or Owner authority',async()=>{
 const f=fixture();
 await f.runPairedCustomerExtension('relay.entry',{},'server-display');assert.equal(f.state.calls.at(-1).name,'personal_checkin_entry');assert.equal(f.state.calls.at(-1).args.p_token,'server-display');
 await assert.rejects(f.runPairedCustomerExtension('gift',{op:'read'},'server-display',new Request('https://pos.invalid/api/pos/workstation',{headers:{Origin:'https://outside.invalid'}})),/origin/);
 const unknown=await f.runPairedCustomerExtension('owner.delete',{},'server-display');assert.equal(unknown.handled,false);
});

test('paired check-in receipt uses the server-resolved bearer and exact confirmed visit',async()=>{
 const f=fixture(),visitId='11223344-5566-7788-9900-aabbccddeeff';
 const reply=await f.runPairedCustomerExtension('checkin.receipt.issue',{visitId,token:'forged-display'},'server-display');
 assert.equal(reply.handled,true);
 assert.equal(f.state.calls.at(-1).name,'issue_checkin_receipt');
 assert.deepEqual(JSON.parse(JSON.stringify(f.state.calls.at(-1).args)),{p_token:'server-display',p_visit:visitId});
 const count=f.state.calls.length;
 await assert.rejects(f.runPairedCustomerExtension('checkin.receipt.issue',{visitId:'wrong'},'server-display'),/current visit/);
 assert.equal(f.state.calls.length,count);
 await f.runPairedCustomerExtension('checkin.receipt.issue',{visitId,reprint:true},'server-display');
 assert.equal(f.state.calls.at(-1).name,'read_configured_checkin_receipt');
 await assert.rejects(f.runPairedCustomerExtension('checkin.receipt.issue',{visitId,reprint:'true'},'server-display'),/Invalid receipt request/);
});

test('paired reported check-in preserves server token, exact operation and same-origin authority',async()=>{
 const f=fixture(),attemptId='11223344-5566-7788-9900-aabbccddeeff',requestId='11223344-5566-7788-9900-aabbccddeef0';
 for(const operation of ['begin','read','cancel','complete','name']){
  const input={attemptId,requestId,phone:'4145550100',name:'Typed name',token:'forged-browser-token'};
  const reply=await f.runPairedCustomerExtension('reported-checkin.'+operation,input,'server-display',new Request('https://pos.invalid/api/pos/workstation',{method:'POST',headers:{Origin:'https://pos.invalid'}}));
  assert.equal(reply.handled,true);const call=f.state.calls.at(-1);assert.equal(call.operation,operation);assert.equal(call.token,'server-display');assert.deepEqual(JSON.parse(JSON.stringify(call.input)),input);
 }
 const count=f.state.calls.length;
 await assert.rejects(f.runPairedCustomerExtension('reported-checkin.begin',{requestId,phone:'4145550100'},'server-display',new Request('https://pos.invalid/api/pos/workstation',{method:'POST',headers:{Origin:'https://outside.invalid'}})),/origin/);
 assert.equal(f.state.calls.length,count);assert.equal((await f.runPairedCustomerExtension('reported-checkin.owner-approve',{},'server-display')).handled,false);
});
