// Exercise the real command POST, fresh Portable scope validation, generated
// dispatch registry and original shared-draft action functions. Providers and
// unrelated transports are isolated; this suite never contacts a live service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const moduleName = 'app/pos/portable/actions.ts';
const actionNames = ['portableListSharedDrafts','portableSaveSharedDraft','portableCancelSharedDraft'];
const actionId = name => 'action.'+createHash('sha256').update(moduleName+'#'+name).digest('hex').slice(0,24);
const source = file => fs.readFileSync(file,'utf8');
const allowlist = JSON.parse(source('lib/app-local-portable-actions.generated.json'));
const policy = JSON.parse(source('lib/app-local-command-policy.json'));
const serial = value => JSON.parse(JSON.stringify(value));
const recovery = () => ({draft:{customerId:null,customerName:'',customerLookup:'',note:''},customer:null,lines:[]});

function originalFunctions(file,names) {
  const ast = ts.createSourceFile(file,source(file),ts.ScriptTarget.Latest,true);
  return names.map(name=>{
    const declaration = ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
    assert.ok(declaration,'Exercise the original '+name);
    return declaration.getText(ast);
  }).join('\n')+'\nexport {'+names.join(',')+'};';
}

function fixture(options={}) {
  const calls = {scope:0,auth:0,rpc:[],broadcast:[],dispatch:[]};
  const session = {salon_id:id(1),key_id:id(2),capabilities:['portable.pos.use']};
  const retained = {id:id(3),revision:8,state:'saved',payload:recovery(),label:'Sample'};
  const cookieValues = {'kingpos-portable-pos-key-id':id(2),'kingpos-portable-pos-session':'fixture-session',...options.cookies};
  const context = vm.createContext({console,Request,Response,Headers,URL,TextDecoder,Uint8Array,FormData,Blob,File,Error,atob,btoa});
  const forbidden = name => ()=>{throw Error('Unexpected boundary: '+name);};
  const unused = new Proxy({}, {get:(_target,name)=>name==='__esModule'?false:forbidden(String(name))});
  function load(text,deps={}) {
    const module = {exports:{}};
    const code = ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    vm.runInContext('(function(require,module,exports){'+code+'\n})',context)(name=>Object.hasOwn(deps,name)?deps[name]:unused,module,module.exports);
    return module.exports;
  }
  Object.assign(context,load(source('lib/pos-portable-capabilities.ts')),load(source('lib/portable-shared-draft.ts')),{
    async requirePortablePosSessionContext() {
      calls.auth++;
      return {keyId:id(2),signature:'server-bound-signature',portableSession:{...session,capabilities:options.capabilities??session.capabilities},supabase:{async rpc(name,args) {
        calls.rpc.push({name,args});
        return options.rpcError ? {error:{message:options.rpcError}} : {data:name==='get_pos_portable_shared_drafts'?[retained]:retained,error:null};
      }}};
    },
    after(callback){callback();},
    async broadcastPosStaffChange(...values){calls.broadcast.push(values);},
  });
  const actions = load(originalFunctions(moduleName,['hasPortableCapability','requirePortableCapability',...actionNames]));
  const scope = load(source('lib/app-local-portable-context-server.ts'),{
    'server-only':{},
    'next/headers':{async headers(){return new Headers();},async cookies(){return{get:name=>cookieValues[name]===undefined?undefined:{value:cookieValues[name]}};}},
    '@/app/pos/portable/actions':{async getCurrentPortablePosSession(){calls.scope++;return options.revoked?null:{...session,...options.session};}},
    './bounded-get':{runReadWithDeadline:async pending=>await pending},
  });
  const registry = load(source('lib/app-local-commands-server.generated.ts'),{'server-only':{},'@/app/pos/portable/actions':actions});
  const trace = {run:operation=>operation(),measure:(_phase,operation)=>operation(),finish:response=>response,setCommand(){},failure(){},error(){},thrown(){},proxyUnavailable:false};
  class AuthAvailabilityError extends Error {}
  class AppLocalUploadError extends Error {}
  const route = load(source('app/api/app-local/command/route.ts'),{
    '@/lib/request-origin':load(source('lib/request-origin.ts')),
    '@/lib/app-local-scope-id':load(source('lib/app-local-scope-id.ts')),
    '@/lib/app-local-command-codec':load(source('lib/app-local-command-codec.ts')),
    '@/lib/app-local-portable-context-server':scope,
    '@/lib/app-local-portable-actions.generated.json':allowlist,
    '@/lib/app-local-commands-server.generated':{async runAppLocalCommand(name,values){calls.dispatch.push(name);return registry.runAppLocalCommand(name,values);}},
    '@/lib/app-local-portable-http-server':{async runAppLocalPortableHttpCommand(){return{handled:false};}},
    '@/lib/app-local-display-server':{async authorizeAppLocalDisplayCommand(){return false;}},
    '@/lib/app-local-command-trace':{createAppLocalCommandTrace:()=>trace},
    '@/lib/app-local-guest-read-policy':{APP_LOCAL_GUEST_HIDDEN_POSTS_READ:'explore.hidden-posts'},
    '@/lib/supabase/auth-rest':{AuthAvailabilityError},
    '@/lib/app-local-upload-server':{AppLocalUploadError},
    'next/server':{async connection(){}},'next/headers':{async headers(){return new Headers();}},
  });
  async function send(name,values=[],override={}) {
    const response = await route.POST(new Request('https://fixture.invalid/api/app-local/command',{
      method:'POST',headers:{Origin:override.origin??'https://fixture.invalid','content-type':'application/json'},
      body:JSON.stringify({name:actionId(name),scope:override.scope??id(1)+':'+id(2),args:{values},requestId:id(4)}),
    }));
    return {status:response.status,body:await response.json()};
  }
  return {calls,send,retained};
}

