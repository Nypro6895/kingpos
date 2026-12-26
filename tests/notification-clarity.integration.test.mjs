import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { notificationRoundTripFixture, actor, feed } from "./helpers/staff-customer-notification-db.mjs";
import { id } from "./helpers/staff-booking-response-db.mjs";

const sql = name => readFileSync("supabase/migrations/" + name + ".sql","utf8").replaceAll("\r\n","\n");
async function install(db) {
  await db.exec(`
    alter table locations add column status text default 'active';
    alter table bookings add column auto_assigned boolean default false;
    create table booking_edit_revisions(id uuid primary key,booking_id uuid,salon_id uuid,
      applied_at timestamptz,before_snapshot jsonb,after_snapshot jsonb);
    alter table staff add column display_name text, add column public_profile_visible boolean default true;
    alter table booking_lines add column line_type text default 'service', add column line_total numeric, add column scheduled_start_at timestamptz;
    alter table app_notifications add primary key(id);
    create table notification_delivery_settings(user_id uuid primary key,in_app_enabled boolean default true,device_enabled boolean default true,quiet_enabled boolean default false,quiet_start time default '22:00',quiet_end time default '07:00',time_zone text default 'America/Chicago',morning_summary boolean default true,sensitive_preview boolean default false,updated_at timestamptz default now());
    create table notification_type_preferences(user_id uuid,notification_type text,channel text,salon_id uuid,enabled boolean,updated_at timestamptz default now());
    create unique index person_pref on notification_type_preferences(user_id,notification_type,channel) where salon_id is null;
    create table salon_language_choices(user_id uuid,salon_id uuid,language text,activation uuid);
    create table vietnamese_plugin_subscriptions(salon_id uuid,installed boolean,trial_ends_at timestamptz,paid_until timestamptz,language_activation uuid,staff_language_activation uuid,staff_enabled boolean);
    create function reylumi_membership_plugin_until(uuid,text) returns timestamptz language sql as $$select null::timestamptz$$;
    create function reylumi_membership_language_activation(uuid,uuid,timestamptz) returns uuid language sql as $$select $2$$;
    create function salon_profile_public_salon_exists(uuid) returns boolean language sql as $$select true$$;
    create function financial_notice_money(jsonb) returns text language sql as $$select '$'||to_char(($1#>>'{}')::numeric,'FM999990.00')$$;
    create table account_login_sessions(id uuid primary key,user_id uuid,revoked_at timestamptz);
    create schema auth;
    create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
    update users set auth_user_id=id;
    insert into account_login_sessions(id,user_id) select id,id from users;
    insert into auth.sessions(id,user_id) select id,id from users;
    create or replace function user_has_salon_permission(salon uuid,p text[]) returns boolean language sql as $$select current_setting('test.manage',true)='yes'$$;
    select set_config('test.manage','yes',false);
    insert into salon_memberships select id,'@4','active','@90' from locations;
    update locations set name='Luna Nails';
    update customers set name='Emma';
    update staff set display_name=case when id='@30' then 'Linh' else 'Mai' end;
    update bookings set staff_id=null,start_at='2099-12-26T20:30:00Z';
    delete from booking_lines where id<>'@50';
    update booking_lines set service_name_snapshot='Gel manicure',line_total=40,scheduled_start_at='2099-12-26T20:30:00Z';
  `.replace(/@(\d+)/g,(_,number)=>id(+number)));
  const edits=sql("20261211100000_booking_edit_notifications");
  await db.exec(edits.slice(edits.indexOf("create function public.booking_edit_notice_snapshot"),
    edits.indexOf("create function public.booking_edit_message_is_current")));
  const delivery=sql("20261202050000_notification_delivery");
  // The shared helper already installed the patched booking relevance check.
  await db.exec(delivery.slice(0,delivery.indexOf("create function public.notification_delivery_relevant"))+
    delivery.slice(delivery.indexOf("create function public.queue_notification_device_delivery")));
  for(const file of ["20261209230000_notification_summary_preference_guard","20261210023000_notification_booking_calendar_focus",
    "20261210080000_notification_exact_destinations","20261215223000_notification_booking_workspace_access"]) await db.exec(sql(file));
  const pos=sql("20261215010000_portable_counter_attention");
  await db.exec(pos.slice(pos.indexOf("create function public.get_pos_portable_counter_attention"),pos.indexOf("create function public.view_pos_portable_counter_events")));
  for(const file of ["20261225115000_notification_preview_settings","20261225115500_notification_event_copy","20261225120000_notification_clarity"]) await db.exec(sql(file));
}

