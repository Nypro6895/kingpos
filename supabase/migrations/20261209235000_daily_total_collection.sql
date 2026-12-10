begin;
set local lock_timeout='5s';

-- Existing entries used a separate tip field. Preserve their original amounts;
-- project the recorded card tips into the inclusive total until the next edit.
alter table public.pos_daily_closings add column collection_includes_tips boolean not null default false;
alter table public.pos_daily_closings alter column collection_includes_tips set default true;
create function public.mark_total_collection_write() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if current_setting('reylumi.total_collection_write',true)='true' then new.collection_includes_tips:=true;end if;
 return new;
end;$$;
revoke all on function public.mark_total_collection_write() from public,anon,authenticated;
create trigger ab_total_collection_write before insert or update on public.pos_daily_closings for each row execute function public.mark_total_collection_write();

-- Keep source ledgers and historical input values unchanged. Only the report
-- projection changes: cash/card/other now include all collected tips.
alter function public.daily_input_reconciliation_values(uuid,date) rename to daily_input_reconciliation_before_total_collection;
revoke all on function public.daily_input_reconciliation_before_total_collection(uuid,date) from public,anon,authenticated,service_role;
create function public.daily_input_reconciliation_values(p_salon uuid,p_date date) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare f jsonb; expected numeric; legacy_tip numeric:=0; closing public.pos_daily_closings%rowtype;
begin
 f:=public.daily_input_reconciliation_before_total_collection(p_salon,p_date);
 select * into closing from public.pos_daily_closings where salon_id=p_salon and report_date=p_date;
 if closing.live_report_entered_at is not null and not closing.collection_includes_tips then legacy_tip:=coalesce(closing.tip_input,0);end if;
 if legacy_tip<>0 then f:=jsonb_set(f,'{actualService}',to_jsonb((f->>'actualService')::numeric+legacy_tip));f:=jsonb_set(f,'{closingInputs,creditCardAmount}',to_jsonb(closing.credit_card_amount+legacy_tip));end if;
 expected:=round((f->>'expectedService')::numeric+coalesce((f->>'expectedTip')::numeric,0),2);
 return f||jsonb_build_object('collectionIncludesTips',true,'expectedTotal',expected,'expectedService',expected,
  'serviceDifference',case when f->>'actualService' is not null then round((f->>'actualService')::numeric-expected,2) end,
  'actualTip',null,'tipDifference',null);
end;$$;
revoke all on function public.daily_input_reconciliation_values(uuid,date) from public,anon,authenticated,service_role;

alter function public.owner_live_report_state(uuid,date) rename to owner_live_report_state_before_total_collection;
revoke all on function public.owner_live_report_state_before_total_collection(uuid,date) from public,anon,authenticated,service_role;
create function public.owner_live_report_state(p_salon uuid,p_date date) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb; closing public.pos_daily_closings%rowtype;
begin
 result:=public.owner_live_report_state_before_total_collection(p_salon,p_date);
 select * into closing from public.pos_daily_closings where salon_id=p_salon and report_date=p_date;
 if closing.live_report_entered_at is not null and not closing.collection_includes_tips then result:=jsonb_set(result,'{closingInputs,creditCardAmount}',to_jsonb(closing.credit_card_amount+coalesce(closing.tip_input,0)));end if;
 return result;
end;$$;
revoke all on function public.owner_live_report_state(uuid,date) from public,anon,authenticated,service_role;

