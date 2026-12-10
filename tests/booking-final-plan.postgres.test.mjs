import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {loadFinalPlanFixture} from './helpers/booking-final-plan-fixture-loader.mjs';

// Explicit, isolated Docker QA only: no app credentials, network, mounts or host database.
const container=process.env.REYLUMI_BOOKING_QA_CONTAINER;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
const actor=`select set_config('test.actor',${quote(id(1))},false);`;
const version='2026-12-01T12:00:00Z';
function docker(args,input='',onData){let stdout='',stderr='';const child=spawn('docker',args,{windowsHide:true,stdio:['pipe','pipe','pipe']});child.stdout.on('data',data=>{stdout+=data;onData?.(String(data));});child.stderr.on('data',data=>stderr+=data);child.stdin.end(input);return new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>resolve({code,stdout,stderr}));});}
const sql=(database,input,onData)=>docker(['exec','-i',container,'psql','-X','-h','/tmp','-U','postgres','-d',database,'-v','ON_ERROR_STOP=1','-At'],input,onData);
async function query(database,input){const result=await sql(database,input);assert.equal(result.code,0,result.stderr);return result.stdout.trim().split('\n').filter(Boolean).at(-1);}
const original=(offset=0,staff=20)=>({startAt:'2027-01-11T19:00:00Z',lines:[{key:id(40+offset),lineId:id(40+offset),serviceId:id(50),staffId:id(staff)},{key:id(41+offset),lineId:id(41+offset),serviceId:id(51),staffId:id(staff)}]});
async function args(database,booking,draft,request=90){const p=JSON.parse(await query(database,`${actor}select preview_booking_edit(${quote(id(booking))},${quote(version)},${quote(JSON.stringify(draft))}::jsonb);`));assert.equal(p.available,true);return [quote(id(booking)),quote(version),quote(id(request)),quote(p.planHash),quote(JSON.stringify(draft))+'::jsonb'].join(',');}
async function race(database,a,b){let launched;const ready=new Promise(resolve=>launched=resolve);let second;const first=sql(database,`${actor}begin;select save_booking_edit(${a});select 'FIRST_SAVED';select pg_sleep(1);commit;`,data=>{if(data.includes('FIRST_SAVED')&&!second){second=sql(database,`${actor}select save_booking_edit(${b});`);launched();}});const firstResult=await first;assert.equal(firstResult.code,0,firstResult.stderr);await ready;return [firstResult,await second];}

