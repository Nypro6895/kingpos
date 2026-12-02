import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const scope='00000000-0000-4000-8000-000000000101:00000000-0000-4000-8000-000000000102';
const station='00000000-0000-4000-8000-000000000103';
const expected={workstationId:station,generation:7};
function fixture({stale=false,denied=false}={}){
 const calls=[],scopes=[];
 const trace={run:fn=>fn(),finish:r=>r,thrown(){},measure:(_name,fn)=>fn(),setCommand(){},failure(){},error(){}};
 const handlers={GET:async req=>{calls.push({method:'GET',url:new URL(req.url),cookie:req.headers.get('cookie')});return Response.json(stale?{error:'This customer session changed.'}:{current:{id:station,generation:7}},{status:stale?401:200});},POST:async req=>{calls.push({method:'POST',url:new URL(req.url),input:await req.json(),cookie:req.headers.get('cookie')});return Response.json({current:{id:station,generation:7}});}};
 const values={
  '@/lib/request-origin':{effectiveRequestOrigin:req=>new URL(req.url).origin,isSameOriginMutation:req=>req.headers.get('origin')===new URL(req.url).origin},
  '@/lib/app-local-command-trace':{createAppLocalCommandTrace:()=>trace},
  'next/server':{connection:async()=>{}},'next/headers':{headers:async()=>new Headers(),cookies:async()=>({get:()=>undefined})},
  '@/lib/app-local-scope-id':{isAppLocalScopeId:value=>typeof value==='string'&&value.length>5,isAppLocalPortableScopeId:()=>true},
  '@/lib/app-local-portable-context-server':{requireAppLocalPortableScope:async value=>{scopes.push(value);if(denied||value!==scope)throw Object.assign(Error('Different workspace'),{status:409});}},
  '@/app/api/pos/workstation/route':handlers,
 };
 const stub=new Proxy({}, {get:()=>function UnrelatedNativeHandler(){throw Error('Unexpected unrelated native handler')}});
 const code=ts.transpileModule(fs.readFileSync('app/api/app-local/command/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};
 vm.runInNewContext(code,{exports,require:name=>values[name]??stub,URL,Headers,Request,Response,JSON,TextDecoder,Uint8Array,Number,Object,Array,Error});
 return{calls,scopes,async run(args,requestScope=scope){return exports.POST(new Request('https://reylumi.com/api/app-local/command',{method:'POST',headers:{origin:'https://reylumi.com','content-type':'application/json',cookie:'synthetic=unchanged'},body:JSON.stringify({name:'portable.workstation',requestId:'00000000-0000-4000-8000-000000000104',scope:requestScope,args})}));}};
}
test('native Customer GET forwards exact document snapshot without replacing it from current cookies',async()=>{
 const f=fixture(),r=await f.run({method:'GET',role:'customer',expectedCustomer:expected});assert.equal(r.status,200);assert.deepEqual(f.scopes,[scope]);assert.equal(f.calls.length,1);assert.equal(f.calls[0].url.searchParams.get('expectedWorkstationId'),station);assert.equal(f.calls[0].url.searchParams.get('expectedGeneration'),'7');assert.equal(f.calls[0].cookie,'synthetic=unchanged');
});
test('native Customer POST forwards and binds top-level or nested snapshot',async()=>{
 for(const shape of ['top','nested','both']){const f=fixture(),input={action:'customerAdmission',...(shape!=='top'?{expectedCustomer:expected}:{})};const r=await f.run({method:'POST',input,...(shape!=='nested'?{expectedCustomer:expected}:{})});assert.equal(r.status,200);assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].input)),{action:'customerAdmission',expectedCustomer:expected});assert.deepEqual(f.scopes,[scope]);}
});
test('malformed or mismatched native snapshots are rejected before the workstation handler',async()=>{
 for(const bad of [null,'bad',{},[],{...expected,generation:'7'},{...expected,generation:NaN},{...expected,extra:'unsafe'},{...expected,workstationId:'bad'}]){const f=fixture(),r=await f.run({method:'GET',role:'customer',expectedCustomer:bad});assert.equal(r.status,400);assert.equal(f.calls.length,0);}
 const f=fixture(),r=await f.run({method:'POST',expectedCustomer:expected,input:{action:'customerAdmission',expectedCustomer:{...expected,generation:8}}});assert.equal(r.status,400);assert.equal(f.calls.length,0);
});
test('a stale Customer rejection remains 401 and does not deliver a new session to the cached document',async()=>{
 const f=fixture({stale:true}),r=await f.run({method:'GET',role:'customer',expectedCustomer:expected});assert.equal(r.status,401);const body=await r.json();assert.equal(body.ok,false);assert.equal(body.data,undefined);assert.equal(f.calls[0].url.searchParams.get('expectedGeneration'),'7');
});
test('native current-scope authorization remains mandatory with a valid Customer snapshot',async()=>{
 const f=fixture({denied:true}),r=await f.run({method:'GET',role:'customer',expectedCustomer:expected});assert.equal(r.status,409);assert.equal(f.calls.length,0);
});

