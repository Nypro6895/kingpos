import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const version = '2026-12-01T12:00:00Z';
const path = 'supabase/migrations/20261211090000_booking_final_plan.sql';
async function actualFunction(file, name) {
 const source = await readFile('supabase/migrations/' + file, 'utf8');
 const start = source.search(new RegExp('create(?: or replace)? function public\\.' + name + '\\s*\\(', 'i'));
 assert.ok(start >= 0, name); const rest = source.slice(start), quote = /\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
 assert.ok(quote); return rest.slice(0, rest.indexOf(quote[1], quote.index + quote[0].length) + quote[1].length) + ';';
}
async function fixture() {
 const db = new PGlite({ extensions: { btree_gist, unaccent } });
 try {
  await db.exec(`
   create role anon; create role authenticated; create role service_role; create schema extensions;
   create extension btree_gist with schema extensions; create extension unaccent with schema extensions;
   create table locations(id uuid primary key); create table users(id uuid primary key);
   create table staff(id uuid primary key,salon_id uuid,is_active boolean,display_name text);
   create table services(id uuid primary key,salon_id uuid,name text,category text,description text,base_price numeric,duration_minutes integer,is_active boolean,online_booking_enabled boolean,booking_parent_service_id uuid,booking_add_on_group text,deleted_at timestamptz);
   create table booking_settings(salon_id uuid,timezone_iana text,default_cleanup_buffer_minutes integer,any_professional_enabled boolean,same_day_booking_enabled boolean,minimum_lead_time_minutes integer,maximum_advance_window_days integer);
   create table staff_service_assignments(salon_id uuid,staff_id uuid,service_id uuid,is_active boolean,custom_price numeric,custom_duration_minutes integer,effective_start_date date,effective_end_date date);
   create table staff_availability_rules(salon_id uuid,staff_id uuid,is_active boolean,rule_type text,day_of_week integer,starts_at_local time,ends_at_local time,effective_start_date date,effective_end_date date);
   create table staff_time_blocks(salon_id uuid,staff_id uuid,is_active boolean,starts_at timestamptz,ends_at timestamptz);
   create table bookings(id uuid primary key,salon_id uuid,start_at timestamptz,end_at timestamptz,updated_at timestamptz,updated_by_user_id uuid,status text,confirmation_status text,staff_id uuid,salon_timezone_snapshot text,public_notes text,notes text,internal_notes text,pos_ticket_id uuid,payment_status text,deposit_paid_amount numeric);
   create table booking_lines(id uuid primary key default gen_random_uuid(),salon_id uuid,booking_id uuid references bookings(id),parent_booking_line_id uuid references booking_lines(id) on delete set null,line_type text default 'service',service_id uuid,service_name_snapshot text,service_category_snapshot text,service_description_snapshot text,assigned_staff_id uuid,unit_price numeric,quantity numeric default 1,line_total numeric,duration_minutes integer,cleanup_buffer_minutes integer,scheduled_start_at timestamptz,scheduled_end_at timestamptz,display_order integer,line_status text default 'scheduled',started_at timestamptz,completed_at timestamptz,performed_by_staff_id uuid,service_note text,internal_staff_note text,line_status_updated_at timestamptz,line_status_updated_by_user_id uuid,overbooking_override_reason text,overbooking_override_by_user_id uuid,overbooking_override_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
   create table service_add_on_links(id uuid default gen_random_uuid(),salon_id uuid,parent_service_id uuid,add_on_service_id uuid,is_active boolean,display_order integer);
   create table pos_tickets(id uuid primary key,source_booking_id uuid);
   create table pos_ticket_items(source_booking_id uuid,source_booking_line_id uuid references booking_lines(id) on delete set null);
   create table customer_visits(id uuid primary key,appointment_id uuid,checked_in_at timestamptz default now());
   create table booking_inspirations(id uuid primary key,booking_id uuid,booking_line_id uuid references booking_lines(id) on delete set null,source_content_id uuid,notes text);
   create table booking_status_events(id uuid default gen_random_uuid(),salon_id uuid,booking_id uuid,event_type text,old_status text,new_status text,actor_user_id uuid,actor_source text,metadata jsonb);
   create table booking_staff_reservations(line_id uuid primary key references booking_lines(id) on delete cascade,salon_id uuid,staff_id uuid,occupied tstzrange,exclude using gist(staff_id with =,occupied with &&));
   create table test_booking_managers(actor_id uuid,salon_id uuid,is_manager boolean);
   insert into test_booking_managers values('${id(1)}','${id(10)}',true);
   create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
   create function user_has_salon_permission(salon uuid,permissions text[]) returns boolean language sql stable as $$select exists(select 1 from test_booking_managers p where p.actor_id=current_public_user_id() and p.salon_id=salon and p.is_manager) and current_setting('test.manage',true) is distinct from 'off' and 'booking.manage'=any(permissions)$$;
   create function salon_is_operational(salon uuid) returns boolean language sql stable as $$select current_setting('test.operational',true) is distinct from 'off'$$;
   create function get_salon_business_timezone(salon uuid) returns text language sql immutable as $$select 'America/Chicago'::text$$;
  `);
  for (const name of ['booking_staff_available', 'enforce_booking_line_schedule']) await db.exec(await actualFunction('202609240002_booking_scheduler_touch.sql', name));
  const portable = await readFile('supabase/migrations/202609240005_portable_booking_edit.sql', 'utf8');
  await db.exec(portable.slice(0, portable.indexOf('create or replace function public.plan_portable_booking')));
  await db.exec(await actualFunction('20261128233000_shared_category_addons.sql', 'assert_owned_booking_addon_group'));
  await db.exec(await actualFunction('202609240001_booking_time_policy.sql', 'assert_booking_time_policy'));
  await db.exec(await actualFunction('202609240001_booking_time_policy.sql', 'enforce_booking_time_policy'));
  await db.exec(await actualFunction('202607240001_account_salon_baseline.sql', 'set_updated_at'));
  await db.exec(await actualFunction('202608280002_smart_search_foundation.sql', 'normalize_search_text'));
  await db.exec(`create trigger enforce_booking_line_schedule after insert or update on booking_lines for each row execute function enforce_booking_line_schedule();
   create trigger owned_booking_addon_group before insert or update of service_id,parent_booking_line_id on booking_lines for each row execute function assert_owned_booking_addon_group();
   create trigger enforce_booking_time_policy before insert or update of start_at on bookings for each row execute function enforce_booking_time_policy();
   insert into locations values('${id(10)}'),('${id(11)}');insert into users values('${id(1)}'),('${id(2)}');
   insert into booking_settings values('${id(10)}','America/Chicago',5,true,true,0,500);
   insert into staff values('${id(20)}','${id(10)}',true,'Nene'),('${id(21)}','${id(10)}',true,'Kim'),('${id(22)}','${id(11)}',true,'Foreign');
   insert into services values('${id(50)}','${id(10)}','Full Set','Nails','Full service',40,30,true,true,null,null,null),('${id(51)}','${id(10)}','Pedicure','Feet','Foot service',50,40,true,true,null,null,null),('${id(52)}','${id(10)}','French','Add-ons','French',10,10,true,true,null,'one',null),('${id(53)}','${id(10)}','Chrome','Add-ons','Chrome',15,10,true,true,null,'one',null);
   insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active,display_order) values('${id(10)}','${id(50)}','${id(52)}',true,0),('${id(10)}','${id(51)}','${id(52)}',true,0),('${id(10)}','${id(50)}','${id(53)}',true,1);
   insert into staff_service_assignments select '${id(10)}',staff_id,service_id,true,null,null,null,null from unnest(array['${id(20)}','${id(21)}']::uuid[])staff_id cross join unnest(array['${id(50)}','${id(51)}','${id(52)}','${id(53)}']::uuid[])service_id;
   insert into staff_availability_rules select '${id(10)}',null,true,'working',day,'07:00','23:00',null,null from generate_series(0,6)day;
   insert into bookings values('${id(30)}','${id(10)}','2027-01-10T19:00Z','2027-01-10T21:00Z','${version}',null,'confirmed','confirmed','${id(20)}','America/Chicago','Public before','Legacy before','Private before',null,'paid',25);
   insert into booking_lines(id,salon_id,booking_id,service_id,service_name_snapshot,assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,scheduled_start_at,scheduled_end_at,display_order,service_note,internal_staff_note) values
    ('${id(40)}','${id(10)}','${id(30)}','${id(50)}','Booked Full Set','${id(20)}',33,1,33,40,5,'2027-01-10T19:00Z','2027-01-10T19:45Z',0,'Saved customer note','Saved private staff note'),
    ('${id(41)}','${id(10)}','${id(30)}','${id(51)}','Booked Pedicure','${id(20)}',47,1,47,45,5,'2027-01-10T20:00Z','2027-01-10T20:50Z',1,null,null);
   update booking_lines set unit_price=33,line_total=33,duration_minutes=40 where id='${id(40)}';
   create trigger set_bookings_updated_at before update on bookings for each row execute function set_updated_at();
   create trigger set_booking_lines_updated_at before update on booking_lines for each row execute function set_updated_at();
   select set_config('test.actor','${id(1)}',false);
  `);
  await db.exec(await readFile(path, 'utf8'));
  return db;
 } catch (e) { await db.close(); throw e; }
}
const scalar = async (db, sql, args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
const plan = (db,draft,expected=version) => scalar(db,'select preview_booking_edit($1,$2,$3)',[id(30),expected,draft]);
const save = async (db,draft,expected=version,request=id(90),hash) => scalar(db,'select save_booking_edit($1,$2,$3,$4,$5)',[id(30),expected,request,hash??(await plan(db,draft,expected)).planHash,draft]);
const original = () => ({lines:[{key:id(40),lineId:id(40),serviceId:id(50),staffId:id(20)},{key:id(41),lineId:id(41),serviceId:id(51),staffId:id(20)}]});
const snapshot = async db => ({bookings:(await db.query('select * from bookings order by id')).rows,lines:(await db.query('select * from booking_lines order by id')).rows,reservations:(await db.query('select * from booking_staff_reservations order by line_id')).rows,events:(await db.query('select * from booking_status_events order by id')).rows,revisions:(await db.query('select * from booking_edit_revisions order by id')).rows});

test('final booking plan uses actual schedule and add-on triggers', {timeout:120000}, async t => {
 await t.test('context is scoped, preview is read-only, retained snapshots and gaps survive combined move/staff/notes',async()=>{
  const db=await fixture();try{
   const before=await snapshot(db),draft=original(),context=await scalar(db,'select get_booking_edit_context($1)',[id(30)]);assert.equal(context.editable,true);assert.equal(context.overrideAllowed,true);assert.equal(context.booking.internalNotes,'Private before');assert.equal(context.lines.length,2);assert.equal(context.addOnLinks.length,3);draft.startAt='2027-01-11T19:00:00Z';draft.lines.forEach(x=>x.staffId=id(21));draft.publicNotes=null;draft.internalNotes='New private text';
   const p=await plan(db,draft);assert.equal(p.available,true);assert.deepEqual(await snapshot(db),before);assert.equal(p.lines[1].startAt,'2027-01-11T20:00:00+00:00');
   const result=await save(db,draft);assert.equal(result.replayed,false);assert.equal(result.committedPlan.expectedUpdatedAt,result.updatedAt);assert.equal(result.committedPlan.booking.internalNotes,'New private text');const after=await snapshot(db);
   assert.equal(after.bookings[0].id,id(30));assert.equal(after.bookings[0].payment_status,'paid');assert.equal(after.bookings[0].deposit_paid_amount,'25');assert.equal(after.bookings[0].status,'confirmed');assert.equal(after.bookings[0].notes,null);
   assert.deepEqual(after.lines.map(x=>[x.id,x.unit_price,x.quantity,x.line_total,x.service_name_snapshot,x.service_note,x.internal_staff_note]),before.lines.map(x=>[x.id,x.unit_price,x.quantity,x.line_total,x.service_name_snapshot,x.service_note,x.internal_staff_note]));
   assert.equal(after.reservations.length,2);assert.ok(!JSON.stringify(after.events).includes('private'));assert.ok(after.revisions[0].before_snapshot.lines[0].internal_staff_note);
  }finally{await db.close();}
 });
 await t.test('old staff busy at new time does not reject a free new staff final plan',async()=>{
  const db=await fixture();try{
   await db.query('insert into staff_time_blocks values($1,$2,true,$3,$4)',[id(10),id(20),'2027-01-11T19:00Z','2027-01-11T22:00Z']);
   const draft=original();draft.startAt='2027-01-11T19:00Z';draft.lines.forEach(x=>x.staffId=id(21));assert.equal((await plan(db,draft)).available,true);await save(db,draft);
   assert.ok((await snapshot(db)).lines.every(x=>x.assigned_staff_id===id(21)));
  }finally{await db.close();}
 });
 await t.test('same-staff multi-line moves release old reservations without false self-overlap',async()=>{
  const db=await fixture();try{const draft=original();draft.startAt='2027-01-10T19:30Z';assert.equal((await plan(db,draft)).available,true);await save(db,draft);assert.equal((await snapshot(db)).reservations.length,2);}finally{await db.close();}
 });
 await t.test('new service/add-on prices and durations match authoritative preview, removed rows archived',async()=>{
  const db=await fixture();try{
   await db.query('update staff_service_assignments set custom_price=64,custom_duration_minutes=55 where staff_id=$1 and service_id=$2',[id(21),id(51)]);
   const draft={lines:[{key:id(60),serviceId:id(51),staffId:id(21)},{key:id(61),serviceId:id(52),staffId:id(21),parentKey:id(60)}]};
   const p=await plan(db,draft);assert.equal(p.available,true);assert.equal(p.lines[0].lineTotal,64);assert.equal(p.lines[0].durationMinutes,55);await save(db,draft);
   const after=await snapshot(db);assert.deepEqual(after.lines.map(x=>x.id),[id(60),id(61)]);assert.deepEqual(after.lines.map(x=>Number(x.line_total)),p.lines.map(x=>x.lineTotal));assert.equal(after.lines[1].parent_booking_line_id,id(60));assert.equal(after.revisions[0].before_snapshot.lines.length,2);
  }finally{await db.close();}
 });
 await t.test('retained price/manual span does not shrink; longer new staff extends span and downstream timing',async()=>{
  const db=await fixture();try{await db.query('update staff_service_assignments set custom_price=95,custom_duration_minutes=70 where staff_id=$1 and service_id=$2',[id(21),id(50)]);const draft=original();draft.lines[0].staffId=id(21);const p=await plan(db,draft);assert.equal(p.lines[0].unitPrice,33);assert.equal(p.lines[0].durationMinutes,70);assert.equal(p.lines[0].endAt,'2027-01-10T20:15:00+00:00');assert.equal(p.lines[1].startAt,'2027-01-10T20:30:00+00:00');await save(db,draft);}finally{await db.close();}
 });
 await t.test('availability candidates use focused line offsets and the full plan, without other appointment data',async()=>{
  const db=await fixture();try{await db.query('insert into staff_time_blocks values($1,$2,true,$3,$4)',[id(10),id(21),'2027-01-10T20:00Z','2027-01-10T21:00Z']);const result=await scalar(db,'select booking_edit_staff_candidates($1,$2,$3,$4)',[id(30),version,original(),id(41)]);assert.equal(result.candidates.find(x=>x.staffId===id(21)).available,false);assert.equal(result.candidates.find(x=>x.staffId===id(20)).available,true);assert.ok(!JSON.stringify(result).includes('customer'));}finally{await db.close();}
 });
 await t.test('hours/breaks/blocks/assignment effective dates/other overlap still reject; override only bypasses overlap',async()=>{
  const db=await fixture();try{const draft=original();draft.startAt='2027-01-11T19:00Z';await db.query("insert into staff_availability_rules values($1,$2,true,'break',1,'13:00','14:00',null,null)",[id(10),id(20)]);draft.overrideReason='Approved';assert.equal((await plan(db,draft)).available,false);await assert.rejects(save(db,draft),/do not fit/);await db.exec('delete from staff_availability_rules where rule_type=\'break\'');await db.query('update staff_service_assignments set effective_end_date=$1 where staff_id=$2',['2027-01-10',id(20)]);assert.equal((await plan(db,draft)).available,false);}finally{await db.close();}
 });
 await t.test('optimistic version and plan hash protect edits and catalog drift; retries do not create revisions twice',async()=>{
  const db=await fixture();try{const draft={lines:[{key:id(60),serviceId:id(51),staffId:id(21)}]},p=await plan(db,draft);await db.query('update services set base_price=51 where id=$1',[id(51)]);await assert.rejects(save(db,draft,version,id(90),p.planHash),/services changed/);const fresh=await plan(db,draft),result=await save(db,draft,version,id(90),fresh.planHash),replay=await save(db,draft,version,id(90),fresh.planHash);assert.equal(replay.replayed,true);assert.equal(replay.revisionId,result.revisionId);assert.equal((await snapshot(db)).revisions.length,1);await assert.rejects(save(db,{...draft,publicNotes:'Different'},version,id(90),fresh.planHash),/request has changed/);await assert.rejects(plan(db,draft),/changed on another screen/);}finally{await db.close();}
 });
 await t.test('failure during final apply rolls back lines/reservations/notes/audit/request marker',async()=>{
  const db=await fixture();try{await db.exec("alter table bookings add constraint reject_fixture_note check(internal_notes is distinct from 'Rejected')");const before=await snapshot(db),draft=original();draft.startAt='2027-01-11T19:00Z';draft.internalNotes='Rejected';await assert.rejects(save(db,draft),/reject_fixture_note/);assert.deepEqual(await snapshot(db),before);}finally{await db.close();}
 });
 await t.test('role/salon/terminal/visit/ticket/started/read-only boundaries reject without writes',async()=>{
  const db=await fixture();try{const draft=original(),before=await snapshot(db);await db.query("select set_config('test.actor',$1,false)",[id(2)]);await assert.rejects(plan(db,draft),/Not authorized/);await db.query("select set_config('test.actor',$1,false)",[id(1)]);await db.exec("select set_config('test.manage','off',false)");await assert.rejects(plan(db,draft),/Not authorized/);await db.exec("select set_config('test.manage','on',false)");assert.deepEqual(await snapshot(db),before);for(const status of ['checked_in','in_service','completed','cancelled','no_show']){await db.query('update bookings set status=$1',[status]);await assert.rejects(plan(db,draft),/current service or ticket/);}await db.exec("update bookings set status='confirmed'");await db.query('insert into customer_visits(id,appointment_id)values($1,$2)',[id(70),id(30)]);await assert.rejects(plan(db,draft),/front desk/);await db.exec('delete from customer_visits');const freshVersion=await scalar(db,'select updated_at from bookings');await db.exec('begin read only');try{const p=await plan(db,draft,freshVersion);await assert.rejects(save(db,draft,freshVersion,id(90),p.planHash),/read-only/);}finally{await db.exec('rollback');}}finally{await db.close();}
 });
 await t.test('add-on parent/group rules and forged foreign/duplicate lines cannot escape the final plan',async()=>{
  const db=await fixture();try{for(const lines of [[{key:id(60),serviceId:id(52),staffId:id(20)}],[{key:id(60),serviceId:id(50),staffId:id(20)},{key:id(61),serviceId:id(52),staffId:id(21),parentKey:id(60)}],[{key:id(60),serviceId:id(50),staffId:id(20)},{key:id(61),serviceId:id(52),staffId:id(20),parentKey:id(60)},{key:id(62),serviceId:id(53),staffId:id(20),parentKey:id(60)}],[{key:id(40),lineId:id(999),serviceId:id(50),staffId:id(20)}]])await assert.rejects(plan(db,{lines}));}finally{await db.close();}
 });
 await t.test('private archive ACL and function grants expose only owner-authorized entries',async()=>{
  const db=await fixture();try{for(const role of ['anon','authenticated','service_role'])assert.equal(await scalar(db,"select has_table_privilege($1,'booking_edit_revisions','SELECT')",[role]),false);for(const helper of ['booking_edit_build_plan(uuid,timestamptz,jsonb)','booking_edit_blocked_reason(uuid)'])assert.equal(await scalar(db,"select has_function_privilege('authenticated',$1,'EXECUTE')",[helper]),false);assert.equal(await scalar(db,"select has_function_privilege('authenticated','save_booking_edit(uuid,timestamptz,uuid,text,jsonb)','EXECUTE')"),true);}finally{await db.close();}
 });
 await t.test('compatible retained add-on can move to a replacement parent without losing its snapshot', async()=>{
  const db=await fixture();try{
   await db.query('update booking_lines set display_order=2 where id=$1',[id(41)]);
   await db.query(`insert into booking_lines(id,salon_id,booking_id,parent_booking_line_id,line_type,service_id,service_name_snapshot,assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,scheduled_start_at,scheduled_end_at,display_order) values($1,$2,$3,$4,'add_on',$5,'Booked French',$6,7,1,7,10,5,'2027-01-10T19:45Z','2027-01-10T20:00Z',1)`,[id(42),id(10),id(30),id(40),id(52),id(20)]);
   await db.query('update booking_lines set unit_price=7,line_total=7 where id=$1',[id(42)]);
   const draft={lines:[{key:id(60),serviceId:id(51),staffId:id(20)},{key:id(42),lineId:id(42),serviceId:id(52),staffId:id(20),parentKey:id(60)}]};
   const p=await plan(db,draft);assert.equal(p.available,true);await save(db,draft);const addon=(await snapshot(db)).lines.find(x=>x.id===id(42));
   assert.equal(addon.parent_booking_line_id,id(60));assert.equal(addon.service_name_snapshot,'Booked French');assert.equal(addon.unit_price,'7');
  }finally{await db.close();}
 });
 await t.test('Look inspiration keeps attribution at booking level and archives the exact removed line link', async()=>{
  const db=await fixture();try{
   await db.query('insert into booking_inspirations values($1,$2,$3,$4,$5)',[id(80),id(30),id(40),id(81),'Saved Look attribution']);
   await save(db,{lines:[{key:id(60),serviceId:id(51),staffId:id(20)}]});
   const inspiration=(await db.query('select * from booking_inspirations')).rows[0],archive=(await snapshot(db)).revisions[0].before_snapshot.inspirations[0];
   assert.equal(inspiration.booking_id,id(30));assert.equal(inspiration.booking_line_id,null);assert.equal(inspiration.source_content_id,id(81));assert.equal(inspiration.notes,'Saved Look attribution');assert.equal(archive.booking_line_id,id(40));
  }finally{await db.close();}
 });
 await t.test('custom null-catalog lines, retired snapshots and untimed notes remain when untouched', async()=>{
  const db=await fixture();try{
   await db.query(`insert into booking_lines(id,salon_id,booking_id,line_type,service_id,service_name_snapshot,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,display_order,service_note) values($1,$2,$3,'service',null,'Custom saved service',8,2,16,0,0,2,'Keep this note')`,[id(43),id(10),id(30)]);
   await db.query('update services set is_active=false,deleted_at=now() where id=$1',[id(50)]);
   const draft=original();draft.lines.push({key:id(43),lineId:id(43),serviceId:null,staffId:null});draft.internalNotes='Only private note';
   assert.equal((await plan(db,draft)).available,true);await save(db,draft);const custom=(await snapshot(db)).lines.find(x=>x.id===id(43));assert.equal(custom.quantity,'2');assert.equal(custom.service_note,'Keep this note');assert.equal(custom.scheduled_start_at,null);
  }finally{await db.close();}
 });
 await t.test('late competing booking is freshly rejected and explicit overlap exception retains all other guards', async()=>{
  const db=await fixture();try{
   const draft=original();draft.startAt='2027-01-11T19:00Z';const p=await plan(db,draft);
   await db.query(`insert into bookings(id,salon_id,start_at,end_at,status,updated_at)values($1,$2,'2027-01-11T19:00Z','2027-01-11T20:00Z','confirmed',now())`,[id(31),id(10)]);
   await db.query(`insert into booking_lines(id,salon_id,booking_id,line_type,service_id,service_name_snapshot,assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,scheduled_start_at,scheduled_end_at,display_order)values($1,$2,$3,'service',$4,'Other appointment',$5,40,1,40,30,5,'2027-01-11T19:00Z','2027-01-11T19:35Z',0)`,[id(44),id(10),id(31),id(50),id(20)]);
   const before=await snapshot(db);await assert.rejects(save(db,draft,version,id(90),p.planHash),/services changed|do not fit/);assert.deepEqual(await snapshot(db),before);
   draft.overrideReason='Owner-approved overlap';assert.equal((await plan(db,draft)).available,true);await save(db,draft);assert.equal((await snapshot(db)).lines.find(x=>x.id===id(40)).overbooking_override_reason,'Owner-approved overlap');
  }finally{await db.close();}
 });
 await t.test('UTC elapsed offsets and saved trailing gap survive a DST date move', async()=>{
  const db=await fixture();try{
   await db.exec("set timezone='America/Chicago'");const draft=original();draft.startAt='2027-03-14T18:00Z';const p=await plan(db,draft);
   assert.equal(p.available,true);assert.equal(Date.parse(p.endAt)-Date.parse(p.startAt),120*60000);assert.equal(Date.parse(p.lines[1].startAt)-Date.parse(p.startAt),60*60000);await save(db,draft);assert.equal(await scalar(db,"select current_setting('TimeZone')"),'America/Chicago');
  }finally{await db.close();}
 });
 await t.test('parallel retained services keep exact offsets for notes-only and pure start moves', async()=>{
  const db=await fixture();try{
   await db.query("update booking_lines set assigned_staff_id=$1,scheduled_start_at='2027-01-10T19:15Z',scheduled_end_at='2027-01-10T20:05Z' where id=$2",[id(21),id(41)]);
   const draft=original();draft.lines[1].staffId=id(21);draft.internalNotes='Parallel note';const p=await plan(db,draft);assert.equal(p.lines[1].startAt,'2027-01-10T19:15:00+00:00');assert.equal(p.changed.time,false);
   const result=await save(db,draft);draft.startAt='2027-01-11T19:00Z';const moved=await plan(db,draft,result.updatedAt);assert.equal(moved.lines[1].startAt,'2027-01-11T19:15:00+00:00');await save(db,draft,result.updatedAt,id(91),moved.planHash);
  }finally{await db.close();}
 });
 await t.test('explicit unassigned stays null; disabled unassigned requires a professional', async()=>{
  const db=await fixture();try{
   const draft={lines:[{key:id(60),serviceId:id(51),staffId:null}]},p=await plan(db,draft);assert.equal(p.available,true);assert.equal(p.lines[0].staffId,null);assert.equal(p.lines[0].availability,'unassigned');assert.equal(p.warnings[0].code,'unassigned');await save(db,draft);assert.equal((await snapshot(db)).lines[0].assigned_staff_id,null);assert.equal((await snapshot(db)).reservations.length,0);
   draft.lines[0].lineId=id(60);await db.exec('update booking_settings set any_professional_enabled=false');assert.equal((await plan(db,draft,(await snapshot(db)).bookings[0].updated_at)).available,false);
  }finally{await db.close();}
 });
 await t.test('zero-time add-on keeps parent reservation; forged zero or floating intervals cannot bypass guard', async()=>{
  const db=await fixture();try{
   await db.exec(`update booking_settings set default_cleanup_buffer_minutes=0;update services set duration_minutes=0 where id='${id(52)}'`);
   const draft=original();draft.lines.splice(1,0,{key:id(60),serviceId:id(52),staffId:id(20),parentKey:id(40)});const p=await plan(db,draft);assert.equal(p.available,true);assert.equal(p.lines[1].startAt,p.lines[1].endAt);await save(db,draft);assert.equal((await snapshot(db)).reservations.length,2);
   const badInsert=async({lineType='add_on',service=id(52),staff=id(20),parent=id(40),at='2027-01-10T19:45Z',buffer=0}={})=>db.query(`insert into booking_lines(id,salon_id,booking_id,parent_booking_line_id,line_type,service_id,service_name_snapshot,assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,scheduled_start_at,scheduled_end_at,display_order)values($1,$2,$3,$4,$5,$6,'Forged zero',$7,0,1,0,0,$8,$9,$9,8)`,[id(63),id(10),id(30),parent,lineType,service,staff,buffer,at]);
   await db.query('delete from booking_lines where id=$1',[id(60)]);
   for(const args of [{lineType:'service',service:id(50),parent:null},{service:id(53)},{staff:id(21)},{at:'2027-01-10T20:30Z'},{buffer:1},{parent:id(41)},{parent:id(999)}])await assert.rejects(badInsert(args));
   await db.exec('update booking_settings set default_cleanup_buffer_minutes=5');await assert.rejects(badInsert());
  }finally{await db.close();}
 });
 await t.test('staff after the first 80 are searchable with accent folding; other missing staff does not disable focused choices', async()=>{
  const db=await fixture();try{
   for(let n=100;n<183;n++){await db.query('insert into staff values($1,$2,true,$3)',[id(n),id(10),n===182?'Z Đặng':'A Worker '+n]);await db.query('insert into staff_service_assignments values($1,$2,$3,true,null,null,null,null)',[id(10),id(n),id(50)]);}
   const draft=original();draft.lines[1].staffId=null;await db.exec('update booking_settings set any_professional_enabled=false');
   const all=await scalar(db,'select booking_edit_staff_candidates($1,$2,$3,$4)',[id(30),version,draft,id(40)]);assert.equal(all.candidates.length,80);assert.equal(all.hasMore,true);
   const search=await scalar(db,'select booking_edit_staff_candidates($1,$2,$3,$4,$5)',[id(30),version,draft,id(40),'dang']);assert.equal(search.candidates.length,1);assert.equal(search.candidates[0].staffId,id(182));assert.equal(search.candidates[0].available,false);assert.equal(search.candidates[0].selectable,true);
  }finally{await db.close();}
 });
 await t.test('candidate detects overlap attached to a later parallel row, instead of treating it as unrelated', async()=>{
  const db=await fixture();try{
   await db.query("update booking_lines set assigned_staff_id=$1,scheduled_start_at='2027-01-10T19:15Z',scheduled_end_at='2027-01-10T20:05Z' where id=$2",[id(21),id(41)]);
   const draft=original();draft.lines[1].staffId=id(21);const candidates=await scalar(db,'select booking_edit_staff_candidates($1,$2,$3,$4)',[id(30),version,draft,id(40)]);
   assert.equal(candidates.candidates.find(x=>x.staffId===id(20)).selectable,true);const colliding=candidates.candidates.find(x=>x.staffId===id(21));assert.equal(colliding.selectable,false);assert.equal(colliding.ownConflicts[0].code,'plan_overlap');
  }finally{await db.close();}
 });
 await t.test('started line and ticket links close full edit while the authorized context remains readable', async()=>{
  const db=await fixture();try{
   await db.query("update booking_lines set line_status='in_progress' where id=$1",[id(40)]);await assert.rejects(plan(db,original()),/already started/);assert.equal((await scalar(db,'select get_booking_edit_context($1)',[id(30)])).editable,false);
   await db.query("update booking_lines set line_status='scheduled' where id=$1",[id(40)]);await db.query('insert into pos_tickets values($1,$2)',[id(70),id(30)]);await assert.rejects(plan(db,original()),/front desk/);
  }finally{await db.close();}
 });
 await t.test('cancelled historical staff stay archived but are excluded from edit notification recipients', async()=>{
  const db=await fixture();try{
   await db.query(`insert into booking_lines(id,salon_id,booking_id,line_type,service_id,service_name_snapshot,assigned_staff_id,unit_price,quantity,line_total,duration_minutes,cleanup_buffer_minutes,display_order,line_status)values($1,$2,$3,'service',$4,'Cancelled history',$5,40,1,40,30,5,9,'cancelled')`,[id(45),id(10),id(30),id(50),id(21)]);
   const draft=original();draft.startAt='2027-01-11T19:00Z';const result=await save(db,draft);assert.deepEqual(result.oldStaffIds,[id(20)]);assert.deepEqual(result.newStaffIds,[id(20)]);assert.equal((await snapshot(db)).revisions[0].after_snapshot.lines.length,3);
  }finally{await db.close();}
 });
 await t.test('moved retained span grows to current minimum while booked price and duration snapshot stay saved', async()=>{
  const db=await fixture();try{
   await db.query('update staff_service_assignments set custom_duration_minutes=70,custom_price=95 where staff_id=$1 and service_id=$2',[id(20),id(50)]);
   const draft=original();draft.startAt='2027-01-11T19:00Z';const p=await plan(db,draft);assert.equal(p.available,true);assert.equal(p.lines[0].durationMinutes,40);assert.equal(p.lines[0].unitPrice,33);assert.equal(p.lines[0].endAt,'2027-01-11T20:15:00+00:00');await save(db,draft);assert.equal(new Date((await snapshot(db)).lines[0].scheduled_end_at).toISOString(),'2027-01-11T20:15:00.000Z');
  }finally{await db.close();}
 });
 await t.test('historical replay reports superseded after later booking or line-only changes without repeating writes', async()=>{
  const db=await fixture();try{
   const draft=original();draft.publicNotes='Saved public change';const p=await plan(db,draft),saved=await save(db,draft,version,id(90),p.planHash);assert.equal(saved.superseded,false);
   const clean=await save(db,draft,version,id(90),p.planHash);assert.equal(clean.superseded,false);assert.equal(clean.replayed,true);
   await db.query('update booking_lines set service_note=$1 where id=$2',['Later line-only change',id(40)]);const after=await snapshot(db),lineReplay=await save(db,draft,version,id(90),p.planHash);assert.equal(lineReplay.superseded,true);assert.equal(lineReplay.currentUpdatedAt,saved.updatedAt);assert.deepEqual(await snapshot(db),after);
   await db.query('update bookings set internal_notes=$1',['Later private note']);const bookReplay=await save(db,draft,version,id(90),p.planHash);assert.equal(bookReplay.superseded,true);assert.equal(bookReplay.committedPlan.booking.publicNotes,'Saved public change');assert.equal((await snapshot(db)).revisions.length,1);
  }finally{await db.close();}
 });
 await t.test('revoked table-backed authority denies a stored receipt and is rechecked after all scheduling locks', async()=>{
  const db=await fixture();try{
   const draft=original();draft.publicNotes='Saved once';const p=await plan(db,draft);await save(db,draft,version,id(90),p.planHash);const before=await snapshot(db);
   await db.exec('update test_booking_managers set is_manager=false');await assert.rejects(save(db,draft,version,id(90),p.planHash),/Not authorized/);assert.deepEqual(await snapshot(db),before);
   const source=await scalar(db,"select pg_get_functiondef('save_booking_edit(uuid,timestamptz,uuid,text,jsonb)'::regprocedure)");
   const afterLocks=source.indexOf('public.current_public_user_id() is distinct from actor');assert.ok(afterLocks>source.indexOf('order by l.id for update'));
   assert.ok(afterLocks<source.indexOf('select * into revision'));assert.ok(source.indexOf("if not public.salon_is_operational",afterLocks)<source.indexOf('select * into revision'));
  }finally{await db.close();}
 });
});
