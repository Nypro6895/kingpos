begin;

-- A manual decision (including "no link") always supersedes URL detection.
-- The original customer message and any guest-support case stay intact.
create table public.admin_support_listing_links (
  thread_id uuid primary key references public.support_inbox_threads(id) on delete cascade,
  salon_id uuid references public.locations(id) on delete set null,
  revision uuid not null default gen_random_uuid()
);
create index admin_support_listing_links_salon_idx on public.admin_support_listing_links(salon_id);

-- Only a hold created from a previously public profile authorizes restoration.
-- Keep the original settings and directory identities to avoid publishing a replacement.
create table public.admin_listing_holds (
  salon_id uuid primary key references public.locations(id) on delete cascade,
  settings_id uuid not null,
  listing_id text,
  revision uuid not null default gen_random_uuid()
);
alter table public.admin_support_listing_links enable row level security;
alter table public.admin_listing_holds enable row level security;
revoke all on public.admin_support_listing_links, public.admin_listing_holds from public, anon, authenticated;

-- An existing salon settings form may still have "public" checked. Do not let
-- that stale save clear a moderation decision or directory import suppression.
create function public.guard_admin_listing_hold() returns trigger
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if exists (select from public.admin_listing_holds h where h.salon_id = new.salon_id) then
    raise exception 'This listing was hidden by Reylumi. Contact support before publishing it again.';
  end if;
  return new;
end;
$$;
create trigger guard_admin_listing_hold before insert or update of salon_id, public_discovery_enabled
  on public.salon_settings for each row when (new.public_discovery_enabled)
  execute function public.guard_admin_listing_hold();

-- Fully delimited HTTPS URL only. A second salon path, even if malformed,
-- requires a human choice. A UUID in arbitrary text, redirect or lookalike
-- domain is never evidence of a relationship.
create function public.admin_listing_url(p_message text) returns uuid
language sql immutable strict parallel safe set search_path = pg_catalog, pg_temp as $$
  select case when regexp_count(lower(p_message), '/explore/salons/') = 1 then
    (regexp_match(p_message,
      $url$(?:^|[[:space:]])[<("']*https://(?:www\.)?reylumi\.com/explore/salons/([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})/?(?:[?#][^[:space:]<>"']*)?(?=[>"'),.;:!]*(?:[[:space:]]|$))$url$
    ))[1]::uuid end;
$$;
create index support_inbox_listing_url_idx on public.support_inbox_threads
  (public.admin_listing_url(message), created_at desc)
  where public.admin_listing_url(message) is not null;
create index support_inbox_listing_guest_report_idx on public.support_inbox_threads(platform_report_id)
  where platform_report_id is not null;
create index support_listing_attachment_activity_idx on public.support_case_attachments(report_id,created_at desc);

-- Guests can reply or add evidence without touching the mirrored Inbox row.
-- Both the preview and the locked submission must use this same activity time.
create function public.admin_listing_activity_at(p_report_id uuid, p_updated_at timestamptz)
returns timestamptz language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select greatest(p_updated_at,
    (select r.updated_at from public.platform_reports r where r.id=p_report_id),
    (select max(m.created_at) from public.support_case_messages m where m.report_id=p_report_id),
    (select max(a.created_at) from public.support_case_attachments a where a.report_id=p_report_id));
$$;

-- Private resolver shared with the delivery/resolution RPC. The caller checks
-- source permissions and locks the underlying thread/report before mutations.
create function public.admin_listing_source(p_source text, p_source_id uuid)
returns table(salon_id uuid, link_kind text, link_version text)
language plpgsql stable set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  contact public.support_inbox_threads%rowtype;
  report public.platform_reports%rowtype;
  manual public.admin_support_listing_links%rowtype;
