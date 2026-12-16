import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {noDesktopReceipt} from './helpers/portable-no-desktop-receipt.mjs';

const keyId='00000000-0000-4000-8000-000000000010',generation='00000000-0000-4000-8000-000000000011',nextGeneration='00000000-0000-4000-8000-000000000012';
const initial={keyId,generation};
const compiled=ts.transpileModule(fs.readFileSync('lib/portable-workstation-client.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const protocol={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/portable-workstation-protocol.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:protocol,crypto,TextEncoder,btoa});
const settled=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<100;i++){if(check())return;await settled();}assert.ok(check(),'expected async transport work completed');}
function fixture(native=false){
 const exports={},calls=[],executed=[],timers=[],locks=[],losses=[];let idSession={...initial},numericGeneration=1,ignoreFence=false;
 function events(){const listeners=new Map();return{addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},dispatch(name){for(const fn of [...listeners.get(name)??[]])fn(new Event(name));},dispatchEvent(event){if(event.type==='kingpos:portable-lock')locks.push(event.type);this.dispatch(event.type);}};}
 const window=events(),document={...events(),visibilityState:'visible'};
 const current=()=>({id:'00000000-0000-4000-8000-000000000020',generation:numericGeneration,staffOnline:true,canInteract:true,topic:'topic-'+numericGeneration,verificationKey:'fixture',label:'POS',role:'staff',customerPaired:true,canHandover:false});
 const route=async(method,input,role,expected)=>{
  calls.push({method,input,role,expected});
  if(expected&&!ignoreFence&&(expected.keyId!==idSession.keyId||expected.generation!==idSession.generation))throw Object.assign(Error('POS session changed'),{status:401});
  if(method==='GET')return{role:'staff',idSession:{...idSession},current:current()};
  if(!expected)throw Object.assign(Error('Update this POS before continuing'),{status:426});
  executed.push({action:input.action,idSession:{...idSession}});
  return input.action==='heartbeat'?{current:current()}:{ok:true};
 };
 const host={isNative:native,async command(name,payload){assert.equal(name,'portable.workstation');return route(payload.method,payload.input,payload.role,payload.expectedStaff);}};
 vm.runInNewContext(compiled,{exports,require:name=>name.endsWith('portable-workstation-protocol')?protocol:name.endsWith('portable-desktop-receipt')?noDesktopReceipt(window):name.endsWith('portable-session-lifecycle')?{signalPortableSessionLoss:loss=>losses.push(JSON.parse(JSON.stringify(loss)))}:name.endsWith('portable-benefits-events')?{subscribePortableBenefitsChanged:()=>()=>{},publishPortableBenefitsChanged:()=>{}}:name.endsWith('app-local-host')?{getAppLocalHost:()=>host,appLocalRequestId:()=>crypto.randomUUID()}:name.endsWith('supabase/browser')?{createSupabaseBrowserClient:()=>null}:{},window,document,Event,AbortSignal,Response,TextEncoder,Uint8Array,Map,Set,atob,btoa,crypto,queueMicrotask,
  fetch:async(url,options)=>{const parsed=new URL(url,'https://fixture.invalid'),input=options.body?JSON.parse(options.body):undefined;const expected=input?.expectedStaff??(parsed.searchParams.has('expectedKeyId')?{keyId:parsed.searchParams.get('expectedKeyId'),generation:parsed.searchParams.get('expectedStaffGeneration')}:undefined);try{return Response.json(await route(options.method,input,parsed.searchParams.get('role')??undefined,expected));}catch(error){return Response.json({error:error.message},{status:error.status??500});}},
  setInterval(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearInterval(timer){timer.cleared=true;},setTimeout(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearTimeout(timer){timer.cleared=true;},
 });
 return{exports,calls,executed,document,window,timers,locks,losses,setAuth:value=>idSession={...value},setNumericGeneration:value=>numericGeneration=value,setIgnoreFence:value=>ignoreFence=value};
}
const callbacks={tip:()=>true,customer:()=>true,dismissCompleted(){},state:()=>({dirty:true,pending:false})};
const preview=revision=>({cartId:'original-cart',revision,payload:{token:'private-local-draft',staffLines:[],subtotal:25,totalBeforeTip:25,total:25,tip:0}});

for(const native of [false,true])test(`${native?'native':'HTTP'} staff publisher uses its original ID authority and never publishes into replacement cookies`,async()=>{
 const f=fixture(native),publisher=f.exports.connectPairedStaffReceipt(callbacks,initial,'salon:'+keyId);
 await until(()=>f.calls.some(call=>call.method==='GET'));await settled();publisher.publish(preview('r1'));
 await until(()=>f.executed.some(call=>call.action==='preview'));
 assert.ok(f.calls.every(call=>call.expected?.keyId===keyId&&call.expected.generation===generation));
 assert.ok(f.calls.some(call=>call.input?.action==='heartbeat'));
 f.setNumericGeneration(2);f.window.dispatch('kingpos:workstation-changed');await settled();publisher.publish(preview('r2'));
 await until(()=>f.executed.filter(call=>call.action==='preview').length>=2);
 assert.equal(f.locks.length,0,'normal workstation/topic rotation stays within the same ID authority');
 const accepted=f.executed.length;f.setAuth({keyId,generation:nextGeneration});publisher.publish(preview('r3'));
 await until(()=>f.losses.length===1);
 for(const timer of f.timers.filter(timer=>timer.delay===10000&&!timer.cleared))timer.fn();f.window.dispatch('online');await settled();
 assert.equal(f.executed.length,accepted,'replacement cookie receives no heartbeat or preview from the retired publisher');
 assert.equal(f.locks.length,0);assert.deepEqual(f.losses,[{scope:'salon:'+keyId,generation,reason:'revoked'}]);assert.ok(f.calls.every(call=>call.expected?.generation===generation));
 publisher.close();
 const replacement=f.exports.connectWorkstation({role:'staff',expectedStaff:{keyId,generation:nextGeneration}});await settled();
 assert.equal(replacement.current()?.generation,2);await replacement.request({action:'heartbeat',online:false});
 assert.equal(f.calls.at(-1).expected.generation,nextGeneration);replacement.close();
});

test('staff authority captures once while workstation numeric generation may change',async()=>{
 const f=fixture(),sessions=[];const connection=f.exports.connectWorkstation({role:'staff',authorityScope:'salon:'+keyId,session:session=>sessions.push(session.current.generation)});
 await settled();assert.equal(f.calls[0].expected,undefined,'read-only new mount may bootstrap');
 await connection.send('ack',{id:'intent-one',accepted:true});assert.equal(f.calls.at(-1).expected.generation,generation);
 f.setNumericGeneration(9);f.window.dispatch('online');await settled();assert.deepEqual(sessions,[1,9]);assert.equal(f.locks.length,0);
 f.setIgnoreFence(true);f.setAuth({keyId,generation:nextGeneration});f.window.dispatch('online');await settled();
 assert.deepEqual(sessions,[1,9]);assert.equal(connection.current(),null);assert.equal(f.losses.length,1);assert.equal(f.locks.length,0);
 const requests=f.calls.length;await assert.rejects(connection.request({action:'heartbeat'}),error=>error.status===401);f.window.dispatch('online');await settled();assert.equal(f.calls.length,requests);connection.close();
});

test('seeded staff GET cannot adopt a different ID even if the server returns success',async()=>{
 const f=fixture();f.setIgnoreFence(true);f.setAuth({keyId:'00000000-0000-4000-8000-000000000099',generation});
 const connection=f.exports.connectWorkstation({role:'staff',authorityScope:'salon:'+keyId,expectedStaff:initial});await settled();
 assert.equal(connection.current(),null);assert.equal(f.losses.length,1);assert.equal(f.locks.length,0);await assert.rejects(connection.send('preview',{}));connection.close();
});

test('Portable lifecycle bridge fences its own GET and lock heartbeat, then signals scoped loss without navigating',async()=>{
 const source=ts.createSourceFile('bridge.tsx',fs.readFileSync('app/pos/portable/paired-workstation-bridge.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let effect;function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(source)==='useEffect')effect=node.arguments[0];ts.forEachChild(node,visit);}visit(source);assert.ok(effect);
 const exports={},calls=[],locks=[],redirects=[],losses=[],listeners=new Map();let replaced=false;
 const window={addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},dispatchEvent(event){if(event.type==='kingpos:portable-lock')locks.push(event.type);for(const fn of [...listeners.get(event.type)??[]])fn(event);},location:{assign:path=>redirects.push(path)}};
 vm.runInNewContext(ts.transpileModule(`export const mount=${effect.getText(source)}`,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,scope:'salon:'+keyId,generation,window,Event,navigator:{onLine:true},document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},setInterval(){return 1;},clearInterval(){},workstationChanged(){},boundedPortableRead:async read=>read,signalPortableSessionLoss:loss=>losses.push(JSON.parse(JSON.stringify(loss))),
  async workstationRequest(input,role,customer,expected){calls.push({input,role,customer,expected});assert.equal(expected.keyId,keyId);assert.equal(expected.generation,generation);if(replaced)throw Object.assign(Error('POS session changed'),{status:401});return{role:'staff',idSession:{...initial},current:{id:'counter'}};},
 });
 const cleanup=exports.mount();await settled();assert.equal(calls[0].input,undefined);assert.equal(calls[0].role,'staff');
 window.dispatchEvent(new Event('kingpos:portable-lock'));await settled();assert.equal(calls.at(-1).input.online,false);assert.equal(calls.at(-1).expected.generation,generation);
 replaced=true;window.dispatchEvent(new Event('online'));await settled();assert.deepEqual(redirects,[]);assert.equal(locks.length,1);assert.deepEqual(losses,[{scope:'salon:'+keyId,generation,reason:'revoked'}]);
 const before=calls.length;window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('kingpos:portable-lock'));await settled();assert.equal(calls.length,before,'retired bridge does not release replacement session');cleanup();
});

