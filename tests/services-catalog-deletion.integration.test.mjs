import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),other=id(2),service=id(3),second=id(4),foreign=id(5),booking=id(6);
test('confirmed bulk catalog deletion retains booked service identity and snapshots, checks scope, and prevents stale reactivation',async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid()returns uuid language sql as $$select '${id(90)}'::uuid$$;
 create function public.user_has_salon_permission(uuid,text[])returns boolean language sql as $$select $1='${salon}'::uuid and current_setting('test.manage',true)='yes'$$;
 create table services(id uuid primary key,salon_id uuid,name text,is_active boolean default true,online_booking_enabled boolean default true,updated_at timestamptz default now());
 create table booking_lines(id uuid primary key,booking_id uuid,salon_id uuid,service_id uuid references services(id) on delete restrict,service_name_snapshot text,unit_price numeric,duration_minutes integer,scheduled_start_at timestamptz);
 create table service_add_on_links(salon_id uuid,parent_service_id uuid references services(id),add_on_service_id uuid references services(id),is_active boolean default true);
 insert into services(id,salon_id,name)values('${service}','${salon}','Spa pedi'),('${second}','${salon}','Wax'),('${foreign}','${other}','Other salon');
 insert into booking_lines values('${id(7)}','${booking}','${salon}','${service}','Spa pedi',40,45,'2099-10-02T14:00:00Z');
 insert into service_add_on_links values('${salon}','${service}','${second}',true);set test.manage='yes';`);
 await db.exec(readFileSync('supabase/migrations/20261129020000_services_catalog_deletion.sql','utf8'));
 const remove=async(ids,confirm=false)=>(await db.query('select delete_services_catalog($1,$2,$3) result',[salon,ids,confirm])).rows[0].result;
 const before=(await db.query('select * from booking_lines')).rows;
 const preview=await remove([service,second]);assert.equal(preview.requires_confirmation,true);assert.equal(preview.booking_count,1);
 assert.equal((await db.query('select count(*) n from services where deleted_at is null')).rows[0].n,3,'preview changes nothing');
 await assert.rejects(remove([service,foreign],true),/unavailable in this salon/);
 assert.equal((await db.query('select count(*) n from services where deleted_at is not null')).rows[0].n,0,'mixed-salon request is atomic');
 await db.exec("set test.manage='no'");await assert.rejects(remove([service],true),/Permission denied/);await db.exec("set test.manage='yes'");
 await assert.rejects(remove([service,service],true),/distinct services/);
 await assert.rejects(remove([],true),/distinct services/);
 await assert.rejects(remove([service,null],true),/distinct services/);
 const result=await remove([service,second],true);assert.equal(result.ok,true);assert.equal(result.deleted_count,2);
 const saved=(await db.query('select * from services where salon_id=$1',[salon])).rows;
 assert.equal(saved.length,2,'reference rows survive deletion from the catalog');
 assert.ok(saved.every(s=>s.deleted_at && !s.is_active && !s.online_booking_enabled));
 assert.deepEqual((await db.query('select * from booking_lines')).rows,before,'booked identity, time, amount and snapshot remain intact');
 assert.equal((await db.query('select is_active from service_add_on_links')).rows[0].is_active,false);
 await assert.rejects(db.query('update services set is_active=true where id=$1',[service]),/deleted/);
 await assert.rejects(db.query('update services set deleted_at=null where id=$1',[service]),/deleted/);
 assert.equal((await db.query('select is_active from services where id=$1',[foreign])).rows[0].is_active,true);
 await db.exec('set role anon');await assert.rejects(remove([foreign],true),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}
});
