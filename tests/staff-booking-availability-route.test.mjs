import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),staff=id(2),service=id(3),other=id(4);
const state=globalThis.__staffBookingRouteTest={client:null,rpcCalls:[],reads:[],revalidated:[],readError:false,deposits:[],paymentRequired:false};
const bundled=await build({entryPoints:['app/api/staff/create-appointment/route.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'isolated-staff-boundaries',setup(builder){
  builder.onResolve({filter:/^@\/lib\/supabase\/server$/},()=>({path:'supabase',namespace:'staff-test'}));
  builder.onResolve({filter:/^@\/lib\/booking-availability$/},()=>({path:'availability',namespace:'staff-test'}));
  builder.onResolve({filter:/^@\/lib\/manual-booking-deposit$/},()=>({path:'deposit',namespace:'staff-test'}));
  builder.onResolve({filter:/^next\/cache$/},()=>({path:'cache',namespace:'staff-test'}));
  builder.onLoad({filter:/.*/,namespace:'staff-test'},({path})=>({loader:'js',contents:path==='supabase'?'export async function createAuthenticatedSupabaseServerClient(){return globalThis.__staffBookingRouteTest.client;}':path==='cache'?'export function revalidatePath(path){globalThis.__staffBookingRouteTest.revalidated.push(path);}':path==='deposit'?`export async function prepareManualBookingDeposit(input){const s=globalThis.__staffBookingRouteTest;s.deposits.push(input);return s.paymentRequired?{required:true,paymentRequired:true,bookingId:'${id(9)}',checkoutUrl:'https://example.test/booking-payment/synthetic',message:'Waiting for payment'}:{required:false};}export async function readManualBookingDepositLink(input){const s=globalThis.__staffBookingRouteTest;s.linkReads.push(input);if(s.linkError)throw Error('not authorized');return s.link;}`:`export async function readBookingAvailability(input){const s=globalThis.__staffBookingRouteTest;s.reads.push(input);if(s.readError)throw Error('private DB failure');return {timezone:'America/Chicago',checkedAt:'2026-12-10T12:00:00Z',slots:[{startLocal:'2026-12-11T09:00',startAt:'2026-12-11T15:00:00Z',endAt:'2026-12-11T15:45:00Z',lines:[]}]};}`}));
}}]});
const route=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
function reset({enabled=true,staffId=staff,services=[{id:service}],staffList=[{id:staff}],catalogError=null}={}){
  Object.assign(state,{rpcCalls:[],reads:[],revalidated:[],readError:false,deposits:[],paymentRequired:false,linkReads:[],link:null,linkError:false});
  state.client={rpc:async(name,args)=>{state.rpcCalls.push({name,args});return name==='staff_booking_creation_catalog'?{data:{enabled,staffId,services,staff:staffList,timezone:'America/Chicago'},error:catalogError}:name==='current_public_user_id'?{data:id(99),error:null}:name==='current_user_staff_id_for_salon'?{data:args.target_salon_id===salon?staffId:null,error:null}:{data:{bookingId:id(9),assignedToSelf:true},error:null};}};
}
const valid={salonId:salon,action:'availability',date:'2026-12-11',staffId:staff,serviceIds:[service]};
async function post(body=valid,origin='http://localhost:3000'){
  return route.POST(new Request('http://localhost:3000/api/staff/create-appointment',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}));
}
test('availability rejects another request origin before calling authenticated boundaries',async()=>{
  reset();const r=await post(valid,'https://unrelated.example');assert.equal(r.status,403);assert.equal(state.rpcCalls.length,0);assert.equal(state.reads.length,0);
});
test('availability requires an authenticated active staff context and owner enable switch',async()=>{
  reset();state.client=null;assert.equal((await post()).status,401);
  reset({catalogError:{message:'Active staff access required'}});assert.equal((await post()).status,403);
  reset({enabled:false});assert.equal((await post()).status,403);
  reset({staffId:null});assert.equal((await post()).status,403);
  assert.equal(state.reads.length,0);
});
test('availability validates requested inputs and authorized salon catalog',async()=>{
  for(const overrides of [{date:'bad'},{staffId:'bad'},{serviceIds:[]},{serviceIds:Array(11).fill(service)},{serviceIds:[7]},{salonId:'bad'}]){
    reset();assert.equal((await post({...valid,...overrides})).status,400);assert.equal(state.reads.length,0);
  }
  for(const overrides of [{staffId:other},{serviceIds:[other]}]){
    reset();assert.equal((await post({...valid,...overrides})).status,400);assert.equal(state.reads.length,0);
  }
});
test('availability delegates every selected service to the common reader under staff authorization',async()=>{
  reset({services:[{id:service},{id:other}]});const r=await post({...valid,serviceIds:[service,other],name:'not forwarded',phone:'not forwarded'});
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(state.reads.length,1);assert.deepEqual(state.reads[0],{supabase:state.client,salonId:salon,date:'2026-12-11',lines:[{serviceId:service,staffId:staff},{serviceId:other,staffId:staff}]});
  assert.equal(state.revalidated.length,0,'read action does not invalidate pages');
});
test('availability failure is retryable without exposing database error detail',async()=>{
  reset();state.readError=true;const r=await post();assert.equal(r.status,503);assert.match((await r.json()).message,/retry/i);assert.equal(r.headers.get('cache-control'),'no-store');
});
test('existing create and customer paths retain their RPC authorization boundaries',async()=>{
  reset();const appointment={key:'stable-client-key',name:'Synthetic',phone:'4145550101',serviceIds:[service],staffId:staff,startLocal:'2026-12-11T09:00',startAt:'2026-12-11T15:00:00Z'};
  const r=await post({salonId:salon,action:'create',appointment});assert.equal(r.status,200);
  assert.deepEqual(state.rpcCalls.map(call=>call.name),['staff_booking_creation_catalog','current_public_user_id','create_staff_appointment']);
  assert.deepEqual(state.rpcCalls.at(-1).args,{p_salon:salon,p_input:appointment});assert.equal(state.deposits[0].creatorUserId,id(99));
  assert.deepEqual(state.revalidated,['/staff/appointments','/bookings','/salon-settings']);
  reset();assert.equal((await post({salonId:salon,action:'customers',query:'1'})).status,200);assert.equal(state.rpcCalls.length,0);
  assert.equal((await post({salonId:salon,action:'customers',query:'4145550101'})).status,200);assert.equal(state.rpcCalls[0].name,'staff_booking_customer_suggestions');
});
test('all-bookings deposit returns a customer payment hold using only the verified staff identity',async()=>{
  reset({staffList:[{id:staff},{id:other}]});state.paymentRequired=true;state.readError=true;
  const appointment={key:'stable-client-key',name:'Synthetic',phone:'4145550101',customerId:id(7),serviceIds:[service],staffId:other,startLocal:'2026-12-11T09:00',startAt:'2026-12-11T15:00:00Z',creatorUserId:other,customerUserId:other};
  const r=await post({salonId:salon,action:'create',authenticatedClient:'forged-client',creatorUserId:other,appointment});assert.equal(r.status,200);assert.equal((await r.json()).paymentRequired,true);
  assert.deepEqual(state.deposits,[{salonId:salon,creatorUserId:id(99),authenticatedClient:state.client,entry:'staff',customer:{customerId:id(7),name:'Synthetic',phone:'4145550101'},serviceIds:[service],staffIds:[other],startAt:appointment.startAt,idempotencyKey:appointment.key,internalNotes:null}]);
  assert.equal(state.rpcCalls.some(call=>call.name==='create_staff_appointment'),false);assert.equal(state.reads.length,0,'retry reaches idempotent quote without blocking itself on the held slot');
});
test('malformed creation or revoked staff catalog cannot reach trusted payment quote',async()=>{
  const appointment={key:'stable-client-key',name:'Synthetic',phone:'4145550101',serviceIds:[service],staffId:staff,startLocal:'2026-12-11T09:00',startAt:'2026-12-11T15:00:00Z'};
  for(const fields of [{name:''},{phone:''},{key:'short'},{startAt:'2026-12-11T16:00:00Z'},{startAt:'2026-12-11T15:00:30Z'},{serviceIds:[other]},{staffId:other}]){reset();assert.equal((await post({salonId:salon,action:'create',appointment:{...appointment,...fields}})).status,400);assert.equal(state.deposits.length,0);}
  reset({enabled:false});assert.equal((await post({salonId:salon,action:'create',appointment})).status,403);assert.equal(state.deposits.length,0);
});
test('staff creator can recover existing payment after owner disables new creation using verified session only',async()=>{
  reset({enabled:false});state.link={checkoutUrl:'https://example.test/booking-payment/synthetic',expiresAt:'2099-12-11T12:00:00Z',status:'pending'};
  const r=await post({salonId:salon,action:'payment-link',bookingId:id(9),creatorUserId:other,authenticatedClient:'forged'});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).checkoutUrl,state.link.checkoutUrl);
  assert.deepEqual(state.linkReads,[{salonId:salon,bookingId:id(9),creatorUserId:id(99),authenticatedClient:state.client}]);assert.equal(state.rpcCalls.some(call=>call.name==='staff_booking_creation_catalog'),false);assert.equal(state.deposits.length+state.revalidated.length,0);
});
test('payment recovery denies inactive/foreign salon or unauthorized creator and does not expose a link',async()=>{
  reset({staffId:null});assert.equal((await post({salonId:salon,action:'payment-link',bookingId:id(9)})).status,403);assert.equal(state.linkReads.length,0);
  reset();assert.equal((await post({salonId:other,action:'payment-link',bookingId:id(9)})).status,403);assert.equal(state.linkReads.length,0);
  reset();state.linkError=true;const denied=await post({salonId:salon,action:'payment-link',bookingId:other});assert.equal(denied.status,403);assert.equal((await denied.json()).checkoutUrl,undefined);
  reset();assert.equal((await post({salonId:salon,action:'payment-link',bookingId:'bad'})).status,400);assert.equal(state.linkReads.length,0);
});
test('non-manual unpaid, expired and completed recovery states never expose a stale checkout or confirm it',async()=>{
  for(const link of [null,{checkoutUrl:'https://example.test/expired',expiresAt:'2000-01-01T00:00:00Z',status:'expired'},{checkoutUrl:'https://example.test/complete',expiresAt:'2099-12-11T00:00:00Z',status:'complete'}]){
    reset();state.link=link;const r=await post({salonId:salon,action:'payment-link',bookingId:id(9)});assert.equal(r.status,200);const body=await r.json();assert.equal(body.checkoutUrl,null);assert.equal(body.paymentRequired,link?.status!=='complete');assert.equal(state.revalidated.length,0);
  }
});
