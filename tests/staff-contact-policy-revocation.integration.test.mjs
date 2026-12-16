import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),foreign=id(2),actor=id(3);
const sql=name=>readFileSync(`supabase/migrations/${name}.sql`,'utf8');
async function fixture({settings=true,versioned=true}={}){
 const db=await PGlite.create();
 await db.exec(`create role anon;create role authenticated;create schema extensions;create schema realtime;
 create table qa_actor(kind text);insert into qa_actor values('owner');
 create table qa_hints(payload jsonb,event text,topic text,private boolean);create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$insert into qa_hints values($1,$2,$3,$4)$$;
 create table locations(id uuid primary key,name text);insert into locations values('${salon}','QA Salon'),('${foreign}','Other Salon');
 create table salon_settings(salon_id uuid primary key,business_name text);${settings?`insert into salon_settings values('${salon}','QA Salon');`:''}
 create table customers(id uuid,location_id uuid,name text,phone text,email text,status text);insert into customers values('${id(4)}','${salon}','Mai Nguyen','4145550182','mai@example.test','active'),('${id(5)}','${foreign}','Foreign Customer','4145550182','foreign@example.test','active');
 create function current_public_user_id() returns uuid language sql as $$select case when kind<>'anon' then '${actor}'::uuid end from qa_actor$$;
 create function lifecycle_user_is_salon_owner(uuid,uuid,boolean) returns boolean language sql as $$select kind='owner' and $1='${salon}' from qa_actor$$;
 create function current_user_staff_id_for_salon(uuid) returns uuid language sql as $$select case when kind='staff' and $1='${salon}' then '${id(6)}'::uuid end from qa_actor$$;
 create function user_can_manage_salon(uuid) returns boolean language sql as $$select kind='manager' and $1='${salon}' from qa_actor$$;
 create function normalize_search_text(text) returns text language sql immutable as $$select lower($1)$$;
 create function salon_staff_booking_creation(uuid) returns jsonb language sql as $$select '{"enabled":true}'::jsonb$$;
 create function get_assigned_booking_contacts(uuid[]) returns jsonb language sql as $$select jsonb_build_object('customerName', c.name, 'customerPhone', c.phone, 'noShowCount',0) from customers c cross join (select location_id salon_id from customers limit 1) b where c.location_id='${salon}' limit 1$$;
 create function get_my_staff_daily_snapshot(p_salon_id uuid) returns jsonb language sql as $$select jsonb_build_object('phone', c.phone, 'email', c.email) from customers c where c.location_id=p_salon_id limit 1$$;
 create function staff_booking_creation_catalog(p_salon uuid) returns jsonb language plpgsql as $$declare context jsonb;begin context:=salon_staff_booking_creation(p_salon);return context;end$$;
 create function create_staff_appointment(p_salon uuid,p_input jsonb) returns jsonb language plpgsql as $$declare customer_phone text:=p_input->>'phone';begin perform 1 from customers c where regexp_replace(c.phone,'[^0-9]','','g')=regexp_replace(customer_phone,'[^0-9]','','g');return '{}'::jsonb;end$$;`);
 const sync=sql('202609240009_pos_workspace_sync');await db.exec(sync.slice(sync.indexOf('create or replace function public.notify_pos_workspace_change()'),sync.indexOf('do $triggers$')));
 await db.exec(sql('20261105210000_staff_customer_contact_visibility'));
 if(versioned)await db.exec(sql('20261216011000_staff_contact_policy_revocation'));
 return db;
}
const policy=async(db,value=null)=>(await db.query('select salon_staff_customer_contacts($1::uuid,$2::boolean) value',[salon,value])).rows[0].value;
test('actual contact policy migrations preserve owner-only control, version each change, and publish contact-free scoped hints',async()=>{
 const db=await fixture();try{
  assert.deepEqual(await policy(db),{visible:true,revision:1});
  assert.deepEqual(await policy(db,false),{visible:false,revision:2});
  assert.deepEqual(await policy(db,false),{visible:false,revision:2});
  await db.exec('update salon_settings set staff_customer_contacts_revision=999;');assert.equal((await policy(db)).revision,2);
  const hints=(await db.query('select payload from qa_hints')).rows;assert.equal(hints.length,1);assert.deepEqual(hints[0].payload,{salonId:salon,resource:'settings',ids:[salon]});
  await db.exec("update qa_actor set kind='staff';");assert.deepEqual(await policy(db),{visible:false,revision:2});
  await assert.rejects(policy(db,true),/Only the salon owner/);await assert.rejects(db.exec('update salon_settings set staff_customer_contacts_visible=true;'),/Only the salon owner/);
  const assigned=(await db.query('select get_assigned_booking_contacts(array[]::uuid[]) value')).rows[0].value;assert.equal(assigned.customerName,'Mai Nguyen');assert.equal(assigned.customerPhone,null);assert.equal(assigned.customerContactVisible,false);
  assert.deepEqual((await db.query('select get_my_staff_daily_snapshot($1::uuid) value',[salon])).rows[0].value,{phone:null,email:null});
  assert.deepEqual((await db.query('select staff_booking_customer_suggestions($1::uuid,$2) value',[salon,'Mai'])).rows[0].value,[]);
  assert.deepEqual((await db.query('select staff_booking_customer_suggestions($1::uuid,$2) value',[salon,'0182'])).rows[0].value,[]);
  assert.deepEqual((await db.query('select staff_booking_customer_suggestions($1::uuid,$2) value',[salon,'+1 (414) 555-0182'])).rows[0].value,[{id:id(4),name:'Mai Nguyen',phone:null}]);
  await db.exec("update qa_actor set kind='manager';");await assert.rejects(policy(db,true),/Only the salon owner/);
  await db.exec("update qa_actor set kind='outsider';");await assert.rejects(policy(db),/Salon access denied/);
  await db.exec("update qa_actor set kind='anon';");await assert.rejects(policy(db),/Sign in required/);
  await db.exec("update qa_actor set kind='owner';");assert.deepEqual(await policy(db,true),{visible:true,revision:3});
  const privileges=(await db.query("select has_function_privilege('anon','salon_staff_customer_contacts(uuid,boolean)','execute') anon,has_function_privilege('authenticated','staff_customer_contacts_enabled(uuid)','execute') helper")).rows[0];assert.deepEqual(privileges,{anon:false,helper:false});
 }finally{await db.close();}
});
test('contact revocation and realtime hint roll back atomically on a failed transaction',async()=>{
 const db=await fixture();try{
  await db.exec('begin;');await policy(db,false);await db.exec('rollback;');
  assert.deepEqual(await policy(db),{visible:true,revision:1});assert.equal((await db.query('select count(*)::int n from qa_hints')).rows[0].n,0);
 }finally{await db.close();}
});

