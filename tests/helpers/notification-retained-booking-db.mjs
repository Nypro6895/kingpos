import { readFileSync } from 'node:fs';
import { ownerBookingFixture, id } from './owner-workspace-booking-db.mjs';
export { id };
export const gatewayMigration = 'supabase/migrations/20261216031000_notification_booking_response.sql';

/** Existing real Owner/Staff command implementations; only external session,
 * schedule and messaging providers use the established disposable boundaries. */
export async function retainedBookingFixture() {
  const db = await ownerBookingFixture();
  try {
    await db.exec(`
      create table users(id uuid primary key,status text,auth_user_id uuid);
      create table roles(id uuid primary key,code text);create table permissions(id uuid primary key,code text);
      create table role_permissions(role_id uuid,permission_id uuid);
      create table salon_memberships(salon_id uuid,user_id uuid,status text,role_id uuid);
      create table account_memberships(account_id uuid,user_id uuid,status text,role_id uuid);
      alter table booking_lines add column service_name_snapshot text,add column line_total numeric,add column scheduled_start_at timestamptz;
      alter table staff add column display_name text;
      create table financial_input_events(id uuid primary key,salon_id uuid,kind text,source_id uuid,business_date date,actor_id uuid);
      create table payroll_live_change_history(id uuid,salon_id uuid,actor_id uuid);
      create table financial_input_event_staff(event_id uuid,staff_id uuid,before_values jsonb default '{}',after_values jsonb default '{}',event_action text default 'updated');
      create function lifecycle_user_is_salon_owner(salon uuid,person uuid,pending boolean) returns boolean language sql as $$select exists(select 1 from salon_memberships m join roles r on r.id=m.role_id where m.salon_id=salon and m.user_id=person and m.status='active' and r.code='OWNER')$$;
      create function financial_input_notice_summary(kind text,b jsonb,a jsonb,own boolean,action text) returns text language sql as $$select 'Saved amounts changed'$$;
      create function financial_notice_suppressed(n app_notifications) returns boolean language sql as $$select false$$;
      create function forum_notification_blocked(n app_notifications) returns boolean language sql as $$select false$$;
      create function notification_channel_enabled(u uuid,t text,c text,s uuid) returns boolean language sql as $$select true$$;
      create function financial_notice_money(value jsonb) returns text language sql as $$select '$'||(value#>>'{}')$$;
      insert into users(id,status) values('${id(1)}','active'),('${id(2)}','active'),('${id(3)}','active'),('${id(9)}','active');
      insert into roles values('${id(90)}','OWNER');
      insert into salon_memberships values('${id(10)}','${id(9)}','active','${id(90)}');
      update booking_lines set service_name_snapshot='Synthetic service',line_total=40;
    `);
    for (const name of ['20261202040000_notification_inbox.sql', '20261210023000_notification_booking_calendar_focus.sql', '20261210060000_notification_preview.sql', '20261215223000_notification_booking_workspace_access.sql'])
      await db.exec(readFileSync('supabase/migrations/' + name, 'utf8'));
    const staff = readFileSync('supabase/migrations/20261210020000_staff_customer_notification_followup.sql', 'utf8');
    const begin = staff.indexOf('create function public.respond_current_assigned_booking_request(');
    const end = staff.indexOf('-- The inbox already', begin);
    await db.exec(staff.slice(begin, end));
    await db.exec(readFileSync(gatewayMigration, 'utf8'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
export const notificationFor = async (db, actor) => (await db.query('select id from app_notifications where recipient_user_id=$1 and notification_type=\'public_booking_created\' limit 1', [actor])).rows[0].id;
export const bookingVersion = async db => (await db.query('select updated_at::text value from bookings where id=$1', [id(40)])).rows[0].value;
export async function notificationResponse(db, notice, command = 'confirm', expected, acknowledge = false) {
  return (await db.query('select respond_notification_booking_request($1,$2,$3,$4) value', [notice, command, expected ?? await bookingVersion(db), acknowledge])).rows[0].value;
}