test('shared-draft action IDs are explicitly pinned and available to the native Portable command route',()=>{
  for(const name of actionNames){assert.ok(policy.modules[moduleName].includes(name));assert.ok(allowlist.ids.includes(actionId(name)));}
  assert.equal(new Set(allowlist.ids).size,allowlist.ids.length);
});

test('list dispatch uses a freshly validated device and returns draft data without mutation broadcasts',async()=>{
  const f = fixture(),response = await f.send(actionNames[0]);
  assert.equal(response.status,200);
  assert.deepEqual(response.body.data.value.rows,[f.retained]);
  assert.equal(f.calls.scope,1);assert.equal(f.calls.auth,1);
  assert.deepEqual(serial(f.calls.rpc),[{name:'get_pos_portable_shared_drafts',args:{p_key_id:id(2),p_session_signature:'server-bound-signature'}}]);
  assert.deepEqual(f.calls.broadcast,[]);
});

test('save forwards the stable draft revision and incomplete payload with server-bound authority',async()=>{
  const f = fixture();
  const input = {id:id(3),expectedRevision:7,label:'Draft without prices',state:'saved',payload:{...recovery(),lines:[{id:'draft-line',service_id:null,staff_id:'',staff_name:null,service_label:'Custom service',amount:0,amount_input:'',amount_parts:[]}]},visitId:id(5),bookingId:id(6),keyId:id(90),signature:'forged'};
  const response = await f.send(actionNames[1],[input]);
  assert.equal(response.status,200);assert.deepEqual(response.body.data.value.draft,f.retained);
  assert.deepEqual(serial(f.calls.rpc),[{name:'save_pos_portable_shared_draft',args:{p_key_id:id(2),p_session_signature:'server-bound-signature',p_id:id(3),p_expected_revision:7,p_payload:input.payload,p_label:input.label,p_state:'saved',p_visit_id:id(5),p_booking_id:id(6)}}]);
  assert.deepEqual(serial(f.calls.broadcast),[[id(1),'waiting'],[id(1),'pos']]);
});