begin
  if p_source = 'location' then
    select l.id into salon_id from public.locations l where l.id = p_source_id;
    if not found then raise exception 'Business not found.'; end if;
    link_kind := 'direct';
    link_version := salon_id::text;
  elsif p_source = 'report' then
    select * into report from public.platform_reports where id = p_source_id;
    if not found then raise exception 'Support case not found.'; end if;
    salon_id := report.subject_location_id;
    link_kind := case when salon_id is null then 'none' else 'direct' end;
    link_version := md5(jsonb_build_array(report.id, report.updated_at, salon_id)::text);
    if salon_id is null and report.source = 'guest_support'
       and public.platform_admin_has_permission('admin.inbox.read') then
      -- Require the database's reverse FK as well as the guest-case context.
      select * into contact from public.support_inbox_threads t
        where t.id::text = report.support_context->>'inbox_thread_id' and t.platform_report_id = report.id;
    end if;
  elsif p_source = 'thread' then
    select * into contact from public.support_inbox_threads where id = p_source_id;
    if not found then raise exception 'Inbox message not found.'; end if;
  else
    raise exception 'Invalid listing review source.';
  end if;

  if contact.id is not null then
    select * into manual from public.admin_support_listing_links where thread_id = contact.id;
    if found then
      salon_id := manual.salon_id;
      link_kind := case when salon_id is null then 'unlinked' else 'explicit' end;
    else
      salon_id := public.admin_listing_url(contact.message);
      link_kind := case when salon_id is not null then 'url'
        when regexp_count(lower(contact.message), '/explore/salons/') > 1 then 'ambiguous'
        else 'none' end;
    end if;
    link_version := md5(jsonb_build_array(contact.id, contact.updated_at, contact.message, manual.revision, salon_id)::text);
    if salon_id is not null and not exists (select from public.locations l where l.id = salon_id) then
      link_kind := 'missing';
      salon_id := null;
    end if;
  end if;
  return next;
end;
$$;

-- Compute the displayed state and optimistic version from the same snapshot.
-- A fresh review can still restore after unrelated profile edits, provided the
-- original records remain eligible. A prior owner-private profile has no hold.
create function public.admin_listing_state(p_salon_id uuid) returns jsonb
language sql stable set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
  select jsonb_build_object(
    'id', l.id, 'name', l.name, 'status', l.status,
    'address', concat_ws(', ',nullif(l.address_line1,''),nullif(l.address_line2,''),nullif(l.city,''),nullif(l.state,''),nullif(l.postal_code,'')),
    'ownership', facts.ownership, 'is_public', facts.visible,
    'discovery_enabled', coalesce(s.public_discovery_enabled,false),
    'admin_hidden', h.salon_id is not null,
    'can_hide', facts.can_change and facts.visible and h.salon_id is null and block.listing_id is null,
    'can_restore', coalesce(facts.can_change and h.settings_id = s.id and not s.public_discovery_enabled
      and l.status = 'active' and (l.created_at is null or l.created_at <= now())
      and (s.public_discovery_published_at is null or s.public_discovery_published_at <= now())
      and h.listing_id is not distinct from d.listing_id
      and (d.listing_id is null or block.reason = 'hidden'), false),
    'version', md5(jsonb_build_array(l.id,l.status,l.updated_at,s.id,s.updated_at,s.public_discovery_enabled,
      s.public_discovery_published_at,d.listing_id,block.reason,h.revision,facts.ownership,facts.visible)::text)
  )
  from public.locations l
  left join public.salon_settings s on s.salon_id = l.id
  left join public.salon_directory_listings d on d.salon_id = l.id
  left join public.salon_directory_suppressions block on block.listing_id = d.listing_id
  left join public.admin_listing_holds h on h.salon_id = l.id
  cross join lateral (
    select public.platform_admin_has_permission('admin.locations.update_status') as can_change,
      public.salon_profile_public_salon_exists(l.id) as visible,
      case when exists (select from public.business_claim_requests c where c.salon_id=l.id and c.status='waiting') then 'pending'
        when public.salon_has_active_owner(l.id) or d.claim_state = 'claimed' then 'claimed' else 'unclaimed' end as ownership
  ) facts
  where l.id = p_salon_id;
