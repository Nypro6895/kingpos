import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import ts from 'typescript';
const protocol={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-session-protocol.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:protocol});
const stationId='00000000-0000-4000-8000-000000000001',keyId='00000000-0000-4000-8000-000000000002';
function fixture(options={}){
 const exports={},calls=[];let revoked=false;
 const jar=new Map([['reylumi-customer-workstation',stationId+'.'+'a'.repeat(64)]]);
 const station={id:stationId,key_id:keyId,salon_id:keyId,draft_id:keyId,generation:7,event_sequence:0,topic:'synthetic',lease_until:null,heartbeat_at:null,customer_hash:'synthetic',can_interact:true,latest_envelope:null,cart_id:null,revision:null};
 const client={rpc(name,args){calls.push({name,args});return{async abortSignal(){return revoked?{data:{error:'Session revoked',status:401}}:{data:{...station}};}};},from(){return{select(){return this;},eq(){return this;},async single(){return{data:{token:'synthetic-private-draft',status:'open',reset_at:null}};}};}};
 const modules={
  'server-only':{},'@supabase/supabase-js':{createClient:()=>client},'next/headers':{cookies:async()=>({get:name=>jar.has(name)?{value:jar.get(name)}:undefined,set:(name,value)=>jar.set(name,value),getAll:()=>[],delete:name=>jar.delete(name)})},
  'node:crypto':crypto,'@/lib/supabase/server':{createSupabaseServerClient:()=>null},
  '@/lib/portable-workstation-protocol':{},'@/lib/portable-session-protocol':protocol,
  '@/lib/pos-settings':{getPublicPosDisplaySettingsByToken:async()=>{if(options.revokeDuringRead)revoked=true;return{label:'Fixture'};}},
  '@/app/pos/actions':{getCustomerDisplayServiceCatalog:async()=>({services:[]})},
 };
 const compiled=ts.transpileModule(fs.readFileSync('lib/portable-workstation-server.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{exports,require:name=>{if(!(name in modules))throw Error('Unexpected module '+name);return modules[name];},process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://synthetic.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-fixture-only',PORTABLE_WORKSTATION_SIGNING_KEY:'synthetic-fixture-only'}},Buffer,AbortSignal,URL,Request,Headers,Date,Uint8Array,TextEncoder});
 return{exports,calls,jar};
}

test('Portable credentials cannot invoke Owner ID administration or Customer unpair',async()=>{
 const f=fixture();for(const action of ['unpair','code','removeCustomer','controlCustomer','handover','rename','revoke','logout','signout','delete','passcode'])await assert.rejects(f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action}),error=>error.status===403&&/Owner app/.test(error.message));
 assert.equal(f.calls.length,0);assert.equal(f.jar.size,1);
});
test('a stale Customer snapshot is rejected before payload/settings are returned',async()=>{
 for(const expectedCustomer of [{workstationId:stationId,generation:6},{workstationId:keyId,generation:7},{workstationId:stationId,generation:'7'}]){
  const f=fixture();await assert.rejects(f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action:'customerAdmission',expectedCustomer}),error=>error.status===401);
  assert.deepEqual(f.calls.map(x=>x.args.p_action),['current']);
 }
});
test('cached Customer commands without a snapshot cannot adopt a replacement cookie',async()=>{
 const f=fixture();for(const action of ['customerAction','intent','customerAdmission','releaseCustomerWindow'])await assert.rejects(f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action,command:'phone',input:{}}),error=>error.status===426);
 assert.equal(f.calls.length,0);
});
test('Customer GET honors exact and partial expectation fields; fresh page resume remains possible',async()=>{
 const f=fixture();const result=await f.exports.getPortableWorkstationSession(new Request('http://local/api/pos/workstation?role=customer&expectedWorkstationId='+stationId+'&expectedGeneration=7'));
 assert.equal(result.current.generation,7);assert.equal(result.current.id,stationId);assert.equal(JSON.stringify(result).includes('synthetic-private-draft'),false);
 for(const query of ['expectedWorkstationId='+stationId,'expectedGeneration=7','expectedWorkstationId='+stationId+'&expectedGeneration=6'])await assert.rejects(f.exports.getPortableWorkstationSession(new Request('http://local/api/pos/workstation?role=customer&'+query)),error=>error.status===401);
 assert.equal((await f.exports.getPortableWorkstationSession(new Request('http://local/api/pos/workstation?role=customer'))).current.id,stationId);
});
test('revocation during an asynchronous Customer GET prevents returning its old settings',async()=>{
 const f=fixture({revokeDuringRead:true});await assert.rejects(f.exports.getPortableWorkstationSession(new Request('http://local/api/pos/workstation?role=customer&expectedWorkstationId='+stationId+'&expectedGeneration=7')),error=>error.status===401);
 assert.equal(f.calls.filter(x=>x.args.p_action==='current').length,2);
});

test('cached POS logout is rejected and forgetting the remembered ID never releases authority',async()=>{
 const source=ts.createSourceFile('actions.ts',fs.readFileSync('app/pos/portable/actions.ts','utf8'),ts.ScriptTarget.Latest,true);
 const functions=['logoutPortablePosAction','forgetPortablePosAccessIdAction'].map(name=>source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name).getText(source)).join('\n');
 const jar=new Map([['remembered','counter'],['key','active-key'],['signature','active-signature']]);const exports={};
 vm.runInNewContext(ts.transpileModule(functions,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,PORTABLE_POS_REMEMBERED_ID_COOKIE:'remembered',cookies:async()=>({delete:key=>jar.delete(key)}),redirect:()=>{throw Error('REDIRECT');}});
 await assert.rejects(exports.logoutPortablePosAction(),/Owner app/);assert.equal(jar.size,3);
 await assert.rejects(exports.forgetPortablePosAccessIdAction(),/REDIRECT/);assert.equal(jar.get('remembered'),undefined);assert.equal(jar.get('key'),'active-key');assert.equal(jar.get('signature'),'active-signature');
});


test('unsupported Customer admission is rejected before any grant or cookie mutation',async()=>{
 for(const clientProtocol of [undefined,0,2,'2','03','3 ',null])for(const action of ['pairCredentials','pair']){
  const f=fixture(),before=[...f.jar];await assert.rejects(f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action,code:'12345678',accessId:'fixture-id',passcode:'0012',requestId:keyId,secret:'b'.repeat(64),clientProtocol}),error=>error.status===426&&/No new session/.test(error.message));
  assert.equal(f.calls.length,0);assert.deepEqual([...f.jar],before);
 }
});
test('compatible Customer admission creates its grant and current snapshot sessions continue without re-enrollment',async()=>{
 const f=fixture();const paired=await f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action:'pairCredentials',accessId:'fixture-id',passcode:'0012',requestId:keyId,secret:'b'.repeat(64),clientProtocol:protocol.PORTABLE_SESSION_CLIENT_PROTOCOL});
 assert.equal(paired.role,'customer');assert.equal(paired.protocolVersion,protocol.PORTABLE_SESSION_CLIENT_PROTOCOL);assert.equal(f.calls.filter(c=>c.name==='enroll_portable_pair_customer').length,1);
 const current=await f.exports.handlePortableWorkstationRequest(new Request('http://local/api/pos/workstation'),{action:'customerAdmission',expectedCustomer:{workstationId:stationId,generation:7}});assert.equal(current.current.generation,7);assert.equal(current.protocolVersion,protocol.PORTABLE_SESSION_CLIENT_PROTOCOL);
});
