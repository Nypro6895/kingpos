// Executes the actual POST route, fresh Portable scope validator, generated
// command registry, capability helper and cancellation action. Only provider,
// cookies, tracing and unrelated transport boundaries use synthetic fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import ts from 'typescript';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const commandId = (module,name) => 'action.'+createHash('sha256').update(module+'#'+name).digest('hex').slice(0,24);
const cancelId = commandId('app/pos/portable/actions.ts','portableCancelPosHeldTicket');
const ownerIds = [commandId('app/service-relay/actions.ts','cancelPosHeldTicket'),commandId('app/salon-profile/operating-hours-actions.ts','saveProfileStatusOverride')];
const before = JSON.parse(fs.readFileSync('tests/fixtures/portable-command-allowlist-before-held-cancel.json','utf8'));
const allowlist = JSON.parse(fs.readFileSync('lib/app-local-portable-actions.generated.json','utf8'));
const source = file => fs.readFileSync(file,'utf8');
function functions(file,names) {
  const text=source(file),ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
  return names.map(name=>{
    const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
    assert.ok(node,'Exercise the original '+name);
    return node.getText(ast);
  }).join('\n')+'\nexport {'+names.join(',')+'};';
}

function fixture(options={}) {
  const calls={scopeReads:0,handlerReads:0,rpc:[],broadcast:[],dispatch:[]};
  const session={salon_id:id(1),key_id:id(2),capabilities:['portable.pos.use']};
  const cookieValues={'kingpos-portable-pos-key-id':id(2),'kingpos-portable-pos-session':'synthetic-session',...options.cookies};
  const context=vm.createContext({console,Request,Response,Headers,URL,TextDecoder,Uint8Array,FormData,Blob,File,Error,atob,btoa});
  const forbid=name=>()=>{throw Error('Unexpected fixture boundary: '+name)};
  const unavailable=new Proxy({}, {get:(_,name)=>name==='__esModule'?false:forbid(String(name))});
  function load(text,deps={}) {
    const module={exports:{}};
    const compiled=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
    vm.runInContext('(function(require,module,exports){'+compiled+'\n})',context)(name=>Object.hasOwn(deps,name)?deps[name]:unavailable,module,module.exports);
    return module.exports;
  }
  const capabilities=load(source('lib/pos-portable-capabilities.ts'));
  Object.assign(context,capabilities,{
    async requirePortablePosSessionContext(){calls.handlerReads++;if(options.handlerThrow)throw Error('Synthetic rejected handler context');return{
      keyId:id(2),signature:'server-device-signature',portableSession:{...session,capabilities:options.handlerCapabilities??session.capabilities},
      supabase:{async rpc(name,args){calls.rpc.push({name,args});return{error:options.rpcError?{message:options.rpcError}:null}}}
    }},
    async broadcastPosStaffChange(...args){calls.broadcast.push(args)}
  });
  const actions=load(functions('app/pos/portable/actions.ts',['hasPortableCapability','requirePortableCapability','portableCancelPosHeldTicket']));
  const portableScope=load(source('lib/app-local-portable-context-server.ts'),{
    'server-only':{},'next/headers':{async headers(){return new Headers()},async cookies(){return{get:name=>cookieValues[name]===undefined?undefined:{value:cookieValues[name]}}}},
    '@/app/pos/portable/actions':{async getCurrentPortablePosSession(){calls.scopeReads++;return options.sessionRevoked?null:{...session,...options.session}}},
    './bounded-get':{runReadWithDeadline:async pending=>await pending}
  });
  const registry=load(source('lib/app-local-commands-server.generated.ts'),{'server-only':{},'@/app/pos/portable/actions':actions});
  class AuthAvailabilityError extends Error {}
  class AppLocalUploadError extends Error {}
  const trace={run:operation=>operation(),measure:(_phase,operation)=>operation(),finish:response=>response,setCommand(){},failure(){},error(){},thrown(){},proxyUnavailable:false};
  const route=load(source('app/api/app-local/command/route.ts'),{
    '@/lib/request-origin':load(source('lib/request-origin.ts')),
    '@/lib/app-local-scope-id':load(source('lib/app-local-scope-id.ts')),
    '@/lib/app-local-command-codec':load(source('lib/app-local-command-codec.ts')),
    '@/lib/app-local-portable-context-server':portableScope,
    '@/lib/app-local-portable-actions.generated.json':allowlist,
    '@/lib/app-local-commands-server.generated':{async runAppLocalCommand(name,values){calls.dispatch.push(name);return await registry.runAppLocalCommand(name,values)}},
    '@/lib/app-local-portable-http-server':{async runAppLocalPortableHttpCommand(){return{handled:false}}},
    '@/lib/app-local-display-server':{async authorizeAppLocalDisplayCommand(){return false}},
    '@/lib/app-local-command-trace':{createAppLocalCommandTrace:()=>trace},
    '@/lib/app-local-guest-read-policy':{APP_LOCAL_GUEST_HIDDEN_POSTS_READ:'explore.hidden-posts'},
    '@/lib/supabase/auth-rest':{AuthAvailabilityError},'@/lib/app-local-upload-server':{AppLocalUploadError},
    'next/server':{async connection(){}},'next/headers':{async headers(){return new Headers()}}
  });
  async function send({scope=id(1)+':'+id(2),name=cancelId,args={values:[{visitId:id(3),revision:7,salonId:id(90),keyId:id(91),signature:'forged'}]},origin='https://fixture.invalid'}={}) {
    const response=await route.POST(new Request('https://fixture.invalid/api/app-local/command',{method:'POST',headers:{Origin:origin,'content-type':'application/json'},body:JSON.stringify({name,scope,args,requestId:id(4)})}));
    return{status:response.status,body:await response.json()};
  }
  return{send,calls};
}


export {fixture,cancelId,ownerIds,before,allowlist,id};