$$;
create function public.admin_listing_version(p_salon_id uuid) returns text
language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select public.admin_listing_state(p_salon_id)->>'version';
$$;

create function public.admin_listing_item(p_kind text, p_id uuid) returns jsonb
language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select case
    when p_kind = 'thread' and public.platform_admin_has_permission('admin.inbox.read') then
      (select jsonb_build_object('kind','thread','id',t.id,'reference',upper(left(t.id::text,8)),
        'title',t.customer_name,'status',t.status,'created_at',t.created_at,
        'updated_at',public.admin_listing_activity_at(t.platform_report_id,t.updated_at),
        'reason',null,'category',null,'customer_name',t.customer_name,'customer_email',t.customer_email,
        'needs_delivery_review',exists (select from public.support_inbox_messages m where m.thread_id=t.id
          and m.kind='email_reply' and m.delivery_status in ('sending','unknown')))
       from public.support_inbox_threads t where t.id=p_id)
    when p_kind = 'report' and public.platform_admin_has_permission('admin.reports.read') then
      (select jsonb_build_object('kind','report','id',r.id,'reference',r.report_number,
        'title',r.summary,'status',r.status,'created_at',r.created_at,
        'updated_at',public.admin_listing_activity_at(r.id,r.updated_at),
        'reason',case when r.category='salon_report' then r.support_context->>'reason' end,'category',r.category)
       from public.platform_reports r where r.id=p_id)
  end;
$$;

create function public.get_admin_listing_review(p_source text, p_source_id uuid, p_page integer default 1)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  target record;
  can_read_inbox boolean;
  can_read_reports boolean;
  can_audit boolean;
  can_link boolean;
  rows_json jsonb := '[]';
  row_count bigint := 0;
  history_json jsonb;
begin
  perform public.platform_admin_require_permission('admin.locations.read');
  if p_source = 'thread' then perform public.platform_admin_require_permission('admin.inbox.read');
  elsif p_source = 'report' then perform public.platform_admin_require_permission('admin.reports.read');
  end if;
  if p_page is null or p_page not between 1 and 100000 then raise exception 'Invalid listing review page.'; end if;
  select * into target from public.admin_listing_source(p_source,p_source_id);
  can_read_inbox := public.platform_admin_has_permission('admin.inbox.read');
  can_read_reports := public.platform_admin_has_permission('admin.reports.read');
  can_audit := public.platform_admin_has_permission('admin.audit.read');
  can_link := p_source = 'thread' and can_read_inbox and public.platform_admin_has_permission('admin.inbox.manage');

  if target.salon_id is not null then
    -- Keep the union narrow: build contact details only for the current page.
    -- The synthetic guest case has no subject_location_id; its thread is the
    -- actionable email record and is shown only once.
    with related as materialized (
      select 'report' as kind, r.id, r.created_at from public.platform_reports r
        where can_read_reports and r.subject_location_id=target.salon_id
      union all
      select 'thread',t.id,t.created_at from public.admin_support_listing_links a
        join public.support_inbox_threads t on t.id=a.thread_id
        where can_read_inbox and a.salon_id=target.salon_id
      union all
      select 'thread',t.id,t.created_at from public.support_inbox_threads t
        where can_read_inbox and public.admin_listing_url(t.message)=target.salon_id
          and not exists (select from public.admin_support_listing_links a where a.thread_id=t.id)
    ), page_rows as (
      select * from related order by created_at desc,id,kind limit 20 offset (p_page-1)*20
    )
    select (select count(*) from related),
      coalesce(jsonb_agg(public.admin_listing_item(p.kind,p.id) order by p.created_at desc,p.id,p.kind),'[]'::jsonb)
      into row_count,rows_json from page_rows p;
  end if;

  select coalesce(jsonb_agg(to_jsonb(events) order by events.created_at desc,events.id),'[]'::jsonb)
    into history_json from (
      select a.id, split_part(a.action,'.',3) as action, a.reason, a.created_at, u.display_name as actor_name
      from public.platform_admin_audit_logs a left join public.users u on u.id=a.actor_user_id
      where (a.target_type='platform_admin_location' and a.target_id=target.salon_id
        and a.action in ('admin.listing.hide','admin.listing.restore')
        and (can_audit or public.platform_admin_has_permission('admin.locations.update_status')))
      or (p_source='thread' and a.target_type='support_inbox' and a.target_id=p_source_id
        and a.action in ('admin.listing.link','admin.listing.unlink') and (can_audit or can_link))
      order by a.created_at desc,a.id limit 20
    ) events;
  return jsonb_build_object(
    'salon',public.admin_listing_state(target.salon_id),
    'link_kind',target.link_kind,'link_version',target.link_version,'can_link',can_link,
    'source_item',public.admin_listing_item(p_source,p_source_id),
    'items',rows_json,'total',row_count,'page',p_page,'page_size',20,'history',history_json
  );
