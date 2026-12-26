import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import {startIsolatedSupabase} from './helpers/isolated-supabase-fixture.mjs';

// Two professionals with the same quote. The payment event is synthetic and
// goes through the real service-only RPC. The fixture has no external network.
test('public group assignment and paid add-on finalization', {timeout: 300000}, async t => {
  const images = process.env.TEST_SUPABASE_IMAGES ? JSON.parse(process.env.TEST_SUPABASE_IMAGES) : {
    db:'public.ecr.aws/supabase/postgres:17.11.0.006', auth:'public.ecr.aws/supabase/gotrue:v2.197.0',
    storage:'public.ecr.aws/supabase/storage-api:v1.84.19', rest:'public.ecr.aws/supabase/postgrest:v16.5',
  };
  const f = await startIsolatedSupabase('booking-group-cycle', images, {allowConcurrentFixtureCleanup:true});
  try {
    const owner=f.person('audit-group-owner'),worker={token:f.serviceToken};
    const account=f.rpc(owner,'ensure_personal_account_for_current_user',{p_account_name:'Synthetic audit'})[0].account_id;
    const salon=f.rpc(owner,'create_account_salon_with_owner_staff',{p_account_id:account,p_create_request_key:uid(),p_name:'Synthetic audit salon',p_owner_is_staff:false,p_phone:null,p_address_line1:null,p_address_line2:null,p_city:null,p_state:null,p_postal_code:null,p_country:'US'}).salon_id;
    const [a,b]=[uid(),uid()].sort(),main=uid(),extra=uid();
    f.sql(`update locations set status='active' where id='${salon}';update salon_settings set operating_timezone_iana='UTC' where salon_id='${salon}';
    insert into booking_settings(salon_id,timezone_iana,booking_enabled,online_booking_visible,guest_booking_enabled,auto_assign_enabled,any_professional_enabled,default_cleanup_buffer_minutes,online_booking_window_enabled)
    values('${salon}','UTC',true,true,true,true,true,0,false) on conflict(salon_id) do update set timezone_iana='UTC',booking_enabled=true,online_booking_visible=true,guest_booking_enabled=true,auto_assign_enabled=true,any_professional_enabled=true,default_cleanup_buffer_minutes=0,online_booking_window_enabled=false;
    insert into staff(id,salon_id,display_name,is_active,online_booking_enabled) values('${a}','${salon}','A',true,true),('${b}','${salon}','B',true,true);
    insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled,booking_add_on_group) values('${main}','${salon}','Manicure','Nails',50,30,true,true,null),('${extra}','${salon}','Extra','Add-ons',10,15,true,true,'many');
    insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values('${salon}','${main}','${extra}',true);
    insert into staff_service_assignments(salon_id,staff_id,service_id,is_active,online_bookable) select '${salon}',s.id,v.id,true,true from staff s cross join services v where s.id in ('${a}','${b}') and v.id in ('${main}','${extra}');
    insert into salon_operating_hours(salon_id,day_of_week,opens_at_local,closes_at_local,is_active) select '${salon}',day,'09:00','19:00',true from generate_series(0,6) day;
    insert into staff_availability_rules(salon_id,staff_id,rule_type,day_of_week,starts_at_local,ends_at_local,is_active) select '${salon}',s.id,'working',day,'09:00','19:00',true from generate_series(0,6) day cross join staff s where s.id in ('${a}','${b}');`);
    const day=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const args=(auto,h)=>{const start=day+'T'+h+':00:00Z',mid=day+'T'+h+':30:00Z',end=day+'T'+h+':45:00Z';
    return {p_salon_id:salon,p_customer_first_name:'Synthetic',p_customer_last_name:'Audit',p_customer_phone:'3125550101',p_customer_email:'example@example.invalid',p_start_at:start,p_end_at:end,
    p_lines:[{service_id:main,assigned_staff_id:a,scheduled_start_at:start,scheduled_end_at:mid,unit_price:50,display_order:0,line_type:'service',auto_assigned:auto,cleanup_buffer_minutes:0,parent_service_id:null},{service_id:extra,assigned_staff_id:a,scheduled_start_at:mid,scheduled_end_at:end,unit_price:10,display_order:1,line_type:'add_on',auto_assigned:auto,cleanup_buffer_minutes:0,parent_service_id:main}],
    p_public_notes:null,p_source:'public_profile',p_source_reference_type:null,p_source_reference_id:null,p_idempotency_key:uid()}};
    const create = request => f.http(3000,'/rpc/create_public_booking','POST',request);
    const cycle = () => f.json(`select json_build_array(last_staff_id,version) from booking_staff_cycle where salon_id='${salon}'`);
    const checkLines = (booking, expected) => {
      assert.ok(booking);
      const lines = f.json(`select json_agg(json_build_array(l.assigned_staff_id,p.display_order) order by l.display_order)
        from booking_lines l left join booking_lines p on p.id=l.parent_booking_line_id
        where l.booking_id='${booking}'`);
      assert.deepEqual(lines,expected);
    };
    await t.test('legacy automatic flags advance once per group, including an idempotent retry', () => {
      const req=args(true,'10'), response=create(req);
      assert.equal(response.status,200,response.data?.message);
      checkLines(response.data.booking_id,[[a,null],[a,0]]);
      assert.equal(create(req).data.booking_id,response.data.booking_id);
      assert.deepEqual(cycle(),[a,1]);
    });
    await t.test('explicit choice never rotates, even when a legacy client marks only the extra automatic', () => {
      const req=args(false,'11');
      req.p_lines[1].auto_assigned=true;
      const response=create(req);
      assert.equal(response.status,200,response.data?.message);
      checkLines(response.data.booking_id,[[a,null],[a,0]]);
      assert.deepEqual(cycle(),[a,1]);
    });
    await t.test('an unavailable extra skips the whole candidate, without consuming a second turn', () => {
      const req=args(true,'12');
      req.p_lines[1].auto_assigned=false;
      f.sql(`insert into staff_time_blocks(salon_id,staff_id,block_type,starts_at,ends_at)
        values('${salon}','${b}','time_off','${req.p_lines[1].scheduled_start_at}','${req.p_end_at}');`);
      const response=create(req);
      assert.equal(response.status,200,response.data?.message);
      checkLines(response.data.booking_id,[[a,null],[a,0]]);
      assert.deepEqual(cycle(),[a,2]);
    });
    await t.test('a shared extra used twice stays on its own main service and turn', () => {
      const second=uid(), req=args(true,'16');
      f.sql(`insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled)
        values('${second}','${salon}','Pedicure','Nails',50,30,true,true);
        insert into service_add_on_links(salon_id,parent_service_id,add_on_service_id,is_active) values('${salon}','${second}','${extra}',true);
        insert into staff_service_assignments(salon_id,staff_id,service_id,is_active,online_bookable)
        select '${salon}',id,'${second}',true,true from staff where id in ('${a}','${b}');`);
      const later = iso => new Date(Date.parse(iso)+45*60000).toISOString();
      req.p_lines.push(...req.p_lines.map((line,index)=>({...line,display_order:index+2,
        service_id:index ? extra : second, parent_service_id:index ? second : null,
        scheduled_start_at:later(line.scheduled_start_at),scheduled_end_at:later(line.scheduled_end_at)})));
      req.p_end_at=later(req.p_end_at);
      const response=create(req);
      assert.equal(response.status,200,response.data?.message);
      checkLines(response.data.booking_id,[[b,null],[b,0],[a,null],[a,2]]);
      assert.deepEqual(cycle(),[a,4]);
    });
    f.sql(`insert into booking_deposit_subscriptions(salon_id,installed,enabled,paid_until,trial_ends_at,mode,value,checkout,stripe_account) values('${salon}',true,true,now()+interval '1 day',now()+interval '1 day','fixed',20,'hosted','acct_synthetic') on conflict(salon_id) do update set installed=true,enabled=true,paid_until=excluded.paid_until,trial_ends_at=excluded.trial_ends_at,stripe_account=excluded.stripe_account;`);
    const pay = req => {
      const id=uid();
      const totalCents = req.p_lines.reduce((sum,line) => sum + Math.round(line.unit_price * 100),0);
      f.sql(`insert into booking_deposit_orders(id,salon_id,actor_id,request_key,request_hash,args,total_cents,amount_cents,mode,checkout,stripe_account,is_test)
        values('${id}','${salon}',null,'${req.p_idempotency_key}','synthetic','${JSON.stringify(req)}'::jsonb,${totalCents},2000,'fixed','hosted','acct_synthetic',false);`);
      f.rpc(worker,'booking_deposit_record_payment',{p_order:id,p_intent:'pi_'+uid().replaceAll('-',''),p_refunded:0,p_receipt:null});
      return id;
    };
    const finalize = id => f.rpc(worker,'booking_deposit_finalize',{p_order:id});
    const snapshot = () => f.sql(readFileSync('docs/sql/public-booking-deposit-reconciliation-20261225.sql','utf8'))
      .split(/\r?\n/).filter(line=>line.startsWith('public|') || line.startsWith('manual|'));
    const state = id => f.json(`select json_build_array(status,booking_id is not null,result is not null,refunded_cents,
      (select count(*) from bookings b where b.salon_id=o.salon_id and b.idempotency_key=o.request_key))
      from booking_deposit_orders o where id='${id}'`);
    await t.test('verified payment finalizes once, repeating returns the same booking', () => {
      const id=pay(args(true,'14'));
      assert.deepEqual(state(id),['paid',false,false,0,0]);
      assert.match(snapshot().join(''),/^public\|paid\|.*\|no matching booking\|f\|f\|t\|1\|2000\|0\|2000$/);
      const result=finalize(id);
      assert.equal(result.ok,true);
      checkLines(result.booking_id,[[b,null],[b,0]]);
      assert.equal(finalize(id).booking_id,result.booking_id);
      assert.deepEqual(state(id),['paid',true,true,0,1]);
      assert.deepEqual(snapshot(),[]);
      assert.deepEqual(cycle(),[b,5]);
    });
    await t.test('deferred add-on conflict rolls back booking and persists refund request on every retry', () => {
      const req=args(false,'15');
      req.p_lines[1].assigned_staff_id=b;
      const id=pay(req);
      for(let attempt=0;attempt<2;attempt++) {
        assert.equal(finalize(id).refund,true);
        assert.deepEqual(state(id),['refund_pending',false,false,0,0]);
      }
      assert.deepEqual(cycle(),[b,5]);
    });
    await t.test('a changed extra quote does not charge a new price or consume a turn', () => {
      const id=pay(args(true,'18'));
      f.sql(`update staff_service_assignments set custom_price=12 where staff_id='${a}' and service_id='${extra}'`);
      assert.equal(finalize(id).refund,true);
      assert.deepEqual(state(id),['refund_pending',false,false,0,0]);
      assert.deepEqual(cycle(),[b,5]);
    });
    await t.test('read-only operations snapshot aggregates unresolved payments without exposing identifiers', () => {
      assert.equal(snapshot().length,1);
      assert.match(snapshot()[0],/^public\|refund_pending\|.*\|no matching booking\|f\|f\|t\|2\|4000\|0\|4000$/);
    });
    // A plain service has no add-on links. The add-on price trigger cannot
    // supply its staff override. This is the common single-service checkout.
    const plain = uid();
    f.sql(`insert into services(id,salon_id,name,category,base_price,duration_minutes,is_active,online_booking_enabled)
      values('${plain}','${salon}','Plain service','Nails',50,30,true,true);
      insert into staff_service_assignments(salon_id,staff_id,service_id,is_active,online_bookable,custom_price,custom_duration_minutes)
      select '${salon}',id,'${plain}',true,true,72.50,40 from staff where id in ('${a}','${b}');`);
    const reviewed = (automatic, hour) => {
      const req = args(automatic, hour);
      req.p_idempotency_key = 'review-v1-' + uid().replaceAll('-','').repeat(2);
      req.p_end_at = day + 'T' + hour + ':40:00Z';
      req.p_lines = [{...req.p_lines[0], service_id:plain, assigned_staff_id:b, unit_price:72.50, scheduled_end_at:req.p_end_at}];
      return req;
    };
    const snapshotLine = id => f.json(`select json_build_array(unit_price,line_total,duration_minutes,cleanup_buffer_minutes)
      from booking_lines where booking_id='${id}'`);
    await t.test('a reviewed paid single service stores the price and duration of the chosen professional', () => {
      const id = pay(reviewed(false,'15'));
      const saved = finalize(id);
      assert.equal(saved.ok,true);
      checkLines(saved.booking_id,[[b,null]]);
      assert.deepEqual(snapshotLine(saved.booking_id),[72.50,72.50,40,0]);
    });
    await t.test('a changed reviewed paid quote enters refund_pending even for a specific professional', () => {
      const id = pay(reviewed(false,'18'));
      f.sql(`update staff_service_assignments set custom_price=75 where service_id='${plain}'`);
      assert.equal(finalize(id).refund,true);
      assert.deepEqual(state(id),['refund_pending',false,false,0,0]);
    });
    f.sql(`update booking_deposit_subscriptions set enabled=false where salon_id='${salon}';
      update staff_service_assignments set custom_price=72.50 where service_id='${plain}';`);
    for (const automatic of [false,true]) {
      await t.test(`reviewed ${automatic ? 'Any' : 'specific'} single service uses canonical staff price and duration`, () => {
        const req=reviewed(automatic,automatic ? '13' : '09');
        const response=create(req);
        assert.equal(response.status,200,response.data?.message);
        checkLines(response.data.booking_id,[[automatic ? a : b,null]]);
        assert.deepEqual(snapshotLine(response.data.booking_id),[72.50,72.50,40,0]);
        assert.deepEqual(cycle(),automatic ? [a,6] : [b,5]);
      });
    }
    for (const automatic of [false,true]) {
      await t.test(`reviewed ${automatic ? 'Any' : 'specific'} detects stale price, duration and buffer before committing`, () => {
        for (const change of ['custom_price=75','custom_duration_minutes=35','buffer']) {
          const req = reviewed(automatic,'18');
          if (change==='buffer') f.sql(`update booking_settings set default_cleanup_buffer_minutes=5 where salon_id='${salon}'`);
          else f.sql(`update staff_service_assignments set ${change} where service_id='${plain}'`);
          const response=create(req);
          f.sql(`update staff_service_assignments set custom_price=72.50,custom_duration_minutes=40 where service_id='${plain}';
            update booking_settings set default_cleanup_buffer_minutes=0 where salon_id='${salon}';`);
          assert.equal(response.data.code,'PBQ01',change);
          assert.equal(f.sql(`select count(*) from bookings where salon_id='${salon}' and idempotency_key='${req.p_idempotency_key}'`),'0');
          assert.deepEqual(cycle(),[a,6]);
        }
      });
    }
  } finally {
    f.close();
  }
});
