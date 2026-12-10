import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const salon='00000000-0000-4000-8000-000000000001';
const closing='00000000-0000-4000-8000-000000000002';
const migration=await readFile(new URL('../supabase/migrations/20261209235000_daily_total_collection.sql',import.meta.url),'utf8');

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table locations(id uuid primary key);insert into locations values('${salon}');
 create function payroll_live_is_owner(uuid) returns boolean language sql stable as $$select true$$;
 create function lifecycle_user_is_salon_owner(uuid,uuid,boolean) returns boolean language sql stable as $$select true$$;
 create function current_public_user_id() returns uuid language sql stable as $$select '${salon}'::uuid$$;
 create function get_salon_business_timezone(uuid) returns text language sql stable as $$select 'America/Chicago'$$;
 create function fixture_now() returns timestamptz language sql stable as $$select current_setting('fixture.now')::timestamptz$$;
 create function get_salon_business_date(uuid) returns date language sql stable as $$select (fixture_now() at time zone 'America/Chicago')::date$$;
 select set_config('fixture.now','2026-12-10T01:00:00Z',false);
 create table pos_daily_closings(id uuid primary key,salon_id uuid,report_date date,cash_amount numeric default 0,credit_card_amount numeric default 0,other_amount numeric default 0,tip_input numeric,note text,live_report_entered_at timestamptz);
 create table pos_tickets(id uuid primary key,salon_id uuid,opened_at timestamptz,status text);
 create table staff_day_financial_inputs(id uuid,salon_id uuid,business_date date);
 create table pos_ticket_items(id uuid,salon_id uuid,pos_ticket_id uuid);
 create table pos_ticket_item_turn_parts(id uuid,ticket_id uuid);
 create table pos_ticket_staff_earnings(id uuid,salon_id uuid,ticket_id uuid);
 create table gift_card_ledger(id uuid,salon_id uuid,ticket_id uuid);
 create table gift_card_counter_sales(id uuid,salon_id uuid,created_at timestamptz,status text);
 create table shop_daily_collections(salon_id uuid,business_date date,legacy_snapshot jsonb);
 create table daily_reconciliation_cases(id uuid primary key default gen_random_uuid(),salon_id uuid,business_date date,revision int,status text,latest_values jsonb,updated_at timestamptz default now(),unique(salon_id,business_date));
 create table daily_reconciliation_revisions(case_id uuid,revision int,values jsonb,created_at timestamptz default now(),primary key(case_id,revision));
 create table fixture_sources(salon_id uuid,business_date date,gross numeric,tip numeric,discount numeric,reward numeric,gift_sold numeric,gift_used numeric,gift_tip numeric,primary key(salon_id,business_date));
 create table fixture_events(b jsonb,a jsonb);
 create function record_financial_input_event(uuid,text,date,uuid,jsonb,jsonb,text,jsonb,uuid,boolean) returns void language sql as $$insert into fixture_events values($5,$6)$$;
 create function financial_notice_money(jsonb) returns text language sql immutable as $$select '$'||($1#>>'{}')$$;
 create function owner_attention_candidates(uuid) returns table(item_key text,kind text,business_date date,occurred_at timestamptz,label text,detail text,target_href text,facts jsonb) language sql stable as $$select 'event:x','ticket_change',date '2026-12-09',now(),'Ticket edited','','/pos-tickets/x','{}'::jsonb$$;
 create function daily_input_reconciliation_values(s uuid,d date) returns jsonb language sql stable as $$
 select jsonb_build_object('businessDate',d,'grossService',coalesce(f.gross,0),'discount',coalesce(f.discount,0)+coalesce(f.reward,0),
 'expectedService',coalesce(f.gross,0)-coalesce(f.discount,0)-coalesce(f.reward,0)+coalesce(f.gift_sold,0)-(coalesce(f.gift_used,0)-coalesce(f.gift_tip,0)),
 'expectedTip',coalesce(f.tip,0)-coalesce(f.gift_tip,0),'earnedTip',coalesce(f.tip,0),'staffInputs','[]'::jsonb,
 'actualService',case when c.live_report_entered_at is not null then c.cash_amount+c.credit_card_amount+c.other_amount end,
 'actualTip',c.tip_input,'tipDifference',null,'closingInputs',jsonb_build_object('cashAmount',c.cash_amount,'creditCardAmount',c.credit_card_amount,'otherAmount',c.other_amount,'entered',c.live_report_entered_at is not null))
 from (select 1) a left join fixture_sources f on f.salon_id=s and f.business_date=d left join pos_daily_closings c on c.salon_id=s and c.report_date=d$$;
 create function shop_money_read(uuid,date,date) returns jsonb language sql stable as $$select jsonb_build_object('days',jsonb_build_array(jsonb_build_object('date',$2,'expected',999)))$$;
 create table daily_reconciliation_checks(salon_id uuid,business_date date,checked_at timestamptz,primary key(salon_id,business_date));
 create function owner_live_report_state(uuid,date) returns jsonb language sql stable as $$select jsonb_build_object('closingInputs',jsonb_build_object('creditCardAmount',coalesce((select credit_card_amount from pos_daily_closings where salon_id=$1 and report_date=$2),0)))$$;
 create function write_daily_report_inputs(uuid,date,jsonb) returns void language sql as $$update pos_daily_closings set cash_amount=($3->>'cashAmount')::numeric,credit_card_amount=($3->>'creditCardAmount')::numeric,other_amount=($3->>'otherAmount')::numeric where salon_id=$1 and report_date=$2$$;
 create function reconcile_daily_inputs(uuid,date) returns uuid language sql as $$select null::uuid$$;
 create function audit_daily_report_inputs() returns trigger language plpgsql as $$begin return null;end$$;
 create trigger audit_daily_report_inputs after insert or update or delete on pos_daily_closings for each row execute function audit_daily_report_inputs();`);
 await db.exec(migration.replaceAll('clock_timestamp()','public.fixture_now()'));
 return db;
}
const read=async(db,fn='daily_input_reconciliation_values',day='2026-12-09')=>(await db.query(`select ${fn}($1,$2) value`,[salon,day])).rows[0].value;
const clock=async(db,t)=>db.query("select set_config('fixture.now',$1,false)",[t]);

test('one collection total includes tip, gift sold/redeemed and reward once; cents and missing vs zero',async()=>{
 const db=await setup();try{
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-09',1000,10,5,0,45,0,0);
 insert into pos_daily_closings values('${closing}','${salon}','2026-12-09',500,500,50,999,null,now());`);
 let f=await read(db);assert.equal(f.expectedTotal,1050);assert.equal((await db.query(`select shop_money_read('${salon}','2026-12-09','2026-12-09') value`)).rows[0].value.days[0].expected,1050);assert.equal(f.serviceDifference,0);assert.equal(f.tipDifference,null);
 await db.exec('update fixture_sources set reward=20,gift_used=80,gift_tip=5');
 f=await read(db);assert.equal(f.expectedTotal,950);assert.equal(f.serviceDifference,100);
 await db.exec('update fixture_sources set gross=0.1,tip=0.2,discount=0,reward=0,gift_sold=0,gift_used=0,gift_tip=0');
 assert.equal((await read(db)).expectedTotal,0.3);
 await db.exec('update pos_daily_closings set live_report_entered_at=null,cash_amount=0,credit_card_amount=0,other_amount=0');
 assert.equal((await read(db)).serviceDifference,null);
 await db.exec('update pos_daily_closings set live_report_entered_at=now()');assert.equal((await read(db)).serviceDifference,-0.3);
 assert.equal((await db.query('select count(*) n from fixture_events')).rows[0].n,0);
 }finally{await db.close();}
});

