import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const bundled=await build({entryPoints:['lib/booking-domain/service-snapshots.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'server-marker',setup(b){b.onResolve({filter:/^server-only$/},()=>({path:'server-only',namespace:'marker'}));b.onLoad({filter:/.*/,namespace:'marker'},()=>({contents:'',loader:'js'}));}}]});
const {deriveBookingLineSnapshots}=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
const salon='salon',service='service',staff='staff';
function fixture({assignment={},timezone='America/Chicago',fallback='America/Chicago',settingsError=false,assignmentError=false}={}){
  const db={services:[{id:service,salon_id:salon,name:'Gel manicure',base_price:40,duration_minutes:30,category:'Nails',description:'Current salon service',is_active:true}],assignments:[{salon_id:salon,staff_id:staff,service_id:service,is_active:true,custom_duration_minutes:45,custom_price:55,effective_start_date:null,effective_end_date:null,...assignment}],calls:[],rpcCalls:[],timezone};
  const supabase={from(table){const call={table,filters:[]};db.calls.push(call);const query={select(fields){call.fields=fields;return query;},eq(key,value){call.filters.push(['eq',key,value]);return query;},in(key,values){call.filters.push(['in',key,values]);return query;},async returns(){return{data:table==='services'?db.services:db.assignments,error:table==='staff_service_assignments'&&assignmentError?{message:'failed'}:null};},async maybeSingle(){return{data:db.timezone==null?null:{timezone_iana:db.timezone},error:settingsError?{message:'failed'}:null};}};return query;},async rpc(name,args){db.rpcCalls.push({name,args});return{data:fallback,error:null};}};
  return{db,derive:(lines=[{serviceId:service,assignedStaffId:staff,scheduledStartAt:'2026-12-11T16:00:00Z',scheduledEndAt:'2026-12-11T16:50:00Z',unitPrice:1,durationMinutes:1,parentDisplayOrder:0}])=>deriveBookingLineSnapshots({lines,salonId:salon,supabase})};
}
test('real service snapshots use the current active assignment instead of caller price/duration',async()=>{
  const {derive,db}=fixture();let result=await derive();assert.equal(result.ok,true);assert.equal(result.data[0].unit_price,55);assert.equal(result.data[0].duration_minutes,45);assert.equal(result.data[0].parent_display_order,0);
  db.assignments[0].custom_price='0.00';db.assignments[0].custom_duration_minutes=60;result=await derive();assert.equal(result.data[0].unit_price,0,'zero is a real override');assert.equal(result.data[0].duration_minutes,60,'fresh DB read replaces stale planner/client values');
  const query=db.calls.find(call=>call.table==='staff_service_assignments');assert.ok(query.filters.some(([op,key,value])=>op==='eq'&&key==='salon_id'&&value===salon));assert.ok(query.filters.some(([op,key,value])=>op==='eq'&&key==='is_active'&&value===true));
});
test('expired, future, inactive, unrelated-staff and cross-salon assignment overrides are ignored',async()=>{
  for(const assignment of [{effective_end_date:'2026-12-10'},{effective_start_date:'2026-12-12'},{is_active:false},{salon_id:'other salon'},{staff_id:'other staff'},{service_id:'other service'}]){
    const result=await fixture({assignment}).derive();assert.equal(result.ok,true);assert.equal(result.data[0].unit_price,40);assert.equal(result.data[0].duration_minutes,30);
  }
});
test('assignment effectiveness uses each scheduled line date in the salon timezone',async()=>{
  const {derive}=fixture({assignment:{effective_start_date:'2026-12-10',effective_end_date:'2026-12-10'},timezone:'Pacific/Honolulu'});
  const result=await derive([{serviceId:service,assignedStaffId:staff,scheduledStartAt:'2026-12-11T04:00:00Z'},{serviceId:service,assignedStaffId:staff,scheduledStartAt:'2026-12-11T16:00:00Z'}]);
  assert.equal(result.ok,true);assert.equal(result.data[0].unit_price,55,'UTC next-day is still effective local day');assert.equal(result.data[1].unit_price,40,'second line uses its own local day');
});
test('missing booking timezone uses authenticated salon business clock and read failures stop the save',async()=>{
  const {derive,db}=fixture({timezone:null,fallback:'Pacific/Honolulu',assignment:{effective_end_date:'2026-12-10'}});const result=await derive([{serviceId:service,assignedStaffId:staff,scheduledStartAt:'2026-12-11T04:00:00Z'}]);assert.equal(result.data[0].unit_price,55);assert.deepEqual(db.rpcCalls,[{name:'get_salon_business_timezone',args:{p_salon_id:salon}}]);
  for(const options of [{assignmentError:true},{settingsError:true},{timezone:null,fallback:null}]){const failure=await fixture(options).derive();assert.equal(failure.ok,false);assert.equal(failure.error.code,'database_error');}
});
test('null override, unassigned/unscheduled service and custom line behavior remains compatible',async()=>{
  let result=await fixture({assignment:{custom_price:null,custom_duration_minutes:null}}).derive();assert.equal(result.data[0].unit_price,40);assert.equal(result.data[0].duration_minutes,30);
  const {derive,db}=fixture();result=await derive([{serviceId:service,unitPrice:1,durationMinutes:1},{serviceNameSnapshot:'  Custom treatment  ',unitPrice:12.5,durationMinutes:20,parentDisplayOrder:2}]);assert.equal(result.ok,true);assert.equal(result.data[0].unit_price,40);assert.equal(result.data[0].duration_minutes,30);assert.equal(result.data[1].service_name_snapshot,'Custom treatment');assert.equal(result.data[1].unit_price,12.5);assert.equal(result.data[1].duration_minutes,20);assert.equal(result.data[1].parent_display_order,2);assert.equal(db.calls.some(call=>call.table==='staff_service_assignments'),false);
});
test('invalid configured override and invalid scheduled start fail before persistence',async()=>{
  for(const assignment of [{custom_price:'not numeric'},{custom_price:-1},{custom_duration_minutes:0}])assert.equal((await fixture({assignment}).derive()).ok,false);
  const result=await fixture().derive([{serviceId:service,assignedStaffId:staff,scheduledStartAt:'invalid'}]);assert.equal(result.ok,false);assert.equal(result.error.field,'scheduledStartAt');
});