alter function public.write_daily_report_inputs(uuid,date,jsonb) rename to write_daily_report_inputs_before_total_collection;
revoke all on function public.write_daily_report_inputs_before_total_collection(uuid,date,jsonb) from public,anon,authenticated,service_role;
create function public.write_daily_report_inputs(p_salon uuid,p_date date,p_values jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
declare previous text:=current_setting('reylumi.total_collection_write',true);
begin
 if p_date>public.get_salon_business_date(p_salon) then raise exception 'Choose today or an earlier date.' using errcode='22023';end if;
 if jsonb_typeof(p_values->'tipInput')='number' then
  if (p_values->>'tipInput')::numeric<0 or (p_values->>'tipInput')::numeric<>round((p_values->>'tipInput')::numeric,2) then raise exception 'Enter a valid tip amount.' using errcode='22023';end if;
  p_values:=jsonb_set(p_values,'{creditCardAmount}',to_jsonb((p_values->>'creditCardAmount')::numeric+(p_values->>'tipInput')::numeric));
 end if;
 perform set_config('reylumi.total_collection_write','true',true);
 perform public.write_daily_report_inputs_before_total_collection(p_salon,p_date,p_values-'tipInput');
 perform set_config('reylumi.total_collection_write',coalesce(previous,''),true);
exception when others then
 perform set_config('reylumi.total_collection_write',coalesce(previous,''),true);raise;
end;$$;
revoke all on function public.write_daily_report_inputs(uuid,date,jsonb) from public,anon,authenticated,service_role;

create table public.daily_collection_closings (
 salon_id uuid not null references public.locations(id) on delete cascade,business_date date not null,
 closed_at timestamptz not null,captured_at timestamptz not null default clock_timestamp(),
 values jsonb not null,primary key(salon_id,business_date)
);
alter table public.daily_collection_closings enable row level security;
revoke all on public.daily_collection_closings from public,anon,authenticated;
grant select on public.daily_collection_closings to authenticated;
create policy daily_collection_closings_owner_read on public.daily_collection_closings for select to authenticated using(public.payroll_live_is_owner(salon_id));
create function public.guard_daily_collection_closing() returns trigger language plpgsql set search_path=pg_catalog as $$begin if tg_op='DELETE' and not exists(select 1 from public.locations where id=old.salon_id) then return old;end if;raise exception 'The original daily closing cannot change';end;$$;
create trigger daily_collection_closing_immutable before update or delete on public.daily_collection_closings for each row execute function public.guard_daily_collection_closing();
revoke all on function public.guard_daily_collection_closing() from public,anon,authenticated;

create function public.ensure_daily_collection_closing(p_salon uuid,p_date date) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if p_date is null or p_date>=(clock_timestamp() at time zone public.get_salon_business_timezone(p_salon))::date then return;end if;
 -- Same lock as both Owner and Portable save commands. Before-write callers
 -- capture the previous state even if the scheduled catch-up has not run yet.
 perform pg_advisory_xact_lock(hashtextextended('pos-closing:'||p_salon::text||p_date::text,0));
 if exists(select 1 from public.daily_collection_closings where salon_id=p_salon and business_date=p_date) then return;end if;
 insert into public.daily_collection_closings(salon_id,business_date,closed_at,values)
 values(p_salon,p_date,((p_date+1)::timestamp at time zone public.get_salon_business_timezone(p_salon)),public.daily_input_reconciliation_values(p_salon,p_date))
 on conflict(salon_id,business_date) do nothing;
end;$$;
revoke all on function public.ensure_daily_collection_closing(uuid,date) from public,anon,authenticated,service_role;

create function public.capture_daily_collection_before_change() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare r jsonb; salon uuid; day date; ticket uuid;
begin
 r:=case when tg_op='INSERT' then to_jsonb(new) else to_jsonb(old) end;
 salon:=(r->>'salon_id')::uuid;
 if tg_table_name='pos_daily_closings' then day:=(r->>'report_date')::date;
 elsif tg_table_name='staff_day_financial_inputs' then day:=(r->>'business_date')::date;
 elsif tg_table_name='pos_tickets' then day:=((r->>'opened_at')::timestamptz at time zone public.get_salon_business_timezone(salon))::date;
 elsif tg_table_name='gift_card_counter_sales' then day:=((r->>'created_at')::timestamptz at time zone public.get_salon_business_timezone(salon))::date;
 else
  ticket:=coalesce(r->>'pos_ticket_id',r->>'ticket_id')::uuid;
  select t.salon_id,(t.opened_at at time zone public.get_salon_business_timezone(t.salon_id))::date into salon,day from public.pos_tickets t where t.id=ticket;
 end if;
 if salon is not null and day is not null then perform public.ensure_daily_collection_closing(salon,day);end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
revoke all on function public.capture_daily_collection_before_change() from public,anon,authenticated;
create trigger aa_daily_collection_capture before insert or update or delete on public.pos_daily_closings for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before update or delete on public.pos_tickets for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.staff_day_financial_inputs for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.pos_ticket_item_turn_parts for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.pos_ticket_items for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.pos_ticket_staff_earnings for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.gift_card_ledger for each row execute function public.capture_daily_collection_before_change();
create trigger aa_daily_collection_capture before insert or update or delete on public.gift_card_counter_sales for each row execute function public.capture_daily_collection_before_change();

create or replace function public.reconcile_daily_inputs(p_salon uuid,p_date date) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $$
declare facts jsonb; original jsonb; existing public.daily_reconciliation_cases%rowtype; diff numeric; state text; case_id uuid;
begin
 if p_date>=(clock_timestamp() at time zone public.get_salon_business_timezone(p_salon))::date then return null;end if;
 perform public.ensure_daily_collection_closing(p_salon,p_date);
 perform pg_advisory_xact_lock(hashtextextended('daily-reconciliation:'||p_salon::text||p_date::text,0));
 facts:=public.daily_input_reconciliation_values(p_salon,p_date);
 select values into original from public.daily_collection_closings where salon_id=p_salon and business_date=p_date;
 select * into existing from public.daily_reconciliation_cases where salon_id=p_salon and business_date=p_date for update;
 -- Preserve the closing as revision one, including balanced days. Later entries
 -- are the effective values; the first row can never be rewritten by an edit.
 if existing.id is null then
  diff:=(original->>'serviceDifference')::numeric;
  state:=case when diff is null then 'missing' when diff=0 then 'resolved' when diff<0 then 'short' else 'over' end;
  insert into public.daily_reconciliation_cases(salon_id,business_date,revision,status,latest_values) values(p_salon,p_date,1,state,original) returning * into existing;
  insert into public.daily_reconciliation_revisions(case_id,revision,values) values(existing.id,1,original);
 end if;
 if existing.latest_values-'staffInputs'=facts-'staffInputs' then return existing.id;end if;
 diff:=(facts->>'serviceDifference')::numeric;
 state:=case when diff is null then 'missing' when diff=0 then 'resolved' when diff<0 then 'short' else 'over' end;
 update public.daily_reconciliation_cases set revision=revision+1,status=state,latest_values=facts,updated_at=clock_timestamp() where id=existing.id returning id into case_id;
 insert into public.daily_reconciliation_revisions(case_id,revision,values) select id,revision,latest_values from public.daily_reconciliation_cases where id=case_id;
 return case_id;
end;$$;

create or replace function public.audit_daily_report_inputs() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare b jsonb:='{}'; a jsonb:='{}'; salon uuid:=case when tg_op='DELETE' then old.salon_id else new.salon_id end; day date:=case when tg_op='DELETE' then old.report_date else new.report_date end; source uuid:=case when tg_op='DELETE' then old.id else new.id end;
begin
 if day>=(clock_timestamp() at time zone public.get_salon_business_timezone(salon))::date then return null;end if;
 if tg_op<>'INSERT' then b:=jsonb_build_object('cash_amount',old.cash_amount,'credit_card_amount',old.credit_card_amount+case when not old.collection_includes_tips and old.live_report_entered_at is not null then coalesce(old.tip_input,0) else 0 end,'other_amount',old.other_amount,'entered',old.live_report_entered_at is not null,'note',old.note);end if;
 if tg_op<>'DELETE' then a:=jsonb_build_object('cash_amount',new.cash_amount,'credit_card_amount',new.credit_card_amount,'other_amount',new.other_amount,'entered',new.live_report_entered_at is not null,'note',new.note);end if;
 if a is distinct from b then
  perform public.record_financial_input_event(salon,'daily_report',day,source,b,a,'Daily collection updated','[]'::jsonb,null,false);
  perform public.reconcile_daily_inputs(salon,day);
 end if;
 return null;
end;$$;

-- Keep the existing event, gift and reward attention categories. Only replace
-- the closing category and hide yesterday's unsubmitted queue reminders.
alter function public.owner_attention_candidates(uuid) rename to owner_attention_candidates_before_total_collection;
revoke all on function public.owner_attention_candidates_before_total_collection(uuid) from public,anon,authenticated,service_role;
create function public.owner_attention_candidates(p_salon uuid)
returns table(item_key text,kind text,business_date date,occurred_at timestamptz,label text,detail text,target_href text,facts jsonb)
language sql stable security definer set search_path=pg_catalog,public as $$
 with clock as(select public.get_salon_business_date(p_salon) today,public.get_salon_business_timezone(p_salon) zone),
 days as(
  select report_date d from public.pos_daily_closings where salon_id=p_salon
  union select (opened_at at time zone c.zone)::date from public.pos_tickets cross join clock c where salon_id=p_salon and status='closed'
  union select business_date from public.staff_day_financial_inputs where salon_id=p_salon
  union select (created_at at time zone c.zone)::date from public.gift_card_counter_sales cross join clock c where salon_id=p_salon and status='completed'
 ), balances as(select d,public.daily_input_reconciliation_values(p_salon,d) f from days cross join clock c where d<c.today)
 select o.* from public.owner_attention_candidates_before_total_collection(p_salon) o cross join clock c where o.kind<>'closing' and (o.kind<>'checkin' or o.business_date=c.today)
 union all
 select 'closing:'||d||':'||md5((f-'staffInputs')::text),'closing',d,((d+1)::timestamp at time zone c.zone),
 case when f->>'actualService' is null then 'Collection not entered · '||to_char(d,'Mon DD') else case when (f->>'serviceDifference')::numeric<0 then 'Short ' else 'Over ' end||public.financial_notice_money(to_jsonb(abs((f->>'serviceDifference')::numeric)))||' · '||to_char(d,'Mon DD') end,
 'Review daily collections.','/reports?date='||d||'#daily-closing',f||jsonb_build_object('fingerprint',md5((f-'staffInputs')::text))
 from balances cross join clock c where f->>'actualService' is null or (f->>'serviceDifference')::numeric<>0;
$$;
revoke all on function public.owner_attention_candidates(uuid) from public,anon,authenticated,service_role;


-- Shop Money uses the same total; never add tips or gift sales a second time.
create or replace function public.shop_payroll_collections(p_salon uuid,p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb;
begin
 if not coalesce(public.lifecycle_user_is_salon_owner(p_salon,public.current_public_user_id(),false),false) then raise exception 'Owner access required';end if;
 if p_end<p_start or p_end-p_start>366 then raise exception 'Invalid collection range';end if;
 select coalesce(jsonb_agg(to_jsonb(c)||jsonb_build_object('expected',facts.v->'expectedTotal')),'[]') into result
 from public.shop_daily_collections c cross join lateral(select public.daily_input_reconciliation_values(p_salon,c.business_date) v) facts
 where c.salon_id=p_salon and c.business_date between p_start and p_end
 and c.legacy_snapshot is not distinct from (select jsonb_build_object('cash',cash_amount,'card',credit_card_amount,'other',other_amount,'tip',coalesce(tip_input,0),'entered',live_report_entered_at is not null) from public.pos_daily_closings where salon_id=p_salon and report_date=c.business_date);
 return result;
end;$$;

create or replace function public.reconcile_closed_business_days(p_limit integer default 200) returns integer
language plpgsql security definer set search_path=pg_catalog as $$
declare target record; count_done integer:=0;
begin
 for target in select dates.salon_id,dates.business_date from (
   select salon_id,(opened_at at time zone public.get_salon_business_timezone(salon_id))::date business_date from public.pos_tickets where status='closed'
   union select salon_id,report_date from public.pos_daily_closings
   union select salon_id,business_date from public.staff_day_financial_inputs
   union select salon_id,(created_at at time zone public.get_salon_business_timezone(salon_id))::date from public.gift_card_counter_sales where status='completed'
   union select salon_id,business_date from public.daily_reconciliation_cases
 ) dates left join public.daily_reconciliation_checks checks using(salon_id,business_date) where dates.business_date<(clock_timestamp() at time zone public.get_salon_business_timezone(dates.salon_id))::date order by checks.checked_at nulls first,dates.business_date desc,dates.salon_id limit greatest(1,least(p_limit,1000)) loop
   perform public.reconcile_daily_inputs(target.salon_id,target.business_date);count_done:=count_done+1;
   insert into public.daily_reconciliation_checks values(target.salon_id,target.business_date,clock_timestamp()) on conflict(salon_id,business_date) do update set checked_at=excluded.checked_at;
 end loop;
 return count_done;
end;$$;


alter function public.shop_money_read(uuid,date,date) rename to shop_money_read_before_total_collection;
revoke all on function public.shop_money_read_before_total_collection(uuid,date,date) from public,anon,authenticated,service_role;
create function public.shop_money_read(p_salon uuid,p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare original jsonb;
begin
 original:=public.shop_money_read_before_total_collection(p_salon,p_start,p_end);
 return original||jsonb_build_object('legacy',coalesce((select jsonb_agg(j.value||jsonb_build_object('includesTips',c.collection_includes_tips)) from jsonb_array_elements(original->'legacy') j(value) join public.pos_daily_closings c on c.salon_id=p_salon and c.report_date=(j.value->>'business_date')::date),'[]'::jsonb),'days',coalesce((select jsonb_agg(jsonb_build_object('date',j.value->>'date','expected',public.daily_input_reconciliation_values(p_salon,(j.value->>'date')::date)->'expectedTotal') order by j.value->>'date') from jsonb_array_elements(original->'days') j(value)),'[]'::jsonb));
end;$$;
revoke all on function public.shop_money_read(uuid,date,date) from public;
grant execute on function public.shop_money_read(uuid,date,date) to authenticated;

-- Run every minute; missed runs are safe because before-write capture uses the
-- same lock, and reads already treat every earlier business date as closed.
do $$begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='reylumi-daily-input-reconciliation';
  perform cron.schedule('reylumi-daily-input-reconciliation','* * * * *','select public.reconcile_closed_business_days(200);');
 end if;
end;$$;
notify pgrst,'reload schema';
commit;