test('23:59:59 edits have no history; first edit after midnight captures original before worker; later totals are effective',async()=>{
 const db=await setup();try{
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-09',1000,10,5,0,45,0,0);
 insert into pos_daily_closings values('${closing}','${salon}','2026-12-09',460,500,50,null,null,now());`);
 await clock(db,'2026-12-10T05:59:59Z');await db.exec('update pos_daily_closings set cash_amount=470');
 assert.equal((await db.query('select count(*) n from fixture_events')).rows[0].n,0);
 assert.equal((await db.query('select count(*) n from daily_collection_closings')).rows[0].n,0);
 await clock(db,'2026-12-10T06:00:00Z');await db.exec('update pos_daily_closings set cash_amount=500');
 const original=(await db.query('select values,closed_at from daily_collection_closings')).rows[0];
 assert.equal(original.values.actualService,1020);assert.equal(original.values.serviceDifference,-30);assert.equal(new Date(original.closed_at).toISOString(),'2026-12-10T06:00:00.000Z');
 assert.equal((await read(db)).serviceDifference,0);
 let events=(await db.query('select * from fixture_events')).rows;assert.equal(events.length,1);assert.equal(events[0].b.cash_amount,470);assert.equal(events[0].a.cash_amount,500);
 await db.exec('update pos_daily_closings set cash_amount=490');
 assert.equal((await db.query('select values from daily_collection_closings')).rows[0].values.actualService,1020);
 const rev=(await db.query('select revision,values from daily_reconciliation_revisions order by revision')).rows;assert.deepEqual(rev.map(x=>x.values.serviceDifference),[-30,0,-10]);
 await assert.rejects(()=>db.exec("update daily_collection_closings set values='{}'"),/cannot change/);
 await read(db,'reconcile_daily_inputs');assert.equal((await db.query('select count(*) n from daily_reconciliation_revisions')).rows[0].n,3);
 }finally{await db.close();}
});

test('balanced before midnight stays balanced; attention links straight to dated inputs and disappears after correction',async()=>{
 const db=await setup();try{
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-09',1000,10,5,0,45,0,0);
 insert into pos_daily_closings values('${closing}','${salon}','2026-12-09',460,500,50,null,null,now());`);
 let items=(await db.query(`select * from owner_attention_candidates('${salon}')`)).rows;assert.equal(items.filter(x=>x.kind==='closing').length,0);
 await clock(db,'2026-12-10T06:00:00Z');items=(await db.query(`select * from owner_attention_candidates('${salon}')`)).rows;
 const item=items.find(x=>x.kind==='closing');assert.match(item.label,/Short \$40/);assert.equal(item.target_href,'/reports?date=2026-12-09#daily-closing');
 await db.exec('update pos_daily_closings set cash_amount=500');items=(await db.query(`select * from owner_attention_candidates('${salon}')`)).rows;
 assert.equal(items.filter(x=>x.kind==='closing').length,0);assert.equal(items.filter(x=>x.kind==='ticket_change').length,1);
 }finally{await db.close();}
});

