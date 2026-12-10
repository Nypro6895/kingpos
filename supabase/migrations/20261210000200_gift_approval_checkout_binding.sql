begin;

-- Keep existing wallet identity checks and all non-approval operations intact.
-- A missing quote from an older client can never approve the latest cart.
alter function public.gift_card_wallet(text,jsonb) rename to gift_card_wallet_before_checkout_binding;
revoke all on function public.gift_card_wallet_before_checkout_binding(text,jsonb) from public,anon,authenticated,service_role;

create function public.gift_card_wallet(p_op text,p_args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare actor uuid:=public.current_public_user_id(); s public.gift_card_sessions; c public.gift_cards; expected_revision bigint; expected_total bigint;
begin
 if p_op is distinct from 'approve' then return public.gift_card_wallet_before_checkout_binding(p_op,p_args); end if;
 if actor is null then raise exception 'Sign in to your Reylumi account'; end if;
 select * into s from public.gift_card_sessions where mobile=p_args->>'mobile' and status='open' and expires_at>now() for update;
 if not found then raise exception 'Checkout expired. Refresh and review the ticket before confirming your gift card.'; end if;
 select * into c from public.gift_cards where id=(p_args->>'cardId')::uuid and owner_id=actor and salon_id=s.salon_id and status='active' for update;
 if not found or c.balance<=0 or s.total<=0 then raise exception 'Card unavailable for this ticket'; end if;
 if jsonb_typeof(p_args->'expectedSessionId') is distinct from 'string'
 or jsonb_typeof(p_args->'expectedRevision') is distinct from 'number'
 or jsonb_typeof(p_args->'expectedTotal') is distinct from 'number'
 or coalesce(p_args->>'expectedRevision','') !~ '^[0-9]{1,10}$'
 or coalesce(p_args->>'expectedTotal','') !~ '^[0-9]{1,10}$' then
  raise exception 'Refresh this checkout to review the total before confirming your gift card. If needed, open it on reylumi.com.';
 end if;
 expected_revision:=(p_args->>'expectedRevision')::bigint;
 expected_total:=(p_args->>'expectedTotal')::bigint;
 if p_args->>'expectedSessionId' is distinct from s.id::text or expected_total<>s.total then
  raise exception 'Checkout changed. Refresh and review the ticket total before confirming your gift card.';
 end if;
 if expected_revision=s.revision then
  return public.gift_card_wallet_before_checkout_binding(p_op,p_args);
 end if;
 -- A lost successful reply can be retried without extending consent or changing
 -- its amount. Any intervening receipt, customer, selection or expiry needs review.
 if expected_revision+1=s.revision and s.approved and s.card_id=c.id and s.card_generation=c.generation
 and s.amount>0 and s.amount<=least(c.balance,s.total) and s.approval_expires>now() then
  return jsonb_build_object('session',public.gift_card_session_view(s));
 end if;
 raise exception 'Checkout changed. Refresh and review the ticket total before confirming your gift card.';
end $$;
revoke all on function public.gift_card_wallet(text,jsonb) from public,anon;
grant execute on function public.gift_card_wallet(text,jsonb) to authenticated;

-- The personal visit entry must carry the same displayed checkout quote. Its
-- customer/account proof and owned-card check remain in their original layers.
create function public.reward_visit_gifts(p_visit uuid,p_card uuid,p_expected_session uuid,p_expected_revision integer,p_expected_total integer) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare v public.customer_visits; actor uuid:=public.current_public_user_id(); s public.gift_card_sessions;
begin
 if actor is null then raise exception 'Sign in required'; end if;
 select cv.* into v from public.customer_visits cv join public.customers c on c.id=cv.customer_id and c.customer_user_id=actor
 where cv.id=p_visit and cv.status in ('waiting','in_service','checkout');
 if v.id is null then raise exception 'This active visit does not belong to you'; end if;
 select * into s from public.gift_card_sessions where salon_id=v.salon_id and customer_id=v.customer_id and status='open' and expires_at>now() order by created_at desc limit 1;
 if p_card is not null then
  if s.id is null or s.total<=0 then raise exception 'Wait for your services total before using a gift card'; end if;
  perform public.gift_card_wallet('approve',jsonb_build_object('mobile',s.mobile,'cardId',p_card,
   'expectedSessionId',p_expected_session,'expectedRevision',p_expected_revision,'expectedTotal',p_expected_total));
  select * into s from public.gift_card_sessions where id=s.id;
 end if;
 return jsonb_build_object('session',case when s.id is null then null else public.gift_card_session_view(s,false) end,
 'cards',coalesce((select jsonb_agg(public.gift_card_view(c)) from public.gift_cards c where c.owner_id=actor and c.salon_id=v.salon_id and c.status='active' and c.balance>0),'[]'));
end $$;
revoke all on function public.reward_visit_gifts(uuid,uuid,uuid,integer,integer) from public,anon;
grant execute on function public.reward_visit_gifts(uuid,uuid,uuid,integer,integer) to authenticated;

-- Preserve the legacy read contract. An old two-argument approval has no quote
-- and is rejected by the same wallet guard rather than borrowing a fresh quote.
create or replace function public.reward_visit_gifts(p_visit uuid,p_card uuid default null) returns jsonb
language sql security definer set search_path=pg_catalog,public as $$
 select public.reward_visit_gifts(p_visit,p_card,null::uuid,null::integer,null::integer)
$$;
revoke all on function public.reward_visit_gifts(uuid,uuid) from public,anon;
grant execute on function public.reward_visit_gifts(uuid,uuid) to authenticated;

notify pgrst,'reload schema';
commit;