test('every real flag change advances once, no-op and revision tampering preserve the version, and scoped hints contain no contact data',async()=>{
 const db=await fixture();try{
  await db.exec(`create table bookings(id uuid,customer_id uuid,status text,start_at timestamptz);insert into bookings values('${id(7)}','${id(4)}','confirmed','2026-12-15T15:00:00Z');
   create table pos_payments(id uuid,amount numeric,status text);insert into pos_payments values('${id(8)}',58.25,'paid');
   create table payroll_staff_daily_totals(id uuid,gross numeric);insert into payroll_staff_daily_totals values('${id(9)}',123.45);`);
  const data=async()=>({customers:(await db.query('select * from customers order by id')).rows,bookings:(await db.query('select * from bookings')).rows,payments:(await db.query('select * from pos_payments')).rows,payroll:(await db.query('select * from payroll_staff_daily_totals')).rows});
  const before=await data();
  for(const[visible,revision]of[[false,2],[false,2],[true,3],[true,3],[false,4]])assert.deepEqual(await policy(db,visible),{visible,revision});
  await db.exec(`update salon_settings set business_name='Renamed fixture',staff_customer_contacts_revision=999;`);
  assert.deepEqual(await policy(db),{visible:false,revision:4});
  const hints=(await db.query('select * from qa_hints')).rows;assert.equal(hints.length,3);
  for(const hint of hints)assert.deepEqual(hint,{payload:{salonId:salon,resource:'settings',ids:[salon]},event:'workspace_changed',topic:`pos-staff:${salon}`,private:false});
  assert.deepEqual(await data(),before,'Policy changes do not rewrite customer, booking, payment or payroll rows');
 }finally{await db.close();}
});

test('the first hidden setting for a legacy salon without a settings row revokes the virtual visible revision and broadcasts once',async()=>{
 const db=await fixture({settings:false});try{
  assert.deepEqual(await policy(db),{visible:true,revision:1});
  assert.deepEqual(await policy(db,false),{visible:false,revision:2});
  assert.deepEqual(await policy(db,false),{visible:false,revision:2});
  assert.equal((await db.query('select count(*)::int n from qa_hints')).rows[0].n,1);
  assert.deepEqual((await db.query('select payload from qa_hints')).rows[0].payload,{salonId:salon,resource:'settings',ids:[salon]});
 }finally{await db.close();}
});

test('RPC and trigger helpers retain their execute grants; a realtime outage cannot undo an authorized revocation',async()=>{
 const db=await fixture();try{
  const privileges=(await db.query(`select
   has_function_privilege('authenticated','salon_staff_customer_contacts(uuid,boolean)','execute') authenticated,
   has_function_privilege('anon','salon_staff_customer_contacts(uuid,boolean)','execute') anon,
   has_function_privilege('authenticated','version_staff_customer_contacts()','execute') version_helper,
   has_function_privilege('authenticated','guard_staff_customer_contacts()','execute') guard_helper,
   has_function_privilege('authenticated','notify_pos_workspace_change()','execute') notify_helper`)).rows[0];
  assert.deepEqual(privileges,{authenticated:true,anon:false,version_helper:false,guard_helper:false,notify_helper:false});
  await db.exec('set role anon;');await assert.rejects(policy(db),/permission denied/);await db.exec('reset role;');
  await db.exec("update qa_actor set kind='manager';");assert.deepEqual(await policy(db),{visible:true,revision:1});
  await assert.rejects(db.exec('update salon_settings set staff_customer_contacts_visible=false;'),/Only the salon owner/);
  assert.deepEqual(await policy(db),{visible:true,revision:1});assert.equal((await db.query('select count(*)::int n from qa_hints')).rows[0].n,0);
  await db.exec("update qa_actor set kind='owner';create or replace function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$begin raise exception 'Synthetic realtime outage';end$$;");
  assert.deepEqual(await policy(db,false),{visible:false,revision:2});
 }finally{await db.close();}
});

test('a changed RPC definition stops and rolls back the additive revision migration instead of silently removing access checks',async()=>{
 const db=await fixture({versioned:false});try{
  await db.exec("create or replace function salon_staff_customer_contacts(p_salon uuid,p_visible boolean default null) returns jsonb language sql as $$select '{}'::jsonb$$;");
  await assert.rejects(db.exec(sql('20261216011000_staff_contact_policy_revocation')),/Staff contact policy function changed/);await db.exec('rollback;');
  assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_schema='public' and table_name='salon_settings' and column_name='staff_customer_contacts_revision'")).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int n from pg_trigger where tgname='staff_customer_contacts_changed'")).rows[0].n,0);
 }finally{await db.close();}
});