test('same-day correction closes balanced; missed worker catches up gift-only dates and cannot rewrite closing',async()=>{
 const db=await setup();try{
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-09',1000,10,5,0,45,0,0);
 insert into pos_daily_closings values('${closing}','${salon}','2026-12-09',460,500,50,null,null,now());
 update pos_daily_closings set cash_amount=500;`);
 await clock(db,'2026-12-10T06:00:00Z');
 await db.query('select reconcile_closed_business_days(200)');
 const original=(await db.query('select values from daily_collection_closings')).rows[0].values;assert.equal(original.serviceDifference,0);
 assert.equal((await db.query('select count(*) n from fixture_events')).rows[0].n,0);
 assert.equal((await db.query('select count(*) n from daily_reconciliation_revisions')).rows[0].n,1);
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-08',0,0,0,0,45,0,0);insert into gift_card_counter_sales values(gen_random_uuid(),'${salon}','2026-12-08T18:00:00Z','completed');`);
 await db.query('select reconcile_closed_business_days(200)');
 const gift=(await db.query("select values from daily_collection_closings where business_date='2026-12-08'")).rows[0].values;assert.equal(gift.expectedTotal,45);assert.equal(gift.actualService,null);
 await db.exec('set role authenticated');await assert.rejects(()=>db.query(`select ensure_daily_collection_closing('${salon}','2026-12-09')`),/permission denied/);await assert.rejects(()=>db.exec("insert into daily_collection_closings values(gen_random_uuid(),'2026-12-01',now(),now(),'{}')"),/permission denied/);
 await db.exec('reset role');
 }finally{await db.close();}
});

