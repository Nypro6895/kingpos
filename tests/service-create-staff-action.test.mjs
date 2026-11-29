import test from 'node:test';import assert from 'node:assert/strict';import{build}from'esbuild';
test('service staff creation preserves permission/target failures and returns selectable staff',async()=>{
 const stubs={
 "@/lib/normalize-service-image":"export const normalizeServiceImage=async()=>new Uint8Array();",
 "@/lib/supabase/server":"export const createAuthenticatedSupabaseServerClient=async()=>null;",
 'next/server':'export const after=()=>{};', 'next/cache':'export const revalidatePath=()=>{};',
 '@/lib/pos-staff-realtime-server':'export const broadcastPosStaffChange=()=>{};',
 '@/lib/settings-target-context':'export const withSettingsTarget=async(id,action)=>{globalThis.__serviceStaff.target=id;return action()};',
 '@/lib/service-contract':'export const validateServiceConfig=()=>({valid:true});',
 '@/lib/services':'export const saveServiceConfigurations=()=>{};',
 '@/lib/current-context':'export const getCurrentBusinessContext=async()=>({salonId:globalThis.__serviceStaff.salon});',
 '@/lib/permissions':'export const requirePermission=async(code)=>{globalThis.__serviceStaff.permissions.push(code);if(!globalThis.__serviceStaff.allowed)throw Error("Not allowed to manage services")};',
 '@/lib/staff':'export const createStaff=async input=>{if(!globalThis.__serviceStaff.staffAllowed)throw Error("Not allowed to manage staff");globalThis.__serviceStaff.created.push(input);return{id:"staff-new",display_name:input.display_name,is_active:true,online_booking_enabled:true}};',
 };
 const built=await build({entryPoints:['app/services/actions.ts'],bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'boundaries',setup(b){b.onResolve({filter:/.*/},args=>args.path in stubs?{path:args.path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:stubs[args.path],loader:'js'}));}}]});
 const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
 globalThis.__serviceStaff={salon:'salon-a',allowed:false,staffAllowed:true,permissions:[],created:[]};
 try{let result=await api.createServiceBookingStaffAction('Mia','salon-a');assert.equal(result.ok,false);assert.equal(globalThis.__serviceStaff.created.length,0);assert.deepEqual(globalThis.__serviceStaff.permissions,['services.manage']);
 globalThis.__serviceStaff.allowed=true;globalThis.__serviceStaff.staffAllowed=false;result=await api.createServiceBookingStaffAction('Mia','salon-a');assert.equal(result.ok,false);assert.match(result.error,/manage staff/);
 globalThis.__serviceStaff.staffAllowed=true;result=await api.createServiceBookingStaffAction('Mia','salon-b');assert.equal(result.ok,false);assert.equal(globalThis.__serviceStaff.created.length,0);
 result=await api.createServiceBookingStaffAction('  ','salon-a');assert.equal(result.ok,false);assert.equal(globalThis.__serviceStaff.created.length,0);
 result=await api.createServiceBookingStaffAction(' Mia ','salon-a');assert.equal(result.ok,true);assert.equal(result.staff.id,'staff-new');assert.equal(result.staff.bookingReady,true);assert.equal(globalThis.__serviceStaff.target,'salon-a');assert.deepEqual(globalThis.__serviceStaff.created,[{display_name:'Mia',is_active:true,online_booking_enabled:true,pos_enabled:false,salon_profile_content_posting_enabled:false}]);
 }finally{delete globalThis.__serviceStaff;}
});
