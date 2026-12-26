import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {build} from 'esbuild';
const source=readFileSync('app/pos/portable/actions.ts','utf8');
const ast=ts.createSourceFile('actions.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const functions=['portableCreateAppointment','readPortableAppointmentPaymentLink'].map(name=>{const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert.ok(node,name);return node.getText(ast);}).join('\n');
const state=globalThis.__portableBookingPaymentTest={result:null,calls:[],denied:false,revalidated:[]};
const bundle=await build({stdin:{contents:`const PORTABLE_POS_CAPABILITIES={bookCreate:'portable.book.create'};const REYLUMI_METADATA_BASE='https://reylumi.com';
  const revalidatePath=path=>globalThis.__portableBookingPaymentTest.revalidated.push(path);
  async function requirePortableCapability(capability){const state=globalThis.__portableBookingPaymentTest;if(state.denied)throw Error('Not authorized');state.capability=capability;return{keyId:'verified-key',signature:'verified-signature',supabase:{rpc:async(name,args)=>{state.calls.push({name,args});return state.result;}}};}
  ${functions}`,loader:'ts'},write:false,platform:'node',format:'esm'});
const {portableCreateAppointment,readPortableAppointmentPaymentLink}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const stateBundle=await build({entryPoints:['lib/portable-booking-state.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {reconcileBookingOperations}=await import('data:text/javascript;base64,'+Buffer.from(stateBundle.outputFiles[0].text).toString('base64'));
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const appointment={id:id(1),customerName:'Mai',customerPhone:'4145550101',startAt:'2099-12-11T15:00:00Z',endAt:'2099-12-11T15:35:00Z',serviceNames:['Manicure'],staffName:'Linh',status:'pending'};
const input={requestId:id(2),requestedAt:'2026-12-10T12:00:00Z',customerName:' Mai ',customerPhone:'4145550101',serviceId:id(3),serviceIds:[id(3)],staffIds:[id(4)],startAt:appointment.startAt};
function reset(data){Object.assign(state,{result:{data,error:null},calls:[],denied:false,revalidated:[]});}
test('automatic POS replay carries the reviewed quote without pinning a suggested staff member', async () => {
  reset(appointment);
  const reviewedLines = [{serviceId:id(3),startAt:appointment.startAt,endAt:appointment.endAt,price:45}];
  await portableCreateAppointment({...input, staffIds:[null], reviewedLines});
  const payload=state.calls[0].args.p_payload;
  assert.deepEqual(payload.reviewedLines, reviewedLines);
  assert.deepEqual(payload.staffIds, [null]);
  assert.equal(payload.staffId,null);
  assert.equal(payload.idempotencyKey,input.requestId);
});
test('Portable normal create retains actual appointment result and replay identity',async()=>{
  reset(appointment);assert.deepEqual(await portableCreateAppointment(input),{ok:true,data:appointment});assert.equal(state.capability,'portable.book.create');assert.equal(state.calls[0].name,'replay_pos_portable_operation');assert.equal(state.calls[0].args.p_operation_id,input.requestId);assert.equal(state.calls[0].args.p_payload.idempotencyKey,input.requestId);assert.equal(state.calls[0].args.p_payload.customerName,'Mai');
});
test('Portable quote constructs only a trusted customer link and never pretends to be an appointment',async()=>{
  reset({paymentRequired:true,bookingId:id(8),orderToken:id(9),expiresAt:'2099-12-11T12:00:00Z',checkoutUrl:'https://untrusted.example/ignored'});
  const result=await portableCreateAppointment({...input,idempotencyKey:'stable-editor-key'});assert.equal(result.ok,true);assert.equal(result.data.paymentRequired,true);assert.equal(result.data.checkoutUrl,'https://reylumi.com/booking-payment/'+id(9));assert.equal(result.data.id,undefined);assert.equal(state.calls[0].args.p_payload.idempotencyKey,'stable-editor-key');
  reset({paymentRequired:true,bookingId:id(8),orderToken:'bad',expiresAt:'2099-12-11T12:00:00Z'});assert.equal((await portableCreateAppointment(input)).ok,false);
});
test('Portable booking payment recovery uses verified capability and rejects invalid booking or token',async()=>{
  reset({orderToken:id(9),expiresAt:'2099-12-11T12:00:00Z',status:'pending'});const link=await readPortableAppointmentPaymentLink(id(8));assert.equal(link.ok,true);assert.equal(link.data.bookingId,id(8));assert.deepEqual(state.calls[0],{name:'read_pos_portable_manual_booking_deposit',args:{p_key_id:'verified-key',p_session_signature:'verified-signature',p_booking:id(8)}});
  reset({orderToken:id(9),status:'complete'});assert.deepEqual(await readPortableAppointmentPaymentLink(id(8)),{ok:true,data:null});
  reset(null);state.denied=true;assert.equal((await readPortableAppointmentPaymentLink(id(8))).ok,false);assert.equal(state.calls.length,0);
  reset(null);assert.equal((await readPortableAppointmentPaymentLink('bad')).ok,false);assert.equal(state.calls.length,0);
});
test('synced checkout quote removes only its local optimistic row and preserves real held booking',()=>{
  const local={...appointment,id:'local-id'},held={...appointment,id:id(8)};
  const operation={kind:'booking',state:'synced',payload:{localAppointment:local},result:{paymentRequired:true,bookingId:held.id,orderToken:id(9)}};
  assert.deepEqual(reconcileBookingOperations([local,held],[operation]),[held]);assert.deepEqual(reconcileBookingOperations([local],[operation]),[]);
  assert.deepEqual(reconcileBookingOperations([local],[{...operation,result:held}]),[held]);
  assert.deepEqual(reconcileBookingOperations([],[{...operation,state:'pending'}]),[local]);
});
test('installed app command registry pins the same read action without a new capability',()=>{
  const policy=JSON.parse(readFileSync('lib/app-local-command-policy.json','utf8'));
  assert.ok(policy.modules['app/pos/portable/actions.ts'].includes('readPortableAppointmentPaymentLink'));
  assert.match(readFileSync('lib/app-local-commands-server.generated.ts','utf8'),/import \{readPortableAppointmentPaymentLink as action\d+\} from "@\/app\/pos\/portable\/actions"/);
});
