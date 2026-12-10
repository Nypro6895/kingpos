import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),parent=id(2),staff=id(3),legacy=id(4);
const migration=readFileSync('supabase/migrations/20261017194500_service_owned_addon_groups.sql','utf8');
const baseline=readFileSync('supabase/migrations/202607240001_account_salon_baseline.sql','utf8');
const start=baseline.indexOf('create or replace function public.save_service_config_batch(');
const oldSave=baseline.slice(start,baseline.indexOf('$$;',start)+3);

test('shared services link safely and save grouped extras with booking order',async()=>{
 const db=new PGlite();try{
    await db.exec(`create role anon;create role authenticated;
      create table locations(id uuid primary key);
      create table services(id uuid primary key default gen_random_uuid(),salon_id uuid,name text not null,category text,base_price numeric default 0,duration_minutes integer default 30,description text,is_active boolean default true,online_booking_enabled boolean default true,created_at timestamptz default now());
      create table service_add_on_links(id uuid default gen_random_uuid(),salon_id uuid,parent_service_id uuid,add_on_service_id uuid,display_order integer,is_active boolean,unique(parent_service_id,add_on_service_id));
      create table staff_service_assignments(salon_id uuid,staff_id uuid,service_id uuid,is_active boolean,online_bookable boolean,custom_price numeric,custom_duration_minutes integer,effective_start_date date,effective_end_date date,unique(staff_id,service_id));
      create table booking_lines(id uuid primary key default gen_random_uuid(),booking_id uuid,salon_id uuid,service_id uuid,line_type text,parent_booking_line_id uuid,assigned_staff_id uuid,unit_price numeric,quantity integer default 1,line_total numeric,duration_minutes integer,display_order integer,line_status text default 'scheduled');
      create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select true$$;
      create function salon_profile_public_salon_exists(uuid) returns boolean language sql as $$select true$$;
      insert into services(id,salon_id,name,category,base_price,duration_minutes) values('${parent}','${salon}','Spa pedi','Pedicure',40,45),('${legacy}','${salon}','Legacy gel','Pedicure',15,15);
      insert into staff_service_assignments values('${salon}','${staff}','${parent}',true,true,42,50,'2026-01-01','2027-12-31'),('${salon}','${staff}','${legacy}',true,true,16,17,null,null);`);
    await db.exec(oldSave);
    await db.exec(migration);


 await db.exec(readFileSync('supabase/migrations/20261128233000_shared_category_addons.sql','utf8'));
 await db.exec(`create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
 create function get_pos_portable_desk_data(uuid,text,date) returns jsonb language sql as $$select coalesce(jsonb_agg(jsonb_build_object('base_price', services.base_price)),'[]') from services$$;`);
 await db.exec(`create function get_pos_portable_reference_data(uuid,text) returns jsonb language sql as $$select coalesce(jsonb_agg(jsonb_build_object('base_price', services.base_price)),'[]') from services$$;create function get_pos_workspace_catalog(uuid,text) returns jsonb language sql as $$select coalesce(jsonb_agg(jsonb_build_object('base_price',base_price)),'[]') from services$$;`);
 await db.exec(readFileSync('supabase/migrations/20261129001000_service_photos_starting_price.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261129002000_shared_service_addon_cycles.sql','utf8'));
 const first={service_id:parent,name:'Spa pedi',category:'Pedicure',base_price:40,duration_minutes:45,is_active:true,online_booking_enabled:true,booking_staff_ids:[staff],add_on_service_ids:[legacy]};
 const save=configs=>db.query('select save_shared_service_config_batch($1,$2)',[salon,JSON.stringify(configs)]);
 await save([first]);assert.equal((await db.query('select count(*)::int n from services')).rows[0].n,2,'ordinary service reused, not cloned');
 const second={...first,service_id:legacy,name:'Manicure',category:'Nails',add_on_service_ids:[parent]};
 await assert.rejects(save([second]),/cycle/);assert.equal((await db.query('select name from services where id=$1',[legacy])).rows[0].name,'Legacy gel','failed graph rolls back service changes');
 await assert.rejects(save([{...first,add_on_service_ids:[parent]}]),/cycle/);
 await save([{...first,add_on_service_ids:[]},second]);assert.equal((await db.query('select count(*)::int n from service_add_on_links where parent_service_id=$1 and add_on_service_id=$2',[legacy,parent])).rows[0].n,1,'valid final batch can reverse an edge atomically');


 // Exercise the actual grouped-save and order RPCs in one database transaction.
 await db.exec("alter table services add column deleted_at timestamptz");
 await db.query("insert into locations values ($1)", [salon]);
 for (const file of ["20261129040000_grouped_addon_creation.sql", "20261130150000_service_booking_order.sql"]) {
   await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
 }
 const order = async () => (await db.query(`
   select id as "serviceId", nullif(btrim(category),'') as category,
     booking_category_order as "categoryOrder", booking_service_order as "serviceOrder"
   from services where salon_id=$1 and booking_parent_service_id is null and deleted_at is null order by id
 `, [salon])).rows;
 const orderedSave = (expected, positions, configs = []) =>
   db.query("select save_service_workspace($1,$2,$3,$4) as result",
     [salon, JSON.stringify(configs), JSON.stringify(expected), JSON.stringify(positions)]);
 const getItem = async (recordId) => (await db.query("select * from services where id=$1", [recordId])).rows[0];
 const titles = async () => (await db.query("select name from services order by name")).rows.map(row => row.name);

 const original = await order();
 const positions = [
   { serviceId: parent, category: "Spa", categoryOrder: 0, serviceOrder: 0 },
   { serviceId: legacy, category: "Nails", categoryOrder: 1, serviceOrder: 0 },
 ];
 const moved = { ...first, category: "Spa", add_on_service_ids: [], new_add_ons: [
   { name: "Hot towel", selection_group: "one", base_price: 5, duration_minutes: 10 },
   { name: "Massage", selection_group: "many", base_price: 10, duration_minutes: 15 },
 ] };
 await assert.rejects(orderedSave(original, positions, [moved]), /Service order must include every current main service exactly once/);
 assert.equal((await getItem(parent)).category, "Pedicure");
 assert.deepEqual(await titles(), ["Manicure", "Spa pedi"]);

 await db.exec(readFileSync("supabase/migrations/20261210180000_service_order_grouped_addons_atomic.sql", "utf8"));
 const unchangedContract = { ok: true, service_ids: [parent] };
 const { rows: [saved] } = await orderedSave(original, positions, [moved]);
 assert.deepEqual(saved.result, unchangedContract);
 const extras = (await db.query(`
   select name, booking_add_on_group, booking_category_order, booking_service_order, booking_parent_service_id
   from services where category='Add-ons' order by booking_service_order
 `)).rows;
 assert.deepEqual(extras.map(Object.values), [
   ["Hot towel", "one", 2, 0, null],
   ["Massage", "many", 2, 1, null],
 ]);
 assert.equal((await getItem(parent)).category, "Spa");
 assert.equal((await db.query("select count(*)::int n from service_add_on_links where parent_service_id=$1 and is_active", [parent])).rows[0].n, 2);

 // A stale snapshot and an invalid proposed set both leave the whole save untouched.
 const afterSave = await order();
 const draft = { ...moved, name: "Unexpected rename", new_add_ons: [
   { name: "Never created", selection_group: "one", base_price: 0, duration_minutes: 5 },
 ] };
 await assert.rejects(orderedSave(original, positions, [draft]), /Service order changed in another session/);
 await assert.rejects(orderedSave(afterSave, afterSave.slice(1), [draft]), /Service order must include every current main service exactly once/);
 assert.equal((await getItem(parent)).name, "Spa pedi");
 assert.deepEqual(await order(), afterSave);
 assert.equal((await titles()).includes("Never created"), false);

 // Append later extras inside the existing Add-ons category; old public callers
 // keep the same response shape and cannot execute the private helper.
 const existingExtraIds = afterSave.filter(item => item.category === "Add-ons").map(item => item.serviceId);
 const additional = { ...moved, add_on_service_ids: existingExtraIds, new_add_ons: [
   { name: "Polish", selection_group: "many", base_price: 0, duration_minutes: 5 },
 ] };
 assert.deepEqual((await orderedSave(afterSave, afterSave, [additional])).rows[0].result, unchangedContract);
 const newId = (await db.query("select id from services where name='Polish'")).rows[0].id;
 assert.equal((await getItem(newId)).booking_service_order, 2);
 assert.equal((await getItem(newId)).booking_category_order, 2);
 assert.deepEqual((await save([{ ...additional, add_on_service_ids: [...existingExtraIds, newId], new_add_ons: [] }])).rows[0].save_shared_service_config_batch, unchangedContract);
 assert.equal((await db.query(`
   select has_function_privilege('authenticated', 'save_shared_service_config_batch_result(uuid,jsonb)', 'execute') as expose
 `)).rows[0].expose, false);

 const emptySalon = id(50);
 await db.query("insert into locations values ($1)", [emptySalon]);
 assert.deepEqual((await db.query("select save_service_workspace($1,'[]','[]','[]') as result", [emptySalon])).rows[0].result,
   { ok: true, service_ids: [] });
 }finally{await db.close();}
});
