import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),actor=id(2),self=id(3),colleague=id(4),gel=id(5),pedi=id(6),customer=id(7),otherSalon=id(8);
const source=file=>readFileSync('supabase/migrations/'+file,'utf8').replaceAll('\r','');
function functionSource(file,name){const text=source(file);const start=text.indexOf('create or replace function public.'+name+'(');assert.ok(start>=0);const tail=text.slice(start),body=/\bas\s+(\$[a-zA-Z_0-9]*\$)/i.exec(tail);return tail.slice(0,tail.indexOf(body[1],body.index+body[0].length)+body[1].length)+';';}
async function setup(){
  const db=await PGlite.create();
  await db.exec(`
    create table qa_context(active boolean,available boolean,contacts boolean,deposit_all boolean default false);insert into qa_context(active,available,contacts) values(true,true,false);
    create table salon_settings(salon_id uuid,staff_booking_creation_enabled boolean);
    insert into salon_settings values('${salon}',true);
    create table booking_settings(salon_id uuid,timezone_iana text,default_cleanup_buffer_minutes integer,confirmation_mode text,
      same_day_booking_enabled boolean,minimum_lead_time_minutes integer,maximum_advance_window_days integer,slot_interval_minutes integer,payment_required_enabled boolean,deposit_required_enabled boolean);
    insert into booking_settings values('${salon}','America/Chicago',5,'request_confirmation',false,99999,0,5,false,false);
    create table services(id uuid,salon_id uuid,name text,category text,description text,is_active boolean,duration_minutes integer,base_price numeric);
    insert into services values('${gel}','${salon}','Gel manicure','Nails',null,true,45,40),('${pedi}','${salon}','Pedicure','Nails',null,true,30,35);
    create table staff(id uuid,salon_id uuid,is_active boolean);insert into staff values('${self}','${salon}',true),('${colleague}','${salon}',true);
    create table staff_service_assignments(id uuid,staff_id uuid,service_id uuid,salon_id uuid,is_active boolean,effective_start_date date,effective_end_date date,custom_duration_minutes integer,custom_price numeric);
    insert into staff_service_assignments values('${id(20)}','${self}','${gel}','${salon}',true,null,null,null,null),('${id(21)}','${self}','${pedi}','${salon}',true,null,null,40,50),('${id(22)}','${colleague}','${pedi}','${salon}',true,null,null,null,null);
    create table customers(id uuid primary key default gen_random_uuid(),location_id uuid,name text,phone text,status text default 'active',source text,created_by_user_id uuid,created_at timestamptz default now(),customer_user_id uuid);
    insert into customers(id,location_id,name,phone) values('${customer}','${salon}','Mai Nguyen','4145550182'),('${id(9)}','${otherSalon}','Mai Nguyen','4145550182');
    create table bookings(id uuid primary key default gen_random_uuid(),salon_id uuid,customer_id uuid,staff_id uuid,created_by_user_id uuid,updated_by_user_id uuid,salon_timezone_snapshot text,idempotency_key text,mode text,confirmation text,status text,start_at timestamptz,end_at timestamptz,lines jsonb);
    create table booking_status_events(salon_id uuid,booking_id uuid,event_type text,new_status text,actor_user_id uuid,actor_staff_id uuid,actor_source text);
    create function current_public_user_id() returns uuid language sql as $$select '${actor}'::uuid$$;
    create function current_user_staff_id_for_salon(uuid) returns uuid language sql as $$select case when active then '${self}'::uuid end from qa_context$$;
    create function salon_staff_booking_creation(uuid) returns jsonb language sql as $$select jsonb_build_object('enabled',staff_booking_creation_enabled) from salon_settings where salon_id=$1$$;
    create function salon_is_operational(uuid) returns boolean language sql as $$select true$$;
    create function get_salon_business_timezone(uuid) returns text language sql as $$select 'America/Chicago'::text$$;
    create function booking_staff_available(uuid,uuid,uuid,timestamptz,timestamptz) returns boolean language sql as $$select available from qa_context$$;
    create function staff_customer_contacts_enabled(uuid) returns boolean language sql as $$select contacts from qa_context$$;
    create function manual_booking_deposit_required(uuid) returns boolean language sql as $$select deposit_all from qa_context$$;
    create function canonical_customer_for_phone(uuid,text) returns uuid language sql as $$select id from customers where location_id=$1 and phone=$2 limit 1$$;
    create function customer_identity_candidates(uuid,text,text) returns table(customer_id uuid,automatic boolean) language sql as $$select id,true from customers where location_id=$1 and lower(name)=lower($2) and phone=$3$$;
    create function create_canonical_booking_internal(p_entry text,p_mode text,p_confirmation text,p_customer uuid,p_customer_user uuid,p_end timestamptz,p_key text,p_unused text,p_lines jsonb,p_public text,p_internal text,p_salon uuid,p_source text,p_start timestamptz,p_state text)
      returns uuid language plpgsql as $$declare result uuid;begin insert into bookings(salon_id,customer_id,idempotency_key,mode,confirmation,status,start_at,end_at,lines) values(p_salon,p_customer,p_key,p_mode,p_confirmation,p_state,p_start,p_end,p_lines) returning id into result;return result;end$$;
  `);
  await db.exec(functionSource('20261210001000_common_booking_availability.sql','assert_booking_time_policy'));
  await db.exec(functionSource('20261105210000_staff_customer_contact_visibility.sql','staff_customer_phone_key'));
  await db.exec(functionSource('202610020006_staff_create_appointments.sql','create_staff_appointment'));
  let text=source('202610020007_staff_booking_customer_suggestions.sql');await db.exec(text.slice(text.indexOf('do $$'),text.lastIndexOf('commit;')));
  text=source('20261023084000_customer_identity_booking.sql');await db.exec(text.slice(text.indexOf('do $$declare definition'),text.indexOf('-- Extend the existing narrow staff search')));
  text=source('20261026230000_phone_customer_consolidation.sql');const line=text.split('\n').find(row=>row.includes("d:=regexp_replace(d,E'\\\\mbegin"));assert.ok(line);
  await db.exec(`do $$declare d text;begin d:=pg_get_functiondef('public.create_staff_appointment(uuid,jsonb)'::regprocedure);${line} execute d;end $$;`);
  text=source('20261105210000_staff_customer_contact_visibility.sql');const privacyPatch=text.slice(text.indexOf(" select pg_get_functiondef('public.create_staff_appointment"),text.indexOf('end $$;',text.indexOf(" select pg_get_functiondef('public.create_staff_appointment")));
  await db.exec('do $$declare definition text;anchor text;begin '+privacyPatch+' end $$;');
  text=source('20261210004000_staff_booking_flow.sql');await db.exec(text.slice(text.indexOf('do $staff_start$'),text.indexOf('end $staff_start$;')+'end $staff_start$;'.length));
  text=source('20261210005000_manual_deposit_scope.sql');const paymentStart=text.indexOf('do $$',text.indexOf('-- Staff must use its authorized quote API'));assert.ok(paymentStart>0);await db.exec(text.slice(paymentStart,text.indexOf('end $$;',paymentStart)+'end $$;'.length));
  return db;
}
const input=extra=>({key:'stable-staff-booking-key',staffId:self,serviceIds:[gel,pedi],customerId:customer,name:'Mai Nguyen',phone:'+1 (414) 555-0182',startLocal:'2099-12-11T09:05',...extra});
const create=async(db,extra={})=>(await db.query('select create_staff_appointment($1::uuid,$2::jsonb) as data',[salon,JSON.stringify(input(extra))])).rows[0].data;
test('installed staff creation chain preserves identity, availability and confirmation while keeping end plans internal',async t=>{
  const db=await setup();try{
    await t.test('required customer identity, owner switch and active-staff guard remain enforced',async()=>{
      await assert.rejects(create(db,{name:''}),/name, phone and services/);await assert.rejects(create(db,{phone:''}),/name, phone and services/);
      await db.exec('update salon_settings set staff_booking_creation_enabled=false;');await assert.rejects(create(db),/turned off/);await db.exec('update salon_settings set staff_booking_creation_enabled=true;');
      await db.exec('update qa_context set active=false;');await assert.rejects(create(db),/Active staff/);await db.exec('update qa_context set active=true;');
    });
    await t.test('stale selected customer and foreign customer IDs are rejected without inserting',async()=>{
      await assert.rejects(create(db,{customerId:id(9)}),/no longer available/);await assert.rejects(create(db,{name:'Different customer'}),/no longer available/);
      assert.equal((await db.query('select count(*)::integer as count from bookings')).rows[0].count,0);
    });
    await t.test('assignment and concurrent availability checks reject unsafe choices',async()=>{
      await assert.rejects(create(db,{staffId:colleague}),/not assigned/);
      await db.exec('update qa_context set available=false;');await assert.rejects(create(db),/unavailable/);await db.exec('update qa_context set available=true;');
      await db.exec("update staff_service_assignments set effective_end_date='2099-12-10';");await assert.rejects(create(db),/not assigned/);await db.exec('update staff_service_assignments set effective_end_date=null;');
    });
    await t.test('duration, overrides and cleanup compute the next available time without forcing confirmation',async()=>{
      const result=await create(db);assert.equal(result.assignedToSelf,true);const booking=(await db.query('select * from bookings')).rows[0];
      assert.equal(booking.customer_id,customer);assert.equal(booking.mode,'request_confirmation');assert.equal(booking.status,'pending');assert.equal(booking.confirmation,'requested');
      assert.equal(new Date(booking.end_at)-new Date(booking.start_at),95*60000);
      assert.equal(booking.lines[0].duration_minutes,45);assert.equal(booking.lines[0].cleanup_buffer_minutes,5);
      assert.equal(booking.lines[1].duration_minutes,40);assert.equal(booking.lines[1].unit_price,50);assert.equal(booking.lines[1].scheduled_start_at,booking.lines[0].scheduled_end_at);
      const retry=await create(db);assert.equal(retry.bookingId,result.bookingId);assert.equal((await db.query('select count(*)::integer as count from bookings')).rows[0].count,1);
    });
    await t.test('colleague assignment uses its existing schedule and instant confirmation setting',async()=>{
      await db.exec("update booking_settings set confirmation_mode='instant_booking';");const result=await create(db,{key:'second-staff-booking-key',staffId:colleague,serviceIds:[pedi]});assert.equal(result.assignedToSelf,false);
      const row=(await db.query('select status,staff_id from bookings where id=$1',[result.bookingId])).rows[0];assert.equal(row.staff_id,colleague);assert.equal(row.status,'confirmed');
    });
    await t.test('an exact selected start survives the repeated DST clock and mismatched instants are rejected',async()=>{
      const result=await create(db,{key:'dst-staff-booking-key',startLocal:'2027-11-07T01:30',startAt:'2027-11-07T06:30:00Z',serviceIds:[gel]});
      const row=(await db.query('select start_at from bookings where id=$1',[result.bookingId])).rows[0];assert.equal(new Date(row.start_at).toISOString(),'2027-11-07T06:30:00.000Z');
      await assert.rejects(create(db,{key:'wrong-dst-staff-booking-key',startLocal:'2027-11-07T01:30',startAt:'2027-11-07T09:30:00Z',serviceIds:[gel]}),/local time does not exist/);
      await assert.rejects(create(db,{key:'seconds-dst-staff-booking-key',startLocal:'2027-11-07T01:30',startAt:'2027-11-07T06:30:30Z',serviceIds:[gel]}),/booking interval/);
    });
    await t.test('legacy flags do not block manual booking unless effective plugin scope requires all bookings',async()=>{
      await db.exec('update booking_settings set payment_required_enabled=true,deposit_required_enabled=true;');
      assert.equal((await create(db,{key:'legacy-flags-staff-booking-key'})).ok,true);
      await db.exec('update qa_context set deposit_all=true;');await assert.rejects(create(db,{key:'all-deposit-staff-booking-key'}),/payment-enabled booking flow/);
    });
  }finally{await db.close();}
});