test('native staff GET and POST preserve the original ID and enrollment UUID',async()=>{
 const expectedStaff={keyId:'00000000-0000-4000-8000-000000000102',generation:'00000000-0000-4000-8000-000000000105'};
 const f=fixture(),read=await f.run({method:'GET',role:'staff',expectedStaff});assert.equal(read.status,200);
 assert.equal(f.calls[0].url.searchParams.get('expectedKeyId'),expectedStaff.keyId);assert.equal(f.calls[0].url.searchParams.get('expectedStaffGeneration'),expectedStaff.generation);
 const write=await f.run({method:'POST',expectedStaff,input:{action:'heartbeat'}});assert.equal(write.status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(f.calls[1].input)),{action:'heartbeat',expectedStaff});
});
test('invalid or conflicting native staff authority never reaches a business handler',async()=>{
 const good={keyId:'00000000-0000-4000-8000-000000000102',generation:'00000000-0000-4000-8000-000000000105'};
 for(const expectedStaff of [null,{},[],{...good,generation:7},{...good,keyId:'bad'},{...good,extra:'unsafe'}]){const f=fixture(),r=await f.run({method:'GET',role:'staff',expectedStaff});assert.equal(r.status,400);assert.equal(f.calls.length,0);}
 const f=fixture(),r=await f.run({method:'POST',expectedStaff:good,input:{action:'preview',expectedStaff:{...good,generation:'00000000-0000-4000-8000-000000000106'}}});assert.equal(r.status,400);assert.equal(f.calls.length,0);
});
test('cached native Portable logout cannot revoke authority; Forget only clears the remembered input',async()=>{
 const file=ts.createSourceFile('actions.ts',fs.readFileSync('app/pos/portable/actions.ts','utf8'),ts.ScriptTarget.Latest,true);
 const names=['logoutPortablePosAction','forgetPortablePosAccessIdAction'];const functions=file.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text)).map(n=>n.getText(file).replace('export async','async')).join('\n');
 const jar=new Map([['remembered','fixture'],['kingpos-portable-pos-key-id','key'],['kingpos-portable-pos-session','session'],['reylumi-portable-workstation','writer']]),calls=[];
 const exports={};const code=ts.transpileModule(functions+';exports.logout=logoutPortablePosAction;exports.forget=forgetPortablePosAccessIdAction;',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,PORTABLE_POS_REMEMBERED_ID_COOKIE:'remembered',cookies:async()=>({delete:key=>{calls.push(key);jar.delete(key);}}),redirect:()=>{throw Error('REDIRECT')},logoutPortableWorkstationWriter:()=>{throw Error('No authority release allowed')},createSupabaseServerClient:()=>{throw Error('No server logout allowed')}});
 await assert.rejects(()=>exports.logout(),/Owner app/);assert.equal(calls.length,0);await assert.rejects(()=>exports.forget(),/REDIRECT/);assert.deepEqual(calls,['remembered']);assert.equal(jar.get('kingpos-portable-pos-session'),'session');assert.equal(jar.get('reylumi-portable-workstation'),'writer');
});
