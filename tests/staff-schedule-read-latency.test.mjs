import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const f=globalThis.staffScheduleLatency={calls:[],holds:new Map(),future:[],count:2,staff:true};
const source=process.env.STAFF_SCHEDULE_BASELINE_REF?execFileSync('git',['show',process.env.STAFF_SCHEDULE_BASELINE_REF+':lib/staff-appointments.ts'],{encoding:'utf8'}):readFileSync('lib/staff-appointments.ts','utf8');
const line={id:id(50),booking_id:id(40),line_type:'service',parent_booking_line_id:null,service_name_snapshot:'Synthetic service',line_total:40,scheduled_start_at:'2080-12-16T15:00:00Z',scheduled_end_at:'2080-12-16T16:00:00Z',line_status:'scheduled',completed_at:null,service_note:null,booking:{id:id(40),salon_id:id(10),updated_at:'2080-12-15T10:00:00.123456Z',status:'pending',confirmation_status:'requested',payment_status:'not_required',pos_ticket_id:null,public_notes:null,salon_timezone_snapshot:'America/Chicago'}};
function query(table){
 const call={table,steps:[]};const q={};for(const key of['select','eq','gte','gt','lt','not','in','is','or','order','range','returns','maybeSingle'])q[key]=(...args)=>{call.steps.push([key,...args]);return q;};
 q.then=(resolve,reject)=>{f.calls.push(call);const operation=(async()=>{
  if(f.holds.has(table))await f.holds.get(table).promise;
  if(table==='staff')return{data:f.staff?{id:id(30),display_name:'Synthetic Staff',online_booking_enabled:true}:null,error:null};
  if(table==='booking_settings')return{data:{timezone_iana:'America/Chicago',booking_enabled:true,online_booking_visible:true,guest_booking_enabled:true},error:null};
  if(table==='bookings')return{data:null,count:f.count,error:null};
  if(table==='booking_lines'){
   if(call.steps.some(step=>step[0]==='select'&&step[1].includes('!inner(status)'))){const range=call.steps.find(step=>step[0]==='range');return{data:f.future.slice(range[1],range[2]+1),error:null};}
   return{data:[line],error:null};
  }
  return{data:[],error:null};
 })();return operation.then(resolve,reject);};return q;
}
const mocks={
 'server-only':'',
 '@/lib/current-context':`export const getCurrentStaffBusinessContext=async()=>({user:{id:'${id(1)}'},currentStaffSalon:{id:'${id(10)}'}});export const isSalonStaffContext=()=>true;`,
 '@/lib/supabase/server':`export const createAuthenticatedSupabaseServerClient=async()=>({from:table=>globalThis.staffScheduleQuery(table),rpc:(name,args)=>({then(resolve,reject){return globalThis.staffScheduleRpc(name,args).then(resolve,reject)}})});`,
 '@/lib/permissions':`export const hasPermission=async()=>{const f=globalThis.staffScheduleLatency;f.calls.push({table:'permission'});if(f.holds.has('permission'))await f.holds.get('permission').promise;return false;};`,
 '@/lib/bookings':`export const formatDateInTimeZone=()=> '2080-12-16';export const zonedDateTimeToUtcIso=({date,time})=>date+'T'+time+':00Z';`,
 '@/lib/booking-setup':`export const getStaffBookingReadiness=()=>({ready:true,reasons:[]});`,
 '@/lib/services':`export const SERVICE_SELECT='id,name';`, '@/lib/staff':`export const STAFF_SELECT='id,display_name';`,
 '@/lib/booking-inspirations':`export const BOOKING_INSPIRATION_SELECT='id';export const mapBookingInspirationsByBookingId=()=>new Map();`,
};
globalThis.staffScheduleQuery=query;globalThis.staffScheduleRpc=async(name,args)=>{f.calls.push({table:name,args});return{data:{[id(40)]:{customerName:'Authorized customer',customerPhone:null,customerContactVisible:false,noShowCount:0,noShowReason:null}},error:null};};
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'staff-read-boundaries',setup(api){api.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);api.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
const module={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(module,module.exports,require);
function reset(){Object.assign(f,{calls:[],holds:new Map(),future:Array.from({length:2001},(_,i)=>({id:id(100+i),booking_id:id(40+i%2)})),count:2,staff:true});}
function hold(key){let release;const promise=new Promise(resolve=>{release=resolve;});f.holds.set(key,{promise,release});return()=>{release();f.holds.delete(key);};}
const read=()=>module.exports.getCurrentStaffAppointments({date:'2080-12-16'});
test('Staff upcoming count returns exact booking total through one HEAD request instead of transferring/paging all future lines',async()=>{
 reset();const result=await read();assert.equal(result.upcomingCount,2);const head=f.calls.filter(call=>call.table==='bookings');
 const pages=f.calls.filter(call=>call.table==='booking_lines'&&call.steps.some(step=>step[0]==='range'));
 console.log(JSON.stringify({synthetic:true,futureLines:2001,distinctBookings:result.upcomingCount,headRequests:head.length,futureLinePageRequests:pages.length,futureIdentifierRowsTransferred:pages.reduce((sum,call)=>{const range=call.steps.find(step=>step[0]==='range');return sum+f.future.slice(range[1],range[2]+1).length;},0)}));
 assert.equal(head.length,1);assert.deepEqual(head[0].steps.find(step=>step[0]==='select')[2],{count:'exact',head:true});
 assert.ok(head[0].steps.some(step=>step[0]==='eq'&&step[1]==='booking_lines.assigned_staff_id'&&step[2]===id(30)));
 assert.ok(head[0].steps.some(step=>step[0]==='eq'&&step[1]==='salon_id'&&step[2]===id(10)));
 assert.equal(f.calls.some(call=>call.table==='booking_lines'&&call.steps.some(step=>step[0]==='range')),false);
 assert.equal(result.appointments[0].customerContactVisible,false);assert.equal(result.appointments[0].customerPhone,null);
});
test('contact and inspiration reads start together; permission wait does not serialize appointment rows',async()=>{
 reset();const releasePermission=hold('permission'),releaseInspiration=hold('booking_inspirations');const pending=read();
 try{await new Promise(resolve=>setImmediate(resolve));assert.ok(f.calls.some(call=>call.table==='booking_lines'),'Rows start while ticket permission is pending');releasePermission();
  await new Promise(resolve=>setImmediate(resolve));assert.ok(f.calls.some(call=>call.table==='get_assigned_booking_contacts'),'Contact RPC starts while inspiration is pending');
 }finally{releasePermission();releaseInspiration();await pending;}
});
test('missing active Staff identity never reads appointments, contacts or totals',async()=>{
 reset();f.staff=false;const result=await read();assert.equal(result.upcomingCount,0);assert.equal(f.calls.some(call=>['bookings','booking_lines','get_assigned_booking_contacts'].includes(call.table)),false);
});

test('exact HEAD totals above the row cap stay complete; missing totals fail instead of presenting a partial count',async()=>{
 reset();f.count=2001;assert.equal((await read()).upcomingCount,2001);
 for(const count of[null,undefined,'2001']){reset();f.count=count;await assert.rejects(read(),/could not be counted/);assert.equal(f.calls.some(call=>call.table==='get_assigned_booking_contacts'),false);}
});