test('staff bridge recovers a changed private topic after a missed notification without changing its enrollment',async()=>{
 const source=ts.createSourceFile('bridge.tsx',fs.readFileSync('app/pos/portable/paired-workstation-bridge.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 let effect;function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(source)==='useEffect')effect=node.arguments[0];ts.forEachChild(node,visit);}visit(source);assert.ok(effect);
 const exports={},timers=[],losses=[];let topic='first-topic',auth={...initial},changes=0,calls=0;
 const listeners=new Map();
 const window={addEventListener(name,fn){listeners.set(name,fn);},removeEventListener(name){listeners.delete(name);}};
 vm.runInNewContext(ts.transpileModule(`export const mount=${effect.getText(source)}`,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,scope:'salon:'+keyId,generation,window,navigator:{onLine:true},document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},
  setInterval(fn){timers.push(fn);return fn;},clearInterval(){},workstationChanged(){changes++;},boundedPortableRead:async read=>read,signalPortableSessionLoss:loss=>losses.push(loss),
  async workstationRequest(_input,_role,_customer,expected){calls++;assert.equal(expected.generation,generation);return{role:'staff',idSession:auth,current:{id:'counter',generation:7,topic}};},
 });
 const cleanup=exports.mount();await settled();assert.equal(changes,0);
 topic='replacement-topic';timers[0]();await settled();assert.equal(changes,1);assert.equal(losses.length,0,'the other role transfer does not revoke this staff authority');
 timers[0]();await settled();assert.equal(changes,1,'unchanged topic does not create an admission/refetch loop');
 auth={keyId,generation:nextGeneration};topic='new-staff-topic';timers[0]();await settled();assert.equal(changes,1);assert.equal(losses.length,1,'replaced staff authority is fenced instead of adopting the new topic');
 const stopped=calls;timers[0]();await settled();assert.equal(calls,stopped);cleanup();
});
