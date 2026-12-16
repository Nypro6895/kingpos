import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url),ts=require('typescript');
const bookingId='00000000-0000-4000-8000-000000000040',salonId='00000000-0000-4000-8000-000000000010';
const originalVersion='2026-12-15T18:00:00.000Z',savedVersion='2026-12-15T18:01:00.000Z';
function fixture({permission=true,rpcResult,rpcError,networkFailure=false,cacheFailure=false,broadcastFailure=false,staff=false,generic=false,ticketFailure=false}={}){
 const calls=[],cache=[],logs=[];
 const state={committed:false,clientReads:0};
 const normal={ok:true,booking_id:bookingId,status:'confirmed',confirmation_status:'confirmed',updated_at:savedVersion};
 const client={
  from(table){
   state.clientReads++;
   if(!generic||state.committed)throw Error('No table read may occur after commit; Confirm needs none before commit');
   const query={select(){return query;},eq(){return query;},single:async()=>({data:{id:bookingId,start_at:'2027-01-10T19:00:00Z',end_at:'2027-01-10T19:45:00Z',updated_at:originalVersion}}),maybeSingle:async()=>({data:{timezone_iana:'America/Chicago',ticket_creation_mode:ticketFailure?'on_check_in':'manual'}})};
   assert.ok(['bookings','booking_settings'].includes(table));return query;
  },
  async rpc(name,args){calls.push({name,args});if(networkFailure||ticketFailure&&name==='convert_booking_to_pos_ticket')throw Error('Synthetic network outcome unknown');if(rpcError)return{error:rpcError};const result=rpcResult??normal;state.committed=result.ok===true;return{data:result,error:null};},
 };
 const context={user:{id:'user'},currentAccount:{id:'account'},currentSalon:{id:salonId}};
 const dependencies={
  '@/lib/current-context':{getCurrentBusinessContext:async()=>context,isSalonManageContext:()=>true},
  '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>client},
  '@/lib/permissions':{requirePermission:async()=>{if(!permission)throw Error('Denied');}},
  '@/lib/bookings':{BOOKING_PERMISSIONS:{manage:'booking.manage'}},
  '@/types/booking':{BOOKING_SOURCES:[],BOOKING_TICKET_CREATION_MODES:[]},
  '@/lib/pos-staff-realtime-server':{broadcastPosStaffChange:async()=>{if(broadcastFailure)throw Error('Synthetic offline broadcast');}},
  'next/cache':{revalidatePath:path=>{cache.push(path);if(cacheFailure)throw Error('Synthetic cache failure');}},
  'next/server':{after:callback=>{if(broadcastFailure)throw Error('Synthetic background unavailable');calls.push({name:'scheduled-broadcast',callback});}},
 };
 const module={exports:{}};
 const source=readFileSync(staff?'app/staff/appointments/actions.ts':'app/bookings/actions.ts','utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports:module.exports,module,require:name=>dependencies[name]??{},Date,Intl,Set,Map,performance,
  console:{error:(...args)=>logs.push(args)},
 });
 const run=staff?module.exports.confirmStaffBookingWithReviewAction:module.exports.runBookingStatusAction;
 return {run,calls,cache,logs,state};
}
const input={bookingId,expectedUpdatedAt:originalVersion,command:'confirm'};
const rpcCalls=f=>f.calls.filter(call=>call.name!=='scheduled-broadcast');

