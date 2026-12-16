import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;

test('counter attention SQL protects salon authority, separates viewed from resolved, and bounds event reads', {timeout:60000}, async t=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table locations(id uuid primary key);
   create table pos_portable_access_keys(id uuid primary key,salon_id uuid,is_active boolean default true,can_book boolean default true);
   create table customers(id uuid primary key,location_id uuid,name text,email text,phone text);
   create table staff(id uuid primary key,salon_id uuid,display_name text);
   create table bookings(id uuid primary key,salon_id uuid,customer_id uuid,staff_id uuid,status text,confirmation_status text,start_at timestamptz,end_at timestamptz,updated_at timestamptz default now(),day_reset_at timestamptz,pos_ticket_id uuid,internal_notes text);
   create table booking_lines(id uuid primary key,booking_id uuid,salon_id uuid,assigned_staff_id uuid,display_order int,service_name_snapshot text,line_status text,service_note text,updated_at timestamptz);
   create function pos_portable_access_salon_id(p_key uuid,p_signature text) returns uuid language sql stable as $$select salon_id from pos_portable_access_keys where id=p_key and is_active and p_signature='valid'$$;
   create function pos_portable_access_has_capability(p_key uuid,p_signature text,p_capability text) returns boolean language sql stable as $$select coalesce((select can_book and is_active and p_signature='valid' and p_capability='portable.book.view' from pos_portable_access_keys where id=p_key),false)$$;
   insert into locations values('${id(1)}'),('${id(2)}');
   insert into pos_portable_access_keys(id,salon_id) values('${id(10)}','${id(1)}'),('${id(20)}','${id(2)}');
   insert into customers values('${id(30)}','${id(1)}','Maya','private@example.invalid','555-secret'),('${id(31)}','${id(2)}','Private other salon','other@example.invalid','other-secret');
   insert into staff values('${id(40)}','${id(1)}','Linh');
   insert into bookings(id,salon_id,customer_id,staff_id,status,confirmation_status,start_at,end_at,internal_notes) values
    ('${id(50)}','${id(1)}','${id(30)}','${id(40)}','pending','requested',now()+interval '2 days',now()+interval '2 days 1 hour','PRIVATE OWNER NOTE');
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20261215010000_portable_counter_attention.sql','utf8'));
  const rpc=async(key=id(10),signature='valid',before=null,beforeId=null,limit=20)=>(await db.query('select get_pos_portable_counter_attention($1,$2,$3,$4,$5) as r',[key,signature,before,beforeId,limit])).rows[0].r;
  const viewed=async(ids,key=id(10),signature='valid')=>(await db.query('select view_pos_portable_counter_events($1,$2,$3::uuid[]) as n',[key,signature,ids])).rows[0].n;
  const insert=async(n,status='confirmed',salon=1)=>db.query(`insert into bookings(id,salon_id,customer_id,status,confirmation_status,start_at,end_at) values($1,$2,$3,$4,'confirmed',now()+interval '3 days',now()+interval '3 days 1 hour')`,[id(n),id(salon),id(salon===1?30:31),status]);
  await t.test('pre-existing future requests appear without importing personal notification history',async()=>{
   const page=await rpc();assert.equal(page.requestCount,1);assert.equal(page.attentionCount,1);assert.equal(page.items[0].kind,'request');assert.equal(page.items[0].eventId,null);
   assert.equal(page.items[0].customerName,'Maya');assert.doesNotMatch(JSON.stringify(page),/private@example|555-secret|PRIVATE OWNER NOTE|other-secret/);
  });
  await t.test('booking and line writes coalesce per transaction; line changes preserve creation kind',async()=>{
   await db.transaction(async tx=>{
    await tx.query(`insert into bookings(id,salon_id,customer_id,staff_id,status,confirmation_status,start_at,end_at) values($1,$2,$3,$4,'confirmed','confirmed',now()+interval '3 days',now()+interval '3 days 1 hour')`,[id(51),id(1),id(30),id(40)]);
    await tx.query(`insert into booking_lines values($1,$2,$3,$4,0,'Manicure','scheduled','PRIVATE SERVICE NOTE',now())`,[id(60),id(51),id(1),id(40)]);
   });
   assert.equal((await db.query('select count(*)::int as n from portable_counter_booking_events where booking_id=$1',[id(51)])).rows[0].n,1);
   const row=(await rpc()).items.find(x=>x.bookingId===id(51));assert.equal(row.kind,'created');assert.deepEqual(row.serviceNames,['Manicure']);assert.deepEqual(row.staffNames,['Linh']);assert.doesNotMatch(JSON.stringify(row),/PRIVATE/);
  });
  await t.test('mark viewed is idempotent and cannot resolve a pending request',async()=>{
   const page=await rpc(),event=page.items.find(x=>x.eventId);assert.equal(await viewed([event.eventId]),1);assert.equal(await viewed([event.eventId]),0);
   const next=await rpc();assert.equal(next.requestCount,1);assert.equal(next.attentionCount,1);assert.equal(next.items.find(x=>x.id===event.id).viewed,true);
  });
  await t.test('current request status resolves only through booking business transition',async()=>{
   await db.query("update bookings set status='confirmed',confirmation_status='confirmed',updated_at=now() where id=$1",[id(50)]);
   const page=await rpc();assert.equal(page.requestCount,0);assert.equal(page.items.find(x=>x.bookingId===id(50)).kind,'confirmed');
  });
  await t.test('line edits and cancellation update latest event without leaking notes or duplicating events',async()=>{
   await db.query("update booking_lines set service_name_snapshot='Pedicure',updated_at=now() where id=$1",[id(60)]);
   let page=await rpc();assert.equal(page.items.filter(x=>x.bookingId===id(51)).length,1);assert.equal(page.items.find(x=>x.bookingId===id(51)).kind,'changed');
   await db.transaction(async tx=>{await tx.query("update bookings set status='cancelled',updated_at=now() where id=$1",[id(51)]);await tx.query("update booking_lines set line_status='cancelled' where id=$1",[id(60)]);});
   page=await rpc();assert.equal(page.items.find(x=>x.bookingId===id(51)).kind,'cancelled');
   await db.query('delete from booking_lines where id=$1',[id(60)]);
   assert.equal((await rpc()).items.find(x=>x.bookingId===id(51)).kind,'cancelled');
  });
  await t.test('another salon cannot read or acknowledge foreign events; invalid/revoked/missing capability denies',async()=>{
   await insert(52,'confirmed',2);const foreign=(await rpc(id(20))).items[0];
   assert.ok(!(await rpc()).items.some(x=>x.bookingId===id(52)));assert.equal(await viewed([foreign.eventId]),0);
   await assert.rejects(()=>rpc(id(10),'wrong'),/Not authorized/);await assert.rejects(()=>viewed([foreign.eventId],id(20),'wrong'),/Not authorized/);
   await db.exec("update pos_portable_access_keys set can_book=false where id='"+id(10)+"'");await assert.rejects(()=>rpc(),/Not authorized/);
   await db.exec("update pos_portable_access_keys set can_book=true where id='"+id(10)+"'");
  });
  await t.test('keyset pagination limits rows without changing global attention count',async()=>{
   for(let n=100;n<108;n++)await insert(n);
   const first=await rpc(id(10),'valid',null,null,3);assert.equal(first.items.length,3);assert.ok(first.cursor);
   const second=await rpc(id(10),'valid',first.cursor.at,first.cursor.id,3);assert.equal(second.items.length,3);assert.equal(second.attentionCount,first.attentionCount);
   assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,6);
   await assert.rejects(()=>rpc(id(10),'valid',null,null,31),/Invalid/);await assert.rejects(()=>rpc(id(10),'valid',new Date().toISOString(),null),/Invalid/);
  });
  await t.test('expired requests, old events, day-reset and ticket-linked work cannot inflate attention',async()=>{
   await db.exec("update bookings set start_at=now()-interval '3 days' where id='"+id(100)+"';update bookings set day_reset_at=now() where id='"+id(101)+"';update bookings set pos_ticket_id='"+id(999)+"' where id='"+id(102)+"';update portable_counter_booking_events set created_at=now()-interval '15 days' where booking_id='"+id(103)+"'");
   const page=await rpc();assert.ok(page.items.every(x=>![100,101,102,103].map(id).includes(x.bookingId)));
   await insert(1040,'confirmed');await db.query("update bookings set confirmation_status='requested' where id=$1",[id(1040)]);
   assert.equal((await rpc()).items.find(x=>x.bookingId===id(1040)).actionable,true);
  });
  await t.test('private tables have no direct browser grants and authorized RPC remains callable as anon',async()=>{
   for(const role of ['anon','authenticated'])for(const table of ['portable_counter_booking_events','portable_counter_event_views'])assert.equal((await db.query('select has_table_privilege($1,$2,$3) as ok',[role,table,'SELECT'])).rows[0].ok,false);
   await db.transaction(async tx=>{await tx.exec('set local role anon');const p=(await tx.query('select get_pos_portable_counter_attention($1,$2) as r',[id(10),'valid'])).rows[0].r;assert.ok(p.items.length);});
  });
 }finally{await db.close();}
});