test("real SQL notification queue, projection, summary, permissions and language", {timeout:60000}, async t=>{
  const db=await notificationRoundTripFixture();
  const scalar=async(text,args=[])=>Object.values((await db.query(text,args)).rows[0])[0];
  const set=async (who,patch)=>{await actor(db,who);return scalar("select set_notification_delivery_settings($1)",[JSON.stringify(patch)])};
  const push=who=>scalar("select notification_delivery_content(n) from app_notifications n where recipient_user_id=$1 and notification_type='public_booking_created'",[id(who)]);
  const notice=who=>scalar("select id from app_notifications where recipient_user_id=$1 and notification_type='public_booking_created'",[id(who)]);
  const preview=async who=>scalar("select notification_preview($1)",[await notice(who)]);
  try {
    await install(db);
    await scalar("select notification_register_device($1,$1,$1,$2,$3,'production','authorized','fixture')",[id(4),id(80),'a'.repeat(64)]);
    await db.query("select notify_public_booking_created($1)",[id(40)]);
    await t.test("single assigned line wins when header is empty, raw record stays intact",async()=>{
      assert.deepEqual(await push(4),{title:"New booking · Tech Linh",body:"Dec 26, 2:30 PM · Pending\nLuna Nails"});
      await actor(db,4);
      const item=(await feed(db)).items[0];
      assert.equal(item.booking_actionable,true);
      assert.equal(item.body,"Emma · Dec 26, 2:30 PM · Pending");
      assert.match(item.appointment_summary,/^Tech Linh · Gel manicure · Luna Nails · \$40.00$/);
      assert.equal((await preview(4)).appointment_summary,item.appointment_summary);
      assert.equal(await scalar("select title from app_notifications where id=$1",[item.id]),"New booking request");
      await actor(db,3);assert.equal(await preview(4),null);
      assert.equal(await scalar("select has_function_privilege('authenticated','notification_booking_copy(public.app_notifications,boolean)','execute')"),false);
    });
    await t.test("last-moment private switch redacts the actual claimed alert",async()=>{
      const claimed=(await db.query("select * from claim_notification_deliveries(20,'production')")).rows[0];
      assert.equal(claimed.title,"New booking · Tech Linh");
      await set(4,{preview_mode:"private"});
      const prepared=await scalar("select prepare_notification_delivery($1,$2)",[claimed.id,claimed.claim_id]);
      assert.equal(prepared.body,"You have a new notification.");assert.equal(prepared.title,"Reylumi");
      assert.equal(prepared.notification_id,await notice(4));
      await scalar("select finish_notification_delivery($1,$2,'accepted','provider-accepted',false)",[claimed.id,claimed.claim_id]);
      await set(4,{preview_mode:"detail"});
      assert.equal((await push(4)).body,"Emma · Dec 26, 2:30 PM\nGel manicure · Pending");
    });
    await t.test("Vietnamese follows valid salon consent and expires with it",async()=>{
      await db.exec(`insert into vietnamese_plugin_subscriptions values('@10',true,now()+interval '1 day',null,'@81','@82',true);
        insert into salon_language_choices values('@4','@10','vi','@81');`.replace(/@(\d+)/g,(_,n)=>id(+n)));
      assert.deepEqual(await push(4),{title:"Lịch mới · Thợ Linh",body:"Khách Emma · 14:30, 26/12\nGel manicure · Chờ duyệt"});
      await db.exec("update vietnamese_plugin_subscriptions set trial_ends_at=now()-interval '1 hour'");
      assert.equal((await push(4)).title,"New booking · Tech Linh");
    });
    await t.test("unscheduled line, two staff, duplicate assignments, cancelled lines and personal start",async()=>{
      await db.exec("update booking_lines set assigned_staff_id=null");
      assert.match((await push(4)).title,/Unassigned/);
      await db.exec(`update bookings set staff_id='@30';update booking_lines set assigned_staff_id='@30';
       insert into booking_lines(id,salon_id,booking_id,assigned_staff_id,line_total,display_order,scheduled_start_at,service_name_snapshot,line_type) values
        ('@51','@10','@40','@31',45,2,'2099-12-26T21:00:00Z','Pedicure','service'),
        ('@52','@10','@40','@30',5,1,'2099-12-26T20:45:00Z','Nail art','add_on');
       select notify_public_booking_created('@40');`.replace(/@(\d+)/g,(_,n)=>id(+n)));
      assert.equal((await push(4)).title,"New booking · Linh & Mai");
      await set(2,{preview_mode:'detail',sensitive_preview:true});
      const alert=await push(2);
      assert.match(alert.body,/3:00 PM/);assert.match(alert.body,/Pedicure/);assert.match(alert.body,/\$45.00/);
      assert.doesNotMatch(JSON.stringify(alert),/Linh|Gel manicure|Nail art|2:30|\$90/);
      const mine=(await feed(db)).items[0];
      assert.equal(mine.appointment_summary,(await preview(2)).appointment_summary);
      assert.doesNotMatch(JSON.stringify(mine),/Linh|Gel manicure|Nail art|2:30|\$90/);
      await db.query("update booking_lines set line_status='cancelled' where assigned_staff_id=$1",[id(30)]);
      assert.equal((await push(4)).title,"New booking · Tech Mai");
      assert.doesNotMatch(JSON.stringify(await push(1)),/Emma|Linh|Mai|manicure|Pedicure/);
      await db.exec("update booking_lines set line_status='scheduled'");
    });
    await t.test("old and partial bookings, automatic assignment, three techs and different recipient zone",async()=>{
      await db.exec("begin");
      try {
        await set(4,{preview_mode:"compact",time_zone:"America/Los_Angeles"});
        await db.exec("update bookings set auto_assigned=true");
        assert.match((await push(4)).body,/UTC-06:00 · Pending · Auto-assigned/);
        await db.exec(`insert into staff(id,salon_id,display_name,is_active) values('@32','@10','Ivy',true);
          insert into booking_lines(id,salon_id,booking_id,assigned_staff_id,line_total,display_order,scheduled_start_at,service_name_snapshot)
          values('@53','@10','@40','@32',15,3,'2099-12-26T22:00:00Z','Art');`.replace(/@(\d+)/g,(_,n)=>id(+n)));
        assert.equal((await push(4)).title,"New booking · Linh + 2 more");
        await db.exec("update booking_lines set assigned_staff_id=null where display_order=3");
        assert.match((await push(4)).body,/Pending · Partly assigned/);
        await db.exec("delete from booking_lines");
        assert.equal((await push(4)).title,"New booking · Tech Linh");
        await db.exec("update staff set is_active=false");
        assert.equal((await push(4)).title,"New booking · Check assignment");
      } finally {await db.exec("rollback")}
    });
    await t.test("a removed employee gets only the old date, a customer gets public staff only",async()=>{
      await db.exec("begin");
      try {
        await set(3,{preview_mode:"detail"});
        const render=(kind,user,event)=>scalar(`select notification_booking_copy(
         jsonb_populate_record(n,jsonb_build_object('notification_type','booking_change','recipient_kind',$1::text,
         'recipient_user_id',$2::uuid,'event_key',$3::text,'href','/staff/appointments?date=2099-12-18')),true)
         from app_notifications n where notification_type='public_booking_created' limit 1`,[kind,id(user),event]);
        assert.match((await render('customer',3,'update')).body,/Linh & Mai/);
        await db.query("update staff set public_profile_visible=false where id=$1",[id(30)]);
        const customer=await render('customer',3,'update');
        assert.doesNotMatch(customer.body,/Linh|Emma/);assert.match(customer.body,/Mai/);
        const removed=await render('staff',2,'booking-edit:'+id(66)+':staff-removed');
        assert.equal(removed.body,'Luna Nails · 2099-12-18');
        assert.equal(removed.booking_actionable,false);
      } finally {await db.exec("rollback")}
    });
    await t.test("only matching current revisions identify old times, changed staff, services or notes",async()=>{
      await db.exec("begin");
      try {
        await set(3,{preview_mode:"detail"});
        await db.exec("set local time zone 'UTC'");
        await db.query(`insert into booking_edit_revisions
          select $1,b.id,b.salon_id,now(),null,jsonb_build_object('booking',to_jsonb(b),'lines',
            (select jsonb_agg(to_jsonb(l) order by l.display_order,l.id) from booking_lines l where l.booking_id=b.id))
          from bookings b`,[id(67)]);
        const update=async (path,value)=>{
          await db.query("update booking_edit_revisions set before_snapshot=jsonb_set(after_snapshot,$1,to_jsonb($2::text))",[path,value]);
          return scalar(`select notification_booking_copy(jsonb_populate_record(n,
            jsonb_build_object('recipient_kind','customer','recipient_user_id',$1::uuid,'notification_type','booking_change',
            'event_key',$2::text,'title','Your appointment note was updated')),true)
            from app_notifications n where notification_type='public_booking_created' limit 1`,[id(3),'booking-edit:'+id(67)+':customer']);
        };
        const changed=await update('{booking,start_at}','2099-12-26T18:30:00Z');
        assert.equal(changed.title,'Booking rescheduled');
        assert.match(changed.body,/2:30 PM[\s\S]+Previously Dec 26, 12:30 PM/);
        assert.equal((await update('{lines,0,assigned_staff_id}',id(31))).title,'Professional changed');
        assert.equal((await update('{lines,0,service_id}',id(71))).title,'Services changed');
        const note=await update('{booking,public_notes}','secret text');
        assert.equal(note.title,'Booking note updated');assert.doesNotMatch(note.body,/secret/);
        await db.exec("update bookings set start_at=start_at+interval '1 day'");
        const stale=await update('{booking,start_at}','2099-12-26T18:30:00Z');
        assert.equal(stale.title,'Booking updated');assert.doesNotMatch(stale.body,/Previously|12:30/);
      } finally {await db.exec("rollback")}
    });
    await t.test("private customer names, ticket guards and stale-action checks",async()=>{
      await set(4,{sensitive_preview:false});
      await db.exec("update customers set name='Emma 312-555-0199';select set_config('test.manage','no',false)");
      assert.doesNotMatch(JSON.stringify(await push(4)),/312|Emma|\$/);
      assert.equal((await preview(4)).booking_actionable,false);
      await db.query("update bookings set pos_ticket_id=$1",[id(75)]);
      await actor(db,2);assert.equal((await preview(2)).booking_actionable,false);
      assert.equal((await feed(db)).items[0].booking_actionable,false);
      await db.exec("update bookings set pos_ticket_id=null");
    });
    await t.test("morning delivery counts authorized notices and rechecks settings",async()=>{
      await set(4,{preview_mode:'compact',morning_summary:true});
      const nid=await notice(4);
      await db.query("insert into notification_summaries(id,recipient_user_id,quiet_window_end,event_ids) values($1,$2,now(),array[$3::uuid,$4::uuid])",[id(86),id(4),nid,await notice(2)]);
      await db.query("insert into notification_delivery_outbox(recipient_user_id,device_id,device_generation,summary_id,expires_at) select recipient_user_id,id,generation,$1,now()+interval '1 hour' from notification_devices",[id(86)]);
      const rows=(await db.query("select * from claim_notification_deliveries(20,'production')")).rows;
      const entry=rows.find(r=>r.summary_id);
      assert.equal(entry.body,'1 pending booking');
      assert.equal((await scalar("select prepare_notification_delivery($1,$2)",[entry.id,entry.claim_id])).body,entry.body);
      await set(4,{morning_summary:false});
      assert.equal(await scalar("select prepare_notification_delivery($1,$2)",[entry.id,entry.claim_id]),null);
    });
  } finally {await db.close()}
});
