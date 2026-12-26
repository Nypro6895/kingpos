import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [salon, customer, member, owner, tech, object, other] = [1,2,3,4,5,6,7].map(id);
const migration = "supabase/migrations/20261225115500_notification_event_copy.sql";
const privateEn = {title:"Reylumi", body:"You have a new notification."};
const privateVi = {title:"Reylumi", body:"Bạn có thông báo mới."};

async function fixture(db) {
  // Only the rows read by the formatter. No real devices, network or workers.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table app_notifications(notification_type text,recipient_kind text,recipient_user_id uuid,
       salon_id uuid,event_key text,title text,body text);
    create table locations(id uuid primary key, name text);
    create table customers(id uuid, location_id uuid,customer_user_id uuid,name text);
    create table staff(id uuid primary key, salon_id uuid,display_name text,is_active boolean,account_user_id uuid);
    create table services(id uuid,salon_id uuid,name text,base_price numeric);
    create table customer_visits(id uuid primary key,salon_id uuid,customer_id uuid,status text);
    create table service_relay_offers(id uuid,visit_id uuid,requested_service_id uuid,status text,staff_id uuid,expires_at timestamptz);
    create table personal_qr_ready(request_id uuid,salon_id uuid,visit_id uuid,chair text,staff_id uuid);
    create table financial_input_events(id uuid,salon_id uuid,kind text,business_date date,after_values jsonb);
    create table financial_input_event_staff(event_id uuid,staff_id uuid,salon_id uuid,kind text,business_date date,after_values jsonb);
    create table payroll_period_bases(id uuid,salon_id uuid,period_start date);
    create table payroll_owner_adjustments(id uuid,salon_id uuid,staff_id uuid,base_id uuid,delta_amount numeric);
    create table payroll_live_change_history(id uuid,salon_id uuid,staff_id uuid,period_start date,source_id uuid);
    create table reward_ledger(id uuid,salon_id uuid,user_id uuid,ticket_id uuid,delta int);
    create table gift_cards(id uuid,salon_id uuid,owner_id uuid,generation int,status text,balance int);
    create function financial_input_staff_recipient(uuid,uuid) returns uuid language sql stable as $$
      select account_user_id from staff where salon_id=$1 and id=$2 and is_active $$;
    create function financial_input_ticket_owners(uuid) returns table(user_id uuid) language sql stable as $$
      select '${owner}'::uuid where $1='${salon}' $$;
    create function lifecycle_user_is_salon_owner(uuid,uuid,boolean) returns boolean language sql stable as $$
      select $1='${salon}' and $2='${owner}' $$;
    create function notification_daily_difference_facts(uuid,date) returns jsonb language sql stable as $$
      select '{"serviceDifference":-45.15}'::jsonb $$;
    create function appointment_visit_assignments(uuid) returns table(staff_id uuid,staff_name text) language sql stable as $$
      select id,display_name from staff where id='${tech}' and $1='${object}' $$;
    insert into locations values('${salon}','Luna Nails');
    insert into staff values ('${tech}','${salon}','Linh',true,'${member}'),('${other}','${salon}','Mai',true,'${other}');
    insert into customers values('${object}','${salon}','${customer}','Emma');
    insert into services values('${object}','${salon}','Gel manicure',42);
    insert into customer_visits values('${object}','${salon}','${object}','waiting');
    insert into service_relay_offers values('${object}','${object}','${object}','offered','${tech}',now()+interval '60 seconds');
    insert into personal_qr_ready values('${object}','${salon}','${object}','4','${tech}');
    insert into financial_input_events values('${object}','${salon}','ticket','2026-12-26','{"ticket_number":"184","service_total":80,"tip_amount":16,"notes":"DO-NOT-PUBLISH"}');
    insert into financial_input_event_staff values
      ('${object}','${other}','${salon}','ticket','2026-12-26','{"service_total":38,"tip_amount":6}'),
      ('${object}','${tech}','${salon}','ticket','2026-12-26','{"ticket_number":184,"service_total":42,"tip_amount":10,"notes":"DO-NOT-PUBLISH"}');
    insert into payroll_live_change_history values('${object}','${salon}','${tech}','2026-12-21');
    insert into payroll_period_bases values('${object}','${salon}','2026-12-21');
    insert into payroll_owner_adjustments values('${object}','${salon}','${tech}','${object}',12.50);
    insert into reward_ledger values('${object}','${salon}','${customer}','${object}',30);
    insert into gift_cards values('${object}','${salon}','${customer}',1,'active',4312);
  `);
  const history = await readFile("supabase/migrations/20261030100000_history_notification_semantics.sql","utf8");
  await db.exec(history.slice(history.indexOf("create function public.financial_notice_money("),history.indexOf("create function public.financial_input_staff_recipient(")));
  await db.exec(await readFile(migration,"utf8"));
}

test("device previews use only localized, recipient-scoped event fields", {timeout:45000},async t => {
  const db=new PGlite();
  try {
    await fixture(db);
    const scalar=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
    const render=(type,opts={})=>scalar(
      "select public.notification_event_copy(jsonb_populate_record(null::app_notifications,$1::jsonb),$2,$3,$4)",
      [JSON.stringify({notification_type:type,recipient_kind:opts.role??"customer",
        recipient_user_id:opts.recipient??customer,salon_id:opts.salon??salon,event_key:opts.key??type+":"+object,
        title:opts.title??"DO-NOT-PUBLISH $7.00",body:"DO-NOT-PUBLISH $7.00 +1 (555) 123-4567"}),
        opts.vi??false,opts.mode===undefined?"detail":opts.mode,opts.amounts??false]);
    const staff={role:"staff",recipient:member}, manager={role:"owner_manager",recipient:owner};
    const relay={...staff,key:"service-relay:"+object};
    const ticket={...staff,key:"financial-input:"+object+":"+tech};
    const ownerTicket={...manager,key:"financial-input-owner:"+object+":"+owner};
    await t.test("formatter and label helpers are not callable from public API roles",async()=>{
      for(const role of ["anon","authenticated","service_role"]) for(const signature of [
        "notification_event_copy(app_notifications,boolean,text,boolean)","notification_preview_label(text,integer)"
      ]) assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')",[role,signature]),false);
    });
    await t.test("labels reject money, contact details and credentials before truncation",async()=>{
      const label=v=>scalar("select notification_preview_label($1,12)",[v]);
      for(const value of [null,"","  ","Linh $50","USD 80","x@y.test","555.102.3434","Linh +1 (608) 555-5666","OTP 13","https://host","Mai 8 1 5 0","Anna\u200b 012345","abc".repeat(180)]) assert.equal(await label(value),null);
      assert.equal(await label(" Linh \r\n Lê  "),"Linh Lê");
      assert.equal(await label("Pedicure deluxe"),"Pedicure de…");
    });
    await t.test("every current non-booking catalog type gets distinct EN/VI copy with strict private fallback",async()=>{
      const catalog=await readFile("lib/notification-catalog.ts","utf8");
      const types=new Set([...catalog.matchAll(/\{ type: "([^"]+)",(?: sourceType: "[^"]+",)? group: "(?!booking)/g)].map(m=>m[1].split(".")[0]));
      assert.ok(types.size>=39);
      for(const type of [...types,"owner_transfer_accepted","security_portable_pair_temporary_lock","security_portable_pair_permanent_lock"]) {
        const opts=type==="service_relay_offer"?relay:{};
        const en=await render(type,opts),vi=await render(type,{...opts,vi:true});
        assert.notEqual(en.title,"Reylumi",type);
        assert.notEqual(en.title,vi.title,type);
        for(const copy of [en,vi]) {
          assert.ok(copy.title.length>0 && copy.title.length<=160 && copy.body.length>0 && copy.body.length<=500,type);
          assert.doesNotMatch(JSON.stringify(copy),/DO-NOT-PUBLISH|\$|123-4567/,type);
          assert.ok((JSON.stringify(copy).match(/Luna Nails/g)??[]).length<=1,type);
        }
        assert.deepEqual(await render(type,{...opts,mode:"private",amounts:true}),privateEn);
        assert.deepEqual(await render(type,{...opts,mode:"private",amounts:true,vi:true}),privateVi);
      }
      for(const mode of [null,"other",""]) assert.deepEqual(await render("admin_message",{mode}),privateEn);
      assert.deepEqual(await render("unknown"),privateEn);
    });
    await t.test("relay offer, arrival and ready use the current assignee, visit, and salon",async()=>{
      const offer=await render("service_relay_offer",relay);
      assert.match(offer.body,/Emma · Gel manicure · Luna Nails/);
      assert.doesNotMatch((await render("service_relay_offer",{...relay,mode:"compact"})).body,/Emma|Gel/);
      assert.match((await render("service_relay_offer",{...relay,amounts:true})).body,/\$42.00/);
      for(const extra of [{recipient:other},{salon:other},{key:"service-relay:bad"},{role:"customer"}])
        assert.deepEqual(await render("service_relay_offer",{...relay,...extra}),privateEn);
      const checkin=await render("salon_check_in",{...manager,vi:true,key:"check-in-manager:"+object+":"+owner});
      assert.match(checkin.body,/Emma · Linh · Luna Nails/);
      assert.match((await render("salon_check_in",{...staff,key:"check-in:"+object+":"+member})).body,/Emma/);
      assert.doesNotMatch((await render("salon_check_in",{...staff,recipient:other,key:"check-in:"+object+":"+other})).body,/Emma|Linh/);
      const ready=await render("service_ready",{key:"personal-ready:"+object});
      assert.match(ready.title,/Chair 4/);assert.match(ready.body,/Linh/);
      assert.doesNotMatch((await render("service_ready",{recipient:other,key:"personal-ready:"+object})).body,/Linh/);
      await db.exec("update service_relay_offers set expires_at=now()-interval '1 second'");
      assert.deepEqual(await render("service_relay_offer",relay),privateEn);
    });
    await t.test("ticket and payroll amounts require explicit consent and appropriate staff or owner role",async()=>{
      for(const type of ["ticket_recorded","financial_input_updated"]) {
        const hidden=await render(type,ticket);
        assert.doesNotMatch(hidden.body,/\$/);
        const own=await render(type,{...ticket,amounts:true});
        assert.match(own.title,/#184/);assert.match(own.body,/\$42.00 · Tips \$10.00/);
        assert.doesNotMatch(own.body,/\$80|\$38|DO-NOT-PUBLISH/);
        const full=await render(type,{...ownerTicket,amounts:true});
        assert.match(full.body,/\$80.00 · Tips \$16.00/);
        assert.doesNotMatch((await render(type,{...ticket,recipient:other,amounts:true})).body,/\$/);
        assert.doesNotMatch((await render(type,{...ownerTicket,recipient:other,amounts:true})).body,/\$/);
        assert.doesNotMatch((await render(type,{...ticket,salon:other,amounts:true})).body,/\$/);
      }
      const pay={...staff,key:"payroll-adjustment:"+object};
      assert.match((await render("payroll_adjusted",{...pay,amounts:true})).body,/Dec 21 · \+\$12.50/);
      assert.doesNotMatch((await render("payroll_adjusted",{...pay,amounts:true,recipient:other})).body,/\$/);
      assert.match((await render("payroll_updated",{...staff,vi:true,key:"payroll-live:"+object})).body,/21\/12/);
      const daily={...manager,key:"daily-report-difference:"+salon+":2026-12-26:hash:"+owner};
      assert.match((await render("daily_report_difference",daily)).title,/short · Dec 26/);
      assert.match((await render("daily_report_difference",{...daily,amounts:true})).body,/\$45.15/);
      assert.doesNotMatch((await render("daily_report_difference",{...daily,key:daily.key.replace("12-26","99-99"),amounts:true})).body,/\$/);
    });
    await t.test("wallet, security and support templates cannot re-use arbitrary prose or another user’s data",async()=>{
      const gift={key:"gift_received:"+object+":1:"+customer,amounts:true};
      assert.match((await render("gift_received",gift)).body,/\$43.12/);
      for(const change of [{recipient:other},{key:gift.key.replace(":1:",":2:")},{amounts:false}])
        assert.doesNotMatch((await render("gift_received",{...gift,...change})).body,/\$/);
      assert.match((await render("reward_points_earned")).body,/30 points/);
      assert.doesNotMatch((await render("reward_points_earned",{recipient:other})).body,/30/);
      for(const type of ["support_reply","admin_message","review_information","security_account_changed","security_two_factor_changed","support_case"])
        assert.doesNotMatch(JSON.stringify(await render(type,{amounts:true})),/DO-NOT-PUBLISH|\$/);
      assert.equal((await render("security_account_changed",{title:"Password changed"})).title,"Password changed");
      assert.equal((await render("security_two_factor_changed",{title:"Two-step verification was turned off",vi:true})).title,"Đã tắt xác minh 2 bước");
      assert.match((await render("campaign_pause_reminder",{key:"campaign-pause:"+object+":"+object+":168:"+owner})).title,/7 days/);
    });
  } finally { await db.close(); }
});