test('actual PostgreSQL concurrent booking edits',{skip:!container,timeout:120000},async t=>{
 const inspect=await docker(['inspect','--format','{{index .Config.Labels "codex.task"}}|{{.HostConfig.NetworkMode}}|{{len .Mounts}}',container]);
 assert.equal(inspect.code,0,inspect.stderr);assert.equal(inspect.stdout.trim(),'appointment-services-final-plan-20261210|none|0','task-owned isolated container required');
 await query('postgres',"do $$begin if not exists(select from pg_roles where rolname='anon') then create role anon;end if;if not exists(select from pg_roles where rolname='authenticated') then create role authenticated;end if;if not exists(select from pg_roles where rolname='service_role') then create role service_role;end if;end$$;");
 const fixture=await loadFinalPlanFixture({recordOnly:true});const setup=fixture.statements.join('\n').replace('create role anon; create role authenticated; create role service_role;','');
 let index=0;
 async function fresh(run){const database='booking_final_plan_'+(++index);await query('postgres',`create database ${database};`);try{await query(database,setup);return await run(database);}finally{assert.match(database,/^booking_final_plan_[1-9][0-9]*$/);await query('postgres',`drop database ${database};`);}}
 await t.test('same booking stale-version race commits once and rejects the second draft',()=>fresh(async db=>{const a=await args(db,30,original(),90),draft={...original(),internalNotes:'Second draft'},b=await args(db,30,draft,91);const [,second]=await race(db,a,b);assert.notEqual(second.code,0);assert.match(second.stderr,/changed on another screen/);assert.equal(await query(db,'select count(*) from booking_edit_revisions;'),'1');assert.equal(await query(db,'select count(*) from booking_lines where line_status=\'cancelled\';'),'0');}));
 await t.test('same request concurrent replay returns the same committed revision once',()=>fresh(async db=>{const a=await args(db,30,original());const [first,second]=await race(db,a,a);assert.equal(second.code,0,second.stderr);assert.match(second.stdout,/"replayed": true/);const saved=JSON.parse(first.stdout.split('\n').find(line=>line.startsWith('{'))),replay=JSON.parse(second.stdout.split('\n').find(line=>line.startsWith('{')));assert.equal(saved.revisionId,replay.revisionId);assert.equal(await query(db,'select count(*) from booking_edit_revisions;'),'1');}));
 await t.test('permission revoked while a replay waits cannot expose its private saved snapshot',()=>fresh(async db=>{
  const a=await args(db,30,{...original(),internalNotes:'Private synthetic receipt'});await query(db,`${actor}select save_booking_edit(${a});`);
  const locker=spawn('docker',['exec','-i',container,'psql','-X','-h','/tmp','-U','postgres','-d',db,'-v','ON_ERROR_STOP=1','-At'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let text='';const locked=new Promise((resolve,reject)=>{locker.stdout.on('data',data=>{text+=data;if(text.includes('LOCKED'))resolve();});locker.on('error',reject);});const done=new Promise(resolve=>locker.on('close',resolve));
  locker.stdin.write(`begin;select pg_advisory_xact_lock(hashtextextended('booking-schedule:${id(10)}',0));select 'LOCKED';\n`);
  try{await locked;const replay=sql(db,`set application_name='qa-private-replay';${actor}select save_booking_edit(${a});`);let waiting=false;
   for(let n=0;n<100&&!waiting;n++){waiting=await query(db,"select exists(select from pg_stat_activity where datname=current_database() and application_name='qa-private-replay' and wait_event='advisory');")==='t';if(!waiting)await new Promise(resolve=>setTimeout(resolve,20));}
   assert.equal(waiting,true,'replay must have passed its initial authority check and reached the scheduling wait');
   await query(db,'update test_booking_managers set is_manager=false;');locker.stdin.end('commit;\n');await done;const result=await replay;
   assert.notEqual(result.code,0);assert.match(result.stderr,/Not authorized/);assert.doesNotMatch(result.stdout,/Private synthetic receipt|committedPlan/);assert.equal(await query(db,'select count(*) from booking_edit_revisions;'),'1');
  }finally{if(!locker.stdin.writableEnded)locker.stdin.end('rollback;\n');await done;}
 }));
 await t.test('two bookings competing for the same worker and time cannot both commit',()=>fresh(async db=>{
  await query(db,`insert into bookings select (jsonb_populate_record(null::bookings,to_jsonb(b)||jsonb_build_object('id',${quote(id(31))},'staff_id',${quote(id(21))},'start_at','2027-01-12T19:00Z','end_at','2027-01-12T21:00Z'))).* from bookings b where id=${quote(id(30))};
   insert into booking_lines select (jsonb_populate_record(null::booking_lines,to_jsonb(l)||jsonb_build_object('id',case when l.id=${quote(id(40))}::uuid then ${quote(id(44))} else ${quote(id(45))} end,'booking_id',${quote(id(31))},'assigned_staff_id',${quote(id(21))},'scheduled_start_at',l.scheduled_start_at+interval '2 days','scheduled_end_at',l.scheduled_end_at+interval '2 days'))).* from booking_lines l where l.booking_id=${quote(id(30))};`);
  const a=await args(db,30,original()),b=await args(db,31,original(4),91);const [,second]=await race(db,a,b);assert.notEqual(second.code,0);assert.match(second.stderr,/services changed|do not fit/);assert.equal(await query(db,'select count(*) from booking_edit_revisions;'),'1');assert.equal(await query(db,`select start_at='2027-01-12T19:00Z'::timestamptz from bookings where id=${quote(id(31))};`),'t');assert.equal(await query(db,'select count(*) from booking_staff_reservations;'),'4');
 }));
 await t.test('busy former worker does not block an available replacement worker',()=>fresh(async db=>{await query(db,`insert into staff_time_blocks values(${quote(id(10))},${quote(id(20))},true,'2027-01-11T19:00Z','2027-01-11T22:00Z');`);const a=await args(db,30,original(0,21));await query(db,`${actor}select save_booking_edit(${a});`);assert.equal(await query(db,`select bool_and(assigned_staff_id=${quote(id(21))}::uuid) from booking_lines;`),'t');assert.equal(await query(db,'select count(*) from booking_edit_revisions;'),'1');}));
});
