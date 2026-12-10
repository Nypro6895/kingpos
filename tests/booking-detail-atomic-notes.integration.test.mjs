import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration='supabase/migrations/20261210040000_booking_detail_atomic_notes.sql';
const originalVersion='2026-12-01T12:00:00.000Z';
async function actualFunction(file,name){
 const text=await readFile('supabase/migrations/'+file,'utf8');
 const start=text.search(new RegExp('create(?: or replace)? function public\\.'+name+'\\s*\\(','i'));
 assert.ok(start>=0,'actual canonical function exists');
 const rest=text.slice(start),quote=/\bas\s+(\$[a-z0-9_]*\$)/i.exec(rest);
 assert.ok(quote);const end=rest.indexOf(quote[1],quote.index+quote[0].length);
 return rest.slice(0,end+quote[1].length)+';';
}
async function fixture(){
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create table bookings(id uuid primary key,salon_id uuid not null,start_at timestamptz,end_at timestamptz,status text,confirmation_status text,staff_id uuid,updated_at timestamptz,updated_by_user_id uuid,public_notes text,notes text,internal_notes text,cancellation_reason text,cancelled_at timestamptz,cancelled_by_user_id uuid,no_show_at timestamptz,no_show_by_user_id uuid,no_show_reason text,no_show_kind text);
   create table booking_lines(id uuid primary key,booking_id uuid,salon_id uuid,assigned_staff_id uuid,display_order integer,overbooking_override_reason text,overbooking_override_by_user_id uuid,overbooking_override_at timestamptz);
   create table staff(id uuid primary key,salon_id uuid,is_active boolean);
   create table booking_status_events(id bigint generated always as identity,salon_id uuid,booking_id uuid,event_type text,old_status text,new_status text,actor_user_id uuid,actor_source text,metadata jsonb);
   create table canonical_calls(booking_id uuid,operation text,override_reason text);
   create function current_public_user_id() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
   create function user_has_salon_permission(p_salon uuid,p_permissions text[]) returns boolean language sql stable as $$select current_public_user_id()='${id(1)}'::uuid and p_salon='${id(10)}'::uuid and 'booking.manage'=any(p_permissions) and current_setting('test.manage',true) is distinct from 'off'$$;
   create function salon_is_operational(p_salon uuid) returns boolean language sql stable as $$select current_setting('test.operational',true) is distinct from 'off'$$;
   create function booking_no_show_history(p_salon uuid,p_booking uuid) returns jsonb language sql stable as $$select case when current_setting('test.history',true)='yes' then '[{"fixture":true}]'::jsonb else '[]'::jsonb end$$;
   -- Only the dependency boundaries are doubles. The actual prior save and
   -- no-show wrapper are loaded below and preserve their real guards/updates.
   create function reschedule_canonical_booking(p_booking uuid,p_start timestamptz,p_end timestamptz,p_override text) returns uuid language plpgsql as $$begin
    if current_setting('test.fail_schedule',true)='yes' then raise exception 'Fixture schedule conflict';end if;
    if p_end<=p_start then raise exception 'Invalid schedule';end if;
    if exists(select 1 from bookings where id=p_booking and status in('completed','cancelled','no_show')) then raise exception 'Terminal schedule';end if;
    insert into canonical_calls values(p_booking,'schedule',p_override);
    update bookings set start_at=p_start,end_at=p_end,updated_at=clock_timestamp() where id=p_booking;return p_booking;end$$;
   create function replace_booking_services(p_booking uuid,p_lines jsonb,p_end timestamptz,p_override text) returns uuid language plpgsql as $$begin insert into canonical_calls values(p_booking,'replace',p_override);return p_booking;end$$;
  `);
  await db.exec(await actualFunction('20261105022000_overdue_booking_resolution.sql','save_pos_workspace_booking_before_no_show'));
  await db.exec(await actualFunction('202610010001_booking_no_show_classification.sql','save_pos_workspace_booking'));
  await db.exec('revoke all on function save_pos_workspace_booking(uuid,timestamptz,jsonb) from public,anon;grant execute on function save_pos_workspace_booking(uuid,timestamptz,jsonb) to authenticated;');
  await db.query("select set_config('test.actor',$1,false)",[id(1)]);
  await db.query('insert into staff values($1,$2,true),($3,$2,true),($4,$5,true)',[id(20),id(10),id(21),id(22),id(11)]);
  await db.query("insert into bookings(id,salon_id,start_at,end_at,status,confirmation_status,staff_id,updated_at,public_notes,notes,internal_notes) values($1,$2,'2027-01-10T19:00:00Z','2027-01-10T19:45:00Z','confirmed','confirmed',$3,$4,'Public before','Legacy before','Private before'),($5,$6,'2027-01-10T19:00:00Z','2027-01-10T19:45:00Z','confirmed','confirmed',$7,$4,'Other public','Other legacy','Other private')",[id(30),id(10),id(20),originalVersion,id(31),id(11),id(22)]);
  await db.query('insert into booking_lines values($1,$2,$3,$4,0,null,null,null)',[id(40),id(30),id(10),id(20)]);
  const before=(await db.query('select jsonb_agg(to_jsonb(b) order by id) as data from bookings b')).rows[0].data;
  await db.exec(await readFile(migration,'utf8'));
  assert.deepEqual((await db.query('select jsonb_agg(to_jsonb(b) order by id) as data from bookings b')).rows[0].data,before,'applying migration only changes functions/ACL, never appointment rows');
  return db;
 }catch(error){await db.close();throw error;}
}
const scalar=async(db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const row=async(db,booking=id(30))=>(await db.query('select * from bookings where id=$1',[booking])).rows[0];
const save=(db,changes,expected=originalVersion,booking=id(30))=>scalar(db,'select save_pos_workspace_booking($1,$2,$3)',[booking,expected,changes]);

test('actual canonical save supports bounded atomic notes without leaking note text',{timeout:60000},async t=>{
 await t.test('notes and schedule/staff are one atomic save; version and private audit remain correct',async()=>{
  const db=await fixture();try{
   await save(db,{start_at:'2027-01-10T20:00:00Z',end_at:'2027-01-10T20:45:00Z',assignments:[{bookingLineId:id(40),staffId:id(21)}],public_notes:'  New public  ',internal_notes:'Secret owner memo',override_reason:'fixture valid override'});
   const actual=await row(db);assert.equal(actual.public_notes,'New public');assert.equal(actual.notes,'New public');assert.equal(actual.internal_notes,'Secret owner memo');assert.equal(actual.staff_id,id(21));assert.equal(new Date(actual.start_at).toISOString(),'2027-01-10T20:00:00.000Z');assert.notEqual(new Date(actual.updated_at).toISOString(),originalVersion);
   assert.equal(await scalar(db,'select assigned_staff_id from booking_lines where id=$1',[id(40)]),id(21));
   assert.equal(await scalar(db,"select override_reason from canonical_calls where operation='schedule'"),'fixture valid override');
   const history=await scalar(db,'select jsonb_agg(metadata order by id) from booking_status_events');
   assert.ok(!JSON.stringify(history).includes('Secret owner memo'));assert.ok(!JSON.stringify(history).includes('New public'));
   assert.deepEqual(history.at(-1),{publicNoteChanged:true,internalNoteChanged:true});
  }finally{await db.close();}
 });
 await t.test('omission retains both notes; explicit empty/null clears public legacy fallback',async()=>{
  const db=await fixture();try{
   await save(db,{internal_notes:'Private replacement'});let actual=await row(db);
   assert.equal(actual.public_notes,'Public before');assert.equal(actual.notes,'Legacy before');assert.equal(actual.internal_notes,'Private replacement');
   await save(db,{public_notes:'   ',internal_notes:null},actual.updated_at);actual=await row(db);
   assert.equal(actual.public_notes,null);assert.equal(actual.notes,null);assert.equal(actual.internal_notes,null);
  }finally{await db.close();}
 });
 await t.test('invalid type or length is rejected before any canonical mutation',async()=>{
  const db=await fixture();try{
   const before=await row(db);
   for(const change of [{public_notes:[]},{internal_notes:12},{internal_notes:'x'.repeat(2001)}])await assert.rejects(save(db,{...change,start_at:'2027-01-10T20:00:00Z',end_at:'2027-01-10T20:45:00Z'}),/2,000/);
   assert.deepEqual(await row(db),before);assert.equal(await scalar(db,'select count(*)::int from canonical_calls'),0);
  }finally{await db.close();}
 });
 await t.test('note failure rolls back delegated schedule and all history in the same statement',async()=>{
  const db=await fixture();try{
   await db.exec("alter table bookings add constraint fixture_note_check check(internal_notes is distinct from 'Fixture rejected note')");const before=await row(db);
   await assert.rejects(save(db,{start_at:'2027-01-10T20:00:00Z',end_at:'2027-01-10T20:45:00Z',internal_notes:'Fixture rejected note'}),/fixture_note_check/);
   assert.deepEqual(await row(db),before);assert.equal(await scalar(db,'select count(*)::int from canonical_calls'),0);assert.equal(await scalar(db,'select count(*)::int from booking_status_events'),0);
  }finally{await db.close();}
 });
 await t.test('canonical schedule failure rolls back notes and reassignment',async()=>{
  const db=await fixture();try{
   await db.exec("select set_config('test.fail_schedule','yes',false)");const before=await row(db);
   await assert.rejects(save(db,{start_at:'2027-01-10T20:00:00Z',end_at:'2027-01-10T20:45:00Z',assignments:[{bookingLineId:id(40),staffId:id(21)}],public_notes:'never saved'}),/schedule conflict/);
   assert.deepEqual(await row(db),before);assert.equal(await scalar(db,'select assigned_staff_id from booking_lines'),id(20));
  }finally{await db.close();}
 });
 await t.test('stale version, another person, another salon and view-only access remain denied',async()=>{
  const db=await fixture();try{
   const before=await row(db);await assert.rejects(save(db,{internal_notes:'bad'},'2020-01-01T00:00:00Z'),/changed on another screen/);
   await db.query("select set_config('test.actor',$1,false)",[id(2)]);await assert.rejects(save(db,{internal_notes:'bad'}),/Not authorized/);
   await db.query("select set_config('test.actor',$1,false)",[id(1)]);await assert.rejects(save(db,{internal_notes:'bad'},originalVersion,id(31)),/Not authorized/);
   await db.exec("select set_config('test.manage','off',false)");await assert.rejects(save(db,{internal_notes:'bad'}),/Not authorized/);assert.deepEqual(await row(db),before);
  }finally{await db.close();}
 });
 await t.test('inactive salon and terminal notes remain blocked',async()=>{
  const db=await fixture();try{
   await db.exec("select set_config('test.operational','off',false)");await assert.rejects(save(db,{public_notes:'no'}),/not active/);
   await db.exec("select set_config('test.operational','on',false)");
   for(const status of ['completed','cancelled','no_show']){await db.query('update bookings set status=$1 where id=$2',[status,id(30)]);await assert.rejects(save(db,{public_notes:'no'}),/no longer be edited/);}
  }finally{await db.close();}
 });
 await t.test('read-only transactions cannot use the definer function to save notes',async()=>{
  const db=await fixture();try{
   const before=await row(db);await db.exec('begin read only');
   try{await assert.rejects(save(db,{internal_notes:'must not write'}),/read-only transaction/);}finally{await db.exec('rollback');}
   assert.deepEqual(await row(db),before);assert.equal(await scalar(db,'select count(*)::int from booking_status_events'),0);
  }finally{await db.close();}
 });
 await t.test('no-show review/classification and canonical assignment guards survive',async()=>{
  const db=await fixture();try{
   await db.exec("select set_config('test.history','yes',false);update bookings set status='pending' where id='"+id(30)+"'");
   await assert.rejects(save(db,{command:'confirm',internal_notes:'blocked'}),/no-show history/);assert.equal((await row(db)).internal_notes,'Private before');
   await save(db,{command:'confirm',acknowledge_no_show:true,internal_notes:'allowed'});const current=await row(db);
   await assert.rejects(save(db,{assignments:[{bookingLineId:id(40),staffId:id(22)}],public_notes:'bad'},current.updated_at),/current salon professional/);
   await save(db,{command:'mark_no_show_excused',reason:'fixture legitimate reason'},current.updated_at);const classified=await row(db);assert.equal(classified.no_show_kind,'excused');assert.equal(classified.status,'no_show');
   await assert.rejects(save(db,{command:'mark_no_show',internal_notes:'classification must not edit notes'},classified.updated_at),/no longer be edited/);
  }finally{await db.close();}
 });
 await t.test('helper is private and migration replay preserves the captured canonical implementation',async()=>{
  const db=await fixture();try{
   const helper='public.save_pos_workspace_booking_before_detail_notes(uuid,timestamptz,jsonb)';
   for(const role of ['anon','authenticated'])assert.equal(await scalar(db,'select has_function_privilege($1,$2,\'EXECUTE\')',[role,helper]),false);
   assert.equal(await scalar(db,"select has_function_privilege('authenticated','public.save_pos_workspace_booking(uuid,timestamptz,jsonb)','EXECUTE')"),true);
   assert.equal(await scalar(db,"select has_function_privilege('anon','public.save_pos_workspace_booking(uuid,timestamptz,jsonb)','EXECUTE')"),false);
   const before=await scalar(db,'select pg_get_functiondef(to_regprocedure($1))',[helper]);await db.exec(await readFile(migration,'utf8'));assert.equal(await scalar(db,'select pg_get_functiondef(to_regprocedure($1))',[helper]),before);
  }finally{await db.close();}
 });
});
