import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const input={visitId:id(1),staffId:id(2),bookingLineId:id(3),revision:7};
function actualFunctions(file,names){
 const ast=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
 return names.map(name=>{
  const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert.ok(node,`actual function ${name}`);return node.getText(ast);
 }).join('\n');
}
function harness(portable=false){
 const calls={context:0,rpc:[],broadcast:[],revalidate:[]},state={deny:false,error:null};
 const data={revision:8,ticket:null,appointmentAssignments:[],staff:[]};
 const client={rpc:async(name,args)=>{calls.rpc.push({name,args});return{data,error:state.error};}};
 const context=async()=>{calls.context++;if(state.deny)throw Error('Session expired');return portable?{supabase:client,keyId:id(8),signature:'synthetic-session',portableSession:{salon_id:id(9)}}:{client,salonId:id(9)};};
 const names=portable?['portableLoadAppointmentVisitStaff','portableReassignAppointmentVisitStaff']:['loadAppointmentVisitStaff','reassignAppointmentVisitStaff'];
 const source=(portable?'':`const assignmentUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;\n`)+actualFunctions(portable?'app/pos/portable/actions.ts':'app/service-relay/actions.ts',names);
 const exports={};vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
  exports,Error,Number,deskContext:context,requirePortableCapability:async cap=>{assert.equal(cap,'portable.pos.use');return context();},PORTABLE_POS_CAPABILITIES:{posUse:'portable.pos.use'},
  message:error=>error.message,revalidateServiceRelay:()=>calls.revalidate.push('relay'),broadcastPosStaffChange:async(...args)=>calls.broadcast.push(args),
 });
 return{calls,state,data,load:exports[names[0]],save:exports[names[1]]};
}
for(const portable of[false,true]){
 const label=portable?'Portable':'Owner';
 test(`${label} assignment actions reject malformed input before authorization or RPC`,async()=>{
  const h=harness(portable);assert.ok((await h.load('not-a-visit')).error);
  for(const value of[null,{...input,revision:-1},{...input,revision:1.5},{...input,revision:Number.MAX_SAFE_INTEGER+1},{...input,bookingLineId:'other'},{...input,staffId:'b'}])assert.ok((await h.save(value)).error);
  assert.equal(h.calls.context,0);assert.equal(h.calls.rpc.length,0);
 });
 test(`${label} assignment actions preserve session scope, revision, selected line and staff`,async()=>{
  const h=harness(portable);assert.equal((await h.load(input.visitId)).data,h.data);assert.equal((await h.save({...input,salonId:id(99),p_signature:'forged'})).data,h.data);
  assert.equal(h.calls.rpc[0].name,'get_appointment_visit_assignment');assert.equal(h.calls.rpc[1].name,'reassign_appointment_visit_staff');
  assert.equal(h.calls.rpc[1].args.p_salon,id(9));assert.equal(h.calls.rpc[1].args.p_visit,input.visitId);assert.equal(h.calls.rpc[1].args.p_staff,input.staffId);
  assert.equal(h.calls.rpc[1].args.p_booking_line,input.bookingLineId);assert.equal(h.calls.rpc[1].args.p_expected,7);
  if(portable){assert.equal(h.calls.rpc[0].args.p_key,id(8));assert.equal(h.calls.rpc[1].args.p_signature,'synthetic-session');}
  assert.equal(h.calls.broadcast.length,2);assert.ok(h.calls.broadcast.every(args=>args[0]===id(9)));
 });
 test(`${label} assignment action errors do not publish success or bypass expired session`,async()=>{
  const h=harness(portable);h.state.deny=true;assert.match((await h.save(input)).error,/Session expired/);assert.equal(h.calls.rpc.length,0);
  h.state.deny=false;h.state.error={message:'Ticket changed. Refresh Waiting.'};assert.match((await h.save(input)).error,/Ticket changed/);assert.equal(h.calls.broadcast.length,0);assert.equal(h.calls.revalidate.length,0);
 });
}
