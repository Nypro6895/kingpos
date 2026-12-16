import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration='supabase/migrations/20261216020000_booking_beauty_profile_batch.sql';
const scalar=async(db,query,args=[])=>Object.values((await db.query(query,args)).rows[0])[0];
async function fixture(){
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;
   create table customers(id uuid primary key,location_id uuid,customer_user_id uuid);
   create table users(id uuid primary key,display_name text,first_name text,last_name text,avatar_url text,status text);
   create table beauty_profiles(id uuid primary key,user_id uuid,bio text,cover_media_path text,visibility text,created_at timestamptz,updated_at timestamptz);
   create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
   create function user_has_salon_permission(salon uuid,permissions text[]) returns boolean language sql stable as $$select current_public_user_id()='${id(1)}'::uuid and salon='${id(10)}'::uuid and 'customers.view'=any(permissions) and current_setting('test.permission',true) is distinct from 'off'$$;
   select set_config('test.actor','${id(1)}',false);
   insert into users(id,display_name,status) values('${id(20)}','Public customer','active'),('${id(21)}','Private customer','active'),('${id(22)}','No profile','active'),('${id(23)}','Inactive customer','disabled');
   insert into customers values('${id(30)}','${id(10)}','${id(20)}'),('${id(31)}','${id(10)}','${id(21)}'),('${id(32)}','${id(10)}','${id(22)}'),('${id(33)}','${id(10)}',null),('${id(34)}','${id(10)}','${id(23)}'),('${id(35)}','${id(11)}','${id(20)}');
   insert into beauty_profiles values('${id(40)}','${id(20)}','Public biography','public-cover','public',now(),now()),('${id(41)}','${id(21)}','Secret private biography','secret-private-cover','self',now(),now()),('${id(43)}','${id(23)}','Inactive biography','inactive-cover','public',now(),now());
  `);
  const source=readFileSync('supabase/migrations/202608140004_beauty_customer_profile_state.sql','utf8'),start=source.indexOf('create or replace function public.resolve_beauty_profile_for_salon_customer('),end=source.indexOf('create or replace function public.list_beauty_timeline_for_salon_customer(',start);
  await db.exec(source.slice(start,end));
  await db.exec('revoke all on function resolve_beauty_profile_for_salon_customer(uuid,uuid) from public,anon;grant execute on function resolve_beauty_profile_for_salon_customer(uuid,uuid) to authenticated;grant execute on function current_public_user_id(),user_has_salon_permission(uuid,text[]) to authenticated;');
  await db.exec(readFileSync(migration,'utf8'));return db;
 }catch(error){await db.close();throw error;}
}
const batch=(db,ids,salon=id(10))=>db.query('select * from resolve_beauty_profiles_for_salon_customers($1,$2)',[salon,ids]);

test('batch delegates the actual existing customer resolver without changing profile/privacy results',async()=>{
 const db=await fixture();try{
  const ids=[30,31,32,33,34,35,99].map(id),expected=new Map();
  for(const customer of ids)expected.set(customer,await scalar(db,'select resolve_beauty_profile_for_salon_customer($1,$2)',[id(10),customer]));
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from beauty_profiles'),/permission denied/);
  const result=await batch(db,ids);
  assert.deepEqual(new Map(result.rows.map(row=>[row.customer_id,row.payload])),expected);
  const privateResult=result.rows.find(row=>row.customer_id===id(31)).payload;
  assert.equal(privateResult.state,'private');assert.equal(privateResult.profile.bio,null);assert.equal(privateResult.profile.coverMediaPath,null);
  assert.ok(!JSON.stringify(result.rows).includes('Secret private biography'));assert.ok(!JSON.stringify(result.rows).includes('secret-private-cover'));
  assert.equal(result.rows.find(row=>row.customer_id===id(35)).payload.code,'not_found');
 }finally{await db.close();}
});
test('signed-out/revoked/unrelated salon callers receive the exact existing per-customer denial',async()=>{
 const db=await fixture();try{
  for(const [actor,permission,salon]of[['','on',id(10)],[id(2),'on',id(10)],[id(1),'off',id(10)],[id(1),'on',id(11)]]){
   await db.query("select set_config('test.actor',$1,false),set_config('test.permission',$2,false)",[actor,permission]);
   const expected=await scalar(db,'select resolve_beauty_profile_for_salon_customer($1,$2)',[salon,id(30)]);
   const row=(await batch(db,[id(30)],salon)).rows[0];assert.deepEqual(row.payload,expected);assert.equal(row.payload.profile,undefined);
  }
 }finally{await db.close();}
});
test('input is bounded and deduplicated while authenticated-only invoker ACL stays narrow',async()=>{
 const db=await fixture();try{
  assert.equal((await batch(db,[id(30),null,id(30),id(31)])).rows.length,2);assert.equal((await batch(db,[])).rows.length,0);
  await assert.rejects(batch(db,Array.from({length:101},()=>id(30))),/100/);
  assert.equal(await scalar(db,"select prosecdef from pg_proc where oid='resolve_beauty_profiles_for_salon_customers(uuid,uuid[])'::regprocedure"),false);
  for(const role of ['anon','authenticated'])assert.equal(await scalar(db,"select has_function_privilege($1,'resolve_beauty_profiles_for_salon_customers(uuid,uuid[])','EXECUTE')",[role]),role==='authenticated');
  await db.exec('set role anon');await assert.rejects(batch(db,[id(30)]),/permission denied/);
 }finally{await db.close();}
});
test('one row failure becomes unavailable without failing valid siblings or exposing the exception',async()=>{
 const db=await fixture();try{
  const definition=await scalar(db,"select pg_get_functiondef('resolve_beauty_profile_for_salon_customer(uuid,uuid)'::regprocedure)");
  await db.exec(definition.replace('FUNCTION public.resolve_beauty_profile_for_salon_customer(','FUNCTION public.fixture_original_profile_resolver('));
  await db.exec(`create or replace function resolve_beauty_profile_for_salon_customer(p_salon_id uuid,p_customer_id uuid) returns jsonb language plpgsql stable security definer as $$begin if p_customer_id='${id(31)}'::uuid then raise exception 'Synthetic secret customer failure';end if;return fixture_original_profile_resolver(p_salon_id,p_customer_id);end$$;`);
  const result=await batch(db,[id(30),id(31),id(33)]);
  assert.equal(result.rows[0].payload.state,'public');assert.deepEqual(result.rows[1].payload,{ok:false,code:'database_error',state:'unavailable'});assert.equal(result.rows[2].payload.state,'unlinked');
  assert.ok(!JSON.stringify(result.rows).includes('Synthetic secret customer failure'));
 }finally{await db.close();}
});
