import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
async function fixture(){
 const db=new PGlite();try{
  await db.exec(`create role anon;create role authenticated;create schema realtime;
   create table sent(payload jsonb,event text,channel text,private boolean);
   create function realtime.send(payload jsonb,event text,channel text,private boolean) returns void language plpgsql as $$begin if current_setting('test.broadcast_failure',true)='yes' then raise exception 'Synthetic transport unavailable';end if;insert into sent values(payload,event,channel,private);end$$;
   create table bookings(id uuid primary key,salon_id uuid,updated_at timestamptz,status text);
   create table staff_workdays(id uuid primary key,salon_id uuid,staff_id uuid,status text);`);
  const source=readFileSync('supabase/migrations/202609240009_pos_workspace_sync.sql','utf8'),start=source.indexOf('create or replace function public.notify_pos_workspace_change()'),end=source.indexOf('do $triggers$',start);
  await db.exec(source.slice(start,end));
  await db.exec("create trigger pos_workspace_changed after insert or update or delete on bookings for each row execute function notify_pos_workspace_change('booking','id');create trigger pos_workspace_changed after insert or update or delete on staff_workdays for each row execute function notify_pos_workspace_change('staff','staff_id');");
  return db;
 }catch(error){await db.close();throw error;}
}
const migration=()=>readFileSync('supabase/migrations/20261216040000_notification_booking_hint_revision.sql','utf8');
test('booking hint adds only the exact saved revision while channel, old payload fields and other-resource messages remain unchanged',async()=>{
 const db=await fixture();try{
  await db.exec(`insert into bookings values('${id(40)}','${id(10)}','2026-12-16T10:00:00.000001Z','pending');insert into staff_workdays values('${id(50)}','${id(10)}','${id(30)}','checked_in');`);
  const old=(await db.query('select * from sent')).rows;await db.exec('truncate sent');await db.exec(migration());
  await db.exec(`update bookings set updated_at='2026-12-16T10:00:00.000002Z',status='confirmed';update staff_workdays set status='break';`);
  const next=(await db.query('select * from sent')).rows;
  const {bookingUpdatedAt,...originalPayload}=next[0].payload;assert.deepEqual(originalPayload,old[0].payload);assert.match(bookingUpdatedAt,/000002/);assert.deepEqual({...next[0],payload:originalPayload},old[0]);assert.deepEqual(next[1],old[1]);
  assert.equal(next[0].event,'workspace_changed');assert.equal(next[0].channel,'pos-staff:'+id(10));assert.equal(next[0].private,false);
  await db.exec('truncate sent;delete from bookings');assert.equal('bookingUpdatedAt' in (await db.query('select payload from sent')).rows[0].payload,false);
 }finally{await db.close();}
});
test('migration retains trigger ACLs and transport failure never prevents the canonical data update',async()=>{
 const db=await fixture();try{
  await db.exec(migration());
  for(const role of ['anon','authenticated'])assert.equal((await db.query("select has_function_privilege($1,'notify_pos_workspace_change()','EXECUTE') value",[role])).rows[0].value,false);
  await db.exec(`select set_config('test.broadcast_failure','yes',false);insert into bookings values('${id(40)}','${id(10)}','2026-12-16T10:00:00.000001Z','pending');update bookings set status='confirmed';`);
  assert.equal((await db.query('select status from bookings')).rows[0].status,'confirmed');assert.equal((await db.query('select * from sent')).rows.length,0);
 }finally{await db.close();}
});