test('old separate-tip reports project into the new total once, retaining original data and avoiding fake edit history',async()=>{
 const db=await setup();try{
 await db.exec(`insert into fixture_sources values('${salon}','2026-12-09',1000,10,5,0,45,0,0);
 insert into pos_daily_closings(id,salon_id,report_date,cash_amount,credit_card_amount,other_amount,tip_input,live_report_entered_at,collection_includes_tips) values('${closing}','${salon}','2026-12-09',500,500,40,10,now(),false);`);
 assert.equal((await read(db)).actualService,1050);assert.equal((await read(db)).serviceDifference,0);assert.equal((await read(db)).closingInputs.creditCardAmount,510);
 assert.equal((await read(db,'owner_live_report_state')).closingInputs.creditCardAmount,510);
 assert.equal(Number((await db.query('select credit_card_amount from pos_daily_closings')).rows[0].credit_card_amount),500,'projection never rewrites historical amounts');
 await clock(db,'2026-12-10T06:00:00Z');
 const save=async cash=>db.query('select write_daily_report_inputs($1,$2,$3)',[salon,'2026-12-09',{cashAmount:cash,creditCardAmount:510,otherAmount:40,tipInput:null,note:null,serviceEntered:true}]);
 await save(500);assert.equal((await read(db)).actualService,1050);assert.equal((await db.query('select count(*) n from fixture_events')).rows[0].n,0,'representation-only upgrade is not a money edit');
 await save(540);assert.equal((await read(db)).actualService,1090);assert.equal((await read(db)).serviceDifference,40);
 const rows=(await db.query('select * from fixture_events')).rows;assert.equal(rows.length,1);assert.equal(rows[0].b.credit_card_amount,510);assert.equal(rows[0].a.credit_card_amount,510);assert.equal(rows[0].b.cash_amount,500);assert.equal(rows[0].a.cash_amount,540);
 assert.equal((await db.query('select values from daily_collection_closings')).rows[0].values.actualService,1050);
 assert.equal(Number((await db.query('select tip_input from pos_daily_closings')).rows[0].tip_input),10,'old separate tip retained as source evidence');
 for(let i=0;i<2;i++)await db.query('select write_daily_report_inputs($1,$2,$3)',[salon,'2026-12-09',{cashAmount:540,creditCardAmount:500,otherAmount:40,tipInput:10,note:null,serviceEntered:true}]);
 assert.equal((await read(db)).actualService,1090,'old pending request payload normalizes once on every identical retry');assert.equal((await db.query('select count(*) n from fixture_events')).rows[0].n,1);
 }finally{await db.close();}
});

test('original closing is immutable during operation and follows authorized salon erasure',async()=>{
 const db=await setup();try{
 await clock(db,'2026-12-10T06:00:00Z');await db.query('select ensure_daily_collection_closing($1,$2)',[salon,'2026-12-09']);
 await assert.rejects(()=>db.exec('delete from daily_collection_closings'),/cannot change/);
 await db.query('delete from locations where id=$1',[salon]);assert.equal((await db.query('select count(*) n from daily_collection_closings')).rows[0].n,0);
 }finally{await db.close();}
});
