import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync('lib/portable-workstation-server.ts','utf8'),ast=ts.createSourceFile('source.ts',source,ts.ScriptTarget.Latest,true);
const nodes=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='portableWorkstationRpcClient'||ts.isVariableStatement(node)&&node.declarationList.declarations.some(declaration=>declaration.name.getText(ast)==='STATION_DRAFT_RPCS'));
const code=ts.transpileModule(nodes.map(node=>node.getText(ast)).join('\n'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(legacy=false){const exports={},checks=[],raw=[],elevated=[];vm.runInNewContext(code,{exports,Proxy,Reflect,Set,PortableWorkstationError:Error,isRecord:value=>Boolean(value&&typeof value==='object'&&!Array.isArray(value)),assertPortableWorkstationWriter:async input=>{checks.push(input);if(input.token!=='own-token')throw Error('This receipt belongs to another workstation.');return legacy?null:{id:'station'};},serviceClient:()=>({rpc:(name,args)=>{elevated.push({name,args});return{data:{ticketId:'ticket'},error:null};}})});const original={rpc:(name,args)=>{raw.push({name,args});return{data:{ticketId:'ticket'},error:null};}};return{client:exports.portableWorkstationRpcClient(original,{keyId:'own-key',deviceId:'own-device'}),checks,raw,elevated};}
test('atomic Portable submit retains exact key/device/token writer binding before the existing service proxy',async()=>{
 const f=fixture(),args={p_key_id:'own-key',p_receipt:{liveDraftToken:'own-token'},p_expected_version:7};await f.client.rpc('submit_pos_portable_receipt_and_finalize',args);assert.equal(f.raw.length,0);assert.equal(f.elevated.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.checks)),[{keyId:'own-key',deviceId:'own-device',token:'own-token'}]);assert.equal(f.elevated[0].args,args);
 for(const patch of[{p_key_id:'foreign-key'},{p_receipt:{liveDraftToken:'foreign-token'}}]){const denied=fixture();await assert.rejects(denied.client.rpc('submit_pos_portable_receipt_and_finalize',{...args,...patch}),/cannot edit|another workstation/);assert.equal(denied.elevated.length,0);assert.equal(denied.raw.length,0);}
});
test('new atomic endpoint cannot elevate arbitrary RPCs and preserves legacy/no-token and old endpoint behavior',async()=>{
 for(const [name,args]of[['unlisted_rpc',{p_key_id:'own-key',p_receipt:{liveDraftToken:'own-token'}}],['submit_pos_portable_receipt_and_finalize',{p_key_id:'own-key',p_receipt:{}}]]){const f=fixture();await f.client.rpc(name,args);assert.equal(f.raw.length,1);assert.equal(f.elevated.length,0);assert.equal(f.checks.length,0);}
 const legacy=fixture(true);await legacy.client.rpc('submit_pos_portable_receipt_and_finalize',{p_key_id:'own-key',p_receipt:{liveDraftToken:'own-token'}});assert.equal(legacy.raw.length,1);assert.equal(legacy.elevated.length,0);
 const existing=fixture();await existing.client.rpc('finalize_pos_portable_live_draft',{p_key_id:'own-key',p_token:'own-token'});assert.equal(existing.checks.length,1);assert.equal(existing.elevated.length,1);
});
