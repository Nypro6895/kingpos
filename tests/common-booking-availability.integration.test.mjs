import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {withIsolatedPostgres,postgresAvailable} from './helpers/isolated-postgres.mjs';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),staff=id(2),colleague=id(3),service=id(4),second=id(5),otherSalon=id(6),booking=id(7);
const date='2099-12-11';
const source=file=>readFileSync('supabase/migrations/'+file,'utf8').replaceAll('\r','');
function sourceFunction(file,name){const text=source(file),match=new RegExp('create(?: or replace)? function public\\.'+name+'\\(','i').exec(text);assert.ok(match,name);const tail=text.slice(match.index),body=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(tail);assert.ok(body,name);return tail.slice(0,tail.indexOf(body[1],body.index+body[0].length)+body[1].length)+';';}
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
const hoursBundle=await build({entryPoints:['lib/salon-booking-availability.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {salonBookingIntervalAvailable}=await import('data:text/javascript;base64,'+Buffer.from(hoursBundle.outputFiles[0].text).toString('base64'));
test('common booking availability compiles against actual scheduler chain and preserves role parity',{skip:!postgresAvailable,timeout:120000},async t=>withIsolatedPostgres(async({sql,scalar})=>{
  await sql(readFileSync('tests/fixtures/common-booking-availability-bootstrap.sql','utf8'));
  for(const [file,name]of[
    ['202608210001_account_salon_lifecycle_foundation.sql','normalize_salon_lifecycle_status'],
    ['202609240002_booking_scheduler_touch.sql','booking_staff_available'],
    ['202609240002_booking_scheduler_touch.sql','get_pos_portable_booking_slots'],
    ['202607240001_account_salon_baseline.sql','reschedule_public_booking_by_manage_token'],
    ['202607240001_account_salon_baseline.sql','reschedule_customer_booking'],
  ])await sql(sourceFunction(file,name));
  let concurrency=source('20261015010000_booking_concurrency_guards.sql');concurrency=concurrency.slice(concurrency.indexOf("  target := to_regprocedure('public.reschedule_public_booking_by_manage_token"),concurrency.indexOf('  -- The existing portable flow'));
  await sql('do $patch$ declare target regprocedure;definition text;anchor text;begin '+concurrency+' end;$patch$;');
  let text=source('202609240005_portable_booking_edit.sql');await sql(text.slice(text.indexOf('do $patch$'),text.indexOf('end; $patch$;')+'end; $patch$;'.length));
  for(const name of ['walk_portable_service_plan','plan_portable_booking_services','plan_portable_booking'])await sql(sourceFunction('202609240007_booking_service_staff.sql',name));
  await sql(sourceFunction('202609240005_portable_booking_edit.sql','get_pos_portable_booking_slots_v2'));
  text=source('202609240007_booking_service_staff.sql');const v3=text.slice(text.indexOf(" definition:=pg_get_functiondef('public.get_pos_portable_booking_slots_v2"),text.indexOf('end; $patch$;',text.indexOf(" definition:=pg_get_functiondef('public.get_pos_portable_booking_slots_v2")));
  await sql('do $patch$ declare definition text;begin '+v3+' end; $patch$;');
  await sql(source('20261210001000_common_booking_availability.sql'));
  const reset=()=>sql(`truncate locations,salon_settings,booking_settings,salon_status_overrides,salon_special_hours,salon_operating_hours,staff,services,staff_service_assignments,staff_availability_rules,staff_time_blocks,bookings,booking_lines,booking_status_events;
    update qa_context set actor='${id(99)}',staff_id='${staff}',manager=true,enabled=true,portable=true;
    insert into locations values('${salon}','active');insert into salon_settings values('${salon}','America/Chicago');insert into booking_settings(salon_id,timezone_iana) values('${salon}','America/Chicago');
    insert into staff(id,salon_id,display_name) values('${staff}','${salon}','Linh'),('${colleague}','${salon}','Tracy');
    insert into services(id,salon_id,name) values('${service}','${salon}','Manicure'),('${second}','${salon}','Pedicure');
    insert into staff_service_assignments(salon_id,staff_id,service_id) values('${salon}','${staff}','${service}'),('${salon}','${staff}','${second}'),('${salon}','${colleague}','${service}');
    insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local) select '${salon}',day,'09:00','18:00' from generate_series(0,6) day;
    insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local) select '${salon}','working',day,'08:00','20:00' from generate_series(0,6) day;`);
  const one=async query=>(await scalar(query))[0];
  const salonAvailable=async(start,end,day=date)=>{
    const value=(await one(`select booking_salon_available('${salon}','${day}T${start}-06:00','${day}T${end}-06:00') as value`)).value;
    const operating=(await one(`select jsonb_build_object('timeZone',(select operating_timezone_iana from salon_settings where salon_id='${salon}'),'lifecycleStatus',(select normalize_salon_lifecycle_status(status) from locations where id='${salon}'),
      'weeklyHours',coalesce((select jsonb_agg(jsonb_build_object('dayOfWeek',day_of_week,'opensAtLocal',opens_at_local,'closesAtLocal',closes_at_local)) from salon_operating_hours where salon_id='${salon}' and is_active),'[]'::jsonb),
      'specialHours',coalesce((select jsonb_agg(jsonb_build_object('localDate',local_date,'status',status,'opensAtLocal',opens_at_local,'closesAtLocal',closes_at_local)) from salon_special_hours where salon_id='${salon}' and is_active),'[]'::jsonb),
      'override',(select jsonb_build_object('mode',mode,'startsOn',starts_on,'reopensOn',reopens_on) from salon_status_overrides where salon_id='${salon}')) as value`)).value;
    const fallbackHours=(await one(`select coalesce(jsonb_agg(jsonb_build_object('dayOfWeek',day_of_week,'opensAtLocal',starts_at_local,'closesAtLocal',ends_at_local)),'[]'::jsonb) as value from staff_availability_rules where salon_id='${salon}' and is_active and rule_type='working' and (effective_start_date is null or effective_start_date<='${day}') and (effective_end_date is null or effective_end_date>='${day}')`)).value;
    assert.equal(salonBookingIntervalAvailable({startAt:`${day}T${start}-06:00`,endAt:`${day}T${end}-06:00`,operating,fallbackHours}),value,`TypeScript/SQL salon-hours parity at ${day} ${start}–${end}`);
    return value;
  };
  const staffAvailable=async(start,end,day=date)=>(await one(`select booking_staff_available('${salon}','${staff}','${service}','${day}T${start}-06:00','${day}T${end}-06:00') as value`)).value;
  const lines=[{serviceId:service,staffId:staff}];
  const read=async({day=date,selected=lines,ignore=null,requested=null}={})=>(await one(`select read_booking_availability('${salon}',${literal(day)},${literal(JSON.stringify(selected))}::jsonb,${ignore?literal(ignore):'null'},${requested?literal(requested)+'::timestamptz':'null'}) as value`)).value;
  await t.test('salon hours intersect broader staff working hours; all complete durations fit',async()=>{
    await reset();assert.equal(await staffAvailable('08:30','09:05'),false);assert.equal(await staffAvailable('09:00','09:35'),true);assert.equal(await staffAvailable('17:30','18:05'),false);
    const result=await read();assert.equal(result.timezone,'America/Chicago');assert.equal(result.slots[0].startLocal,date+'T09:00');assert.equal(result.slots.at(-1).startLocal,date+'T17:15');
    for(const slot of result.slots)assert.equal(Date.parse(slot.endAt)-Date.parse(slot.startAt),35*60000);
  });
  await t.test('special closure/hours and temporary lifecycle overrides are authoritative',async()=>{
    await reset();await sql(`insert into salon_special_hours(salon_id,local_date,status) values('${salon}','${date}','closed');`);assert.equal(await salonAvailable('10:00','10:30'),false);
    await sql("update salon_special_hours set status='custom_hours',opens_at_local='11:00',closes_at_local='14:00';");assert.equal(await salonAvailable('10:00','10:30'),false);assert.equal(await salonAvailable('11:00','11:30'),true);assert.equal(await salonAvailable('13:45','14:15'),false);
    await sql(`insert into salon_status_overrides values('${salon}','open','${date}',null);`);assert.equal(await salonAvailable('20:00','20:30'),true);
    await sql("update salon_status_overrides set mode='closed';");assert.equal(await salonAvailable('11:00','11:30'),false);
    await sql("update locations set status='suspended';update salon_status_overrides set mode='open';");assert.equal(await salonAvailable('11:00','11:30'),false);
  });
  await t.test('legacy salons use working rules as fallback and overnight carry honors closures',async()=>{
    await reset();await sql('truncate salon_operating_hours;');assert.equal(await salonAvailable('08:00','08:30'),true);assert.equal(await salonAvailable('20:00','20:30'),false);
    await sql("update staff_availability_rules set starts_at_local='22:00',ends_at_local='02:00';");assert.equal(await salonAvailable('01:00','01:30'),true);assert.equal(await salonAvailable('02:00','02:30'),false);
    await sql(`insert into salon_special_hours(salon_id,local_date,status) values('${salon}','${date}','closed');`);assert.equal(await salonAvailable('01:00','01:30'),false);
    await sql('truncate salon_special_hours,staff_availability_rules;');assert.equal(await salonAvailable('10:00','10:30'),false,'no configured hours never implies always open');
  });
  await t.test('staff-specific hours, breaks, time off, eligibility and old bookings remain protected',async()=>{
    await reset();await sql(`insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local) select '${salon}','${staff}','working',day,'10:00','16:00' from generate_series(0,6) day;`);
    assert.equal(await staffAvailable('09:00','09:35'),false);assert.equal(await staffAvailable('10:00','10:35'),true);
    await sql(`insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local) select '${salon}','${staff}','break',day,'12:00','13:00' from generate_series(0,6) day;`);assert.equal(await staffAvailable('11:45','12:20'),false);
    await sql(`insert into staff_time_blocks(salon_id,staff_id,starts_at,ends_at) values('${salon}','${staff}','${date}T14:00-06:00','${date}T15:00-06:00');`);assert.equal(await staffAvailable('13:45','14:20'),false);
    await sql(`insert into bookings(id,salon_id,staff_id,start_at) values('${booking}','${salon}','${staff}','${date}T10:00-06:00');insert into booking_lines(booking_id,salon_id,assigned_staff_id,scheduled_start_at,scheduled_end_at) values('${booking}','${salon}','${staff}','${date}T10:00-06:00','${date}T10:35-06:00');`);assert.equal(await staffAvailable('10:00','10:35'),false);
    const own=await read({ignore:booking,requested:date+'T10:00-06:00'});assert.ok(own.requested,'edit ignores only its own reservation');
    await sql("update staff_service_assignments set effective_end_date='2099-12-10';");assert.equal(await staffAvailable('10:45','11:20'),false);
  });
  await t.test('authenticated reads preserve manager/staff/owner switch and foreign-edit boundaries',async()=>{
    await reset();await sql('update qa_context set actor=null;');await assert.rejects(read(),/Sign in required/);
    await sql(`update qa_context set actor='${id(99)}',manager=false,staff_id=null;`);await assert.rejects(read(),/Booking access denied/);
    await sql(`update qa_context set staff_id='${staff}',enabled=false;`);await assert.rejects(read(),/Booking access denied/);
    await sql('update qa_context set enabled=true;');assert.ok((await read()).slots.length);
    await sql(`insert into bookings(id,salon_id,staff_id) values('${booking}','${salon}','${colleague}');`);await assert.rejects(read({ignore:booking}),/Appointment access denied/);
    await sql('update qa_context set manager=true;');assert.ok((await read({ignore:booking})).slots.length);
    await sql(`update bookings set salon_id='${otherSalon}';`);await assert.rejects(read({ignore:booking}),/Appointment access denied/);
    const grants=await one("select has_function_privilege('anon','read_booking_availability(uuid,date,jsonb,uuid,timestamptz)','execute') as anon,has_function_privilege('authenticated','read_booking_availability(uuid,date,jsonb,uuid,timestamptz)','execute') as authenticated");assert.deepEqual(grants,{anon:false,authenticated:true});
  });
  await t.test('configured legacy lead/same-day/advance limits no longer differ by role',async()=>{
    await reset();assert.ok((await read()).slots.length,'future date beyond legacy max advance works');
    const v2=(await one(`select get_pos_portable_booking_slots_v2('${id(10)}','local',array['${service}']::uuid[],'${staff}','${date}') as value`)).value;
    const v1=(await one(`select get_pos_portable_booking_slots('${id(10)}','local','${service}','${staff}','${date}') as value`)).value;
    const v3=(await one(`select get_pos_portable_booking_slots_v3('${id(10)}','local',array['${service}']::uuid[],'${staff}','${date}',null,${literal(JSON.stringify([staff]))}::jsonb) as value`)).value;
    const owner=await read();assert.deepEqual(v1.map(slot=>Date.parse(slot.startAt)),owner.slots.map(slot=>Date.parse(slot.startAt)));assert.deepEqual(v2.map(slot=>Date.parse(slot.startAt)),owner.slots.map(slot=>Date.parse(slot.startAt)));assert.deepEqual(v3.map(slot=>Date.parse(slot.startAt)),owner.slots.map(slot=>Date.parse(slot.startAt)));
    await sql("select assert_booking_time_policy(statement_timestamp()+interval '1 minute',statement_timestamp()+interval '36 minutes','America/Chicago',false,99999,0,statement_timestamp());");
    await assert.rejects(sql("select assert_booking_time_policy(statement_timestamp()-interval '1 minute',statement_timestamp()+interval '36 minutes','America/Chicago',true,0,99999,statement_timestamp());"),/future/);
    assert.deepEqual((await read({day:'2000-01-01'})).slots,[]);assert.equal((await read({requested:'2000-01-01T10:00-06:00'})).requested,null);
    await sql('update qa_context set portable=false;');await assert.rejects(sql(`select get_pos_portable_booking_slots_v3('${id(10)}','local',array['${service}']::uuid[],'${staff}','${date}',null,null);`),/Not authorized/);
  });
  await t.test('multi-service plan includes staff overrides and cleanup and returns no conflicting requested plan',async()=>{
    await reset();await sql(`update staff_service_assignments set custom_duration_minutes=45,custom_price=55 where service_id='${second}';`);
    const result=await read({selected:[{serviceId:service,staffId:staff},{serviceId:second,staffId:staff}],requested:date+'T09:00-06:00'});assert.equal(result.requested.lines.length,2);assert.equal(Date.parse(result.requested.endAt)-Date.parse(result.requested.startAt),85*60000);assert.equal(result.requested.lines[1].price,55);assert.equal(result.requested.lines[1].startAt,result.requested.lines[0].endAt);
    assert.equal((await read({requested:date+'T18:00-06:00'})).requested,null);assert.deepEqual((await read({selected:[{serviceId:id(999),staffId:staff}]})).slots,[]);
    await assert.rejects(read({selected:[]}),/between 1 and 20/);
  });
  await t.test('legacy Portable v1 accepts eligible later-today times despite disabled same-day/huge lead limits',async()=>{
    await reset();await sql("update salon_operating_hours set opens_at_local='00:00',closes_at_local='23:59';update staff_availability_rules set starts_at_local='00:00',ends_at_local='23:59';");
    const today=(await one("select (statement_timestamp() at time zone 'America/Chicago')::date::text as value")).value;
    const slots=(await one(`select get_pos_portable_booking_slots('${id(10)}','local','${service}','${staff}','${today}') as value`)).value;
    const localMinute=Number((await one("select extract(hour from statement_timestamp() at time zone 'America/Chicago')::integer*60+extract(minute from statement_timestamp() at time zone 'America/Chicago')::integer as value")).value);
    if(localMinute<23*60)assert.ok(slots.length,'future slots still offered today');
    for(const slot of slots)assert.ok(Date.parse(slot.startAt)>Date.now()-1000,'no past slots');
    assert.deepEqual((await one(`select get_pos_portable_booking_slots('${id(10)}','local','${service}','${staff}','2000-01-01') as value`)).value,[]);
  });
  await t.test('customer and manage-token reschedules use future-only time without weakening identity, terminal status or row locks',async()=>{
    await reset();await sql(`insert into bookings(id,salon_id,staff_id,start_at,end_at,customer_user_id,customer_cancellation_token_hash) values('${booking}','${salon}','${staff}','2099-12-10T09:00-06:00','2099-12-10T09:35-06:00','${id(99)}','synthetic-manage-token');insert into booking_lines(booking_id,salon_id,assigned_staff_id,scheduled_start_at,scheduled_end_at) values('${booking}','${salon}','${staff}','2099-12-10T09:00-06:00','2099-12-10T09:35-06:00');`);
    const customerMove=async start=>(await one(`select reschedule_customer_booking('${booking}',${start}) as value`)).value;
    const tokenMove=async(start,token='synthetic-manage-token')=>(await one(`select reschedule_public_booking_by_manage_token('${token}',${start}) as value`)).value;
    assert.equal((await customerMove("'2099-12-11T09:00-06:00'::timestamptz")).ok,true,'far advance allowed');
    assert.equal((await customerMove("statement_timestamp()+interval '1 hour'")).ok,true,'near future/same day allowed');
    assert.equal((await customerMove("statement_timestamp()-interval '1 minute'")).code,'invalid_time');assert.equal((await customerMove("'infinity'::timestamptz")).code,'invalid_time');
    await sql('update qa_context set actor=null;');assert.equal((await customerMove("'2099-12-11T09:00-06:00'::timestamptz")).code,'sign_in_required');
    await sql(`update qa_context set actor='${id(98)}';`);assert.equal((await customerMove("'2099-12-11T09:00-06:00'::timestamptz")).code,'not_found');
    assert.equal((await tokenMove("'2099-12-11T09:00-06:00'::timestamptz",'wrong-token')).code,'invalid_token');
    assert.equal((await tokenMove("'2099-12-11T09:00-06:00'::timestamptz")).ok,true);assert.equal((await tokenMove("statement_timestamp()+interval '1 hour'")).ok,true);
    assert.equal((await tokenMove("statement_timestamp()-interval '1 minute'")).code,'invalid_time');assert.equal((await tokenMove('null')).code,'invalid_time');assert.equal((await tokenMove("'infinity'::timestamptz")).code,'invalid_time');
    const duration=await one(`select extract(epoch from b.end_at-b.start_at)::integer as booking,extract(epoch from l.scheduled_end_at-l.scheduled_start_at)::integer as line from bookings b join booking_lines l on l.booking_id=b.id where b.id='${booking}'`);assert.deepEqual(duration,{booking:2100,line:2100});
    await sql("update bookings set status='cancelled';");assert.equal((await tokenMove("'2099-12-11T09:00-06:00'::timestamptz")).code,'not_changeable');await sql(`update qa_context set actor='${id(99)}';`);assert.equal((await customerMove("'2099-12-11T09:00-06:00'::timestamptz")).code,'terminal_booking');
    const definition=(await one("select pg_get_functiondef('reschedule_public_booking_by_manage_token(text,timestamptz)'::regprocedure) as value")).value;assert.match(definition,/for update; -- booking-reschedule-row-lock/);
  });
},{label:'common-availability'}));
