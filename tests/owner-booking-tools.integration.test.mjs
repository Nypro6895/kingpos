import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {withIsolatedPostgres,postgresAvailable} from './helpers/isolated-postgres.mjs';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),alice=id(2),bob=id(3),main=id(4),second=id(5),extra=id(6),single=id(7),singleTwo=id(8),customer=id(9),actor=id(99);
const date='2099-12-11',start=date+'T09:00:00-06:00';
const source=file=>readFileSync('supabase/migrations/'+file,'utf8').replaceAll('\r','');
const literal=value=>"'"+String(value).replaceAll("'","''")+"'";
function fn(file,name){const text=source(file),match=new RegExp('create(?: or replace)? function public\\.'+name+'\\(','i').exec(text);assert.ok(match,name);const tail=text.slice(match.index),body=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(tail);return tail.slice(0,tail.indexOf(body[1],body.index+body[0].length)+body[1].length)+';';}

test('Owner tools actual planner, canonical/private clone, atomic creator and addon trigger',{skip:!postgresAvailable,timeout:120000},async t=>withIsolatedPostgres(async({sql,scalar})=>{
 await sql(readFileSync('tests/fixtures/common-booking-availability-bootstrap.sql','utf8'));
 await sql(`alter table qa_context add column if not exists deposit boolean default false;
  alter table services add column if not exists booking_parent_service_id uuid,add column if not exists booking_add_on_group text;
  alter table bookings add column if not exists customer_id uuid,add column if not exists customer_user_id uuid,add column if not exists end_at timestamptz,
   add column if not exists public_notes text,add column if not exists internal_notes text,add column if not exists source text,add column if not exists confirmation_mode text,
   add column if not exists confirmation_status text,add column if not exists idempotency_key text,add column if not exists created_by_user_id uuid,
   add column if not exists updated_by_user_id uuid,add column if not exists source_reference_type text,add column if not exists source_reference_id uuid;
  alter table booking_lines add column if not exists parent_booking_line_id uuid,add column if not exists service_id uuid,add column if not exists line_type text default 'service',
   add column if not exists service_name_snapshot text,add column if not exists service_category_snapshot text,add column if not exists service_description_snapshot text,
   add column if not exists unit_price numeric,add column if not exists quantity numeric default 1,add column if not exists line_total numeric,add column if not exists duration_minutes integer,
   add column if not exists cleanup_buffer_minutes integer,add column if not exists display_order integer,add column if not exists created_at timestamptz default now();
  create table users(id uuid,status text default 'active');
  alter table users enable row level security;
  create policy users_self_only on users for select to authenticated using(id=current_public_user_id());
  create table customers(id uuid primary key default gen_random_uuid(),location_id uuid,name text,phone text,email text,customer_user_id uuid,status text default 'active',updated_by_user_id uuid,created_at timestamptz default now());
  create table service_add_on_links(id uuid default gen_random_uuid(),salon_id uuid,parent_service_id uuid,add_on_service_id uuid,is_active boolean default true);
  create table salon_profile_booking_requests(id uuid primary key,salon_id uuid,customer_user_id uuid,status text default 'requested');
  create function manual_booking_deposit_required(uuid) returns boolean language sql stable as $$select deposit from qa_context$$;
  revoke all on function manual_booking_deposit_required(uuid) from public,anon,authenticated;
  create function normalize_customer_claim_phone(text) returns text language sql immutable as $$select nullif(regexp_replace($1,'[^0-9]','','g'),'')$$;
  create function create_booking_customer_identity(p_salon uuid,p_name text,p_phone text,p_email text,p_user uuid,p_actor uuid,p_source text) returns jsonb language plpgsql as $$declare c customers;begin insert into customers(location_id,name,phone,email,customer_user_id) values(p_salon,p_name,p_phone,p_email,p_user) returning * into c;return jsonb_build_object('customer',to_jsonb(c));end$$;`);
 for(const[file,name]of[
  ['202608210001_account_salon_lifecycle_foundation.sql','normalize_salon_lifecycle_status'],
  ['202609240002_booking_scheduler_touch.sql','booking_staff_available'],
  ['202609240002_booking_scheduler_touch.sql','get_pos_portable_booking_slots'],
  ['202607240001_account_salon_baseline.sql','reschedule_public_booking_by_manage_token'],
  ['202607240001_account_salon_baseline.sql','reschedule_customer_booking'],
 ])await sql(fn(file,name));
 let concurrency=source('20261015010000_booking_concurrency_guards.sql');concurrency=concurrency.slice(concurrency.indexOf("  target := to_regprocedure('public.reschedule_public_booking_by_manage_token"),concurrency.indexOf('  -- The existing portable flow'));
 await sql('do $patch$ declare target regprocedure;definition text;anchor text;begin '+concurrency+' end;$patch$;');
 let text=source('202609240005_portable_booking_edit.sql');await sql(text.slice(text.indexOf('do $patch$'),text.indexOf('end; $patch$;')+'end; $patch$;'.length));
 for(const name of['walk_portable_service_plan','plan_portable_booking_services','plan_portable_booking'])await sql(fn('202609240007_booking_service_staff.sql',name));
 await sql(fn('202609240005_portable_booking_edit.sql','get_pos_portable_booking_slots_v2'));
 text=source('202609240007_booking_service_staff.sql');const v3=text.slice(text.indexOf(" definition:=pg_get_functiondef('public.get_pos_portable_booking_slots_v2"),text.indexOf('end; $patch$;',text.indexOf(" definition:=pg_get_functiondef('public.get_pos_portable_booking_slots_v2")));await sql('do $patch$ declare definition text;begin '+v3+' end; $patch$;');
 await sql(source('20261210001000_common_booking_availability.sql'));
 await sql(fn('202607240001_account_salon_baseline.sql','create_canonical_booking'));
 text=source('202610020006_staff_create_appointments.sql');await sql(text.slice(text.indexOf('do $$'),text.indexOf('end;$$;')+'end;$$;'.length));
 await sql(fn('20261025060000_owner_booking_atomic.sql','create_owner_booking_atomic'));
 await sql(fn('20261128233000_shared_category_addons.sql','assert_owned_booking_addon_group'));
 await sql(source('20261210006000_owner_booking_tools.sql'));
 const one=async query=>(await scalar(query))[0];
 const reset=()=>sql(`truncate salon_profile_booking_requests,booking_status_events,booking_lines,bookings,customers,users,staff_service_assignments,staff,services,service_add_on_links,staff_availability_rules,staff_time_blocks,salon_operating_hours,salon_special_hours,salon_status_overrides,booking_settings,salon_settings,locations;
  update qa_context set actor='${actor}',manager=true,enabled=true,deposit=false;
  insert into locations values('${salon}','active');insert into salon_settings values('${salon}','America/Chicago');insert into booking_settings(salon_id,timezone_iana,default_cleanup_buffer_minutes) values('${salon}','America/Chicago',0);
  insert into staff(id,salon_id,display_name) values('${alice}','${salon}','Alice'),('${bob}','${salon}','Bob');
  insert into services(id,salon_id,name,category,base_price,duration_minutes,booking_add_on_group) values('${main}','${salon}','Manicure','Nails',40,30,null),('${second}','${salon}','Pedicure','Nails',50,40,null),('${extra}','${salon}','Art','Add-ons',10,10,'many'),('${single}','${salon}','Polish A','Add-ons',5,5,'one'),('${singleTwo}','${salon}','Polish B','Add-ons',6,5,'one');
  insert into staff_service_assignments(salon_id,staff_id,service_id) select '${salon}',s.id,v.id from staff s cross join services v;
  insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id) select '${salon}',p,child from unnest(array['${main}','${second}']::uuid[]) p cross join unnest(array['${extra}','${single}','${singleTwo}']::uuid[]) child;
  insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local) select '${salon}',day,'09:00','18:00' from generate_series(0,6) day;
  insert into staff_availability_rules(salon_id,rule_type,day_of_week,starts_at_local,ends_at_local) select '${salon}','working',day,'09:00','18:00' from generate_series(0,6) day;
  insert into customers(id,location_id,name,phone) values('${customer}','${salon}','Maya','3125550101');`);
 const plan=async lines=>(await one(`select plan_owner_booking_services('${salon}',${literal(start)},${literal(JSON.stringify(lines))}::jsonb) as value`)).value;
 const payload=(lines,calculated,key='owner-stable-key')=>({p_salon_id:salon,p_start_at:calculated.startAt,p_end_at:calculated.endAt,p_status:'confirmed',p_confirmation_mode:'instant_booking',p_confirmation_status:'confirmed',p_source:'owner_manual',p_idempotency_key:key,p_public_notes:null,p_internal_notes:null,
  p_lines:calculated.lines.map((line,index)=>({service_id:line.serviceId,assigned_staff_id:line.staffId,scheduled_start_at:line.startAt,scheduled_end_at:line.endAt,service_name_snapshot:line.serviceName,service_category_snapshot:line.category,service_description_snapshot:line.description,unit_price:line.price,quantity:1,duration_minutes:line.durationMinutes,cleanup_buffer_minutes:line.bufferMinutes,display_order:index,line_type:lines[index].parentServiceId?'add_on':'service',...(lines[index].parentServiceId?{parent_display_order:lines.findIndex(item=>item.serviceId===lines[index].parentServiceId)}:{})}))});
 const create=async(booking,person={id:customer},reference=null,referenceType='booking_request')=>(await one(`select create_owner_booking_atomic(${literal(JSON.stringify(booking))}::jsonb,${literal(JSON.stringify(person))}::jsonb,${reference?literal(referenceType):'null'},${reference?literal(reference):'null'}) as value`)).value;
 const canonical=async(name,data)=>{
  const args={p_actor_source:'manager',p_customer_id:customer,p_customer_user_id:null,p_overbooking_override_reason:null,...data};
  const sqlArgs=Object.entries(args).map(([key,value])=>key+'=>'+(value===null?'null':Array.isArray(value)?literal(JSON.stringify(value))+'::jsonb':literal(value))).join(',');
  return sql(`select ${name}(${sqlArgs});`);
 };
 const base=[{serviceId:main,staffId:alice},{serviceId:extra,staffId:alice,parentServiceId:main}];
 await t.test('backtracking selects a primary professional who can also perform its add-on',async()=>{
  await reset();await sql(`delete from staff_service_assignments where staff_id='${alice}' and service_id='${extra}';`);
  const result=await plan([{serviceId:main,staffId:null},{serviceId:extra,staffId:null,parentServiceId:main}]);assert.ok(result);assert.deepEqual(result.lines.map(line=>line.staffId),[bob,bob]);
 });
 await t.test('different primary services can use different professionals and the same shared extra keeps each parent',async()=>{
  await reset();const chosen=[...base,{serviceId:second,staffId:bob},{serviceId:extra,staffId:bob,parentServiceId:second}];const result=await plan(chosen);assert.deepEqual(result.lines.map(line=>line.staffId),[alice,alice,bob,bob]);
  const saved=await create(payload(chosen,result));const rows=await scalar(`select child.display_order,parent.display_order as parent_order,child.assigned_staff_id,parent.assigned_staff_id as parent_staff from booking_lines child join booking_lines parent on parent.id=child.parent_booking_line_id where child.booking_id='${saved.booking_id}' order by child.display_order`);
  assert.deepEqual(rows.map(row=>[row.display_order,row.parent_order]),[[1,0],[3,2]]);assert.ok(rows.every(row=>row.assigned_staff_id===row.parent_staff));
 });
 await t.test('orphan, wrong links, duplicate and single-choice add-ons are rejected',async()=>{
  await reset();await assert.rejects(plan([{serviceId:extra,staffId:alice}]),/attached to a main/);
  await assert.rejects(plan([base[0],{serviceId:extra,staffId:bob,parentServiceId:main}]),/professional/);
  await assert.rejects(plan([base[0],{serviceId:single,staffId:alice,parentServiceId:main},{serviceId:singleTwo,staffId:alice,parentServiceId:main}]),/single-choice/);
  await assert.rejects(plan([...base,base[1]]),/duplicate/);
  await sql(`update service_add_on_links set is_active=false where parent_service_id='${main}' and add_on_service_id='${extra}';`);await assert.rejects(plan(base),/wrong service/);
 });
 await t.test('a normal service works independently and as an explicitly linked same-professional extra',async()=>{
  await reset();const independent=[{serviceId:second,staffId:bob}],orphan=payload(independent,await plan(independent),'orphan-normal-extra');orphan.p_lines[0].line_type='add_on';
  await assert.rejects(create(orphan),/attached to a main/);assert.ok(await plan(independent));
  await sql(`insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id) values('${salon}','${main}','${second}'),('${salon}','${main}','${main}');`);
  const chosen=[base[0],{serviceId:second,staffId:alice,parentServiceId:main}],saved=await create(payload(chosen,await plan(chosen)));
  const rows=await scalar(`select child.line_type,child.assigned_staff_id,parent.assigned_staff_id parent_staff,parent.service_id parent_service from booking_lines child join booking_lines parent on parent.id=child.parent_booking_line_id where child.booking_id='${saved.booking_id}'`);
  assert.equal(rows.length,1);assert.equal(rows[0].line_type,'add_on');assert.equal(rows[0].parent_service,main);assert.equal(rows[0].assigned_staff_id,rows[0].parent_staff);
  await assert.rejects(plan([base[0],{serviceId:second,staffId:bob,parentServiceId:main}]),/professional/);
  await assert.rejects(plan([base[0],{serviceId:main,staffId:alice,parentServiceId:main}]),/wrong service/);
  await sql(`update service_add_on_links set is_active=false where parent_service_id='${main}' and add_on_service_id='${second}';`);
  await assert.rejects(plan(chosen),/wrong service/);
  await assert.rejects(sql(`update booking_lines set assigned_staff_id=assigned_staff_id where booking_id='${saved.booking_id}' and parent_booking_line_id is not null;`),/wrong service/);
  assert.ok(await plan([{serviceId:second,staffId:bob}]));
 });
 await t.test('same request concurrently creates one booking and one quick customer',async()=>{
  await reset();const chosen=[{serviceId:main,staffId:alice}],data=payload(chosen,await plan(chosen),'concurrent-owner-key');
  const results=await Promise.all(Array.from({length:8},()=>create(data,{name:'New local QA customer',phone:'3125550111'})));
  assert.equal(new Set(results.map(row=>row.booking_id)).size,1);assert.equal((await one('select count(*)::int n from bookings')).n,1);assert.equal((await one('select count(*)::int n from customers')).n,2);
 });
 await t.test('changed same-key customer, time, service, professional, note and confirmation require review',async()=>{
  await reset();const data=payload(base,await plan(base));await create(data);
  for(const change of[{p_start_at:'2099-12-11T16:00:00Z'},{p_end_at:'2099-12-11T17:00:00Z'},{p_internal_notes:'changed'},{p_public_notes:'changed'},{p_confirmation_mode:'request_confirmation'},{p_confirmation_status:'requested'},{p_status:'pending'},
   {p_lines:data.p_lines.map((line,i)=>i?line:{...line,assigned_staff_id:bob})},{p_lines:data.p_lines.map((line,i)=>i?line:{...line,unit_price:400})},{p_lines:data.p_lines.slice(0,1)}])await assert.rejects(create({...data,...change}),/already created/);
  await assert.rejects(create(data,{id:id(404)}),/already created/);assert.equal((await one('select count(*)::int n from bookings')).n,1);
 });
 await t.test('UUID source references survive identical retries and changed references require review',async()=>{
  await reset();const data=payload(base,await plan(base),'reference-owner-key');
  const saved=await create(data,{id:customer},id(701));assert.deepEqual(await create(data,{id:customer},id(701)),saved);
  assert.equal((await one('select source_reference_id from bookings')).source_reference_id,id(701));
  await assert.rejects(create(data,{id:customer},id(702)),/already created/);
 });
 const legacyRequest=async()=>{
  await sql(`insert into users(id) values('${id(800)}');update customers set customer_user_id='${id(800)}' where id='${customer}';insert into salon_profile_booking_requests(id,salon_id,customer_user_id) values('${id(801)}','${salon}','${id(800)}');`);
  return {id:customer,user_id:id(800)};
 };
 await t.test('online-only policy cannot bypass an existing manual hold for the same legacy request',async()=>{
  await reset();const person=await legacyRequest(),data=payload(base,await plan(base),'new-policy-online-key');
  await sql(`insert into bookings(id,salon_id,customer_id,status,start_at,end_at,source_reference_type,source_reference_id,created_by_user_id) values('${id(802)}','${salon}','${customer}','pending','${start}','2099-12-11T10:00:00-06:00','salon_profile_booking_request','${id(801)}','${id(803)}');`);
  await assert.rejects(create(data,person,id(801),'salon_profile_booking_request'),/already has an appointment/);
  assert.equal((await one('select count(*)::int n from bookings')).n,1);assert.equal((await one('select count(*)::int n from customers')).n,1);
 });
 await t.test('legacy conversion validates customer/request scope and exact retry survives later approval',async()=>{
  await reset();const person=await legacyRequest(),data=payload(base,await plan(base),'legacy-request-key');
  await assert.rejects(create(data,{id:customer,user_id:id(899)},id(801),'salon_profile_booking_request'),/no longer available for the selected customer/);
  await sql(`update salon_profile_booking_requests set salon_id='${id(899)}';`);await assert.rejects(create(data,person,id(801),'salon_profile_booking_request'),/no longer available/);
  await sql(`update salon_profile_booking_requests set salon_id='${salon}';`);const saved=await create(data,person,id(801),'salon_profile_booking_request');
  await sql(`update salon_profile_booking_requests set status='approved';`);assert.deepEqual(await create(data,person,id(801),'salon_profile_booking_request'),saved);
  await assert.rejects(create({...data,p_idempotency_key:'other-key-after-approval'},person,id(801),'salon_profile_booking_request'),/no longer available/);
 });
 await t.test('two concurrent conversion keys and another creator serialize on the same legacy request',async()=>{
  await reset();const person=await legacyRequest(),data=payload(base,await plan(base),'first-request-key');
  const results=await Promise.allSettled([create(data,person,id(801),'salon_profile_booking_request'),create({...data,p_idempotency_key:'second-request-key'},person,id(801),'salon_profile_booking_request')]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal(results.filter(result=>result.status==='rejected').length,1);
  assert.match(results.find(result=>result.status==='rejected').reason.message,/already has an appointment/);
  await sql(`update qa_context set actor='${id(804)}';`);await assert.rejects(create({...data,p_idempotency_key:'another-creator-key'},person,id(801),'salon_profile_booking_request'),/already has an appointment/);
  assert.equal((await one('select count(*)::int n from bookings')).n,1);
 });
 await t.test('primary/child reassignment is atomic in either row order and cannot leave mismatched staff',async()=>{
  await reset();const saved=await create(payload(base,await plan(base)));
  await assert.rejects(sql(`update booking_lines set assigned_staff_id='${bob}' where booking_id='${saved.booking_id}' and parent_booking_line_id is null;`),/main service and its add-ons|same professional/);
  assert.ok((await scalar(`select assigned_staff_id from booking_lines where booking_id='${saved.booking_id}'`)).every(line=>line.assigned_staff_id===alice));
  await sql(`begin;update booking_lines set assigned_staff_id='${bob}' where booking_id='${saved.booking_id}' and parent_booking_line_id is not null;update booking_lines set assigned_staff_id='${bob}' where booking_id='${saved.booking_id}' and parent_booking_line_id is null;commit;`);
  assert.ok((await scalar(`select assigned_staff_id from booking_lines where booking_id='${saved.booking_id}'`)).every(line=>line.assigned_staff_id===bob));
  await sql(`begin;update booking_lines set assigned_staff_id='${alice}' where booking_id='${saved.booking_id}' and parent_booking_line_id is null;update booking_lines set assigned_staff_id='${alice}' where booking_id='${saved.booking_id}' and parent_booking_line_id is not null;commit;`);
  assert.ok((await scalar(`select assigned_staff_id from booking_lines where booking_id='${saved.booking_id}'`)).every(line=>line.assigned_staff_id===alice));
 });
 await t.test('public canonical deposit guard blocks bypass while private clone retains parent persistence',async()=>{
  await reset();const data=payload(base,await plan(base),'trusted-internal-key');await sql('update qa_context set deposit=true;');
  await assert.rejects(canonical('create_canonical_booking',data),/deposit is required/);
  const saved=await canonical('create_canonical_booking_internal',data);
  const rows=await scalar(`select child.parent_booking_line_id,parent.id as parent_id from booking_lines child join booking_lines parent on parent.id=child.parent_booking_line_id where child.booking_id=${literal(saved)}`);assert.equal(rows.length,1);assert.equal(rows[0].parent_booking_line_id,rows[0].parent_id);
  const signature='create_canonical_booking_internal(text,text,text,uuid,uuid,timestamptz,text,text,jsonb,text,text,uuid,text,timestamptz,text)';
  assert.equal(await sql(`select has_function_privilege('authenticated','public.${signature}','execute')`),'f');
 });
 await t.test('permission, deposit bypass and internal planner grants remain protected',async()=>{
  await reset();const data=payload(base,await plan(base));await sql('update qa_context set manager=false;');await assert.rejects(create(data),/Missing required permission/);
  await sql('update qa_context set manager=true,deposit=true;');await assert.rejects(create(data),/deposit is required/);assert.equal((await one('select count(*)::int n from bookings')).n,0);
  for(const role of['anon','authenticated'])for(const signature of['plan_owner_booking_services(uuid,timestamptz,jsonb,uuid)','walk_portable_service_plan(uuid,uuid[],uuid[],timestamptz,uuid,integer,uuid[],integer,integer[])'])assert.equal(await sql(`select has_function_privilege('${role}','public.${signature}','execute')`),'f');
  assert.equal(await sql("select has_function_privilege('anon','public.assert_owner_booking_retry(uuid,jsonb,jsonb,text,text)','execute')"),'f');
 });
 await t.test('authenticated invoker creates and retries without direct access to the private payment policy',async()=>{
  await reset();const data=payload(base,await plan(base),'authenticated-owner-key');
  await sql('grant select on qa_context,booking_lines,users to authenticated;grant select,insert,update on customers,bookings to authenticated;');
  const query=`set role authenticated;select create_owner_booking_atomic(${literal(JSON.stringify(data))}::jsonb,${literal(JSON.stringify({id:customer}))}::jsonb,null,null);`;
  const saved=JSON.parse(await sql(query));assert.equal(saved.customer_id,customer);assert.deepEqual(JSON.parse(await sql(query)),saved);
  assert.equal((await one(`select created_by_user_id from bookings where id='${saved.booking_id}'`)).created_by_user_id,actor);
  assert.equal((await one('select count(*)::int n from customers')).n,1);
  await assert.rejects(sql(`set role authenticated;select manual_booking_deposit_required('${salon}');`),/permission denied/);
  await sql('update qa_context set deposit=true;');await assert.rejects(sql(query),/deposit is required/);
  await sql('update qa_context set manager=false;');await assert.rejects(sql(`set role authenticated;select assert_owner_booking_payment_policy('${salon}');`),/Missing required permission/);
  assert.equal(await sql("select has_function_privilege('anon','public.assert_owner_booking_payment_policy(uuid)','execute')"),'f');
 });
 await t.test('self-only users RLS allows only narrowly verified salon customer account status',async()=>{
  await reset();const person=await legacyRequest(),data=payload(base,await plan(base),'rls-legacy-key');
  await sql('grant select on qa_context,booking_lines,users,salon_profile_booking_requests to authenticated;grant select,insert,update on customers,bookings to authenticated;grant update on salon_profile_booking_requests to authenticated;');
  assert.equal(await sql(`set role authenticated;select count(*) from users where id='${id(800)}';`),'0');
  const read=(user,reference=null,salonId=salon)=>sql(`set role authenticated;select coalesce(read_owner_booking_customer_account('${salonId}','${user}',${reference?literal('salon_profile_booking_request'):'null'},${reference?literal(reference):'null'}),'null'::jsonb);`);
  const linked=JSON.parse(await read(id(800)));assert.deepEqual(linked,{id:id(800),status:'active'});assert.deepEqual(Object.keys(linked).sort(),['id','status']);
  const query=`set role authenticated;select create_owner_booking_atomic(${literal(JSON.stringify(data))}::jsonb,${literal(JSON.stringify(person))}::jsonb,'salon_profile_booking_request','${id(801)}');`;
  assert.ok(JSON.parse(await sql(query)).booking_id);
  await sql(`update customers set customer_user_id=null;`);assert.equal(await read(id(800)),'null');assert.deepEqual(JSON.parse(await read(id(800),id(801))),{id:id(800),status:'active'});
  assert.equal(await sql(`set role authenticated;select coalesce(read_owner_booking_customer_account('${salon}','${id(800)}',null,'${id(801)}'),'null'::jsonb);`),'null');
  await sql(`set role authenticated;select assert_owner_booking_customer_account('${salon}','${customer}','${id(800)}','salon_profile_booking_request','${id(801)}');`);
  assert.equal((await one('select customer_user_id from customers')).customer_user_id,null,'verification does not itself link or write customer identity');
  await sql(`insert into users(id) values('${actor}');`);assert.deepEqual(JSON.parse(await read(actor)),{id:actor,status:'active'});
  assert.equal(await read(id(800),id(801),id(899)),'null');
  await sql(`insert into users(id) values('${id(899)}');`);assert.equal(await read(id(899),id(801)),'null');
  await assert.rejects(sql(`set role authenticated;select assert_owner_booking_customer_account('${salon}','${customer}','${id(899)}','salon_profile_booking_request','${id(801)}');`),/not found|not linked/);
  await sql(`update salon_profile_booking_requests set status='approved';`);assert.equal(await read(id(800),id(801)),'null');
  await sql(`update customers set customer_user_id='${id(800)}';update users set status='deleted';`);assert.equal(await read(id(800)),'null');
  await sql('update qa_context set manager=false;');await assert.rejects(read(id(800)),/Missing required permission/);
  for(const signature of['read_owner_booking_customer_account(uuid,uuid,text,uuid)','assert_owner_booking_customer_account(uuid,uuid,uuid,text,uuid)'])assert.equal(await sql(`select has_function_privilege('anon','public.${signature}','execute')`),'f');
 });
},{label:'owner-booking-tools'}));
