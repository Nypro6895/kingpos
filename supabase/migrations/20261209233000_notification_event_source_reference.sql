begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- gift_cards has a canonical source column. A PL/pgSQL variable with that
-- name makes the existing ownership predicate ambiguous at runtime. Rename
-- only that event-ID variable and qualify the gift-card row references.
-- Preserve all visibility decisions, owner, ACL, volatility and search path.
do $source_reference$
declare
 definition text;
 patch record;
 source_tokens integer;
 old_matches integer:=0;
 new_matches integer:=0;
begin
 definition:=pg_get_functiondef('public.notification_event_coverage_visible(public.app_notifications)'::regprocedure);
 select count(*) into source_tokens from regexp_matches(definition,'\msource\M','g');
 for patch in select * from (values
  ('declare source uuid;','declare v_source_id uuid;'),
  ('source:=split_part(n.event_key,'':'',2)::uuid;','v_source_id:=split_part(n.event_key,'':'',2)::uuid;'),
  ('where f.id=source and','where f.id=v_source_id and'),
  ('from public.gift_cards where id=source and owner_id=n.recipient_user_id','from public.gift_cards g where g.id=v_source_id and g.owner_id=n.recipient_user_id'),
  ('where r.id=source and','where r.id=v_source_id and')
 ) as changes(original,replacement)
 loop
  if (length(definition)-length(replace(definition,patch.original,'')))/length(patch.original)=1 then old_matches:=old_matches+1;end if;
  if (length(definition)-length(replace(definition,patch.replacement,'')))/length(patch.replacement)=1 then new_matches:=new_matches+1;end if;
 end loop;
 if old_matches=5 and new_matches=0 and source_tokens=5 then
  definition:=regexp_replace(definition,'\msource\M','v_source_id','g');
  definition:=replace(definition,'from public.gift_cards where id=v_source_id and owner_id=n.recipient_user_id','from public.gift_cards g where g.id=v_source_id and g.owner_id=n.recipient_user_id');
  execute definition;
 elsif not (old_matches=0 and new_matches=5 and source_tokens=0) then
  raise exception 'Unexpected notification coverage source preimage; review reference fix';
 end if;
end $source_reference$;

commit;
