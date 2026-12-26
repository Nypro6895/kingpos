-- The dashboard merges and filters all open work across queues. Read the
-- narrow inbox projection and both counters from the same statement snapshot.
create or replace function public.dashboard_open_support_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.platform_admin_require_permission('admin.inbox.read');
  return (
    select jsonb_build_object(
      'counts',jsonb_build_object('new',count(*) filter(where row_data.status='new'),
        'in_progress',count(*) filter(where row_data.status='in_progress')),
      'items',coalesce(jsonb_agg(to_jsonb(row_data) order by row_data.created_at desc,row_data.id),'[]'::jsonb))
    from (
      select t.id,t.customer_name,left(t.message,180) as preview,t.status,t.created_at,t.updated_at,
        t.assigned_user_id,u.display_name as assignee,
        exists(select 1 from public.support_inbox_messages m where m.thread_id=t.id
          and m.kind='email_reply' and m.delivery_status in ('sending','unknown')) as needs_delivery_review
      from public.support_inbox_threads t left join public.users u on u.id=t.assigned_user_id
      where t.status in ('new','in_progress')
    ) row_data
  );
end;
$$;

-- Preserve the existing workflow, including audit entries and guest case sync.
-- Detail forms can explicitly transfer a record. Take can only claim open work.
create or replace function public.update_reviewed_support_thread(
  p_thread_id uuid, p_expected_updated_at timestamptz, p_status text, p_assignment text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_version timestamptz;
begin
  perform public.platform_admin_require_permission('admin.inbox.manage');
  select updated_at into v_version from public.support_inbox_threads where id=p_thread_id for update;
  if not found or p_expected_updated_at is null or p_expected_updated_at is distinct from v_version then
    raise exception 'This conversation changed. Refresh and review the latest status and assignment before saving.';
  end if;
  perform public.update_platform_support_thread(p_thread_id,p_status,p_assignment);
end;
$$;

create or replace function public.assign_reviewed_dashboard_item(
  p_kind text, p_id uuid, p_expected_updated_at timestamptz, p_assignment text, p_reason text
) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  actor record;
  t public.support_inbox_threads%rowtype;
  r public.platform_reports%rowtype;
begin
  perform public.platform_admin_require_permission('admin.dashboard.read');
  if p_assignment is null or p_assignment not in ('me','unassign') or p_expected_updated_at is null then
    raise exception 'Invalid assignment or missing version. Refresh the queue.';
  end if;
  if p_kind='inbox' then
    perform public.platform_admin_require_permission('admin.inbox.read');
    perform public.platform_admin_require_permission('admin.inbox.manage');
    select * into t from public.support_inbox_threads where id=p_id for update;
    if not found or t.status not in ('new','in_progress') or t.updated_at is distinct from p_expected_updated_at
      or (p_assignment='me') <> (t.assigned_user_id is null) then return false; end if;
    perform public.update_platform_support_thread(p_id,t.status,p_assignment);
  elsif p_kind='cases' then
    perform public.platform_admin_require_permission('admin.reports.read');
    select * into actor from public.platform_admin_require_permission('admin.reports.assign');
    select * into r from public.platform_reports where id=p_id for update;
    if not found or r.status not in ('new','under_review','action_required') or r.updated_at is distinct from p_expected_updated_at
      or (p_assignment='me') <> (r.assigned_membership_id is null) then return false; end if;
    perform public.assign_platform_admin_report(p_id,case when p_assignment='me' then actor.actor_membership_id end,p_reason);
  else
    raise exception 'Invalid queue.';
  end if;
  return true;
end;
$$;
revoke all on function public.dashboard_open_support_inbox() from public, anon;
revoke all on function public.update_reviewed_support_thread(uuid,timestamptz,text,text) from public, anon;
revoke all on function public.assign_reviewed_dashboard_item(text,uuid,timestamptz,text,text) from public, anon;
grant execute on function public.dashboard_open_support_inbox() to authenticated;
grant execute on function public.update_reviewed_support_thread(uuid,timestamptz,text,text) to authenticated;
grant execute on function public.assign_reviewed_dashboard_item(text,uuid,timestamptz,text,text) to authenticated;