test('actual owner Confirm makes one authoritative atomic RPC and returns its saved version',async()=>{
 const f=fixture(),result=await f.run(input);
 assert.equal(result.ok,true);assert.equal(f.state.clientReads,0);assert.equal(rpcCalls(f).length,1);
 assert.equal(rpcCalls(f)[0].name,'save_owner_workspace_booking');
 assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls(f)[0].args)),{p_salon:salonId,p_booking:bookingId,p_expected:originalVersion,p_changes:{command:'confirm',reason:null,acknowledge_no_show:false,override_reason:null}});
 assert.deepEqual(JSON.parse(JSON.stringify(result.committedBooking)),{id:bookingId,status:'confirmed',confirmationStatus:'confirmed',updatedAt:savedVersion});
 assert.ok(f.cache.includes('/bookings'));assert.ok(f.cache.includes('/notifications'));
});
test('no-show review returns before any success projection and only explicit acknowledgement changes the RPC',async()=>{
 const history=[{id:'synthetic-history'}],f=fixture({rpcResult:{ok:false,code:'no_show_review_required',message:'Review previous no-shows before confirming.',noShowHistory:history}});
 const review=await f.run(input);assert.equal(review.code,'no_show_review_required');assert.deepEqual(review.noShowHistory,history);assert.equal(review.committedBooking,undefined);assert.equal(f.state.committed,false);assert.equal(f.cache.length,0);
 const acknowledged=fixture();assert.equal((await acknowledged.run({...input,acknowledgeNoShow:true})).ok,true);assert.equal(rpcCalls(acknowledged)[0].args.p_changes.acknowledge_no_show,true);
});
test('permission and conflict never become committed success',async()=>{
 const denied=fixture({permission:false});assert.equal((await denied.run(input)).ok,false);assert.equal(rpcCalls(denied).length,0);
 const stale=fixture({rpcResult:{ok:false,code:'conflict',message:'This appointment changed on another screen.'}}),result=await stale.run(input);
 assert.equal(result.code,'conflict');assert.equal(result.committedBooking,undefined);assert.equal(stale.state.committed,false);assert.equal(stale.cache.length,0);
});
test('known rollback and unknown transport outcome are never acknowledged or automatically replayed',async()=>{
 const rollback=fixture({rpcError:{message:'Synthetic notification transaction rejected'}});assert.equal((await rollback.run(input)).ok,false);assert.equal(rollback.state.committed,false);assert.equal(rollback.cache.length,0);
 const uncertain=fixture({networkFailure:true}),result=await uncertain.run(input);assert.equal(result.ok,false);assert.equal(result.code,'outcome_unknown');assert.equal(result.committedBooking,undefined);assert.match(result.message,/Refresh/);assert.equal(rpcCalls(uncertain).length,1);assert.equal(uncertain.cache.length,0);
});
test('malformed transaction acknowledgement requires reconciliation without success projection',async()=>{
 const f=fixture({rpcResult:{ok:true,booking_id:'another-booking',status:'confirmed',confirmation_status:'confirmed',updated_at:savedVersion}}),result=await f.run(input);
 assert.equal(result.ok,false);assert.equal(result.code,'outcome_unknown');assert.equal(result.committedBooking,undefined);assert.equal(rpcCalls(f).length,1);assert.equal(f.cache.length,0);
});
test('cache or broadcast scheduling failure cannot report a committed appointment as an unsuccessful save',async()=>{
 const f=fixture({cacheFailure:true,broadcastFailure:true}),result=await f.run(input);
 assert.equal(f.state.committed,true);assert.equal(result.ok,true);assert.equal(result.committedBooking.updatedAt,savedVersion);assert.equal(f.state.clientReads,0);assert.equal(rpcCalls(f).length,1);assert.equal(f.logs.length,2);
});
test('generic note save makes no postcommit reads and cache failure retains the acknowledged booking',async()=>{
 const f=fixture({generic:true,cacheFailure:true}),result=await f.run({...input,command:undefined,internalNotes:'Synthetic private note'});
 assert.equal(result.ok,true);assert.equal(f.state.committed,true);assert.equal(f.state.clientReads,2);assert.equal(rpcCalls(f).length,1);assert.equal(result.committedBooking.id,bookingId);
});
test('unknown optional POS-ticket outcome never overturns an already committed appointment transition',async()=>{
 const f=fixture({generic:true,ticketFailure:true}),result=await f.run({...input,command:'check_in'});
 assert.equal(result.ok,true);assert.equal(f.state.committed,true);assert.equal(rpcCalls(f).length,2);assert.equal(rpcCalls(f)[1].name,'convert_booking_to_pos_ticket');assert.match(result.message,/verify its POS ticket/);
});
test('staff confirmation stays one scoped version-checked RPC even when cache invalidation fails',async()=>{
 const f=fixture({staff:true,cacheFailure:true}),result=await f.run(input);
 assert.equal(result.ok,true);assert.equal(rpcCalls(f).length,1);assert.equal(rpcCalls(f)[0].name,'respond_current_assigned_booking_request');assert.equal(rpcCalls(f)[0].args.p_expected_updated_at,originalVersion);assert.equal(f.cache.length,5);assert.equal(f.logs.length,5);
});
