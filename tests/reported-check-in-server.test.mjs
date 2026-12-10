import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const state = {};
globalThis.reportedServerFixture = state;
const stubs = {
  'server-only': '',
  'next/server': 'export const after=work=>globalThis.reportedServerFixture.after.push(work);',
  'next/cache': 'export const revalidatePath=path=>globalThis.reportedServerFixture.paths.push(path);',
  '@/lib/supabase/server': 'export const createSupabaseServerClient=()=>({rpc:async(name,args)=>{globalThis.reportedServerFixture.calls.push({name,args});return {data:globalThis.reportedServerFixture.reply,error:globalThis.reportedServerFixture.error}}});',
  '@/app/pos/actions': 'export const getPosLiveDraft=async()=>({ok:true,data:{salon_id:"salon"}});',
  '@/lib/pos-staff-realtime-server': 'export const broadcastPosStaffChange=async(...args)=>globalThis.reportedServerFixture.broadcasts.push(args);',
  '@/lib/read-context-scope': 'export const getReadAbortSignal=()=>undefined;',
  '@/lib/supabase/postgrest-errors': 'export const isMissingSupabaseColumnError=()=>false;',
};
const compiled = await build({entryPoints:['lib/reported-check-in-server.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'server-boundaries',setup(b){
  b.onResolve({filter:/^(?:@\/|next\/|server-only$)/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);
  b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'js'}));
}}]});
const { runReportedCheckInApproval: run } = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const attempt = {id:id(1),status:'pending',expiresAt:'2099-01-01T01:03:00Z',requestedAt:'2099-01-01T01:00:00Z',expectedName:'NEVER RETURN',accountId:id(99)};
const visit = {id:id(10),customerId:id(11),checkedInAt:'2099-01-01T01:01:00Z',firstName:'Customer',requestedServices:[{id:id(12),name:'Manicure',basePrice:40,durationMinutes:30}],source:'customer_screen',status:'waiting',ticketId:null};
const reset = () => Object.assign(state,{calls:[],paths:[],after:[],broadcasts:[],error:null,reply:{ok:true,attempt}});

test('reported server adapter validates before RPC and exposes only terminal-safe attempt fields',async()=>{
  reset();
  for(const[op,input,token]of [['begin',{phone:'4145550100',requestId:'bad'},'server'],['read',{attemptId:'bad'},'server'],['complete',{attemptId:id(1),phone:'123'},'server'],['name',{attemptId:id(1),phone:'4145550100',name:''},'server'],['read',{attemptId:id(1)},'']])assert.equal((await run(op,input,token)).ok,false);
  assert.equal(state.calls.length,0);
  const result=await run('begin',{phone:'(414) 555-0100',requestId:id(2),expectedName:'forged',token:'forged'},'server-display');
  assert.deepEqual(result,{ok:true,attempt:{id:id(1),status:'pending',expiresAt:attempt.expiresAt,requestedAt:attempt.requestedAt}});
  assert.deepEqual(state.calls,[{name:'begin_reported_check_in_approval',args:{p_token:'server-display',p_phone:'+14145550100',p_request:id(2)}}]);
  assert.deepEqual(state.paths,[]);assert.equal(state.after.length,0);
});

test('read and cancel retain exact attempt scope without normal resolver or notification side effects',async()=>{
  reset();
  for(const op of ['read','cancel']){
    assert.equal((await run(op,{attemptId:id(1),phone:'forged',requestId:id(3)},'server-display')).ok,true);
    assert.deepEqual(state.calls.at(-1),{name:`${op}_reported_check_in_approval`,args:{p_token:'server-display',p_attempt:id(1)}});
  }
  state.reply={ok:false,code:'approval_declined',message:'Check-in was declined.',candidates:[{name:'NEVER RETURN'}],accountId:id(99)};
  assert.deepEqual(await run('read',{attemptId:id(1)},'server-display'),{ok:false,code:'approval_declined',error:'Check-in was declined.'});
  assert.equal(state.after.length,0);assert.deepEqual(state.paths,[]);
});

test('app and bound-name completion parse canonical visit and never submit another phone lookup',async()=>{
  for(const op of ['complete','name']){
    reset();state.reply={ok:true,mode:'check_in',state:'already_checked_in',visit};
    const result=await run(op,{attemptId:id(1),phone:'4145550100',name:' Typed name '},'server-display');
    assert.equal(result.ok,true);assert.equal(result.data.mode,'check_in');assert.equal(result.data.visit.id,visit.id);assert.equal(result.data.state,'already_checked_in');
    assert.deepEqual(state.calls,[{name:op==='name'?'complete_reported_check_in_name':'complete_reported_check_in_approval',args:{p_token:'server-display',p_attempt:id(1),p_phone:'+14145550100',...(op==='name'?{p_name:'Typed name'}:{})}}]);
    assert.deepEqual(state.paths,['/pos','/pos/portable','/staff/today','/bookings']);assert.equal(state.after.length,1);await state.after[0]();assert.deepEqual(state.broadcasts,[['salon','waiting']]);
  }
});

test('checkout, incomplete visit and backend failures cannot become successful check-in',async()=>{
  for(const reply of [{ok:true,mode:'checkout',visit,snapshot:{customer:{id:id(11)}}},{ok:true,mode:'check_in',visit:{}},{ok:true,visit},{ok:false,code:'approval_expired',message:'Expired',candidates:[{name:'NEVER RETURN'}]}]){
    reset();state.reply=reply;const result=await run('complete',{attemptId:id(1),phone:'4145550100'},'server-display');assert.equal(result.ok,false);assert.ok(!JSON.stringify(result).includes('NEVER RETURN'));assert.equal(state.after.length,0);assert.deepEqual(state.paths,[]);
  }
  reset();state.error={message:'Private backend detail'};assert.deepEqual(await run('read',{attemptId:id(1)},'server-display'),{ok:false,error:'Unable to connect. Please try again.'});
});
