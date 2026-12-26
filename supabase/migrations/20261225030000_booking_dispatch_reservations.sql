begin;

-- Old workers still claim as sending with a NULL token. Their deliveries and
-- every pre-existing unknown outcome stay on the original no-replay path.
alter table public.booking_message_outbox add column dispatch_reservation uuid;
create index booking_dispatch_reserved_idx on public.booking_message_outbox(updated_at)
 where state='sending' and dispatch_reservation is not null;

-- Keep the installed deposit, edit, day-reset, reminder and contact guards.
-- Refuse to patch an unexpected baseline or a second timeout transition.
do $patch$
declare
 definition text:=pg_get_functiondef('public.claim_booking_messages(integer,boolean,boolean)'::regprocedure);
 anchor text:=$sql$where state='sending' and updated_at<now()-interval '5 minutes'$sql$;
begin
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>1 then
  raise exception 'Review the booking message expiration transition';
 end if;
 execute replace(definition,anchor,anchor||' and dispatch_reservation is null');
end $patch$;

create function public.reserve_booking_deliveries(p_reservation uuid,p_limit integer,p_email_ready boolean,p_sms_ready boolean,p_recovery boolean)
returns setof public.booking_message_outbox language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 remaining integer:=least(greatest(p_limit,0),20);
 job public.booking_message_outbox;
 claimed uuid[];
begin
 if p_reservation is null or p_recovery is null or remaining=0 then return; end if;
 if not p_recovery then
  -- Only untouched rows can become pending. Re-run ALL ordinary eligibility
  -- checks below, including any changes made while the old worker was down.
  update public.booking_message_outbox set state='pending',dispatch_reservation=null,updated_at=now()
   where state='sending' and dispatch_reservation is not null and updated_at<now()-interval '5 minutes'
     and event_key not like 'recovery:%';
  select array_agg(m.id) into claimed from public.claim_booking_messages(remaining,p_email_ready,p_sms_ready) m;
 else
  -- A recovery request already owns one immutable outbox ID. Never create
  -- another target, booking link, message or SMS reference on lease turnover.
  update public.booking_message_outbox set state='skipped',dispatch_reservation=null,updated_at=now(),
    detail='Requested booking link expired before dispatch.'
   where state='sending' and dispatch_reservation is not null and event_key like 'recovery:%'
    and updated_at<now()-interval '5 minutes' and created_at<=now()-interval '24 hours';
  for job in
   select m.* from public.booking_message_outbox m left join public.booking_settings s on s.salon_id=m.salon_id
    where m.state='sending' and m.dispatch_reservation is not null and m.updated_at<now()-interval '5 minutes'
     and m.event_key like 'recovery:%' and m.created_at>now()-interval '24 hours'
     and case when m.channel='email' then p_email_ready and coalesce(s.confirmation_email_enabled,true)
              else p_sms_ready and public.booksms_allows(m.salon_id,false) end
    order by m.created_at,m.id for update of m skip locked limit remaining
  loop
   update public.booking_message_outbox set dispatch_reservation=p_reservation,updated_at=now()
    where id=job.id returning * into job;
   return next job;
   remaining:=remaining-1;
  end loop;
  if remaining=0 then return; end if;
  select array_agg(m.id) into claimed from public.claim_booking_link_recovery_messages(remaining,p_email_ready,p_sms_ready) m;
 end if;
 -- Claim and mark in one transaction. The old functions increment attempts
 -- when claiming. With reservations the increment belongs to begin instead.
 return query with reserved as (
  update public.booking_message_outbox set dispatch_reservation=p_reservation,attempts=greatest(attempts-1,0)
   where id=any(claimed) and state='sending' returning *
 ) select * from reserved order by created_at,id;
end $$;

-- One atomic handoff per message. A late worker, duplicate request or expired
-- reservation cannot reach the provider. Once begun, timeouts are uncertain.
create function public.begin_booking_delivery(p_message_id uuid,p_reservation uuid)
returns boolean language sql security definer set search_path=pg_catalog,public,pg_temp as $$
 with started as (
  update public.booking_message_outbox set dispatch_reservation=null,attempts=attempts+1,updated_at=now()
   where id=p_message_id and state='sending' and dispatch_reservation=p_reservation
    and updated_at>=now()-interval '5 minutes'
   returning id
 ) select exists(select 1 from started);
$$;
revoke all on function public.reserve_booking_deliveries(uuid,integer,boolean,boolean,boolean) from public,anon,authenticated;
revoke all on function public.begin_booking_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_booking_deliveries(uuid,integer,boolean,boolean,boolean) to service_role;
grant execute on function public.begin_booking_delivery(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
