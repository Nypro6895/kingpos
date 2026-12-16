import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function definition(path,name){const source=fs.readFileSync(path,'utf8'),ast=ts.createSourceFile('source.ts',source,ts.ScriptTarget.Latest,true);return ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name).getText(ast);}
const input={requestId:id(1),liveDraftToken:'synthetic-token',liveDraftVersion:7,lines:[],tipAmount:5};
function fixture(portable=false,options={}){
 const name=portable?'portableSubmitPosDeskReceipt':'createTicketFromSubmitInput',path=portable?'app/pos/portable/actions.ts':'app/pos/actions.ts';
 const calls=[],exports={},result={ticketId:id(9),ticketNumber:'T00009',liveDraft:{version:8,status:'closed'}};
 const supabase={rpc:async(name,args)=>{calls.push({name,args});if(name==='get_pos_live_draft_by_token')return{data:[{version:7}]};return{data:result,error:options.databaseError?{message:'Synthetic uncertain transport outcome'}:null};},from:()=>{const chain={select:()=>chain,eq:()=>chain,maybeSingle:async()=>{if(options.claimFailure)throw Error('Synthetic optional claim read failure');return{data:{customer_id:id(8)}};}};return chain;}};
 vm.runInNewContext(ts.transpileModule(definition(path,name)+(portable?'':'\nexport{createTicketFromSubmitInput};'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,
  requirePosDeskMutationContext:async()=>({context:{currentMembership:{}},salon:{id:id(2)},supabase}),isOwnerMembership:()=>!options.denied,
  requirePortableCapability:async()=>({keyId:id(3),signature:'synthetic-signature',portableSession:{salon_id:id(2)},supabase}),PORTABLE_POS_CAPABILITIES:{posUse:'portable.pos.use'},getPortableBusinessDate:async()=> '2026-12-16',CUSTOMER_DISPLAY_COMPLETED_RESET_SECONDS:30,
  getPosDraftVersionForSubmit:async()=>{calls.push({name:'legacy-version-read'});return 7;},toLiveDraftView:value=>{if(options.projectionFailure)throw Error('Synthetic display projection failure');return value;},normalizeLiveDraft:value=>{if(options.projectionFailure)throw Error('Synthetic display projection failure');return value;},
  after:callback=>{if(options.afterFailure)throw Error('Synthetic cache scheduler failure');void callback();},broadcastPosLiveDraftSnapshot:async()=>{},broadcastPosStaffChange:async()=>{},revalidatePath:()=>{if(options.cacheFailure)throw Error('Synthetic cache failure');},maybeIssueCustomerClaimOffer:async()=>null,console:{warn:()=>{}},Promise,Number,Error});
 return{run:exports[name],calls};
}
test('Owner and Portable submit one atomic mutation with reviewed revision outside the unchanged receipt fingerprint',async()=>{
 for(const portable of[false,true]){const f=fixture(portable),result=await f.run(input);assert.equal(result.ok,true);assert.equal(result.ticketId,id(9));assert.equal(f.calls.length,1);assert.match(f.calls[0].name,/_and_finalize$/);assert.equal(f.calls[0].args.p_expected_version,7);assert.equal('liveDraftVersion'in f.calls[0].args.p_receipt,false);assert.equal(f.calls[0].args.p_receipt.requestId,input.requestId);}
});
test('optional claim/cache/live-hint failures cannot recast an acknowledged atomic commit as a failed sale',async()=>{
 for(const portable of[false,true])for(const failure of['claimFailure','cacheFailure','afterFailure','projectionFailure']){const f=fixture(portable,{[failure]:true});assert.equal((await f.run(input)).ok,true);assert.equal(f.calls.length,1);}
});
test('legacy callers capture a version before the atomic command; invalid or unknown outcomes never become success',async()=>{
 for(const portable of[false,true]){const f=fixture(portable),legacy={...input};delete legacy.liveDraftVersion;assert.equal((await f.run(legacy)).ok,true);assert.equal(f.calls.length,2);assert.equal(f.calls.at(-1).args.p_expected_version,7);
  const invalid=fixture(portable);assert.equal((await invalid.run({...input,liveDraftVersion:-1})).ok,false);assert.equal(invalid.calls.length,0);
  const failed=fixture(portable,{databaseError:true});assert.equal((await failed.run(input)).ok,false);assert.equal(failed.calls.length,1);
 }
 const denied=fixture(false,{denied:true});assert.equal((await denied.run(input)).ok,false);assert.equal(denied.calls.length,0);
});
