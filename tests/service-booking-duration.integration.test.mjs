import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const salon = id(1), primary = id(2), staff = id(3), other = id(4), booking = id(5);
const baseline = readFileSync("supabase/migrations/202607240001_account_salon_baseline.sql", "utf8");
function routine(name) { const start = baseline.indexOf(`create or replace function public.${name}(`); assert(start >= 0); return baseline.slice(start, baseline.indexOf("$$;", start) + 3); }

test("duration visibility persists through actual shared/grouped/order RPCs without changing scheduling or prices", { timeout: 60000 }, async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;create role authenticated;
      create table locations(id uuid primary key,name text,phone text,address_line1 text,city text,state text);
      create table services(id uuid primary key default gen_random_uuid(),salon_id uuid,name text not null,category text,base_price numeric default 0,duration_minutes integer default 30,description text,is_active boolean default true,online_booking_enabled boolean default true,created_at timestamptz default now(),deleted_at timestamptz);
      create table service_add_on_links(id uuid default gen_random_uuid(),salon_id uuid,parent_service_id uuid,add_on_service_id uuid,display_order integer,is_active boolean,unique(parent_service_id,add_on_service_id));
      create table staff_service_assignments(salon_id uuid,staff_id uuid,service_id uuid,is_active boolean,online_bookable boolean,custom_price numeric,custom_duration_minutes integer,effective_start_date date,effective_end_date date,unique(staff_id,service_id));
      create table staff(id uuid primary key,display_name text);
      create table booking_lines(id uuid primary key default gen_random_uuid(),booking_id uuid,salon_id uuid,service_id uuid,line_type text,parent_booking_line_id uuid,assigned_staff_id uuid,unit_price numeric,quantity integer default 1,line_total numeric,duration_minutes integer,display_order integer,line_status text default 'scheduled',scheduled_start_at timestamptz,scheduled_end_at timestamptz,service_name_snapshot text);
      create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,start_at timestamptz,end_at timestamptz,status text,source text,confirmation_status text,public_notes text,cancelled_at timestamptz,cancellation_reason text,salon_timezone_snapshot text,customer_cancellation_token_hash text);
      create table customers(id uuid primary key,name text,phone text,email text);
      create table booking_settings(salon_id uuid,timezone_iana text);
      create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select coalesce(current_setting('qa.allow',true),'yes') <> 'no' and $1='${salon}'::uuid$$;
      create function salon_profile_public_salon_exists(uuid) returns boolean language sql as $$select coalesce(current_setting('qa.public',true),'yes') <> 'no' and $1='${salon}'::uuid$$;
      insert into locations(id,name) values('${salon}','Synthetic duration salon');
      insert into services(id,salon_id,name,category,base_price,duration_minutes) values('${primary}','${salon}','Spa pedicure','Pedicure',40,45),('${other}','${salon}','Manicure','Manicure',15,15);
      insert into staff values('${staff}','Anna');
      insert into staff_service_assignments values('${salon}','${staff}','${primary}',true,true,42,50,'2026-01-01','2027-12-31');
      insert into customers values('${id(10)}','Synthetic guest','5551234567','guest@example.test');
      insert into bookings values('${booking}','${salon}','${id(10)}','2099-12-14T15:00:00Z','2099-12-14T15:45:00Z','confirmed','public_profile','confirmed',null,null,null,'America/Chicago','synthetic-token');
      insert into booking_lines(id,booking_id,salon_id,service_id,line_type,assigned_staff_id,unit_price,line_total,duration_minutes,display_order,scheduled_start_at,scheduled_end_at,service_name_snapshot) values('${id(11)}','${booking}','${salon}','${primary}','service','${staff}',40,40,45,0,'2099-12-14T15:00:00Z','2099-12-14T15:45:00Z','Spa pedicure');
    `);
    await db.exec(routine("save_service_config_batch"));
    await db.exec(routine("get_public_booking_by_manage_token"));
    await db.exec(readFileSync("supabase/migrations/20261017194500_service_owned_addon_groups.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261128233000_shared_category_addons.sql", "utf8"));
    await db.exec(`create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;`);
    await db.exec(readFileSync("supabase/migrations/20261129001000_service_photos_starting_price.sql", "utf8"));
    for (const name of ["20261129002000_shared_service_addon_cycles.sql", "20261129040000_grouped_addon_creation.sql", "20261130150000_service_booking_order.sql", "20261210180000_service_order_grouped_addons_atomic.sql"]) await db.exec(readFileSync(`supabase/migrations/${name}`, "utf8"));
    const beforeLines = (await db.query("select * from booking_lines")).rows;
    const beforeAssignments = (await db.query("select * from staff_service_assignments")).rows;
    await db.exec(readFileSync("supabase/migrations/20261215161100_service_booking_duration.sql", "utf8"));
    const row = async (service = primary) => (await db.query("select * from services where id=$1", [service])).rows[0];
    const config = { service_id: primary, name: "Spa pedicure", category: "Pedicure", base_price: 40, duration_minutes: 45, is_active: true, online_booking_enabled: true, booking_staff_ids: [staff], add_on_service_ids: [] };
    const save = async value => (await db.query("select save_shared_service_config_batch($1,$2) result", [salon, JSON.stringify([value])])).rows[0].result;
    assert.equal((await row()).show_duration_on_booking, true, "existing records default to visible");
    await save({ ...config, show_duration_on_booking: false });
    assert.equal((await row()).show_duration_on_booking, false);
    assert.equal((await row()).duration_minutes, 45); assert.equal((await row()).base_price, "40");
    assert.deepEqual((await db.query("select * from staff_service_assignments")).rows, beforeAssignments, "custom pricing/duration/effective dates stay intact");
    assert.deepEqual((await db.query("select * from booking_lines")).rows, beforeLines, "historical booking snapshots and times stay intact");
    await save({ ...config, description: "Legacy client edit" });
    assert.equal((await row()).show_duration_on_booking, false, "omitted flag preserves a hidden duration");
    for (const invalid of [null, "false", 0, {}, []]) {
      await assert.rejects(save({ ...config, name: "Must roll back", show_duration_on_booking: invalid }), /visibility must be boolean/);
      assert.equal((await row()).name, "Spa pedicure"); assert.equal((await row()).show_duration_on_booking, false);
    }
    const plain = await save({ ...config, service_id: undefined, name: "New visible service", category: "Manicure" });
    assert.equal((await row(plain.service_ids[0])).show_duration_on_booking, true);
    const hidden = await save({ ...config, service_id: undefined, name: "New hidden service", show_duration_on_booking: false });
    assert.equal((await row(hidden.service_ids[0])).show_duration_on_booking, false);
    await save({ ...config, show_duration_on_booking: false, new_add_ons: [{ name: "Gel extra", selection_group: "many", base_price: 10, duration_minutes: 10 }] });
    const extra = (await db.query("select * from services where category='Add-ons'")).rows[0];
    assert.equal(extra.show_duration_on_booking, true, "grouped add-ons retain their independent default");
    assert.equal((await row()).show_duration_on_booking, false, "grouped normalization preserves the parent setting");
    const orderRows = (await db.query("select * from services order by id")).rows;
    const expected = orderRows.map(service => ({ serviceId: service.id, category: service.category, categoryOrder: service.booking_category_order, serviceOrder: service.booking_service_order }));
    const categories = [...new Set(orderRows.map(service => service.category))];
    const next = orderRows.map(service => ({ serviceId: service.id, category: service.category, categoryOrder: categories.indexOf(service.category), serviceOrder: orderRows.filter(item => item.category === service.category).findIndex(item => item.id === service.id) }));
    await db.query("select save_service_workspace($1,$2,$3,$4)", [salon, JSON.stringify([{ ...config, show_duration_on_booking: true, add_on_service_ids: [extra.id] }]), JSON.stringify(expected), JSON.stringify(next)]);
    assert.equal((await row()).show_duration_on_booking, true, "the ordered save reaches the same private duration writer");
    await save({ ...config, show_duration_on_booking: false, add_on_service_ids: [extra.id] });
    const publicRow = (await db.query("select * from get_public_salon_profile_services_with_duration($1)", [salon])).rows.find(service => service.id === primary);
    assert.equal(publicRow.show_duration_on_booking, false); assert.equal(publicRow.duration_minutes, 45);
    const original = (await db.query("select * from get_public_salon_profile_services($1)", [salon])).rows[0];
    assert.equal(Object.keys(original).length, 6, "old public RPC return shape remains compatible");
    const manage = (await db.query("select get_public_booking_by_manage_token($1) result", ["synthetic-token"])).rows[0].result;
    assert.equal(manage.lines[0].show_duration_on_booking, false); assert.equal(manage.lines[0].duration_minutes, 45);
    assert.equal(Date.parse(manage.booking.start_at), Date.parse("2099-12-14T15:00:00Z")); assert.equal(Date.parse(manage.booking.end_at), Date.parse("2099-12-14T15:45:00Z"));
    assert.equal((await db.query("select get_public_booking_by_manage_token($1) result", ["wrong-token"])).rows[0].result, null, "token authorization stays intact");
    await db.exec("set qa.public='no'");
    assert.equal((await db.query("select * from get_public_salon_profile_services_with_duration($1)", [salon])).rows.length, 0, "unpublished salon duration flag is not exposed");
    await db.exec("set qa.allow='no'");
    await assert.rejects(save({ ...config, show_duration_on_booking: true }), /Not allowed/);
    assert.equal((await row()).show_duration_on_booking, false);
    assert.equal((await db.query("select has_function_privilege('anon','save_shared_service_config_batch(uuid,jsonb)','EXECUTE') allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_function_privilege('authenticated','save_shared_service_config_batch_before_grouped_addons(uuid,jsonb)','EXECUTE') allowed")).rows[0].allowed, false);
    assert.equal((await db.query("select has_function_privilege('anon','get_public_salon_profile_services_with_duration(uuid)','EXECUTE') allowed")).rows[0].allowed, true);
  } finally { await db.close(); }
});
