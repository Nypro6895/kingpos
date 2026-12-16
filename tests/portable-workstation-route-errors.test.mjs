import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import test from 'node:test';
import assert from 'node:assert/strict';

function fixture(cause){
 const logs=[],exports={};
 class PortableWorkstationError extends Error{constructor(message,status){super(message);this.status=status;}}
 const fail=async()=>{throw typeof cause==='function'?cause(PortableWorkstationError):cause;};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/api/pos/workstation/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,Error,console:{error:(...values)=>logs.push(values)},require:name=>name==='next/server'?{NextResponse:{json:(value,init)=>Response.json(value,init)}}:name.endsWith('request-origin')?{isSameOriginMutation:()=>true}:{PortableWorkstationError,getPortableWorkstationSession:fail,handlePortableWorkstationRequest:fail},
 });
 return{exports,logs};
}

test('unexpected workstation failures record only exception name and stack frames, never the private message or request body',async()=>{
 const error=new Error('private-token-and-customer-name');error.stack='Error: private-token-and-customer-name\n    at verifyRole (server.js:10:2)\n    at async readSession (server.js:20:3)';
 const f=fixture(error),response=await f.exports.POST(new Request('https://fixture.invalid/api/pos/workstation',{method:'POST',body:JSON.stringify({action:'customerAction',secret:'request-secret-never-log'})}));
 assert.equal(response.status,503);assert.equal((await response.json()).error,'Workstation connection is temporarily unavailable.');
 assert.equal(f.logs.length,1);assert.equal(f.logs[0][0],'portable.workstation.unexpected');assert.equal(f.logs[0][1].name,'Error');assert.equal(f.logs[0][1].frames.length,2);
 assert.equal(JSON.stringify(f.logs).includes('private-token'),false);assert.equal(JSON.stringify(f.logs).includes('request-secret'),false);
});

test('expected admission and transfer fences retain their public status and do not create unexpected-failure diagnostics',async()=>{
 const f=fixture(ErrorType=>new ErrorType('This POS session changed.',401));
 const response=await f.exports.GET(new Request('https://fixture.invalid/api/pos/workstation'));
 assert.equal(response.status,401);assert.deepEqual(await response.json(),{error:'This POS session changed.'});assert.equal(f.logs.length,0);
});

test('multiline private error messages cannot forge a logged stack frame',async()=>{
 const error=new Error('private first line\n    at forged-private-customer-frame');
 error.stack='Error: '+error.message+'\n    at verifyRole (server.js:10:2)';
 const f=fixture(error);await f.exports.GET(new Request('https://fixture.invalid/api/pos/workstation'));
 assert.equal(f.logs[0][1].frames.length,1);assert.equal(f.logs[0][1].frames[0],'at verifyRole (server.js:10:2)');
 assert.equal(JSON.stringify(f.logs).includes('private'),false);
});

test('nonstandard or incomplete stack headers omit frames rather than risk logging message content',async()=>{
 for(const stack of ['VendorTrace: private-message\n    at private-message-frame','Error: private-message-suffix\n    at private-message-frame']){
  const error=new Error('private-message');error.stack=stack;const f=fixture(error);
  await f.exports.GET(new Request('https://fixture.invalid/api/pos/workstation'));
  assert.equal(f.logs[0][1].name,'Error');assert.equal(f.logs[0][1].frames.length,0);assert.equal(JSON.stringify(f.logs).includes('private'),false);
 }
});
