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

test('shared add-ons retain IDs/history and link to multiple services without cloning',async()=>{
 const db=new PGlite();try {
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

 const config={service_id:parent,name:'Spa pedi',category:'Pedicure',base_price:40,duration_minutes:45,is_active:true,online_booking_enabled:true,booking_staff_ids:[staff],booking_add_ons:[{name:'Gel',selection_group:'one',base_price:15,duration_minutes:10}]};
 await db.query('select save_owned_service_config_batch($1,$2)',[salon,JSON.stringify([config])]);
 const extra=(await db.query('select * from services where booking_parent_service_id=$1',[parent])).rows[0];
 await db.exec(readFileSync('supabase/migrations/20261128233000_shared_category_addons.sql','utf8'));
 const promoted=(await db.query('select * from services where id=$1',[extra.id])).rows[0];
 assert.equal(promoted.booking_parent_service_id,null);assert.equal(promoted.category,'Add-ons');assert.equal(promoted.booking_add_on_group,'one');
 const save=async(c,target=salon)=>(await db.query('select save_shared_service_config_batch($1,$2) result',[target,JSON.stringify([c])])).rows[0].result;
 const second={...config,service_id:legacy,name:'Manicure',category:'Manicure',add_on_service_ids:[extra.id]};delete second.booking_add_ons;
 assert.equal((await save(second)).ok,true);
 assert.equal((await db.query('select count(*)::int n from services')).rows[0].n,3,'no cloned extra');
 assert.equal((await db.query('select count(*)::int n from service_add_on_links where add_on_service_id=$1',[extra.id])).rows[0].n,2);
 await db.exec(`insert into booking_lines(id,booking_id,salon_id,service_id,line_type,assigned_staff_id,unit_price,line_total,duration_minutes,display_order) values('${id(8)}','${booking}','${salon}','${legacy}','service','${staff}',0,0,1,0)`);
 const add=async(pid=id(8))=>db.query(`insert into booking_lines(booking_id,salon_id,service_id,line_type,parent_booking_line_id,assigned_staff_id,unit_price,line_total,duration_minutes,display_order) values($1,$2,$3,'add_on',$4,$5,0,0,1,1) returning *`,[booking,salon,extra.id,pid,staff]);
 const line=(await add()).rows[0];assert.equal(line.parent_booking_line_id,id(8));assert.equal(line.unit_price,'15');
 await assert.rejects(add(),/duplicate/);
 await assert.rejects(save({...second,booking_add_ons:[]}),/shared add-on IDs/);
 await assert.rejects(save({...second,category:'Add-ons'}),/cannot contain/);
 await assert.rejects(save({...second,add_on_service_ids:[id(99)]}),/this salon/);
 const inactive={...config,add_on_service_ids:[],is_active:false,online_booking_enabled:false};delete inactive.booking_add_ons;
 await save(inactive);
 assert.equal((await db.query('select is_active from services where id=$1',[extra.id])).rows[0].is_active,true,'parent edits do not retire shared extra');
 assert.equal((await db.query('select service_id from booking_lines where id=$1',[line.id])).rows[0].service_id,extra.id,'historical line retains ID');
 assert.equal((await db.query('select count(*)::int n from get_public_salon_profile_services($1)',[salon])).rows[0].n,1,'extra hidden from main menu');
 // Existing permission guard still protects the new RPC.
 await db.exec('create or replace function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select false$$');
 await assert.rejects(save(second),/Not allowed/);
 } finally {await db.close();}
});
