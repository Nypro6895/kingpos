import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {noDesktopReceipt} from './helpers/portable-no-desktop-receipt.mjs';

const compiled=ts.transpileModule(fs.readFileSync('lib/portable-workstation-client.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const settled=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(native=false){
 const exports={},calls=[],timers=[];let generation=7,ignoreFence=false,businessStatus=200,admissionGate=null;
 function events(){const listeners=new Map();return{addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},dispatch(name){for(const fn of [...listeners.get(name)??[]])fn(new Event(name));},dispatchEvent(event){this.dispatch(event.type);}};}
 const window=events(),document={...events(),visibilityState:'visible'};
 const current=()=>({id:'station-a',generation,staffOnline:true,canInteract:true,topic:'topic',verificationKey:'fixture',label:'POS',customerPaired:true,canHandover:false});
 const route=async(method,input,role,expected)=>{
  calls.push({method,input,role,expected});
  if(expected&&!ignoreFence&&(expected.workstationId!=='station-a'||expected.generation!==generation))throw Object.assign(Error('Customer session changed'),{status:401});
  if(method==='GET')return{role:'customer',current:current(),settings:{fixture:true}};
  if(input.action==='customerAdmission'){if(admissionGate)await admissionGate;return{current:current()};}
  if(input.action==='customerAction'&&businessStatus!==200)throw Object.assign(Error('Choose the next business step'),{status:businessStatus});
  return input.action==='customerAction'?{ok:false,code:'profile_required'}:{ok:true};
 };
 const host={isNative:native,async command(name,payload){assert.equal(name,'portable.workstation');return route(payload.method,payload.input,payload.role,payload.expectedCustomer);}};
 vm.runInNewContext(compiled,{exports,require:name=>name.endsWith('portable-desktop-receipt')?noDesktopReceipt(window):name.endsWith('app-local-host')?{getAppLocalHost:()=>host,appLocalRequestId:()=>crypto.randomUUID()}:name.endsWith('supabase/browser')?{createSupabaseBrowserClient:()=>null}:{},window,document,Event,AbortSignal,Response,TextEncoder,Uint8Array,Map,Set,atob,btoa,
  fetch:async(url,options)=>{const parsed=new URL(url,'https://fixture.invalid'),input=options.body?JSON.parse(options.body):undefined;const expected=input?.expectedCustomer??(parsed.searchParams.has('expectedWorkstationId')?{workstationId:parsed.searchParams.get('expectedWorkstationId'),generation:Number(parsed.searchParams.get('expectedGeneration'))}:undefined);try{return Response.json(await route(options.method,input,parsed.searchParams.get('role')??undefined,expected));}catch(error){return Response.json({error:error.message},{status:error.status??500});}},
  setInterval(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearInterval(timer){timer.cleared=true;},setTimeout(fn,delay){const timer={fn,delay};timers.push(timer);return timer;},clearTimeout(timer){timer.cleared=true;},
 });
 return{exports,calls,document,window,timers,setGeneration:value=>generation=value,setIgnoreFence:value=>ignoreFence=value,setBusinessStatus:value=>businessStatus=value,holdAdmission(){let resolve;admissionGate=new Promise(done=>resolve=done);return()=>{resolve();admissionGate=null;};}};
}

test('fresh Customer mount effects share the pending window claim before sending any business command',async()=>{
 const f=fixture(),release=f.holdAdmission(),transport=f.exports.createPairedDisplayTransport('station-a',undefined,undefined,7);
 const close=transport.subscribe(()=>{},()=>{});await settled();
 const first=transport.command('activity',{}),second=transport.command('tipOptions',{});await settled();
 assert.equal(f.calls.filter(call=>call.input?.action==='customerAdmission').length,1);
 assert.equal(f.calls.filter(call=>call.input?.action==='customerAction').length,0,'No false competing-window error before own claim commits');
 release();await Promise.all([first,second]);assert.equal(f.calls.filter(call=>call.input?.action==='customerAction').length,2);close();
});

for(const native of [false,true])test(`${native?'native':'HTTP'} Customer transport fences admission, settings, commands and release to its initial session`,async()=>{
 const f=fixture(native),lost=[],permissions=[];
 const transport=f.exports.createPairedDisplayTransport('station-a',()=>lost.push(true),(allowed)=>permissions.push(allowed),7);
 const close=transport.subscribe(()=>{},()=>{});await settled();await settled();
 assert.ok(f.calls.some(call=>call.method==='GET'));
 assert.ok(f.calls.some(call=>call.input?.action==='customerAdmission'));
 assert.ok(f.calls.every(call=>call.expected?.workstationId==='station-a'&&call.expected.generation===7));
 assert.deepEqual(await transport.command('settings',{}),{fixture:true});
 f.setBusinessStatus(409);await assert.rejects(transport.command('phone',{}),error=>error.status===409);assert.equal(lost.length,0,'business conflict is not enrollment loss');
 f.setBusinessStatus(200);assert.equal((await transport.command('phone',{})).code,'profile_required');
 f.document.visibilityState='hidden';f.document.dispatch('visibilitychange');await settled();
 assert.ok(f.calls.some(call=>call.input?.action==='releaseCustomerWindow'&&call.expected.generation===7));
 f.setGeneration(8);f.document.visibilityState='visible';f.document.dispatch('visibilitychange');await settled();await settled();
 assert.equal(lost.length,1);assert.equal(permissions.at(-1),false);
 const before=f.calls.length;await assert.rejects(transport.command('phone',{}),error=>error.status===401);
 f.window.dispatch('online');f.document.dispatch('visibilitychange');await settled();
 assert.equal(f.calls.length,before,'revoked old tab does not renew itself using a replacement cookie');
 close();await settled();assert.equal(lost.length,1);
});

test('first Customer descriptor is captured once; a successful mismatched refresh is still rejected',async()=>{
 const f=fixture(),lost=[],sessions=[];
 const connection=f.exports.connectWorkstation({role:'customer',session:session=>sessions.push(session.current.generation),enrollmentLost:()=>lost.push(true)});
 await settled();assert.deepEqual(sessions,[7]);assert.equal(f.calls[0].expected,undefined,'new mount may establish its snapshot from one read');
 await connection.send('intent',{id:'original-intent'});assert.equal(f.calls.at(-1).input.action,'intent');assert.equal(f.calls.at(-1).expected.generation,7);
 f.setIgnoreFence(true);f.setGeneration(8);f.window.dispatch('online');await settled();
 assert.equal(f.calls.at(-1).expected.generation,7);assert.deepEqual(sessions,[7]);assert.equal(connection.current(),null);assert.equal(lost.length,1);
 f.window.dispatch('online');await settled();assert.equal(lost.length,1);connection.close();
});

test('initial expected Customer descriptor cannot adopt another station even on a successful response',async()=>{
 const f=fixture(),lost=[],sessions=[];f.setIgnoreFence(true);
 const connection=f.exports.connectWorkstation({role:'customer',expectedCustomer:{workstationId:'station-b',generation:7},session:session=>sessions.push(session),enrollmentLost:()=>lost.push(true)});
 await settled();assert.equal(sessions.length,0);assert.equal(connection.current(),null);assert.equal(lost.length,1);connection.close();
});
