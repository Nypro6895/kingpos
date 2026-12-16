import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture as staffFixture,id} from './staff-booking-response-db.mjs';
export {id};
export const ownerBookingMigration='supabase/migrations/20261215020000_owner_booking_atomic_response.sql';
const sql=file=>readFileSync(`supabase/migrations/${file}.sql`,'utf8');
async function actualFunction(db,file,name){
 const source=sql(file),start=source.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));
 assert.ok(start>=0,`actual ${name} exists`);
 const rest=source.slice(start),quote=/\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
 assert.ok(quote);const end=rest.indexOf(quote[1],quote.index+quote[0].length);
 await db.exec(rest.slice(0,end+quote[1].length)+';');
}
export async function ownerBookingFixture(){
 const db=await staffFixture();
 try{
  await db.exec(`
   alter table bookings add column staff_id uuid,add column notes text,add column public_notes text,add column internal_notes text,
    add column cancelled_by_user_id uuid,add column no_show_at timestamptz,add column no_show_by_user_id uuid,
    add column no_show_reason text,add column no_show_kind text;
   alter table booking_lines add column display_order integer default 0,add column overbooking_override_reason text,
    add column overbooking_override_by_user_id uuid,add column overbooking_override_at timestamptz;
   create or replace function user_has_salon_permission(salon uuid,p text[]) returns boolean language sql as $$
    select coalesce(current_public_user_id()='${id(9)}'::uuid and salon='${id(10)}'::uuid and 'booking.manage'=any(p) and current_setting('test.manage',true) is distinct from 'off',false)
   $$;
   create or replace function user_can_manage_salon(salon uuid) returns boolean language sql as $$select user_has_salon_permission(salon,array['booking.manage'])$$;
   create function salon_is_operational(salon uuid) returns boolean language sql as $$select current_setting('test.operational',true) is distinct from 'off'$$;
   create function current_user_has_booking_assignment(booking uuid,salon uuid) returns boolean language sql as $$
    select exists(select 1 from booking_lines where booking_id=booking and salon_id=salon and assigned_staff_id=current_user_staff_id_for_salon(salon))
   $$;
   create function reschedule_canonical_booking(booking uuid,starts timestamptz,ends timestamptz,reason text) returns uuid language plpgsql as $$begin
    if ends<=starts then raise exception 'Invalid schedule';end if;
    update bookings set start_at=starts,end_at=ends where id=booking;return booking;end$$;
   create function replace_booking_services(booking uuid,lines jsonb,ends timestamptz,reason text) returns uuid language plpgsql as $$begin raise exception 'Unused service replacement boundary';end$$;
   create function fixture_booking_version() returns trigger language plpgsql as $$begin new.updated_at=clock_timestamp();return new;end$$;
   create trigger fixture_booking_version before update on bookings for each row execute function fixture_booking_version();
   select set_config('test.actor','${id(9)}',false);
   update bookings set staff_id='${id(30)}';
   insert into app_notifications(account_id,salon_id,recipient_user_id,recipient_kind,notification_type,booking_id,title,href,event_key)
    values('${id(11)}','${id(10)}','${id(9)}','owner_manager','public_booking_created','${id(40)}','New booking request','/bookings','public_booking_created:${id(40)}:${id(9)}');
  `);
  await actualFunction(db,'20261105022000_overdue_booking_resolution','save_pos_workspace_booking_before_no_show');
  await actualFunction(db,'202610010001_booking_no_show_classification','save_pos_workspace_booking');
  await db.exec(sql('20261210040000_booking_detail_atomic_notes'));
  await db.exec(sql('20261210050000_booking_detail_start_only'));
  await db.exec(sql('20261015173000_booking_notification_access_guards').replace("revoke all on function public.notify_public_booking_created(uuid) from public,anon,authenticated;",''));
  const before=(await db.query('select to_jsonb(b) value from bookings b')).rows;
  await db.exec(readFileSync(ownerBookingMigration,'utf8'));
  assert.deepEqual((await db.query('select to_jsonb(b) value from bookings b')).rows,before,'migration does not modify booking data');
  return db;
 }catch(error){await db.close();throw error;}
}
export const bookingRow=async db=>(await db.query('select * from bookings where id=$1',[id(40)])).rows[0];
export async function saveOwnerBooking(db,changes={command:'confirm',acknowledge_no_show:false},expected,booking=id(40),salon=id(10)){
 const version=expected??(await bookingRow(db)).updated_at;
 return (await db.query('select save_owner_workspace_booking($1,$2,$3,$4) value',[salon,booking,version,changes])).rows[0].value;
}
