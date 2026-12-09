begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- A summary may outlive the setting that authorized its creation. Recheck
-- current consent both before claiming pending/retry work and immediately
-- before provider I/O (prepare_notification_delivery calls claim_current).
-- Ordinary notifications retain their independent type/channel preferences.
-- Do not rewrite business records, notification read state or Attention.
do $summary_consent$
declare
 patch record;
 definition text;
 replacement text;
 consent text:='exists(select 1 from notification_delivery_settings summary_settings where summary_settings.user_id=q.recipient_user_id and summary_settings.morning_summary)';
begin
 for patch in select * from (values
  ('public.notification_delivery_claim_current(uuid,uuid)',
   'exists(select 1 from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=q.summary_id and n.notification_type !~ ''(like|share|follow|promotion|advert)'' and notification_delivery_relevant(n))'),
  ('public.claim_notification_deliveries(integer,text)',
   'exists(select 1 from notification_summaries s join app_notifications n on n.id=any(s.event_ids) where s.id=q.summary_id and notification_delivery_relevant(n))')
 ) as changes(signature,original)
 loop
  definition:=pg_get_functiondef(patch.signature::regprocedure);
  replacement:='('||consent||' and '||patch.original||')';
  -- The replacement contains exactly one original predicate too. Count it
  -- even on a rerun so an additional unguarded copy cannot pass idempotence.
  if (length(definition)-length(replace(definition,patch.original,'')))/length(patch.original)<>1 then
   raise exception 'Unexpected notification summary predicate; review consent integration: %',patch.signature;
  end if;
  if strpos(definition,replacement)>0 then
   if (length(definition)-length(replace(definition,replacement,'')))/length(replacement)<>1 then
    raise exception 'Unexpected duplicate morning-summary consent guard: %',patch.signature;
   end if;
  else
   -- CREATE OR REPLACE preserves the existing owner, ACL and worker-only
   -- execution boundary. Every other validation and queue transition stays.
   execute replace(definition,patch.original,replacement);
  end if;
 end loop;
end $summary_consent$;

commit;
