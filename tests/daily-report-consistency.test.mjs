import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';

const read=file=>readFileSync(file,'utf8');
const migration=(name,first,last)=>read('supabase/migrations/'+name+'.sql').split(/\r?\n/).slice(first-1,last).join('\n');
function load(file,imports={},clock=Date) {
  const code=ts.transpileModule(read('lib/'+file+'.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const result={};
  new Function('exports','require','Date',code)(result,key=>imports[key]||{},clock);
  return result;
}

const day='2026-12-25', zone='America/Chicago', salon='10000000-0000-4000-8000-000000000001';
const staff='10000000-0000-4000-8000-000000000002',ticket='10000000-0000-4000-8000-000000000003';
test('whole-day report and payroll read the same daily SQL amounts under both admission gates', async t => {
  const pg = new PGlite();
  t.after(() => pg.close());
  // Minimal in-memory schema. Only the arithmetic and read sequence are under test.
  // Permission, timezone, staff totals and reward sources are deterministic fixtures.
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create table pos_daily_closings(salon_id uuid,report_date date,live_report_entered_at timestamptz,tip_input numeric,cash_amount numeric,credit_card_amount numeric,other_amount numeric,note text,status text,collection_includes_tips boolean);
    create table staff(id uuid,salon_id uuid,display_name text,is_active boolean);
    create table pos_tickets(id uuid,salon_id uuid,status text,opened_at timestamptz,closed_at timestamptz,discount_type text, discount_value numeric);
    create table pos_ticket_items(id uuid,pos_ticket_id uuid,line_total numeric,is_removed boolean,source_kind text);
    create table pos_ticket_item_turn_parts(ticket_item_id uuid,amount numeric);
    create table gift_card_ledger(ticket_id uuid,salon_id uuid,delta bigint,kind text);
    create table gift_card_counter_sales(salon_id uuid,status text,amount_cents bigint,created_at timestamptz);
    insert into staff values ('${staff}','${salon}','Example',true);
    insert into pos_tickets values ('${ticket}','${salon}','closed','${day} 15:00Z','${day} 15:10Z','fixed_amount',0);
    insert into pos_ticket_items values (gen_random_uuid(),'${ticket}',100,false,'service');
    create function effective_staff_day_inputs_core(uuid,date) returns table (staff_id uuid,service_total numeric,tip_amount numeric) language sql stable as $$select '${staff}'::uuid,100::numeric,0::numeric where $2='${day}'$$;
    create function ticket_reward_value(uuid) returns numeric language sql stable as $$select 0::numeric$$;
    create function get_salon_business_timezone(uuid) returns text language sql stable as $$select '${zone}'::text$$;
    create table roles(id uuid,code text);
    create table locations(id uuid,account_id uuid);
    create table account_memberships(account_id uuid, role_id uuid, user_id uuid, status text);
    create table salon_memberships(salon_id uuid, role_id uuid, user_id uuid, status text);
    insert into roles values ('${staff}','MANAGER');
    insert into salon_memberships values ('${salon}','${staff}','${staff}','active');
    create function current_public_user_id() returns uuid language sql stable as $$select '${staff}'::uuid$$;
    create function payroll_live_is_owner(uuid) returns boolean language sql stable as $$select false$$;
    select set_config('fixture.permissions','reports.view,payroll.view',false);
    create function user_has_salon_permission(uuid,text[]) returns boolean language sql stable as $$
      select $1='${salon}' and $2 && string_to_array(current_setting('fixture.permissions'),',')
    $$;
    create function pos_portable_access_salon_id(uuid,text) returns uuid language sql stable as $$select null::uuid$$;
    create function pos_portable_access_has_capability(uuid,text,text) returns boolean language sql stable as $$select false$$;
    ${migration('20261029102000_closing_service_tip_reconciliation',93,109)}
    ${migration('20261030069000_gift_counter_sale_source',79,88)}
    ${migration('20261030070000_gift_service_reconciliation',4,37)}
    ${migration('20261113120000_gift_ticket_unified',145,165)}
    ${migration('20261209235000_daily_total_collection',19,33)}
    ${migration('20261029102000_closing_service_tip_reconciliation',111,122)}
    ${read('supabase/migrations/20261225020000_daily_report_consistency.sql')}
  `);
  const readPair=async()=> (await pg.query("select daily_input_reconciliation_values($1::uuid,$2::date) as recon, gift_card_day_cashflow($1::uuid,$2::date) as flow",[salon,day])).rows[0];
  const before=await readPair();
  await pg.query("insert into gift_card_counter_sales values ($1,'completed',5000,$2::timestamptz)",[salon,day+' 15:11Z']);
  const after=await readPair();
  assert.equal(before.recon.expectedTotal,100); assert.equal(after.recon.expectedTotal,150);
  assert.equal(after.recon.giftSales,50); assert.equal(after.flow.counterSales,5000);

  const reportSql = "select get_daily_report_reconciliation($1,$2) as facts";
  const rangeSql = "select * from get_payroll_expected_range($1,$2,$3)";
  const report = async () => (await pg.query(reportSql,[salon,day])).rows[0].facts;
  const range = async (start,end) => (await pg.query(rangeSql,[salon,start,end])).rows;
  await pg.exec("set role authenticated");
  assert.deepEqual(await report(),after.recon);
  const expected=await range('2026-12-01','2026-12-31');
  assert.equal(expected.length,31);
  assert.equal(Number(expected[24].expected_total),150);
  assert.equal(Number(expected[25].expected_total),0);
  await assert.rejects(range('2026-12-01','2027-01-01'),{code:'22023'});
  await assert.rejects(range(day,'2026-12-01'),{code:'22023'});
  await assert.rejects(pg.query(reportSql,[staff,day]),{code:'42501'});
  await pg.exec("select set_config('fixture.permissions','payroll.view',false)");
  await assert.rejects(report(),{code:'42501'});
  assert.equal((await range(day,day)).length,1);
  await pg.exec("select set_config('fixture.permissions','reports.view',false)");
  await assert.rejects(range(day,day),{code:'42501'});
  assert.deepEqual(await report(),after.recon);
  await pg.exec("reset role; update roles set code='STAFF'; set role authenticated; select set_config('fixture.permissions','reports.view,payroll.manage',false)");
  await assert.rejects(report(),{code:'42501'});
  await assert.rejects(range(day,day),{code:'42501'});
  await pg.exec("reset role; update roles set code='MANAGER'; set role anon");
  await assert.rejects(report(),{code:'42501'});
  await assert.rejects(range(day,day),{code:'42501'});
  await pg.exec("reset role");

  // Exercise actual service and tip Gift allocations (in USD) next to the
  // original cents RPC, including an allocation across the service boundary.
  await pg.query("insert into gift_card_ledger values ($1,$2,-10125,'redeem')",[ticket,salon]);
  const split=await readPair();
  assert.equal(split.recon.giftServicePaid,100);
  assert.equal(split.recon.giftTipPaid,1.25);
  assert.equal(split.flow.redeemed,10125);
  assert.equal(split.flow.serviceRedeemed,10000);
  assert.equal(split.flow.tipRedeemed,125);
  const context={user:{id:'auditor'},currentAccount:{id:'fixture'},currentSalon:{id:salon},currentMembership:{code:'OWNER'}};
  const calls={},count=k=>{calls[k]=(calls[k]||0)+1};
  const service={id:ticket,status:'closed',opened_at:day+'T15:00:00Z',closed_at:day+'T15:10:00Z',discount_type:'fixed_amount',discount_value:0,tax_rate:0,tip_type:'fixed_amount',tip_value:0,ticket_items:[{assigned_staff_id:staff,line_total:100,is_removed:false}]};
  const earnings={staff_id:staff,staff:{display_name:'Example'},tip_amount:0,service_total:100,big_turn_count:1,small_turn_count:0};
  // Reproduce a sale committed between the two RPC snapshots, deterministically.
  let snapshot=before.recon, mode='normal', authority='first';
  const transport={
    rpc:async(name,p)=>{
      assert.ok(['get_daily_report_reconciliation','get_daily_input_reconciliation','gift_card_day_cashflow'].includes(name));
      if(p.p_date!==day){
        count('history:'+name);
        if(name==='gift_card_day_cashflow') assert.ok(p.p_before?.startsWith(p.p_date));
        return {data:name==='gift_card_day_cashflow'?{counterSales:0,redeemed:0}:
          {...before.recon,grossService:0,expectedService:0,expectedTip:0,staffInputs:[],discount:0,serviceDifference:null},error:null};
      }
      count(name);
      if(name==='get_daily_report_reconciliation' && mode!=='normal') {
        return {error:{code:mode==='denied'?'42501':'PGRST202'}};
      }
      if(name==='gift_card_day_cashflow' && mode==='giftDenied') return {error:{code:'42501'}};
      return {data:name==='gift_card_day_cashflow'?after.flow:snapshot,error:null};
    },
    from:name=>{
      let history=false;
      const chain=new Proxy({},{get:(_,k)=>{
        if(k==='then')return undefined;
        if(k==='returns'||k==='maybeSingle')return async()=>{
          count((history?'history:':'')+name);
          // Both consumers may reuse pending reads, like a slow network request.
          await new Promise(r=>setImmediate(r));
          const data=history?[]:k==='maybeSingle'?null:name==='pos_tickets'?[service]:name==='pos_ticket_staff_earnings'?[earnings]:[];
          return {data,error:null};
        };
        return ()=>{if(k==='range')history=true;return chain};
      }});
      return chain;
    }
  };
  const deps={
    '@/lib/current-context':{isSalonManageContext:()=>true,isOwnerMembership:()=>true},
    '@/lib/permissions':{requirePermission:async()=>{},hasPermission:async()=>true},
    '@/lib/salon-business-clock':{getContextBusinessDate:async()=>day,getContextBusinessTimezone:async()=>zone},
    '@/lib/supabase/server':{createAuthenticatedSupabaseServerClient:async()=>transport,getAuthenticatedReadAuthority:()=> authority},
    '@/lib/gift-card-cashflow':load('gift-card-cashflow'),
    '@/lib/pos-ticket-calculations':load('pos-ticket-calculations'),
    '@/lib/bookings':{zonedDateTimeToUtcIso:({date})=>date+'T15:20:00.000Z'},
    '@/lib/salon-business-hours':{getLocalDateHour:()=>({date:day,hour:9}),buildSalonActivityBuckets:()=>[]},
    '@/lib/today-metric-assessment':load('today-metric-assessment',{'./daily-pos-sales-comparison':load('daily-pos-sales-comparison')}),
    './dashboard-deadline':{withDashboardDeadline:p=>p}
  };
  // Invoke the same two exported readers as lib/today-dashboard.ts 1723–1741.
  const fixedClock=class extends Date {
    constructor(...args) { super(...(args.length ? args : [day+'T15:20:00Z'])); }
  };
  const api=load('daily-pos-report',deps,fixedClock),readContext=api.createDailyPosReadContext(context);
  const [r,trend]=await Promise.all([
    api.getDailyPosReport(day,context,readContext,{includeCorrectionDetails:false,timeZone:zone}),
    api.getDailyPosTodayFinancialData({context,readContext,reportDate:day,timeZone:zone})
  ]);
  assert.ok(trend.salesComparison);

  assert.equal(calls.get_daily_report_reconciliation,1);
  assert.equal(calls.gift_card_day_cashflow,undefined);
  assert.ok(calls['history:gift_card_day_cashflow']>0);
  assert.equal(calls['history:get_daily_report_reconciliation'],undefined);
  assert.equal(r.totals.giftSales,0);
  assert.equal(r.totals.expectedTotal,100);
  assert.equal(r.closingInputs.entered,false);
  assert.equal(r.totals.serviceDifference,null);

  const readReport = shared => api.getDailyPosReport(day,context,shared,{includeCorrectionDetails:false,timeZone:zone});
  snapshot=after.recon;
  const fresh=await readReport(api.createDailyPosReadContext(context));
  assert.equal(fresh.totals.giftSales,50);
  assert.equal(fresh.totals.expectedTotal,150);
  await api.getDailyPosTodayFinancialData({context,reportDate:'2026-12-24',timeZone:zone});
  assert.ok(calls['history:get_daily_report_reconciliation']>0);
  authority='second';
  assert.equal((await readReport(readContext)).totals.expectedTotal,150);
  snapshot=split.recon;
  context.permissionCodes=['reports.view'];
  const splitReport=await readReport(readContext);
  assert.equal(splitReport.totals.giftTipPaid,1.25);
  assert.equal(splitReport.totals.giftServicePaid,100);
  assert.equal(splitReport.totals.totalGiftCard,101.25);
  snapshot=before.recon;
  mode='denied';
  await assert.rejects(readReport(),/reconciliation/);
  assert.equal(calls.get_daily_input_reconciliation,undefined);
  mode='legacy';
  const legacy=await readReport();
  assert.equal(legacy.totals.giftSales,0);
  assert.equal(legacy.totals.expectedTotal,100);
  assert.equal(calls.gift_card_day_cashflow,1);
  mode='giftDenied';
  await assert.rejects(readReport(),/Gift card/);
  mode='normal';
  snapshot={...before.recon,giftTipPaid:null};
  await assert.rejects(readReport(),/reconciliation/);
});

test('payroll batches complete periods, validates dates and amounts, and refuses partial results',async()=>{
  const api=load('daily-pos-report');
  const run=async(start,end,respond)=>{
    const calls=[];
    const auth={salon:{id:salon},supabase:{rpc:async(name,args)=>{
      assert.equal(args.p_salon,salon);
      calls.push({name,args});
      return respond(name,args,calls);
    }}};
    const result=await api.loadPayrollReportExpected(auth,start,end);
    return {result,calls};
  };
  const batch=(_,args)=>{
    const data=[];
    for(let dt=new Date(args.p_start); dt<=new Date(args.p_end); dt.setUTCDate(dt.getUTCDate()+1)){
      data.push({business_date:dt.toISOString().slice(0,10),expected_total:String(dt.getUTCDate()+.05)});
    }
    return {data};
  };
  for(const [start,end,days] of [
    ['2026-03-06','2026-03-12',7],['2026-12-23','2027-01-05',14],['2026-03-16','2026-03-31',16],
    ['2026-02-01','2026-02-28',28],['2028-02-01','2028-02-29',29],['2026-11-01','2026-11-30',30],
    ['2026-12-01','2026-12-31',31],['2026-12-01','2027-01-01',32],
  ]) {
    const {result,calls}=await run(start,end,batch);
    assert.equal(calls.length,Math.ceil(days/31));
    assert.ok(calls.every(c=>c.name==='get_payroll_expected_range'));
    assert.equal(result.size,days);
    for(const [date,amount] of result) assert.equal(amount,Number(date.slice(8))+.05);
  }
  const row={business_date:day,expected_total:0};
  for(const reply of [{data:[]},{data:[row,row]},{data:[{...row,business_date:'2026-12-24'}]},
    {data:[{...row,expected_total:null}]},{data:[{...row,expected_total:'NaN'}]},
    {error:{code:'42501'}},{error:{code:'42883',message:'nested dependency'}}]){
    await assert.rejects(run(day,day,(name)=>{
      assert.equal(name,'get_payroll_expected_range');
      return reply;
    }),/reconciliation/);
  }
  const legacy=await run(day,'2026-12-26',name=>name==='get_payroll_expected_range'?
    {error:{code:'PGRST202'}}:{data:{expectedService:0}});
  assert.equal(legacy.calls.length,3);
  assert.equal(legacy.result.size,2);
  assert.equal(legacy.result.get(day),0);
  await assert.rejects(run('2026-12-01','2026-12-31',(name,args)=>name==='get_payroll_expected_range'?
    {error:{code:'PGRST202'}}:args.p_date==='2026-12-16'?{error:{code:'42501'}}:{data:{expectedService:10}}),/reconciliation/);
  for(const applyImmediately of [true,false]) {
    await assert.rejects(api.submitDailyClosingCorrection({applyImmediately}),/read-only history/);
  }
  await assert.rejects(api.applyDailyClosingCorrection({}),/read-only history/);
});
