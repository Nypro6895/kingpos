begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
-- Live installation prelude: apply before 20261202020000_attention_selection.
-- Fresh replay already supplies these private helpers through the historical
-- display-context migration. Never replay its older candidates definition:
-- closing Short/Over, Gift and Reward projections must remain untouched.
do $preflight$
begin
 if to_regclass('public.financial_input_events') is null then raise exception 'Financial input event prerequisite missing';end if;
 if exists(select 1 from pg_attribute where attrelid='public.financial_input_events'::regclass and attname='attention_context' and not attisdropped and atttypid<>'jsonb'::regtype) then
  raise exception 'Unexpected attention context column type';
 end if;
end $preflight$;
alter table public.financial_input_events add column if not exists attention_context jsonb;

do $install$
begin
 if to_regprocedure('public.capture_ticket_attention_context()') is null then
  execute $definition$
   create function public.capture_ticket_attention_context() returns trigger
   language plpgsql security definer set search_path=pg_catalog,public as $body$
   declare call_stack text;
   begin
    if new.kind='ticket' then
     get diagnostics call_stack = pg_context;
     select jsonb_build_object('source',case when call_stack like '%submit_owner_workspace_receipt_core(%' then 'Owner' when call_stack like '%submit_pos_portable_receipt(%' then 'POS' else 'Unknown' end,'customerName',c.name) into new.attention_context
     from public.pos_tickets t left join public.customers c on c.id=t.customer_id and c.location_id=t.salon_id
     where t.id=new.source_id and t.salon_id=new.salon_id;
    end if;
    return new;
   end;$body$;
  $definition$;
 elsif (select prorettype from pg_proc where oid='public.capture_ticket_attention_context()'::regprocedure)<>'trigger'::regtype then
  raise exception 'Unexpected attention capture helper signature';
 end if;

 if to_regprocedure('public.owner_attention_event_context(uuid)') is null then
  execute $definition$
   create function public.owner_attention_event_context(p_event uuid) returns jsonb
   language sql stable security definer set search_path=pg_catalog,public as $body$
    select coalesce(e.attention_context,'{}'::jsonb)||jsonb_build_object(
     'source',case when e.attention_context->>'source' in ('Owner','POS') then e.attention_context->>'source' when r.actor_scope like 'owner:%' then 'Owner' when r.actor_scope like 'portable:%' then 'POS' else 'Unknown' end,
     'createdBy',(select c.actor_name from public.financial_input_events c
       where c.salon_id=e.salon_id and c.source_id=e.source_id and c.kind='ticket' and c.created_at<=e.created_at
       and c.before_values='{}'::jsonb order by c.created_at,c.id limit 1))
    from public.financial_input_events e left join public.pos_ticket_input_requests r
    on r.salon_id=e.salon_id and r.request_id=e.request_id and r.ticket_id=e.source_id where e.id=p_event;
   $body$;
  $definition$;
 elsif (select prorettype from pg_proc where oid='public.owner_attention_event_context(uuid)'::regprocedure)<>'jsonb'::regtype then
  raise exception 'Unexpected attention context helper signature';
 end if;
end $install$;
revoke all on function public.capture_ticket_attention_context() from public,anon,authenticated,service_role;
revoke all on function public.owner_attention_event_context(uuid) from public,anon,authenticated,service_role;

do $capture$
begin
 if not exists(select 1 from pg_trigger where tgrelid='public.financial_input_events'::regclass and tgname='capture_ticket_attention_context' and not tgisinternal) then
  create trigger capture_ticket_attention_context before insert on public.financial_input_events for each row execute function public.capture_ticket_attention_context();
 elsif not exists(select 1 from pg_trigger where tgrelid='public.financial_input_events'::regclass and tgname='capture_ticket_attention_context' and not tgisinternal and tgfoid='public.capture_ticket_attention_context()'::regprocedure and tgtype=7 and tgenabled='O') then
  raise exception 'Unexpected attention capture trigger; preserve current definition for review';
 end if;
end $capture$;
-- No historical event backfill, ticket mutation or candidates replacement.
-- attention_selection joins the private helper into exact event facts itself.
commit;
