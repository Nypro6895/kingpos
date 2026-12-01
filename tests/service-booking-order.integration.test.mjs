import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const salon=id(1),other=id(2),mani=id(3),full=id(4),pedi=id(5),extra=id(6),staff=id(7);
const baseline=readFileSync('supabase/migrations/202607240001_account_salon_baseline.sql','utf8');
const start=baseline.indexOf('create or replace function public.save_service_config_batch(');
const saveConfig=baseline.slice(start,baseline.indexOf('$$;',start)+3);
async function fixture(){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;
    create table locations(id uuid primary key);
    create table services(id uuid primary key default gen_random_uuid(),salon_id uuid,name text not null,category text,base_price numeric default 0,duration_minutes integer default 30,description text,is_active boolean default true,online_booking_enabled boolean default true,created_at timestamptz default now(),deleted_at timestamptz);
    create table service_add_on_links(id uuid default gen_random_uuid(),salon_id uuid,parent_service_id uuid,add_on_service_id uuid,display_order integer,is_active boolean,unique(parent_service_id,add_on_service_id));
    create table staff_service_assignments(salon_id uuid,staff_id uuid,service_id uuid,is_active boolean,online_bookable boolean,custom_price numeric,custom_duration_minutes integer,effective_start_date date,effective_end_date date,unique(staff_id,service_id));
    create table booking_lines(id uuid primary key default gen_random_uuid(),booking_id uuid,salon_id uuid,service_id uuid,line_type text,parent_booking_line_id uuid,assigned_staff_id uuid,unit_price numeric,quantity integer default 1,line_total numeric,duration_minutes integer,display_order integer,line_status text default 'scheduled');
    create function user_has_salon_permission(uuid,text[]) returns boolean language sql as $$select coalesce(current_setting('test.manage',true),'yes') <> 'no'$$;
    create function salon_profile_public_salon_exists(uuid) returns boolean language sql as $$select true$$;
    insert into locations values('${salon}'),('${other}');
    insert into services(id,salon_id,name,category,base_price,duration_minutes) values('${mani}','${salon}','Manicure','NAILS',25,25),('${full}','${salon}','Full Set','NAILS',40,45),('${pedi}','${salon}','Express Pedicure','PEDICURE',25,25),('${id(8)}','${other}','Other salon','NAILS',99,60);
    insert into staff_service_assignments values('${salon}','${staff}','${mani}',true,true,29,27,null,null);
    create table booking_history(service_id uuid,price numeric,duration integer);
    insert into booking_history values('${mani}',25,25);`);
  await db.exec(saveConfig);
  await db.exec(readFileSync('supabase/migrations/20261017194500_service_owned_addon_groups.sql','utf8'));
  await db.exec(`insert into services(id,salon_id,name,booking_parent_service_id,booking_add_on_group,base_price,duration_minutes) values('${extra}','${salon}','Gel polish','${mani}','one',10,10);
    insert into service_add_on_links values(gen_random_uuid(),'${salon}','${mani}','${extra}',1,true);`);
  const shared=readFileSync('supabase/migrations/20261128233000_shared_category_addons.sql','utf8');
  const sharedStart=shared.indexOf('create or replace function public.save_shared_service_config_batch');
  await db.exec(shared.slice(sharedStart,shared.indexOf('end $$;',sharedStart)+7));
  await db.exec(readFileSync('supabase/migrations/20261130150000_service_booking_order.sql','utf8'));
  return db;
}
async function snapshot(db){return (await db.query(`select coalesce(jsonb_agg(jsonb_build_object('serviceId',id,'category',category,'categoryOrder',booking_category_order,'serviceOrder',booking_service_order) order by id),'[]') value from services where salon_id=$1 and booking_parent_service_id is null`,[salon])).rows[0].value;}
const next=()=>[{serviceId:pedi,category:'PEDICURE',categoryOrder:0,serviceOrder:0},{serviceId:full,category:'NAILS',categoryOrder:1,serviceOrder:0},{serviceId:mani,category:'NAILS',categoryOrder:1,serviceOrder:1}];
const config=()=>({service_id:mani,name:'Manicure',category:'PEDICURE',base_price:25,duration_minutes:25,is_active:true,online_booking_enabled:true,booking_staff_ids:[staff],add_on_service_ids:[]});
const save=(db,expected,order,configs=[])=>db.query('select save_service_workspace($1,$2,$3,$4) result',[salon,JSON.stringify(configs),JSON.stringify(expected),JSON.stringify(order)]);

test('reorder preserves original service values, staff overrides, add-ons and booking history; public row payload includes positions',async()=>{
  const db=await fixture();try{
    const before=(await db.query('select to_jsonb(s)-\'booking_category_order\'-\'booking_service_order\' data from services s order by id')).rows;
    await save(db,await snapshot(db),next());
    assert.deepEqual((await db.query('select to_jsonb(s)-\'booking_category_order\'-\'booking_service_order\' data from services s order by id')).rows,before);
    assert.equal((await db.query('select custom_price from staff_service_assignments')).rows[0].custom_price,'29');
    assert.equal((await db.query('select count(*)::int n from service_add_on_links')).rows[0].n,1);
    assert.equal((await db.query('select price from booking_history')).rows[0].price,'25');
    const payload=(await db.query(`select jsonb_agg(to_jsonb(services) order by name) services from services where salon_id=$1 and is_active and online_booking_enabled`,[salon])).rows[0].services;
    assert.equal(payload.find(s=>s.id===pedi).booking_category_order,0);
    assert.equal(payload.find(s=>s.id===extra).booking_category_order,null);
  }finally{await db.close();}
});

test('category changes and order commit atomically; stale, foreign, missing, duplicate and invalid positions roll back',async()=>{
  const db=await fixture();try{
    const original=await snapshot(db);
    const moved=next().map(row=>row.serviceId===mani?{...row,category:'PEDICURE',categoryOrder:0,serviceOrder:1}:row);
    await assert.rejects(save(db,original,moved.map(row=>({...row,serviceId:row.serviceId===full?id(8):row.serviceId})),[config()]));
    assert.deepEqual(await snapshot(db),original,'failed order also rolls back category edit');
    for(const malformed of [next().slice(1),[next()[0],next()[0],next()[2]],next().map(row=>({...row,serviceOrder:-1})),next().map(row=>({...row,serviceOrder:0.5})),next().map(row=>({...row,categoryOrder:0}))]){
      await assert.rejects(save(db,original,malformed));assert.deepEqual(await snapshot(db),original);
    }
    await save(db,original,moved,[config()]);
    const after=await snapshot(db);assert.equal(after.find(row=>row.serviceId===mani).category,'PEDICURE');
    await assert.rejects(save(db,original,next()),/another session/);
    assert.deepEqual(await snapshot(db),after);
    await db.exec("set test.manage='no'");await assert.rejects(save(db,after,moved),/Not allowed/);
    assert.deepEqual(await snapshot(db),after);
    assert.equal((await db.query("select has_function_privilege('anon','save_service_workspace(uuid,jsonb,jsonb,jsonb)','execute') allowed")).rows[0].allowed,false);
  }finally{await db.close();}
});

test('shared add-ons participate in the complete catalog order without losing their links',async()=>{
  const db=await fixture();try{
    await db.exec(`alter table services drop constraint services_owned_addon_group; update services set category='Add-ons',booking_parent_service_id=null where id='${extra}'`);
    const order=[...next(),{serviceId:extra,category:'Add-ons',categoryOrder:2,serviceOrder:0}];
    await save(db,await snapshot(db),order,[{...config(),category:'NAILS',add_on_service_ids:[extra]}]);
    assert.equal((await snapshot(db)).find(row=>row.serviceId===extra).categoryOrder,2);
    assert.equal((await db.query('select count(*)::int n from service_add_on_links')).rows[0].n,1);
    assert.equal((await db.query('select count(*)::int n from services where id=$1',[extra])).rows[0].n,1);
  }finally{await db.close();}
});
