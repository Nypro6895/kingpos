begin;

-- Cached Saved tickets can still refer to a historical anonymous profile.
-- The installed receipt core deliberately writes those unlinked sales with
-- customer_id=NULL. Reconcile that one representation change before the
-- existing strict binding checks; real people and linked journeys stay exact.
do $identity$
declare definition text; anchor text; replacement text;
begin
 definition:=pg_get_functiondef('public.pos_portable_bind_shared_draft_receipt(uuid,uuid,uuid)'::regprocedure);
 if position('portable-saved-walkin-receipt-v1' in definition)=0 then
  anchor:=' select * into t from pos_tickets where id=p_ticket and salon_id=p_salon and status=''closed'' for update;';
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review shared receipt binding before Walk-in reconciliation';
  end if;
  replacement:=anchor||$body$
 -- portable-saved-walkin-receipt-v1
 if d.id is not null and t.id is not null and t.customer_id is null
  and d.visit_id is null and d.booking_id is null
  and nullif(d.payload#>>'{draft,customerVisitId}','') is null
  and nullif(d.payload#>>'{draft,sourceBookingId}','') is null
  and nullif(d.payload#>>'{draft,heldTicket,visitId}','') is null
  and public.customer_is_walk_in_input(d.payload#>>'{draft,customerName}',d.payload#>>'{draft,customerLookup}')
  and exists(select 1 from public.customers c where c.id=nullif(d.payload#>>'{draft,customerId}','')::uuid
   and c.location_id=p_salon and public.customer_is_walking(c)) then
  d.payload:=jsonb_set(d.payload,'{draft}',(d.payload->'draft')||jsonb_build_object('customerId',null));
  d.payload:=jsonb_set(d.payload,'{customer}','null'::jsonb);
  update public.pos_portable_shared_drafts set payload=d.payload where id=d.id;
 end if;
$body$;
  execute replace(definition,anchor,replacement);
 end if;
end;$identity$;

-- The wrapper loaded its recovery data before the receipt transaction. Read
-- the exact bound row again so its final update cannot restore a legacy ID.
-- Replacing the installed definition preserves outer day/replay/reward rules
-- and every existing function grant.
do $wrapper$
declare target regprocedure; definition text; anchor text; candidates integer:=0;
begin
 anchor:=' perform pos_portable_bind_shared_draft_receipt(salon,d.id,ticket);';
 for target in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('submit_pos_portable_receipt','submit_pos_portable_receipt_before_shared_day')
 loop
  definition:=pg_get_functiondef(target);
  if position(anchor in definition)=0 then continue;end if;
  candidates:=candidates+1;
  if position('portable-saved-walkin-reload-v1' in definition)>0 then continue;end if;
  if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
   raise exception 'Review shared receipt recovery refresh';
  end if;
  execute replace(definition,anchor,anchor||E'\n -- portable-saved-walkin-reload-v1\n select * into d from public.pos_portable_shared_drafts where id=shared and salon_id=salon for update;');
 end loop;
 if candidates<>1 then raise exception 'Review installed shared receipt adapter before Walk-in reconciliation';end if;
end;$wrapper$;

notify pgrst,'reload schema';
commit;
