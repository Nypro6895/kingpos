import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),parent=id(2),staff=id(3),legacy=id(4),booking=id(5);
const migration=readFileSync('supabase/migrations/20261017194500_service_owned_addon_groups.sql','utf8');
const baseline=readFileSync('supabase/migrations/202607240001_account_salon_baseline.sql','utf8');
const start=baseline.indexOf('create or replace function public.save_service_config_batch(');
const oldSave=baseline.slice(start,baseline.indexOf('$$;',start)+3);

test('grouped add-ons save atomically with the parent, keep old links and enforce single-choice bookings',async()=>{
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
 await db.exec(readFileSync('supabase/migrations/20261129040000_grouped_addon_creation.sql','utf8'));
 const first={service_id:parent,name:'Spa pedi',category:'Pedicure',base_price:40,duration_minutes:45,is_active:true,online_booking_enabled:true,booking_staff_ids:[staff],add_on_service_ids:[legacy],new_add_ons:[
 {name:'Gel',base_price:15,duration_minutes:15,selection_group:'one'},
 {name:'French',base_price:10,duration_minutes:10,selection_group:'one'},
 {name:'Massage',base_price:10,duration_minutes:10,selection_group:'many'},
 {name:'Paraffin',base_price:12,duration_minutes:10,selection_group:'many'}]};
 const save=async configs=>(await db.query('select save_shared_service_config_batch($1,$2) result',[salon,JSON.stringify(configs)])).rows[0].result;
 let result=await save([first]);assert.equal(result.ok,true);assert.deepEqual(result.service_ids,[parent]);
 const extras=(await db.query("select * from services where category='Add-ons' order by name")).rows;
 assert.equal(extras.length,4);assert.equal(extras.find(e=>e.name==='Gel').booking_add_on_group,'one');assert.equal(extras.find(e=>e.name==='Massage').booking_add_on_group,'many');
 assert.ok(extras.every(e=>e.booking_parent_service_id===null),'shared extras remain reusable');
 const assignments=(await db.query('select * from staff_service_assignments where service_id=any($1)',[extras.map(e=>e.id)])).rows;
 assert.equal(assignments.length,4);assert.ok(assignments.every(a=>a.staff_id===staff&&a.online_bookable));
 assert.equal((await db.query('select count(*)::int n from service_add_on_links where parent_service_id=$1 and is_active',[parent])).rows[0].n,5,'old normal-service link is retained with four new extras');
 assert.equal((await db.query('select booking_add_on_group from services where id=$1',[legacy])).rows[0].booking_add_on_group,null,'existing normal service is not reclassified');
 assert.equal((await db.query('select custom_price from staff_service_assignments where service_id=$1',[parent])).rows[0].custom_price,'42','parent override retained');
 const byName=Object.fromEntries(extras.map(e=>[e.name,e.id]));
 const line=(sid,type='add_on',parentLine=id(70))=>db.query('insert into booking_lines(id,booking_id,salon_id,service_id,line_type,parent_booking_line_id,assigned_staff_id,unit_price,duration_minutes,display_order)values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,0,1,1)',[booking,salon,sid,type,parentLine,staff]);
 await db.query("insert into booking_lines(id,booking_id,salon_id,service_id,line_type,assigned_staff_id,unit_price,duration_minutes,display_order)values($1,$2,$3,$4,'service',$5,40,45,0)",[id(70),booking,salon,parent,staff]);
 await line(byName.Gel);await assert.rejects(line(byName.French),/at most one/);await line(byName.Massage);await line(byName.Paraffin);
 assert.equal((await db.query('select count(*)::int n from booking_lines')).rows[0].n,4,'one single-choice plus two multiple-choice extras');
 const totalBefore=(await db.query('select count(*)::int n from services')).rows[0].n;
 await assert.rejects(save([{...first,name:'Wrong change',new_add_ons:[{name:'Would be orphan',base_price:1,duration_minutes:5,selection_group:'one'},{name:'Bad',base_price:1,duration_minutes:5,selection_group:'invalid'}]}]),/Invalid add-on/);
 assert.equal((await db.query('select count(*)::int n from services')).rows[0].n,totalBefore,'invalid later item rolls back earlier child creation');
 assert.equal((await db.query('select name from services where id=$1',[parent])).rows[0].name,'Spa pedi');
 await assert.rejects(save([{...first,service_id:id(999),new_add_ons:[{name:'Orphan',base_price:1,duration_minutes:5,selection_group:'many'}]}]),/does not belong/);
 assert.equal((await db.query('select count(*)::int n from services')).rows[0].n,totalBefore,'invalid parent rolls back new child');
 const allLinks=[legacy,...extras.map(e=>e.id)];await save([{...first,new_add_ons:undefined,add_on_service_ids:allLinks}]);
 assert.equal((await db.query('select count(*)::int n from services')).rows[0].n,totalBefore,'legacy save does not clone extras or reset their groups');
 assert.equal((await db.query('select booking_add_on_group from services where id=$1',[byName.Gel])).rows[0].booking_add_on_group,'one');
 await db.exec('set role anon');await assert.rejects(save([first]),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});
