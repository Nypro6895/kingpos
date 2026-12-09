import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {randomUUID} from 'node:crypto';
const protocol={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-session-protocol.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:protocol});
const source=ts.createSourceFile('actions.ts',fs.readFileSync('app/pos/portable/actions.ts','utf8'),ts.ScriptTarget.Latest,true);
const fn=source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='signInPortablePosAction').getText(source).replace('export async','async');
function fixture({oldKey='old-key',oldSignature='old-session',fail=false,message='Wrong PIN',abortFailure=false}={}){
 const jar=new Map([['kingpos-portable-pos-key-id',oldKey],['kingpos-portable-pos-session',oldSignature],['reylumi-portable-workstation','old-counter.old-secret'],['kingpos-workspace-device','device'],['reylumi-portable-device-secret','device-secret'],['reylumi-customer-workstation','independent-customer']]);
 const calls=[],rpcCalls=[],store={get:key=>jar.has(key)?{value:jar.get(key)}:undefined,set:(k,v)=>jar.set(k,v),delete:k=>jar.delete(k)};
 const workstation={async admitPortablePosRole(input){return context.createSupabaseServerClient().rpc('admit_portable_pos_role',input).abortSignal(AbortSignal.timeout(12000));},async getPortableWorkstationSession(){calls.push({selection:jar.get('reylumi-portable-workstation'),key:jar.get('kingpos-portable-pos-key-id')});return{current:null,workstations:[]};},async handlePortableWorkstationRequest(req,input){calls.push(input);}};
 const context={exports:{},...protocol,Request,AbortSignal,URLSearchParams,randomUUID,process:{env:{}},readString:(form,key)=>form.get(key)??'',readPortableReturnTo:()=>'/pos/portable',createSupabaseServerClient:()=>({rpc(...args){rpcCalls.push(args);return{async abortSignal(signal){assert.ok(signal instanceof AbortSignal);if(abortFailure==='response')return{data:null,error:{message:'AbortError: request aborted'},status:0};if(abortFailure)throw Error('Timed out');return fail?{data:{error:message}}:{data:{kind:'ready',role:'staff',handoffNonce:'a'.repeat(64),data:{key_id:'00000000-0000-4000-8000-000000000010',signature:'new-session',access_id:'new-id'}}};}}; }}),headers:async()=>new Headers(),cookies:async()=>store,cookieOptions:()=>({}),PORTABLE_POS_KEY_ID_COOKIE:'kingpos-portable-pos-key-id',PORTABLE_POS_SIGNATURE_COOKIE:'kingpos-portable-pos-session',PORTABLE_POS_REMEMBERED_ID_COOKIE:'remembered',redirect:()=>{throw Error('REDIRECT');},require:name=>{assert.equal(name,'@/lib/portable-workstation-server');return workstation;}};
 vm.runInNewContext(ts.transpileModule(fn+';exports.run=signInPortablePosAction;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return{jar,calls,rpcCalls,run:form=>context.exports.run({},form)};
}
async function signIn(f,clientProtocol='3'){const form=new FormData();form.set('access_id','new-id');form.set('passcode','0012');if(clientProtocol!==null)form.set('client_protocol',clientProtocol);return f.run(form);}

test('a successful different ID drops only the stale staff-counter cookie before binding its own counter',async()=>{
 const f=fixture();await assert.rejects(()=>signIn(f),/REDIRECT/);assert.equal(f.calls[0].selection,undefined);assert.equal(f.calls[0].key,'00000000-0000-4000-8000-000000000010');assert.equal(f.calls[1].action,'create');assert.equal(f.jar.get('kingpos-workspace-device'),'device');assert.equal(f.jar.get('reylumi-portable-device-secret'),'device-secret');assert.equal(f.jar.get('reylumi-customer-workstation'),'independent-customer');
});
test('failed PIN leaves the existing session untouched; retry of the same authority keeps its writer credential',async()=>{
 const failed=fixture({fail:true});assert.equal((await signIn(failed)).error,'Wrong PIN');assert.equal(failed.calls.length,0);assert.equal(failed.jar.get('kingpos-portable-pos-key-id'),'old-key');assert.equal(failed.jar.get('reylumi-portable-workstation'),'old-counter.old-secret');
 const same=fixture({oldKey:'00000000-0000-4000-8000-000000000010',oldSignature:'new-session'});await assert.rejects(()=>signIn(same),/REDIRECT/);assert.equal(same.calls[0].selection,'old-counter.old-secret');
});

test('same ID after Owner revocation drops the old writer before binding the new authority',async()=>{
 const f=fixture({oldKey:'00000000-0000-4000-8000-000000000010'});await assert.rejects(()=>signIn(f),/REDIRECT/);
 assert.equal(f.calls[0].selection,undefined);assert.equal(f.calls[0].key,'00000000-0000-4000-8000-000000000010');assert.equal(f.jar.get('kingpos-portable-pos-session'),'new-session');assert.equal(f.calls[1].action,'create');
 assert.equal(f.jar.get('reylumi-customer-workstation'),'independent-customer');
});
test('an occupied ID points to Owner session control without changing the current cookies',async()=>{
 const f=fixture({fail:true,message:'This POS ID is registered to POS. Ask the owner to release it before registering another device.'});
 assert.equal((await signIn(f)).error,'This ID is already in use. Open the Owner app to sign out this ID or create another ID.');
 assert.equal(f.calls.length,0);assert.equal(f.jar.get('kingpos-portable-pos-session'),'old-session');
});


test('obsolete POS form cannot occupy a new ID or modify the existing session before reload',async()=>{
 for(const clientProtocol of [null,'2','03','3 ','']){const f=fixture(),before=[...f.jar];const result=await signIn(f,clientProtocol);assert.equal(result.requiresReload,true);assert.match(result.error,/No new session/);assert.equal(f.rpcCalls.length,0);assert.equal(f.calls.length,0);assert.deepEqual([...f.jar],before);}
});


test('enrollment timeout returns an uncertain retry state without changing identity or auto-retrying',async()=>{
 for(const abortFailure of [true,'response']){const f=fixture({abortFailure}),before=[...f.jar];const result=await signIn(f);assert.equal(result.retryable,true);assert.match(result.error,/could not be confirmed/);assert.equal(f.rpcCalls.length,1);assert.deepEqual([...f.jar],before);assert.equal(f.calls.length,0);}
});