end;
$$;

create function public.set_admin_listing_link(
  p_thread_id uuid, p_salon_id uuid, p_expected_version text, p_reason text
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  actor record;
  prior record;
  clean_reason text;
begin
  perform public.platform_admin_require_permission('admin.locations.read');
  perform public.platform_admin_require_permission('admin.inbox.read');
  select * into actor from public.platform_admin_require_permission('admin.inbox.manage');
  clean_reason := public.platform_admin_normalize_reason(btrim(p_reason,E' \t\n\r'));
  perform from public.support_inbox_threads where id=p_thread_id for update;
  select * into prior from public.admin_listing_source('thread',p_thread_id);
  if prior.link_version is distinct from p_expected_version then
    raise exception 'This conversation changed. Review the link again.';
  end if;
  if p_salon_id is not null then
    perform from public.locations where id=p_salon_id for key share;
    if not found then raise exception 'Business not found.'; end if;
    if prior.link_kind='explicit' and prior.salon_id=p_salon_id then raise exception 'This business is already linked.'; end if;
  elsif prior.link_kind not in ('url','explicit','missing') then
    raise exception 'No linked business to remove.';
  end if;
  insert into public.admin_support_listing_links(thread_id,salon_id) values (p_thread_id,p_salon_id)
    on conflict (thread_id) do update set salon_id=excluded.salon_id,revision=excluded.revision;
  insert into public.platform_admin_audit_logs(actor_user_id,action,target_type,target_id,reason,before_data,after_data)
  values (actor.actor_user_id,case when p_salon_id is null then 'admin.listing.unlink' else 'admin.listing.link' end,
    'support_inbox',p_thread_id,clean_reason,jsonb_build_object('salon_id',prior.salon_id,'link_kind',prior.link_kind),
    jsonb_build_object('salon_id',p_salon_id,'link_kind',case when p_salon_id is null then 'unlinked' else 'explicit' end));
  return jsonb_build_object('ok',true);
end;
$$;

create function public.set_admin_listing_visibility(
  p_source text, p_source_id uuid, p_salon_id uuid, p_expected_version text, p_action text, p_reason text
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  actor record;
  target record;
  current_state jsonb;
  clean_reason text;
begin
  perform public.platform_admin_require_permission('admin.locations.read');
  select * into actor from public.platform_admin_require_permission('admin.locations.update_status');
  clean_reason := public.platform_admin_normalize_reason(btrim(p_reason,E' \t\n\r'));
  if p_action is null or p_action not in ('hide','restore') or p_salon_id is null or p_expected_version is null then
    raise exception 'Invalid listing decision.';
  end if;
  -- Keep lock ordering consistent with Inbox delivery and support workflows.
  if p_source='thread' then
    perform public.platform_admin_require_permission('admin.inbox.read');
    perform from public.support_inbox_threads where id=p_source_id for update;
  elsif p_source='report' then
    perform public.platform_admin_require_permission('admin.reports.read');
    if public.platform_admin_has_permission('admin.inbox.read') then
      perform from public.support_inbox_threads t join public.platform_reports r
        on t.platform_report_id=r.id and t.id::text=r.support_context->>'inbox_thread_id'
        where r.id=p_source_id and r.source='guest_support' for update of t;
    end if;
    perform from public.platform_reports where id=p_source_id for update;
  end if;
  select * into target from public.admin_listing_source(p_source,p_source_id);
  if target.salon_id is distinct from p_salon_id then
    raise exception 'This item is no longer linked to that business. Review the listing again.';
  end if;

  perform from public.locations where id=p_salon_id for update;
  perform from public.salon_settings where salon_id=p_salon_id for update;
  perform from public.salon_directory_listings where salon_id=p_salon_id for update;
  perform from public.salon_directory_suppressions b join public.salon_directory_listings d using (listing_id)
    where d.salon_id=p_salon_id for update of b;
  current_state := public.admin_listing_state(p_salon_id);
  if current_state->>'version' is distinct from p_expected_version then
    raise exception 'This listing changed. Review the current visibility before trying again.';
  end if;
  if p_action='hide' then
    if (current_state->>'can_hide')::boolean is not true then raise exception 'This listing is not publicly available to hide.'; end if;
    insert into public.admin_listing_holds(salon_id,settings_id,listing_id)
      select s.salon_id,s.id,d.listing_id from public.salon_settings s
      left join public.salon_directory_listings d on d.salon_id=s.salon_id where s.salon_id=p_salon_id;
  else
    if (current_state->>'can_restore')::boolean is not true then
      raise exception 'Only an eligible listing previously hidden by Admin can be restored.';
    end if;
    delete from public.admin_listing_holds where salon_id=p_salon_id;
    if not found then raise exception 'The listing hold changed. Review the listing again.'; end if;
  end if;

  -- Reuse existing Explore projection and import-suppression triggers, without
  -- changing location lifecycle, bookings, owner membership, or support status.
  update public.salon_settings set public_discovery_enabled=(p_action='restore') where salon_id=p_salon_id;
  if not found or public.salon_profile_public_salon_exists(p_salon_id) is distinct from (p_action='restore') then
    raise exception 'Public visibility could not be confirmed. No decision was saved.';
  end if;
  insert into public.platform_admin_audit_logs(actor_user_id,action,target_type,target_id,reason,before_data,after_data,metadata)
  values (actor.actor_user_id,'admin.listing.'||p_action,'platform_admin_location',p_salon_id,clean_reason,
    jsonb_build_object('public_discovery_enabled',p_action='hide','admin_hidden',p_action='restore'),
    jsonb_build_object('public_discovery_enabled',p_action='restore','admin_hidden',p_action='hide'),
    jsonb_build_object('source',p_source,'source_id',p_source_id,'link_kind',target.link_kind,'ownership',current_state->>'ownership'));
  return jsonb_build_object('ok',true);
end;
$$;

revoke all on function public.guard_admin_listing_hold(), public.admin_listing_url(text),
  public.admin_listing_activity_at(uuid,timestamptz),
  public.admin_listing_source(text,uuid), public.admin_listing_state(uuid),
  public.admin_listing_version(uuid), public.admin_listing_item(text,uuid),
  public.get_admin_listing_review(text,uuid,integer), public.set_admin_listing_link(uuid,uuid,text,text),
  public.set_admin_listing_visibility(text,uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.get_admin_listing_review(text,uuid,integer),
  public.set_admin_listing_link(uuid,uuid,text,text),
  public.set_admin_listing_visibility(text,uuid,uuid,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
