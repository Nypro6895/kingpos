import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
const original=path=>execFileSync('git',['show','d061779:'+path],{cwd:process.cwd(),encoding:'utf8'});
function definition(source,name){const ast=ts.createSourceFile('source.ts',source,ts.ScriptTarget.Latest,true);const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert.ok(node,name);return node.getText(ast);}
function fixture(before=false,options={}){
 const actions=before?original('app/pos/portable/actions.ts'):fs.readFileSync('app/pos/portable/actions.ts','utf8'),workstations=before?original('lib/portable-workstation-server.ts'):fs.readFileSync('lib/portable-workstation-server.ts','utf8');
 const code=[definition(actions,'loadPortablePosDeskData'),...(before?[definition(workstations,'resolvePortableWorkstationDraft')]:[definition(workstations,'resolvePortableWorkstationDraftState')]),'export{loadPortablePosDeskData};'].join('\n');
 const calls=[],exports={};let checks=0,releaseDraft,releaseAddOns;
 const liveDraft={id:'paired-draft',version:8,status:'draft'},station={id:'station'};
 const check=async()=>{calls.push('writer');checks++;if(options.revoke&&checks>1)throw Error('Synthetic writer revoked');return options.legacy?null:station;};
 const supabase={rpc:async name=>{calls.push(name);return{error:null,data:name==='get_pos_portable_desk_data'?{settings:{},staff:[{id:'staff'}],services:[{id:'service'}],liveDraft:{id:'legacy-draft'}}:{id:'bound-legacy-draft'}};}};
 const addon=async services=>{calls.push('add-ons:start');if(options.hold)await new Promise(resolve=>{releaseAddOns=resolve;});calls.push('add-ons:end');return services.map(row=>({...row,booking_parent_service_id:null}));};
 const context={exports,require:name=>{assert.equal(name,'@/app/pos/actions');return{getPosLiveDraft:async()=>{calls.push('paired-draft:start');if(options.hold)await new Promise(resolve=>{releaseDraft=resolve;});calls.push('paired-draft:end');return{ok:true,data:liveDraft};}};},assertPortableWorkstationWriter:check,draftToken:async()=>{calls.push('draft-token');return'synthetic-private-token';},PortableWorkstationError:Error,
  requirePortablePosSessionContext:async()=>{await check();return{keyId:'key',signature:'signature',portableSession:{salon_id:'salon',salon_name:'Synthetic salon'},supabase};},getPortableBusinessDate:async()=>{calls.push('clock');return'2026-12-16';},cookies:async()=>({get:()=>({value:'device'})}),normalizePosSettingsPayload:()=>({}),getPosDeskDefaults:()=>({}),normalizePortableString:value=>value??'',normalizePortableWaitingVisits:value=>value??[],normalizePortableDeskStaffRows:rows=>rows,normalizeLiveDraft:value=>value,withPortableServiceAddOns:addon,Promise};
 vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
 return{read:exports.loadPortablePosDeskData,calls,release:()=>{releaseDraft?.();releaseAddOns?.();},releaseDraft:()=>releaseDraft?.(),releaseAddOns:()=>releaseAddOns?.()};
}
const turn=()=>new Promise(resolve=>setImmediate(resolve)),json=value=>JSON.parse(JSON.stringify(value));
test('actual Portable desk keeps the same DTO and legacy binding but removes one duplicate writer admission',async()=>{
 for(const legacy of[false,true]){const before=fixture(true,{legacy}),after=fixture(false,{legacy});assert.deepEqual(json(await after.read()),json(await before.read()));assert.equal(before.calls.filter(value=>value==='writer').length,3);assert.equal(after.calls.filter(value=>value==='writer').length,2);for(const name of['get_pos_portable_desk_data','get_pos_workspace_draft'])assert.equal(after.calls.filter(value=>value===name).length,1);}
});
test('independent add-on read overlaps final draft resolution and final revocation still fails closed',async()=>{
 const before=fixture(true,{hold:true}),old=before.read();await turn();assert.ok(before.calls.includes('paired-draft:start'));assert.equal(before.calls.includes('add-ons:start'),false);before.releaseDraft();await turn();assert.ok(before.calls.includes('add-ons:start'));before.releaseAddOns();await old;
 const after=fixture(false,{hold:true}),current=after.read();await turn();assert.ok(after.calls.includes('paired-draft:start'));assert.ok(after.calls.includes('add-ons:start'));after.release();await current;
 const revoked=fixture(false,{revoke:true});await assert.rejects(revoked.read(),/writer revoked/);assert.equal(revoked.calls.filter(value=>value==='writer').length,2);
});
