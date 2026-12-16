import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const state=globalThis.bookingNotesActionFixture={calls:[],permission:true,loadError:false,rpcError:null,history:[]};
const source=readFileSync('app/bookings/actions.ts','utf8');
const start=source.indexOf('export async function saveOwnerWorkspaceBookingAction('),end=source.indexOf('\nfunction isValidTimeZone(',start);
assert.ok(start>=0&&end>start);
const helpers=source.slice(source.indexOf('function failure('),source.indexOf('function cleanIdList('));
const fixture=`
 const state=globalThis.bookingNotesActionFixture;
 ${helpers}
 const supabase={
  from(table){state.calls.push({operation:'from',table});const chain={select(){return chain},eq(){return chain},single:async()=>({data:state.loadError?null:{id:'${id(30)}',start_at:'2027-01-10T19:00:00Z',end_at:'2027-01-10T19:45:00Z',updated_at:'2026-12-01T12:00:00Z',staff_id:'${id(20)}'},error:state.loadError?{message:'Fixture missing'}:null}),order:async()=>({data:[{assigned_staff_id:'${id(20)}'}],error:null})};return chain},
  rpc:async(name,args)=>{state.calls.push({operation:'rpc',name,args});return{data:args.p_changes.command==='confirm'&&!args.p_changes.acknowledge_no_show&&state.history.length?{ok:false,code:'no_show_review_required',message:'Review previous no-shows before confirming.',noShowHistory:state.history}:{ok:true,booking_id:'${id(30)}',status:args.p_changes.command==='confirm'?'confirmed':'pending',confirmation_status:args.p_changes.command==='confirm'?'confirmed':'requested',updated_at:'2026-12-01T12:01:00Z'},error:state.rpcError}}
 };
 const requireBookingActionContext=async()=>state.permission?{ok:true,data:{salon:{id:'${id(10)}'},Account:{id:'${id(11)}'},supabase}}:{ok:false,error:failure('Not authorized.')};
 const loadBookingSettings=async()=>({timezone:'America/Chicago',cleanupBufferMinutes:0,ticketCreationMode:'manual'});
 const localDateTimeToUtcIso=(value)=>value==='invalid'?null:value.replace('2027-01-10T','2027-01-10T')+':00Z';
 const deriveBookingCreationSchedule=async()=>({endAt:'2027-01-10T20:45:00Z',lines:[]});
 const revalidateBookingChange=id=>state.calls.push({operation:'revalidate',id});
 const after=callback=>state.calls.push({operation:'background',callback});
 const broadcastPosStaffChange=()=>{};
 const convertBookingToTicketWithContext=async()=>{throw Error('No ticket mutation in this fixture')};
 ${source.slice(start,end)}
`;
const compiled=await build({stdin:{contents:fixture,loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,platform:'node',format:'esm'});
const {saveOwnerWorkspaceBookingAction:save}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const reset=()=>{state.calls.length=0;state.permission=true;state.loadError=false;state.rpcError=null;state.history=[];};
const input={bookingId:id(30),expectedUpdatedAt:'2026-12-01T12:00:00Z'};
const rpc=()=>state.calls.filter(row=>row.operation==='rpc'&&row.name==='save_owner_workspace_booking');
const notifications=()=>state.calls.filter(row=>row.operation==='notify');

test('actual server action maps changed notes into the same atomic booking save',async()=>{
 reset();const result=await save({...input,startLocal:'2027-01-10T20:00',endLocal:'2027-01-10T20:45',lineAssignments:[{bookingLineId:id(40),staffId:id(21)}],publicNotes:'  Public update  ',internalNotes:'  Private memo  '});
 assert.equal(result.ok,true);assert.equal(rpc().length,1);
 assert.deepEqual(rpc()[0].args.p_changes,{start_at:'2027-01-10T20:00:00Z',end_at:'2027-01-10T20:45:00Z',assignments:[{bookingLineId:id(40),staffId:id(21)}],public_notes:'Public update',internal_notes:'Private memo',override_reason:null});
 assert.equal(notifications().length,0,'notification writes belong to the same atomic RPC');assert.ok(!JSON.stringify(result.committedBooking).includes('Private memo'));
});
test('internal-note-only update refreshes views without customer booking notification',async()=>{
 reset();const result=await save({...input,internalNotes:'Private owner memo'});
 assert.equal(result.ok,true);assert.equal(rpc().length,1);assert.equal(notifications().length,0);assert.ok(state.calls.some(row=>row.operation==='revalidate'));
});
test('public note explicit empty/null clears through the RPC and omission never supplies a note field',async()=>{
 for(const publicNotes of ['',null,'   ']){reset();assert.equal((await save({...input,publicNotes})).ok,true);assert.equal(rpc()[0].args.p_changes.public_notes,null);assert.equal(Object.hasOwn(rpc()[0].args.p_changes,'internal_notes'),false);}
 reset();assert.equal((await save(input)).ok,true);assert.equal(Object.hasOwn(rpc()[0].args.p_changes,'public_notes'),false);assert.equal(Object.hasOwn(rpc()[0].args.p_changes,'internal_notes'),false);
});
test('malformed and overlong notes are rejected before appointment access or writes',async()=>{
 for(const [key,value] of [['publicNotes',{}],['internalNotes',false],['internalNotes','x'.repeat(2001)]]){reset();const result=await save({...input,[key]:value});assert.equal(result.ok,false);assert.equal(result.field,key);assert.deepEqual(state.calls,[]);}
});
test('permission, missing appointment and stale version still prevent the RPC',async()=>{
 reset();state.permission=false;assert.equal((await save({...input,internalNotes:'no'})).ok,false);assert.deepEqual(state.calls,[]);
 reset();state.loadError=true;assert.equal((await save({...input,publicNotes:'no'})).ok,false);assert.equal(rpc().length,0);
 reset();const stale=await save({...input,expectedUpdatedAt:'2020-01-01T00:00:00Z',publicNotes:'no'});assert.equal(stale.code,'conflict');assert.equal(rpc().length,0);
});
test('no-show review, RPC rejection and combined internal note plus status retain normal workflow',async()=>{
 reset();state.history=[{fixture:true}];const review=await save({...input,command:'confirm',internalNotes:'not yet'});assert.equal(review.code,'no_show_review_required');assert.equal(rpc().length,1);assert.equal(review.committedBooking,undefined);assert.equal(notifications().length,0);
 reset();state.rpcError={message:'This appointment changed on another screen.'};const failed=await save({...input,internalNotes:'no'});assert.equal(failed.code,'conflict');assert.equal(notifications().length,0);assert.ok(!state.calls.some(row=>row.operation==='revalidate'));
 reset();const confirmed=await save({...input,command:'confirm',acknowledgeNoShow:true,internalNotes:'Private allowed memo'});assert.equal(confirmed.ok,true);assert.equal(rpc().length,1);assert.equal(notifications().length,0);assert.equal(state.calls.some(row=>row.operation==='resolve'),false);assert.equal(confirmed.committedBooking.status,'confirmed');
});
