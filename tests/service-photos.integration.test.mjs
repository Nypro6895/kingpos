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

test('service photos and starting prices persist atomically, default off and retain numeric prices',async()=>{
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
 let row=(await db.query('select * from services where id=$1',[parent])).rows[0];assert.equal(row.image_enabled,false);assert.equal(row.price_is_starting,false);
 const image=salon+'/'+id(81)+'.webp';
 const config={service_id:parent,name:'Spa pedi',category:'Pedicure',base_price:40,duration_minutes:45,is_active:true,online_booking_enabled:true,booking_staff_ids:[staff],add_on_service_ids:[],image_enabled:true,image_path:image,price_is_starting:true};
 const save=c=>db.query('select save_shared_service_config_batch($1,$2)',[salon,JSON.stringify([c])]);
 await save(config);row=(await db.query('select * from services where id=$1',[parent])).rows[0];assert.equal(row.image_path,image);assert.equal(row.image_enabled,true);assert.equal(row.price_is_starting,true);assert.equal(row.base_price,'40');
 const portable=(await db.query('select get_pos_portable_desk_data($1,$2,$3) data',[salon,'session','2026-11-28'])).rows[0].data;assert.equal(portable.find(service=>service.image_path===image).image_enabled,true);assert.equal(portable.find(service=>service.image_path===image).price_is_starting,true);
 for(const name of ['get_pos_portable_reference_data','get_pos_workspace_catalog']){const rows=(await db.query('select '+name+'($1,$2) data',[salon,'session'])).rows[0].data;assert.equal(rows.find(row=>row.image_path===image).image_enabled,true);}
 await assert.rejects(save({...config,name:'Invalid change',image_path:id(99)+'/'+id(81)+'.webp'}),/services_image_path_salon/);assert.equal((await db.query('select name from services where id=$1',[parent])).rows[0].name,'Spa pedi','invalid path rolls back full transaction');
 const oldClient={...config};delete oldClient.image_enabled;delete oldClient.image_path;delete oldClient.price_is_starting;await save(oldClient);assert.equal((await db.query('select image_enabled from services where id=$1',[parent])).rows[0].image_enabled,true);
 await save({...config,image_enabled:false});row=(await db.query('select * from services where id=$1',[parent])).rows[0];assert.equal(row.image_enabled,false);assert.equal(row.image_path,image,'off retains uploaded image for reuse');
 await db.exec(`create or replace function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select $1='${salon}'::uuid$$;grant usage on schema storage,public to authenticated;grant select,insert,update,delete on storage.objects to authenticated;set role authenticated;`);await db.query('insert into storage.objects values($1,$2)',['service-images',image]);await assert.rejects(db.query('insert into storage.objects values($1,$2)',['service-images',id(99)+'/'+id(81)+'.webp']),/row-level security/);await db.exec('reset role');
 assert.equal((await db.query("select file_size_limit from storage.buckets where id='service-images'")).rows[0].file_size_limit,61440);
 }finally{await db.close();}
});
