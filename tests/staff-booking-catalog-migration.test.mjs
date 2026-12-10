import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const directory='supabase/migrations/';
const base=readFileSync(directory+'202610020006_staff_create_appointments.sql','utf8');
const catalog=base.slice(base.indexOf('create or replace function public.staff_booking_creation_catalog('),base.indexOf('create or replace function public.create_staff_appointment('));
const privacy=readFileSync(directory+'20261105210000_staff_customer_contact_visibility.sql','utf8');
const privacyPatch=privacy.slice(privacy.indexOf(" select pg_get_functiondef('public.staff_booking_creation_catalog"),privacy.indexOf(" select pg_get_functiondef('public.create_staff_appointment"));
const migration=readFileSync(directory+'20261210004000_staff_booking_flow.sql','utf8');
const salon='00000000-0000-4000-8000-000000000001';
const staff='00000000-0000-4000-8000-000000000002';
async function setup(){
  const db=await PGlite.create();
  await db.exec(`create role anon;create role authenticated;
    create table qa_context(enabled boolean,active boolean,contact boolean);insert into qa_context values(true,true,false);
    create table booking_settings(salon_id uuid,timezone_iana text,slot_interval_minutes integer);
    create table services(id uuid,salon_id uuid,name text,base_price numeric,duration_minutes integer,is_active boolean);
    create table staff(id uuid,salon_id uuid,display_name text,is_active boolean);
    create table staff_service_assignments(staff_id uuid,service_id uuid,salon_id uuid,is_active boolean);
    create function current_user_staff_id_for_salon(uuid) returns uuid language sql as $$select case when active then '${staff}'::uuid end from qa_context$$;
    create function get_salon_business_timezone(uuid) returns text language sql as $$select 'America/Chicago'::text$$;
    create function salon_staff_booking_creation(uuid) returns jsonb language sql as $$select jsonb_build_object('enabled',enabled,'staffId',current_user_staff_id_for_salon($1)) from qa_context$$;
    create function staff_customer_contacts_enabled(uuid) returns boolean language sql as $$select contact from qa_context$$;
    create function create_staff_appointment(p_salon uuid,p_input jsonb) returns jsonb language plpgsql as $$declare starts timestamptz;tz text:='America/Chicago';begin starts:=(p_input->>'startLocal')::timestamp at time zone tz;return p_input;end$$;`);
  await db.exec(catalog);
  assert.ok(privacyPatch.includes('customerContactVisible'),'test applies actual installed privacy patch');
  await db.exec('do $$declare definition text;anchor text;begin '+privacyPatch+' end $$;');
  return db;
}
async function read(db){return (await db.query('select staff_booking_creation_catalog($1::uuid) as data',[salon])).rows[0].data;}
test('staff catalog interval migration preserves actual owner/access and contact-privacy gates',async()=>{
  const db=await setup();
  try{
    await db.exec(migration);await db.exec(migration);
    let data=await read(db);assert.equal(data.slotIntervalMinutes,15);assert.equal(data.customerContactVisible,false);assert.equal(data.staffId,staff);
    await db.query('insert into booking_settings values($1,$2,$3)',[salon,'America/New_York',5]);
    data=await read(db);assert.equal(data.slotIntervalMinutes,5);assert.equal(data.timezone,'America/New_York');
    await db.exec('update qa_context set contact=true;');assert.equal((await read(db)).customerContactVisible,true);
    await db.exec('update qa_context set enabled=false;');data=await read(db);assert.equal(data.enabled,false);assert.equal(data.services,undefined);assert.equal(data.slotIntervalMinutes,undefined);
    await db.exec('update qa_context set active=false;');await assert.rejects(read(db),/Active staff access required/);
    const access=await db.query("select has_function_privilege('anon','staff_booking_creation_catalog(uuid)','execute') as anon,has_function_privilege('authenticated','staff_booking_creation_catalog(uuid)','execute') as authenticated");
    assert.deepEqual(access.rows[0],{anon:false,authenticated:true});
  }finally{await db.close();}
});
test('staff catalog migration stops on an unexpected function shape',async()=>{
  const db=await setup();try{
    await db.exec("create or replace function staff_booking_creation_catalog(p_salon uuid) returns jsonb language sql as $$select '{}'::jsonb$$;");
    await assert.rejects(db.exec(migration),/catalog changed/);await db.exec('rollback;');
  }finally{await db.close();}
});
