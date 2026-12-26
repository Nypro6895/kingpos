import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const boundaries={
 '@/lib/current-context':`export const getCurrentBusinessContext=async()=>globalThis.qa.context;export const isSalonManageContext=()=>true;`,
 '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>globalThis.qa.supabase;`,
 '@/lib/permissions':`export const requirePermission=async()=>{if(!globalThis.qa.allowed)throw Error('denied')};`,
 '@/lib/bookings':`export const BOOKING_PERMISSIONS={manage:'booking.manage'};export const BOOKING_SETTINGS_SELECT='settings';export const deriveBookingCreationSchedule=async()=>{throw Error('Legacy estimate must not replace the fresh plan')};export const localDateTimeToUtcIso=value=>value+'Z';export const zonedDateTimeToUtcIso=()=>null;`,
 '@/lib/salon-business-clock':`export const getContextBusinessTimezone=async()=> 'UTC';`,
 '@/lib/services':`export const SERVICE_PERMISSIONS={};`,
 '@/lib/staff':`export const STAFF_PERMISSIONS={};export const createStaff=async()=>({});`,
 '@/lib/booking-domain/mutations':`export const createCanonicalBookingForCurrentSalon=async input=>{globalThis.qa.created.push(input);return {ok:true,data:{bookingId:'${id(50)}'}}};`,
 '@/lib/manual-booking-deposit':`export const prepareManualBookingDeposit=async input=>{globalThis.qa.deposits.push(input);if(globalThis.qa.depositError)throw Error(globalThis.qa.depositError);return globalThis.qa.deposit};export const readManualBookingDepositLink=async()=>globalThis.qa.link;`,
 '@/lib/pos-staff-realtime-server':`export const broadcastPosStaffChange=async()=>{};`,
 'next/cache':`export const revalidatePath=()=>{};`,
 'next/server':`export const after=()=>{};`,
 'server-only':'',
};
const bundle=await build({entryPoints:['app/bookings/actions.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'authorized-action-boundaries',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(boundaries,args.path)?{path:args.path,namespace:'qa'}:undefined);b.onLoad({filter:/.*/,namespace:'qa'},args=>({contents:boundaries[args.path]}));}}]});
const actual=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
function setup(){
 const q={allowed:true,context:{user:{id:id(99)},currentAccount:{id:id(80)},currentSalon:{id:id(1)}},deposits:[],created:[],reads:[],sourceApprovals:[],deposit:{required:false},existing:null};
 q.supabase={from(table){const chain={select(){return chain},update(value){q.sourceApprovals.push({table,value});return chain},eq(){return chain},async maybeSingle(){return{data:table==='booking_settings'?{timezone_iana:'UTC',default_cleanup_buffer_minutes:5}:q.existing,error:null}}};return chain},async rpc(name,args){q.reads.push({name,args});if(name==='assert_owner_booking_retry')return{data:null,error:q.retryError??null};return{data:{timezone:'UTC',checkedAt:new Date().toISOString(),slots:[],requested:q.slot??null},error:q.readError??null}}};
 q.slot={startLocal:'2099-12-11T09:00',startAt:'2099-12-11T09:00:00.000Z',endAt:'2099-12-11T10:10:00.000Z',lines:[{serviceId:id(4),staffId:id(2),startAt:'2099-12-11T09:00:00.000Z',endAt:'2099-12-11T09:45:00.000Z',bufferMinutes:5},{serviceId:id(5),staffId:id(2),startAt:'2099-12-11T09:45:00.000Z',endAt:'2099-12-11T10:10:00.000Z',bufferMinutes:5}]};
 globalThis.qa=q;return q;
}
const input=()=>({customerId:id(20),idempotencyKey:'stable-owner-key',startLocal:'2099-12-11T09:00',selectedStartAt:'2099-12-11T09:00:00.000Z',confirmationMode:'instant_booking',lines:[{serviceId:id(4),staffId:null},{serviceId:id(5),staffId:null,parentServiceId:id(4)}]});

test('the fresh owner plan preserves automatic intent only on unassigned primary services', async () => {
  for (const selected of [null, id(2)]) {
    const q = setup(), request = input();
    request.lines.forEach(line => { line.staffId = selected; });
    request.reviewedLines = q.slot.lines.map(({serviceId, startAt, endAt}, i) => ({serviceId, startAt, endAt, price: i ? 10 : 45}));
    assert.equal((await actual.createOwnerAppointmentAction(request)).ok, true);
    assert.deepEqual(q.created[0].lines.map(line => line.autoAssigned), [!selected, false]);
    assert.deepEqual(q.created[0].lines.map(line => line.assignedStaffId), [id(2), id(2)]);
    assert.deepEqual(q.created[0].reviewedLines, request.reviewedLines);
    assert.deepEqual(q.deposits[0].reviewedLines, request.reviewedLines);
  }
});

test('a changed manual deposit quote refreshes availability and never falls through to unpaid creation', async () => {
  const q = setup();
  q.depositError = 'The price or duration changed. Choose a time again to review the appointment.';
  const response = await actual.createOwnerAppointmentAction(input());
  assert.equal(response.ok, false);
  assert.equal(response.code, 'availability_conflict');
  assert.equal(response.field, 'startLocal');
  assert.equal(q.created.length, 0);
});

test('owner save checks permission before reading slots or preparing money',async()=>{const q=setup();q.allowed=false;assert.equal((await actual.createOwnerAppointmentAction(input())).code,'forbidden');assert.equal(q.reads.length+q.deposits.length+q.created.length,0);});
test('server resolves current complete plan and preserves grouped parent metadata',async()=>{const q=setup();const result=await actual.createOwnerAppointmentAction(input());assert.equal(result.ok,true);const saved=q.created[0];assert.equal(saved.endAt,q.slot.endAt);assert.equal(saved.lines[0].assignedStaffId,id(2));assert.equal(saved.lines[1].lineType,'add_on');assert.equal(saved.lines[1].parentDisplayOrder,0);assert.equal(saved.lines[1].scheduledStartAt,q.slot.lines[1].startAt);assert.equal(saved.status,'confirmed');assert.equal(q.reads[0].args.p_requested_start,input().selectedStartAt);assert.equal(q.deposits[0].creatorUserId,id(99));assert.deepEqual(q.deposits[0].parentServiceIds,[null,id(4)]);});
test('lost availability or mismatched local/ISO never creates a booking',async()=>{for(const change of[q=>q.slot=null,q=>q.slot.startLocal='2099-12-11T10:00',q=>q.readError={message:'Availability disconnected'}]){const q=setup();change(q);const result=await actual.createOwnerAppointmentAction(input());assert.equal(result.ok,false);assert.equal(q.created.length,0);}});
test('required deposit returns secure handoff before an existing hold can block fresh availability',async()=>{const q=setup();q.deposit={required:true,paymentRequired:true,bookingId:id(60),checkoutUrl:'https://example.test/payment',message:'Awaiting deposit'};q.slot=null;const result=await actual.createOwnerAppointmentAction(input());assert.equal(result.paymentRequired,true);assert.equal(result.checkoutUrl,q.deposit.checkoutUrl);assert.equal(q.created.length+q.reads.length,0);assert.equal(result.ok,true);});
test('payment preparation failure never falls through to an unpaid canonical booking',async()=>{const q=setup();q.depositError='Payment settings disconnected';const result=await actual.createOwnerAppointmentAction(input());assert.equal(result.ok,false);assert.equal(q.created.length+q.reads.length,0);});
test('same-key owner retry uses authoritative replay validation before a newly activated deposit policy',async()=>{const q=setup(),request=input();q.existing={id:id(50),payment_status:'unpaid',end_at:q.slot.endAt,booking_lines:request.lines.map((line,index)=>({service_id:line.serviceId,assigned_staff_id:id(2),display_order:index}))};q.deposit={required:true,checkoutUrl:'https://example.test/must-not-open'};assert.equal((await actual.createOwnerAppointmentAction(request)).ok,true);assert.equal(q.created.length+q.deposits.length,0);assert.equal(q.reads[0].name,'assert_owner_booking_retry');assert.equal(q.reads[0].args.p_booking.p_lines[1].parent_display_order,0);const changed={...request,startLocal:'2099-12-11T09:15',selectedStartAt:'2099-12-11T09:15:00Z'};q.retryError={message:'This appointment was already created with different details.'};assert.equal((await actual.createOwnerAppointmentAction(changed)).ok,false);assert.equal(q.reads[1].args.p_booking.p_start_at,changed.selectedStartAt);assert.equal(q.created.length,0);});
test('retry forwards changed quick-customer, source and parent fields to the authoritative assertion',async()=>{const q=setup(),request={...input(),customerId:null,customerName:'Changed customer',customerPhone:'3125550199',customerEmail:'changed@example.test',source:'legacy_request',sourceReferenceType:'salon_profile_booking_request',sourceReferenceId:id(91)};q.existing={id:id(50),payment_status:'unpaid',end_at:q.slot.endAt,booking_lines:request.lines.map((line,index)=>({service_id:line.serviceId,assigned_staff_id:id(2),display_order:index}))};q.retryError={message:'Already created with different details'};assert.equal((await actual.createOwnerAppointmentAction(request)).ok,false);const sent=q.reads[0].args;assert.equal(sent.p_customer.name,request.customerName);assert.equal(sent.p_customer.phone,request.customerPhone);assert.equal(sent.p_customer.email,request.customerEmail);assert.equal(sent.p_reference_id,id(91));assert.equal(sent.p_booking.p_source,'legacy_request');assert.equal(sent.p_booking.p_lines[1].parent_display_order,0);assert.equal(q.created.length+q.deposits.length+q.sourceApprovals.length,0);});
test('legacy deposit hold keeps request pending and carries origin into checkout; regular creation completes conversion',async()=>{const request={...input(),source:'legacy_request',sourceReferenceType:'salon_profile_booking_request',sourceReferenceId:id(91)};let q=setup();q.deposit={required:true,paymentRequired:true,bookingId:id(60),checkoutUrl:'https://example.test/payment',message:'Awaiting deposit'};assert.equal((await actual.createOwnerAppointmentAction(request)).paymentRequired,true);assert.equal(q.deposits[0].sourceReferenceId,id(91));assert.equal(q.deposits[0].source,'legacy_request');assert.equal(q.sourceApprovals.length,0);q=setup();assert.equal((await actual.createOwnerAppointmentAction(request)).ok,true);assert.deepEqual(q.sourceApprovals,[{table:'salon_profile_booking_requests',value:{status:'approved'}}]);});
test('payment recovery uses current authorized salon/operator and handles missing/failed links',async()=>{const q=setup();q.link={checkoutUrl:'https://example.test/payment'};assert.equal((await actual.readOwnerAppointmentPaymentLinkAction(id(50))).checkoutUrl,q.link.checkoutUrl);q.link=null;assert.equal((await actual.readOwnerAppointmentPaymentLinkAction(id(50))).ok,false);q.allowed=false;assert.equal((await actual.readOwnerAppointmentPaymentLinkAction(id(50))).code,'forbidden');});