test('cancel command keeps the revision check and original Portable authorization',async()=>{
  const f = fixture(),response = await f.send(actionNames[2],[{id:id(3),revision:7,salonId:id(90)}]);
  assert.equal(response.status,200);assert.deepEqual(response.body.data.value.draft,f.retained);
  assert.deepEqual(serial(f.calls.rpc),[{name:'cancel_pos_portable_shared_draft',args:{p_key_id:id(2),p_session_signature:'server-bound-signature',p_id:id(3),p_expected_revision:7}}]);
  assert.deepEqual(serial(f.calls.broadcast),[[id(1),'pos']]);
});

test('malformed revisions and payloads cannot invoke a shared-draft RPC',async()=>{
  const valid = {id:id(3),expectedRevision:0,label:'Draft',payload:recovery()};
  const invalid = [{...valid,id:'invalid'},{...valid,id:'-'.repeat(36)},{...valid,visitId:'not-a-visit'},{...valid,bookingId:'-'.repeat(36)},{...valid,expectedRevision:-1},{...valid,expectedRevision:1.5},{...valid,payload:[]},{...valid,payload:{draft:{},lines:[]}},{...valid,state:'completed'},{...valid,label:'a'.repeat(301)},{...valid,payload:{...recovery(),value:'a'.repeat(128001)}}];
  for(const input of invalid){const f=fixture(),response=await f.send(actionNames[1],[input]);assert.ok(response.body.data.value.error);assert.deepEqual(f.calls.rpc,[]);assert.deepEqual(f.calls.broadcast,[]);}
  for(const revision of [0,-1,1.5]){const f=fixture(),response=await f.send(actionNames[2],[{id:id(3),revision}]);assert.ok(response.body.data.value.error);assert.deepEqual(f.calls.rpc,[]);}
});

test('conflict responses retain an error and never broadcast success',async()=>{
  for(const name of actionNames){const f=fixture({rpcError:'This draft changed on another register.'});const values=name===actionNames[0]?[]:name===actionNames[1]?[{id:id(3),expectedRevision:7,label:'Draft',payload:recovery()}]:[{id:id(3),revision:7}];const response=await f.send(name,values);assert.equal(response.body.data.value.error,'This draft changed on another register.');assert.deepEqual(f.calls.broadcast,[]);}
});

test('cross-origin, stale-scope, locked and revoked sessions cannot reach shared-draft actions',async()=>{
  for(const name of actionNames){
    for(const [options,override,status] of [[{}, {origin:'https://outside.invalid'},403],[{}, {scope:id(1)+':'+id(9)},409],[{cookies:{'kingpos-portable-local-lock':'1'}},{},401],[{revoked:true},{},503]]){
      const f=fixture(options),response=await f.send(name,[],override);assert.equal(response.status,status);assert.deepEqual(f.calls.rpc,[]);assert.equal(f.calls.auth,0);
    }
    const f=fixture({capabilities:[]});const values=name===actionNames[0]?[]:name===actionNames[1]?[{id:id(3),expectedRevision:7,label:'Draft',payload:recovery()}]:[{id:id(3),revision:7}];const response=await f.send(name,values);assert.ok(response.body.data.value.error);assert.equal(f.calls.auth,1);assert.deepEqual(f.calls.rpc,[]);
  }
});

test('hosted and app-local Portable renderers receive the same shared-draft actions',()=>{
  for(const file of ['app/(app)/pos/portable/page.tsx','components/app-local-portable-workspace.tsx']){
    const text=source(file);
    assert.match(text,/sharedDraftActions=\{\{\s*list:\s*portableListSharedDrafts,\s*save:\s*portableSaveSharedDraft,\s*cancel:\s*portableCancelSharedDraft\s*\}\}/);
  }
});
