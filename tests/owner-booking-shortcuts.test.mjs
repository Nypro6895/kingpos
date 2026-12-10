import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {ownerEditorFixtureData,fixtureIds as ids} from './owner-appointment-editor-fixture.mjs';
const built=await build({entryPoints:['lib/owner-booking-shortcuts.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {prepareOwnerBookAgain,ownerCalendarStaffPage,ownerCalendarProfessionalIntervals}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const draftBuilt=await build({entryPoints:['lib/owner-appointment-draft.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {ownerAppointmentAddOns,ownerAppointmentIsAddOn}=await import('data:text/javascript;base64,'+Buffer.from(draftBuilt.outputFiles[0].text).toString('base64'));
const options=ownerEditorFixtureData({date:'2099-12-11'}).options;
const booking=()=>({salon_id:ids.salon,customer_id:ids.mai,start_at:'2020-01-01T10:00:00Z',end_at:'2020-01-01T11:00:00Z',pos_ticket_id:'old-ticket',internal_notes:'Old private note',lines:[
 {id:'parent',service_id:ids.gel,service_name_snapshot:'Gel manicure',line_type:'service',line_status:'completed',quantity:1,display_order:0,assigned_staff_id:ids.linh,parent_booking_line_id:null},
 {id:'child',service_id:ids.art,service_name_snapshot:'Simple art',line_type:'add_on',line_status:'completed',quantity:1,display_order:1,assigned_staff_id:ids.linh,parent_booking_line_id:'parent'},
]});

test('Book again copies current customer, all services and explicit parent without old time/payment/notes',()=>{
 const result=prepareOwnerBookAgain(booking(),options,'2099-12-11');assert.equal(result.ok,true);assert.deepEqual(Object.keys(result.prefill).sort(),['customer','customerId','lines']);
 assert.equal(result.prefill.customerId,ids.mai);assert.deepEqual(result.prefill.lines,[{serviceId:ids.gel,staffId:ids.linh},{serviceId:ids.art,staffId:ids.linh,parentServiceId:ids.gel}]);
});
test('unavailable or missing services, customer, parent and custom quantities block repeat clearly',()=>{
 const unavailable=structuredClone(options);unavailable.services.find(row=>row.id===ids.gel).is_active=false;
 assert.match(prepareOwnerBookAgain(booking(),unavailable,'2099-12-11').message,/no longer available/);
 const deleted=structuredClone(options);deleted.services=deleted.services.filter(row=>row.id!==ids.art);assert.equal(prepareOwnerBookAgain(booking(),deleted,'2099-12-11').ok,false);
 const noCustomer={...options,customers:[]};assert.match(prepareOwnerBookAgain(booking(),noCustomer,'2099-12-11').message,/customer profile/);
 const orphan=booking();orphan.lines.shift();assert.equal(prepareOwnerBookAgain(orphan,options,'2099-12-11').ok,false);
 const legacyGroup=structuredClone(options);legacyGroup.services.find(row=>row.id===ids.gel).booking_add_on_group='many';assert.match(prepareOwnerBookAgain(booking(),legacyGroup,'2099-12-11').message,/needs a primary service/);
 const quantity=booking();quantity.lines[0].quantity=2;assert.equal(prepareOwnerBookAgain(quantity,options,'2099-12-11').ok,false);
});
test('stale staff is cleared for a new choice without dropping any service',()=>{
 const data=booking();data.lines[0].assigned_staff_id=ids.inactive;
 const result=prepareOwnerBookAgain(data,options,'2099-12-11');assert.equal(result.ok,true);assert.equal(result.prefill.lines.length,2);assert.deepEqual(result.prefill.lines.map(line=>line.staffId),['','']);
});
test('authorized detail customer outside the first options page can be repeated',()=>{
 const data={...booking(),customer:options.customers.find(row=>row.id===ids.mai)};
 const result=prepareOwnerBookAgain(data,{...options,customers:[]},'2099-12-11');assert.equal(result.ok,true);assert.equal(result.prefill.customer.id,ids.mai);
 assert.equal(prepareOwnerBookAgain({...data,customer:{...data.customer,id:'other'}},{...options,customers:[]},'2099-12-11').ok,false);
});
test('one shared extra under different main services retains both parent references',()=>{
 const current=structuredClone(options);current.services.find(row=>row.id===ids.art).booking_parent_service_id=null;
 current.addOnLinks.push({id:'shared',parent_service_id:ids.pedi,add_on_service_id:ids.art,is_active:true});
 const data=booking();data.lines.push({...data.lines[0],id:'second-parent',service_id:ids.pedi,display_order:2},{...data.lines[1],id:'second-child',parent_booking_line_id:'second-parent',display_order:3});
 const result=prepareOwnerBookAgain(data,current,'2099-12-11');assert.equal(result.ok,true);assert.equal(result.prefill.lines.length,4);assert.deepEqual(result.prefill.lines.filter(line=>line.parentServiceId).map(line=>line.parentServiceId),[ids.gel,ids.pedi]);
});
test('staff calendar pages all current professionals instead of truncating the roster',()=>{
 const staff=Array.from({length:15},(_,index)=>({id:String(index),is_active:true}));
 assert.deepEqual(ownerCalendarStaffPage(staff,'all',2,6).members.map(row=>row.id),['12','13','14']);
 assert.equal(ownerCalendarStaffPage(staff,'all',99,6).page,2);assert.deepEqual(ownerCalendarStaffPage(staff,'14',0,1).members.map(row=>row.id),['14']);
});
test('staff columns retain real gaps and reserve only their assigned line times',()=>{
 const data=booking();data.lines=[{assigned_staff_id:ids.linh,line_status:'active',scheduled_start_at:'2099-12-11T15:00:00Z',scheduled_end_at:'2099-12-11T15:30:00Z'},
  {assigned_staff_id:ids.tracy,line_status:'active',scheduled_start_at:'2099-12-11T15:30:00Z',scheduled_end_at:'2099-12-11T16:00:00Z'},
  {assigned_staff_id:ids.linh,line_status:'active',scheduled_start_at:'2099-12-11T16:00:00Z',scheduled_end_at:'2099-12-11T16:10:00Z'}];
 const result=ownerCalendarProfessionalIntervals(data,ids.linh);assert.equal(result.length,2);assert.equal(result[0].endAt,'2099-12-11T15:30:00Z');assert.equal(result[1].startAt,'2099-12-11T16:00:00Z');
 assert.deepEqual(ownerCalendarProfessionalIntervals(booking(),ids.linh),[{startAt:data.start_at,endAt:data.end_at}]);
});
test('an independent normal service may also be a linked extra without changing its primary classification',()=>{
 const current=structuredClone(options);current.addOnLinks.push({id:'normal-extra',parent_service_id:ids.gel,add_on_service_id:ids.pedi,is_active:true});
 const normal=current.services.find(service=>service.id===ids.pedi);assert.equal(ownerAppointmentIsAddOn(normal),false);
 assert.ok(ownerAppointmentAddOns(current,ids.gel).some(service=>service.id===ids.pedi));
 current.addOnLinks.find(link=>link.id==='normal-extra').is_active=false;assert.equal(ownerAppointmentAddOns(current,ids.gel).some(service=>service.id===ids.pedi),false);
 current.addOnLinks.push({id:'self',parent_service_id:ids.gel,add_on_service_id:ids.gel,is_active:true});assert.equal(ownerAppointmentAddOns(current,ids.gel).some(service=>service.id===ids.gel),false);
 current.addOnLinks.find(link=>link.id==='normal-extra').is_active=true;normal.salon_id=ids.otherSalon;assert.equal(ownerAppointmentAddOns(current,ids.gel).some(service=>service.id===ids.pedi),false);
 assert.deepEqual(ownerAppointmentAddOns(current,'missing-parent'),[]);
});
