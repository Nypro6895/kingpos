import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const module={exports:{}};
const output=await build({entryPoints:['lib/notification-booking-commit-client.ts'],bundle:true,write:false,platform:'node',format:'cjs'});
new Function('module','exports','require',output.outputFiles[0].text)(module,module.exports,(await import('node:module')).createRequire(import.meta.url));
const {createNotificationBookingCommitStore:store,notificationBookingRevision:revision,projectNotificationOwnerBookings:owner,projectNotificationStaffSchedule:staff}=module.exports;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const context={scope:'v3:'+'a'.repeat(64),viewerId:id(1),salonId:id(10)},before='2026-12-16T10:00:00.000001Z',after='2026-12-16T10:00:00.000002+00:00',newer='2026-12-16T10:00:00.000003Z';
const receipt=(extra={})=>({...context,expectedUpdatedAt:before,committedBooking:{id:id(40),status:'confirmed',confirmationStatus:'confirmed',updatedAt:after},...extra});
const booking=(extra={})=>({id:id(40),salon_id:id(10),updated_at:before,status:'pending',normalizedStatus:'pending',confirmation_status:'requested',start_at:'2026-12-17T16:00:00Z',end_at:'2026-12-17T16:45:00Z',customer:{name:'Synthetic customer'},internal_notes:'Retain private draft source',lines:[{id:id(50),assigned_staff_id:id(30),line_total:45}],events:[],subtotal:45,...extra});
const hints=(updatedAt=after,ids=[id(40)])=>({resource:'booking',ids,bookingUpdatedAt:updatedAt});
const selected=s=>s.select(context.scope,context.viewerId,context.salonId);

