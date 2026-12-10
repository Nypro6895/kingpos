import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const built=await build({entryPoints:['lib/manual-booking-deposit.ts'],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'manual-checkout-trusted-boundaries',setup(b){
 b.onResolve({filter:/^server-only$|^@\/lib\/(?:market-payments|booking-deposit)$/},args=>({path:args.path,namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},args=>({contents:args.path==='server-only'?'':args.path.endsWith('market-payments')?'export const marketServiceClient=()=>globalThis.manualTest.client;':`export const publicBookingDeposit=async()=>{globalThis.manualTest.events.push('config');return{enabled:true,mode:'fixed',value:20,checkout:'embedded',testMode:true}};export const depositStripe=async()=>{globalThis.manualTest.events.push('provider');throw Error('No provider calls allowed in synthetic test')};export const checkoutBookingDepositOrder=async(order,settings,email)=>{globalThis.manualTest.events.push(['checkout',email]);return{ok:false,payment:{token:order.token,testMode:true}}};export const bookingDepositStatus=async()=>({ok:true});`}));
}}]});
const module={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(module,module.exports,createRequire(import.meta.url));
function setup({cancelled=false,expired=false}={}){
 const state={events:[],signals:[],order:{id:id(1),token:id(2),salon_id:id(3),booking_id:id(4),manual_entry:'staff',manual_creator_user_id:id(5),actor_id:id(6),args:{customer_name:'Synthetic customer',p_customer_id:id(7),p_lines:[{unit_price:40}]},status:expired?'expired':'pending',manual_expires_at:new Date(Date.now()+1800000).toISOString(),is_test:true,checkout:'embedded',amount_cents:2000},booking:{status:cancelled?'cancelled':'pending',payment_status:'pending'}};
 function query(table){let changes;const builder={select(){return builder},eq(){return builder},is(){return builder},update(value){changes=value;return builder},abortSignal(signal){state.signals.push(signal);return builder},async single(){return{data:table==='bookings'?state.booking:state.order,error:null}},async maybeSingle(){if(changes)Object.assign(state.order,changes);return{data:changes?{id:state.order.id}:state.order,error:null}}};return builder;}
 state.client={from:query,rpc(name,args){state.events.push([name,args]);return{abortSignal(signal){state.signals.push(signal);return Promise.resolve({data:name==='manual_booking_deposit_required'?true:null,error:null});}}}};
 globalThis.manualTest=state;return state;
}
test('cancelled or expired appointment cannot open a provider checkout or extend the hold',async()=>{
 for(const options of [{cancelled:true},{expired:true}]){const state=setup(options),expires=state.order.manual_expires_at;await assert.rejects(module.exports.startManualBookingDepositCheckout(id(2),'receipt@example.test'),/hold.*(changed|ended)|hold has ended/i);assert.equal(state.order.manual_expires_at,expires);assert.equal(state.events.includes('provider'),false);assert.equal(state.events.some(event=>Array.isArray(event)&&event[0]==='checkout'),false);assert.ok(state.signals.every(signal=>signal instanceof AbortSignal));}
});
test('receipt email is frozen once without changing customer or operator identity; same-email retry reuses checkout',async()=>{
 const state=setup(),frozen=JSON.stringify({actor:state.order.actor_id,creator:state.order.manual_creator_user_id,args:state.order.args});
 await module.exports.startManualBookingDepositCheckout(id(2),' RECEIPT@EXAMPLE.TEST ');const started=state.order.manual_checkout_started_at,expires=state.order.manual_expires_at;
 await module.exports.startManualBookingDepositCheckout(id(2),'receipt@example.test');assert.equal(state.order.manual_checkout_started_at,started);assert.equal(state.order.manual_expires_at,expires);
 await assert.rejects(module.exports.startManualBookingDepositCheckout(id(2),'different@example.test'),/original email/);
 assert.equal(JSON.stringify({actor:state.order.actor_id,creator:state.order.manual_creator_user_id,args:state.order.args}),frozen);assert.equal(state.order.manual_receipt_email,'receipt@example.test');assert.equal(state.events.filter(event=>Array.isArray(event)&&event[0]==='checkout').length,2);assert.ok(state.signals.length>0&&state.signals.every(signal=>signal instanceof AbortSignal));
});
test('operator quote and recovery require the authenticated client and never forward a caller-controlled creator to SQL',async()=>{
 const state=setup(),calls=[];
 const input={salonId:id(3),creatorUserId:id(5),entry:'staff',customer:{name:'Synthetic'},serviceIds:[id(8)],staffIds:[id(9)],startAt:'2099-12-11T15:00:00Z',idempotencyKey:'authenticated-quote-key'};
 await assert.rejects(module.exports.prepareManualBookingDeposit(input),/session could not be verified/);
 await assert.rejects(module.exports.readManualBookingDepositLink({salonId:id(3),bookingId:id(4),creatorUserId:id(5)}),/session could not be verified/);
 const authenticatedClient={rpc(name,args){calls.push({name,args});return{abortSignal(){return Promise.resolve({error:null,data:{required:true,bookingId:id(4),orderToken:id(2),expiresAt:new Date(Date.now()+1800000).toISOString(),status:'pending'}});}}}};
 await module.exports.prepareManualBookingDeposit({...input,authenticatedClient});
 await module.exports.readManualBookingDepositLink({salonId:id(3),bookingId:id(4),creatorUserId:id(5),authenticatedClient});
 assert.deepEqual(calls.map(call=>call.name),['prepare_authenticated_booking_deposit','read_authenticated_manual_booking_deposit']);
 assert.ok(calls.every(call=>!('p_creator'in call.args)&&!('p_actor'in call.args)));assert.equal('authenticatedClient'in calls[0].args.p_input,false);
 assert.deepEqual(state.events,[],'No service client RPC replaces the missing or authenticated operator session');
});
