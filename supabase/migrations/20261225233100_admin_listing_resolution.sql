begin;

-- Email crosses a transaction boundary. Reserve the existing Inbox message first,
-- then require its trusted delivery receipt before committing any resolutions.
-- Rechecking a receipt can never reserve or send another email.
create function public.admin_resolve_listing(
  p_phase text, p_salon_id uuid, p_version text, p_request_id uuid,
  p_thread_id uuid, p_expected_at timestamptz, p_recipient text, p_body text,
  p_reports jsonb, p_resolution text, p_reason text
) returns jsonb language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  actor record;
  contact public.support_inbox_threads%rowtype;
  existing public.support_inbox_messages%rowtype;
  item public.platform_reports%rowtype;
  selected record;
  clean_reason text;
  report_count integer;
  reservation jsonb;
  intent jsonb;
  guest_activity jsonb;
  prepared_activity jsonb;
  prepared boolean;
begin
  select * into actor from public.platform_admin_require_permission('admin.locations.read');
  clean_reason := public.platform_admin_normalize_reason(p_reason);
  if p_phase is null or p_phase not in ('prepare','finish','reports')
     or p_salon_id is null or p_request_id is null or nullif(btrim(p_version),'') is null
     or (p_thread_id is null) <> (p_phase = 'reports')
     or jsonb_typeof(p_reports) is distinct from 'array' then
    raise exception 'Invalid listing resolution request.';
  end if;
  report_count := jsonb_array_length(p_reports);
  if report_count > 21 or (report_count = 0 and p_thread_id is null)
      or (report_count > 0 and coalesce(length(btrim(p_resolution)),0) not between 3 and 5000)
      or (select count(distinct r.id) from jsonb_to_recordset(p_reports) r(id uuid)) <> report_count then
    raise exception 'Invalid report selection or resolution.';
  end if;
  if report_count > 0 then
    perform public.platform_admin_require_permission('admin.reports.read');
    perform public.platform_admin_require_permission('admin.reports.resolve');
  end if;
  if p_thread_id is not null then
    perform public.platform_admin_require_permission('admin.inbox.read');
    perform public.platform_admin_require_permission('admin.inbox.manage');
    perform public.platform_admin_require_permission('admin.inbox.reply');
    if coalesce(length(btrim(p_body)),0) not between 1 and 5000 or p_expected_at is null then
      raise exception 'Invalid email reply.';
    end if;
    select * into contact from public.support_inbox_threads where id = p_thread_id for update;
    if not found or contact.customer_email is distinct from p_recipient
       or (select x.salon_id from public.admin_listing_source('thread', p_thread_id) x) is distinct from p_salon_id then
      raise exception 'This conversation or recipient changed. Review the listing again.';
    end if;
    -- Guest chat writers lock the linked case before adding a message. Keep
    -- their follow-up from racing our delivery check and status sync, without
    -- waiting behind a transaction that might also need the Inbox thread.
    if contact.platform_report_id is not null then
      begin
        perform from public.platform_reports where id=contact.platform_report_id for update nowait;
      exception when lock_not_available then
        raise exception 'This conversation is being updated. Review it before continuing.';
      end;
    end if;
    -- The linked case and its status change when the receipt is saved. Compare
    -- append-only evidence separately so our own status sync never looks like
    -- a new customer reply. Counts also catch writers with earlier transaction
    -- timestamps who had to wait for our case lock.
    guest_activity := jsonb_build_array(contact.platform_report_id,
      (select count(*) from public.support_case_messages m where m.report_id=contact.platform_report_id),
      (select count(*) from public.support_case_attachments a where a.report_id=contact.platform_report_id));
    -- Do not copy customer addresses or outgoing text into the listing audit.
    intent := jsonb_build_object('salon_id',p_salon_id,
      'reports',(select jsonb_agg(to_jsonb(r) order by r.id) from jsonb_to_recordset(p_reports) r(id uuid, updated_at timestamptz)),
      'version',p_version,'message_id',p_request_id,'expected_at',p_expected_at,
      'resolution_key',md5(coalesce(p_resolution,'')));
    select * into existing from public.support_inbox_messages where id = p_request_id;
    prepared := found;
    if prepared then
      select a.metadata->'guest_activity' into prepared_activity
        from public.platform_admin_audit_logs a
        where a.target_type='support_inbox' and a.target_id=p_thread_id
          and a.actor_user_id=actor.actor_user_id and a.action='support.listing_reply.prepared'
          and a.reason=clean_reason and (a.metadata - 'guest_activity')=intent;
      if existing.kind <> 'email_reply' or existing.thread_id <> p_thread_id
        or existing.actor_user_id <> actor.actor_user_id or existing.body <> btrim(p_body)
        or existing.recipient_email is distinct from contact.customer_email
        or prepared_activity is null then
        raise exception 'Invalid listing reply reference.';
      end if;
      if exists (select from public.platform_admin_audit_logs a
          where a.target_type='support_inbox' and a.target_id=p_thread_id
          and a.actor_user_id=actor.actor_user_id and a.action='support.listing_reply.resolved'
          and a.metadata=intent) then
        return jsonb_build_object('status','resolved','should_send',false);
      end if;
      if p_phase='prepare' or existing.delivery_status <> 'sent' then
        return jsonb_build_object('status',existing.delivery_status,'should_send',false);
      end if;
      -- finish_support_reply writes sent_at and the thread timestamp together.
      -- A later action, or a note/assignment while the provider ran, needs review.
      if contact.status <> 'in_progress' or existing.sent_at is null
         or contact.updated_at is distinct from existing.sent_at
         or prepared_activity is distinct from guest_activity
         or exists (select from public.support_inbox_messages m where m.thread_id=p_thread_id
           and m.id<>p_request_id and m.created_at>=existing.created_at)
         or exists (select from public.platform_admin_audit_logs a where a.target_type='support_inbox'
           and a.target_id=p_thread_id and a.action='support.thread.updated' and a.created_at>=existing.created_at) then
        raise exception 'This conversation changed. Check the Inbox before resolving it.';
      end if;
    elsif p_phase='finish' then
      return jsonb_build_object('status','missing','should_send',false);
    elsif contact.status not in ('new','in_progress')
      or public.admin_listing_activity_at(contact.platform_report_id,contact.updated_at) is distinct from p_expected_at then
      raise exception 'This conversation changed. Review the Inbox before replying.';
    end if;
  end if;

  -- Match the ordering of listing edits. A stale or unrelated selection rolls
  -- back the entire batch, including a transition from New to Under review.
  for selected in select r.* from jsonb_to_recordset(p_reports) r(id uuid, updated_at timestamptz) order by r.id loop
    select * into item from public.platform_reports where id=selected.id for update;
    if not found or item.category is distinct from 'salon_report'
       or item.subject_location_id is distinct from p_salon_id
       or item.status not in ('new','under_review','action_required')
       or public.admin_listing_activity_at(item.id,item.updated_at) is distinct from selected.updated_at then
      raise exception 'This report changed or belongs to another listing. Review the selection.';
    end if;
    if item.status='new' then
      perform public.platform_admin_require_permission('admin.reports.update');
    end if;
  end loop;
  perform 1 from public.locations where id=p_salon_id for update;
  if not found then raise exception 'This listing is unavailable.'; end if;
  perform 1 from public.salon_settings where salon_id=p_salon_id for update;
  if public.admin_listing_version(p_salon_id) is distinct from p_version then
    raise exception 'This listing changed. Review its current visibility and the reply.';
  end if;

  if p_phase='prepare' then
    reservation := public.prepare_platform_support_reply(p_thread_id,p_request_id,p_body);
    if (reservation->>'should_send')::boolean is not true then raise exception 'Invalid reply reservation.'; end if;
    insert into public.platform_admin_audit_logs(actor_user_id,action,target_type,target_id,reason,metadata)
      values(actor.actor_user_id,'support.listing_reply.prepared','support_inbox',p_thread_id,clean_reason,
        intent || jsonb_build_object('guest_activity',guest_activity));
    return reservation;
  end if;
  for item in select * from public.platform_reports
    where id in (select r.id from jsonb_to_recordset(p_reports) r(id uuid)) order by id loop
    if item.status='new' then
      perform public.update_platform_admin_report(item.id,item.priority,'under_review',item.summary,item.description,clean_reason);
    end if;
    perform public.resolve_platform_admin_report(item.id,p_resolution,clean_reason);
  end loop;
  if p_phase='finish' then
    perform public.update_platform_support_thread(p_thread_id,'resolved','keep');
    insert into public.platform_admin_audit_logs(actor_user_id,action,target_type,target_id,reason,metadata)
      values(actor.actor_user_id,'support.listing_reply.resolved','support_inbox',p_thread_id,clean_reason,intent);
  end if;
  return jsonb_build_object('status','resolved','should_send',false);
end;
$$;
revoke all on function public.admin_resolve_listing(text,uuid,text,uuid,uuid,timestamptz,text,text,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.admin_resolve_listing(text,uuid,text,uuid,uuid,timestamptz,text,text,jsonb,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