test('revision matching preserves PostgreSQL microseconds and equivalent timezone spellings',()=>{
 assert.ok(revision(after)>revision(before));assert.ok(revision(newer)>revision(after));assert.equal(revision('2026-12-16T04:00:00.000001-06:00'),revision(before));
 assert.equal(revision('invalid'),null);assert.equal(revision(undefined),null);
});
test('only acknowledged newer supported state is retained inside bounded actor/salon/scope cells',()=>{
 const s=store({maxEntries:2});assert.equal(s.publish(receipt()),true);assert.equal(s.publish(receipt()),false);assert.equal(selected(s).length,1);
 for(const args of [[context.scope,id(2),context.salonId],['foreign',context.viewerId,context.salonId],[context.scope,context.viewerId,id(11)]])assert.equal(s.select(...args).length,0);
 assert.equal(s.publish(receipt({committedBooking:{id:id(40),status:'confirmed',confirmationStatus:'confirmed',updatedAt:before}})),false);
 assert.equal(s.publish(receipt({committedBooking:{id:id(40),status:'completed',confirmationStatus:'confirmed',updatedAt:newer}})),false);
 for(const n of [41,42])assert.equal(s.publish(receipt({committedBooking:{id:id(n),status:'confirmed',confirmationStatus:'confirmed',updatedAt:after}})),true);
 assert.equal(s.size(),2);s.clear();assert.equal(s.size(),0);assert.equal(selected(s).length,0);
});
test('external-store selected snapshots stay referentially stable until a receipt, reset or TTL expiry',()=>{
 let time=1_000;const s=store({now:()=>time,retainForMs:100});
 const initial=selected(s);assert.equal(selected(s),initial);s.publish(receipt());
 const first=selected(s);assert.notEqual(first,initial);assert.equal(selected(s),first);assert.equal(Object.isFrozen(first),true);
 assert.equal(s.select('foreign',context.viewerId,context.salonId),initial);assert.equal(selected(s),first);
 time+=99;assert.equal(selected(s),first);time++;assert.equal(selected(s),initial);assert.equal(selected(s),initial);
 s.publish(receipt({expectedUpdatedAt:after,committedBooking:{id:id(40),status:'cancelled',confirmationStatus:'cancelled',updatedAt:newer}}));
 const next=selected(s);assert.equal(next.length,1);assert.notEqual(next,first);assert.equal(selected(s),next);s.clear();assert.equal(selected(s),initial);
});
test('owner delta changes only the matching reviewed row, preserves date/money/draft objects and removes pending-filter rows',()=>{
 const s=store();s.publish(receipt());const row=booking(),other=booking({id:id(41)}),beforeJson=JSON.stringify(row);
 const result=owner([row,other],selected(s),null);
 assert.equal(result.bookings[0].status,'confirmed');assert.equal(result.bookings[0].updated_at,after);assert.equal(result.bookings[0].start_at,row.start_at);assert.equal(result.bookings[0].lines,row.lines);assert.equal(result.bookings[0].customer,row.customer);assert.equal(result.bookings[0].internal_notes,row.internal_notes);assert.equal(result.bookings[1],other);assert.equal(JSON.stringify(row),beforeJson);
 assert.deepEqual(owner([row],selected(s),'pending').bookings,[]);assert.equal(owner([row],selected(s),'confirmed').bookings.length,1);assert.equal(owner([row],selected(s),'scheduled').bookings.length,1);
});
test('actual inline agenda keeps drafts on the same booking, applies server revisions and separates other bookings',async()=>{
 const source=readFileSync('app/bookings/booking-workspace-client.tsx','utf8');
 const agenda=source.slice(source.indexOf('function OwnerAgenda('),source.indexOf('export function BookingWorkspaceClient('));
 const stub=`const useState=value=>[value,()=>{}],useRef=()=>({current:null}),useEffect=()=>{},rangeScopedBookings=rows=>rows,dateParts=value=>({date:value.slice(0,10)}),formatDateOnly=value=>value,countBookedAppointments=rows=>rows.length;const WorkspaceText=()=>null,OwnerAgendaColumns=()=>null,OwnerAgendaRow=()=>null,CustomerInspirationSection=()=>null;`;
 const code=await build({stdin:{contents:stub+agenda+';export{OwnerAgenda};',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic'});
 const host={exports:{}};new Function('module','exports','require',code.outputFiles[0].text)(host,host.exports,(await import('node:module')).createRequire(import.meta.url));
 const row=booking(),s=store();s.publish(receipt());const projected=owner([row],selected(s),null).bookings[0];
 const params={filters:{view:'day',dateRange:'day',date:'2026-12-17'},range:{days:[]},timezone:'UTC',canManage:true,scopeKey:'test-scope',onOpen:()=>{}};
 const findRow=element=>{
   if(!element||typeof element!=='object')return null;
   if(element.props?.children?.type?.name==='OwnerAgendaRow')return {key:element.key,booking:element.props.children.props.booking};
   for(const child of [element.props?.children].flat(Infinity)){const value=findRow(child);if(value)return value;}
   return null;
 };
 const render=item=>findRow(host.exports.OwnerAgenda({...params,bookings:[item]}));
 const initial=render(row),confirmed=render(projected);
 assert.equal(initial.key,row.id);
 assert.equal(confirmed.key,initial.key,'receipt status does not remount open disclosure/draft children');
 assert.equal(confirmed.booking.status,'confirmed');
 const fresh=booking({updated_at:newer,status:'checked_in'});
 assert.equal(render(fresh).booking,fresh,'a newer server object reaches the inline row');
 assert.notEqual(render(booking({id:id(41)})).key,initial.key,'another appointment cannot inherit a draft');
});
test('newer server data wins; mismatched old revisions and other salon rows remain untouched and narrowly dirty',()=>{
 const s=store();s.publish(receipt());
 const current=booking({updated_at:newer,status:'checked_in',normalizedStatus:'checked_in',confirmation_status:'confirmed'});
 assert.equal(owner([current],selected(s),null).bookings[0],current);assert.deepEqual(owner([current],selected(s),null).dirtyBookingIds,[]);
 const stale=booking({updated_at:'2026-12-15T10:00:00Z',start_at:'2026-12-16T16:00:00Z'}),result=owner([stale],selected(s),null);
 assert.equal(result.bookings[0],stale);assert.deepEqual(result.dirtyBookingIds,[id(40)]);
 const foreign=booking({salon_id:id(11)});assert.equal(owner([foreign],selected(s),null).bookings[0],foreign);assert.deepEqual(owner([foreign],selected(s),null).dirtyBookingIds,[]);
});
test('ordered acknowledged revisions project a chain without replacing newer data or inserting missing bookings',()=>{
 const s=store();s.publish(receipt({expectedUpdatedAt:after,committedBooking:{id:id(40),status:'cancelled',confirmationStatus:'cancelled',updatedAt:newer}}));s.publish(receipt());
 const result=owner([booking()],selected(s),null);assert.equal(result.bookings[0].status,'cancelled');assert.equal(result.bookings[0].updated_at,newer);assert.deepEqual(owner([],selected(s),null).bookings,[]);
});
test('staff projection updates only existing authorized booking lines/groups and retains private/financial fields',()=>{
 const s=store();s.publish(receipt());
 const line={id:id(50),bookingId:id(40),salonId:id(10),bookingUpdatedAt:before,status:'pending',confirmationStatus:'requested',lineStatus:'scheduled',startAt:'2026-12-17T16:00:00Z',price:45,customerPhone:null,customerContactVisible:false,serviceNote:'Unsaved source note'};
 const group={...line,services:[line,{...line,id:id(51)}]},foreign={...line,id:id(52),bookingId:id(99)};
 const source={appointments:[group,foreign],nextAppointmentDays:{appointments:[group],hasMore:false},selectedAppointment:group,upcomingCount:2};
 const result=staff(source,selected(s),id(10),Date.parse('2026-12-16T12:00:00Z'));
 assert.equal(result.data.appointments[0].status,'confirmed');assert.equal(result.data.appointments[0].services[1].status,'confirmed');assert.equal(result.data.appointments[1],foreign);assert.equal(result.data.appointments[0].price,45);assert.equal(result.data.appointments[0].customerPhone,null);assert.equal(result.data.appointments[0].serviceNote,line.serviceNote);assert.equal(result.data.upcomingCount,2);assert.equal(source.appointments[0].status,'pending');
 assert.equal(staff(source,selected(s),id(11),Date.now()).data.appointments[0],group);
});
test('actual Staff schedule retains the interaction subtree for a receipt and resets it only for new server data',async()=>{
 const source=readFileSync('app/staff/appointments/staff-schedule-view.tsx','utf8');
 const component=source.slice(source.indexOf('export function StaffScheduleView('));
 const stub=`import{projectNotificationStaffSchedule}from'./lib/notification-booking-commit-client';let receipts=[];const useRef=current=>({current}),useEffect=()=>{},useMemo=callback=>callback(),useState=initial=>[typeof initial==='function'?initial():initial,()=>{}],useExperienceScope=()=>({context:{viewerId:'${context.viewerId}'}}),useNotificationBookingCommits=()=>receipts,firstParam=value=>Array.isArray(value)?value[0]:value,appointmentDisplayStatus=item=>item.status,staffBookingLinkStatus=()=>({});const StaffScheduleInteractions=()=>null,StaffBookingChangedContext={Provider:()=>null},Header=()=>null,WorkspaceText=()=>null,WeekView=()=>null,ListView=()=>null,DayCanvas=()=>null,StaffBookingLink=()=>null,DetailPanel=()=>null;`;
 const code=await build({stdin:{contents:stub+component+';export function renderSchedule(args,values){receipts=values;return StaffScheduleContent(args)}',resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic'});
 const host={exports:{}};new Function('module','exports','require',code.outputFiles[0].text)(host,host.exports,(await import('node:module')).createRequire(import.meta.url));
 const line={id:id(50),bookingId:id(40),salonId:id(10),bookingUpdatedAt:before,status:'pending',confirmationStatus:'requested',lineStatus:'scheduled',startAt:'2026-12-17T16:00:00Z'};
 const data={appointments:[line],nextAppointmentDays:{appointments:[],hasMore:false},selectedAppointment:null,upcomingCount:1,rangeStart:'2026-12-17',rangeEnd:'2026-12-17',view:'day',timezone:'UTC',staff:{id:id(30)},salonBookingStatus:{onlineBookingOpen:true}};
 const args={data,params:{date:'2026-12-17'},salonId:id(10),scope:context.scope},s=store();s.publish(receipt());
 const key=tree=>tree.props.children.key,initial=key(host.exports.renderSchedule(args,[]));
 const receiptTree=host.exports.renderSchedule(args,selected(s));assert.equal(key(receiptTree),initial,'authoritative receipt retains main/disclosure/draft subtree identity');
 assert.equal(receiptTree.props.children.props.children.props.children[0].props.data.appointments[0].status,'confirmed','preserving identity still updates displayed authoritative status');
 const fresh=staff(data,selected(s),id(10),Date.now()).data;
 assert.notEqual(key(host.exports.renderSchedule({...args,data:fresh},selected(s))),initial,'fresh server status still resets old local confirmation/no-show interaction state');
});
test('pre-ack versioned hint waits briefly and ignores only its exact acknowledged revision',async()=>{
 const s=store(),finish=s.begin({...context,bookingId:id(40),expectedUpdatedAt:before});let complete=false;
 const own=s.settle(hints(),context.scope,id(10),100).then(value=>{complete=true;return value;});await new Promise(setImmediate);assert.equal(complete,false);
 s.publish(receipt());assert.equal(await own,true);finish();assert.equal(await s.settle(hints(newer),context.scope,id(10)),false);
 assert.equal(await s.settle(hints(),context.scope,id(11)),false);assert.equal(await s.settle(hints(),'foreign',id(10)),false);
 assert.equal(await s.settle({resource:'booking',ids:[id(40)]},context.scope,id(10)),false);assert.equal(await s.settle(hints(after,[id(40),id(41)]),context.scope,id(10)),false);
});
test('other actor revisions, failed/unknown commands, timeout and reset release hints for normal reconciliation',async()=>{
 for(const release of ['finish','clear','timeout']){
  const s=store(),finish=s.begin({...context,bookingId:id(40),expectedUpdatedAt:before}),pending=s.settle(hints(newer),context.scope,id(10),10);
  if(release==='finish')finish();else if(release==='clear')s.clear();assert.equal(await pending,false);finish();
 }
 const s=store(),finish=s.begin({...context,bookingId:id(40),expectedUpdatedAt:before}),other=s.settle(hints(newer),context.scope,id(10),100);
 s.publish(receipt());finish();assert.equal(await other,false,'newer external version is not confused with the acknowledged version');
});
