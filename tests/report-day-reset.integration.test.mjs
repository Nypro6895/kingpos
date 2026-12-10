import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
const sql=await readFile(new URL('../supabase/migrations/20261209235500_unsubmitted_day_reset.sql',import.meta.url),'utf8');
const s='00000000-0000-4000-8000-000000000001',id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
test('midnight expires only unfinished work, guards stale submit and keeps submitted/payment evidence',async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create function fixture_now() returns timestamptz language sql stable as $$select current_setting('fixture.now')::timestamptz$$;
 select set_config('fixture.now','2026-12-10T05:59:59Z',false);
 create function get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'$$;
 create function get_salon_business_date(uuid) returns date language sql stable as $$select (fixture_now() at time zone 'America/Chicago')::date$$;
 create table pos_tickets(id uuid primary key,salon_id uuid,status text,opened_at timestamptz);
 create table pos_payments(ticket_id uuid,amount numeric);
 create table gift_card_ledger(ticket_id uuid,delta int);
 create table pos_ticket_staff_earnings(ticket_id uuid,service_total numeric);
 create table customer_visits(id uuid primary key,salon_id uuid,status text,checked_in_at timestamptz,ticket_id uuid,appointment_id uuid,cancelled_at timestamptz,cancelled_reason text);
 create table service_relay_tickets(visit_id uuid primary key,salon_id uuid,status text,created_at timestamptz,pos_ticket_id uuid,revision int);
 create table service_relay_offers(visit_id uuid,status text);
 create table bookings(id uuid primary key,salon_id uuid,pos_ticket_id uuid,status text,start_at timestamptz,cancelled_at timestamptz,cancellation_reason text);
 create table pos_live_drafts(id uuid,salon_id uuid,status text,customer jsonb,staff_lines jsonb,selected_staff_id text,tip numeric,subtotal numeric,total numeric,discount numeric,tax numeric,total_before_tip numeric,receipt jsonb,version int,customer_version int,updated_at timestamptz);
 create function pos_portable_access_salon_id(uuid,text) returns uuid language sql as $$select '${s}'::uuid$$;
 create function get_pos_portable_report_data(uuid,text,date) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function service_relay_workspace(uuid,boolean,uuid,text) returns jsonb language sql stable as $$select jsonb_build_object('tickets',coalesce((select jsonb_agg(jsonb_build_object('visitId',visit_id)) from service_relay_tickets where salon_id=$1 and status not in ('completed','cancelled')),'[]'))$$;
 insert into pos_tickets values('${id(10)}','${s}','open','2026-12-09T18:00:00Z'),('${id(11)}','${s}','closed','2026-12-09T18:00:00Z'),('${id(12)}','${s}','open','2026-12-09T18:00:00Z');
 insert into pos_payments values('${id(12)}',20);insert into pos_ticket_staff_earnings values('${id(11)}',100);insert into gift_card_ledger values('${id(11)}',-500);
 insert into bookings values('${id(30)}','${s}',null,'confirmed','2026-12-09T18:00:00Z',null,null),('${id(31)}','${s}','${id(11)}','completed','2026-12-09T18:00:00Z',null,null),('${id(32)}','${s}',null,'confirmed','2026-12-10T18:00:00Z',null,null);
 insert into customer_visits values('${id(20)}','${s}','checkout','2026-12-09T18:00:00Z',null,'${id(30)}',null,null),('${id(21)}','${s}','completed','2026-12-09T18:00:00Z','${id(11)}','${id(31)}',null,null);
 insert into service_relay_tickets values('${id(20)}','${s}','checkout','2026-12-09T18:00:00Z',null,1),('${id(21)}','${s}','completed','2026-12-09T18:00:00Z','${id(11)}',1);
 insert into service_relay_offers values('${id(20)}','done');
 insert into pos_live_drafts values('${id(40)}','${s}','draft','{}','[{}]',null,10,100,110,0,0,100,'{}',1,1,'2026-12-09T18:00:00Z');`);
 await db.exec(sql.replaceAll('clock_timestamp()','public.fixture_now()'));
 await db.exec('create trigger staff_ticket_header_edits after update on pos_tickets for each row execute function capture_staff_ticket_edit()');
 const run=async()=>db.query('select reset_unsubmitted_business_days(200)');
 const state=async(table,key,n)=>(await db.query(`select * from ${table} where ${key}=$1`,[id(n)])).rows[0];
 await run();assert.equal((await state('service_relay_tickets','visit_id',20)).status,'checkout');assert.equal((await state('bookings','id',30)).status,'confirmed');
 await db.query("select set_config('fixture.now','2026-12-10T06:00:00Z',false)");
 await assert.rejects(()=>db.exec(`update pos_live_drafts set updated_at='2026-12-10T06:00:01Z' where id='${id(40)}'`),/new day/);
 assert.equal((await db.query(`select service_relay_workspace('${s}',true,null,null) v`)).rows[0].v.tickets.length,0,'read hides yesterday before worker');
 await assert.rejects(()=>db.exec(`update service_relay_tickets set status='completed' where visit_id='${id(20)}'`),/previous day/);
 await assert.rejects(()=>db.exec(`update pos_tickets set status='closed' where id='${id(10)}'`),/previous day/);
 await run();
 assert.equal((await state('service_relay_tickets','visit_id',20)).status,'cancelled');assert.equal((await state('customer_visits','id',20)).status,'cancelled');assert.equal((await state('bookings','id',30)).status,'cancelled');assert.equal((await state('bookings','id',32)).status,'confirmed');
 assert.equal((await state('pos_tickets','id',10)).status,'cancelled');assert.ok((await state('pos_tickets','id',10)).day_reset_at);assert.equal((await db.query(`select get_pos_portable_report_data('${s}','signed','2026-12-09') v`)).rows[0].v.totals.ticketCount,2,'reset drafts are excluded from Portable count');assert.equal((await state('pos_tickets','id',11)).status,'closed');assert.equal((await state('pos_tickets','id',12)).status,'open','payment evidence retained for review');
 assert.equal((await state('pos_live_drafts','id',40)).version,2);assert.equal((await state('pos_live_drafts','id',40)).customer,null);
 assert.equal(Number((await db.query('select sum(service_total) n from pos_ticket_staff_earnings')).rows[0].n),100);assert.equal((await db.query('select count(*) n from gift_card_ledger')).rows[0].n,1);
 await run();assert.equal((await state('pos_live_drafts','id',40)).version,2,'repeat worker does not reset new day twice');
 // A durable receipt submitted offline yesterday still has its existing insert
 // path. The old unfinished in-place ticket is the path rejected above.
 await db.exec(`insert into pos_tickets values('${id(50)}','${s}','closed','2026-12-09T23:00:00Z')`);
 assert.equal((await state('pos_tickets','id',50)).status,'closed');
 }finally{await db.close();}
});
