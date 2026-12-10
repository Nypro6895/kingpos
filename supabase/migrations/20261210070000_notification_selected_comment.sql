-- Supplemental, bounded public read for notification destinations. No comment,
-- notification-read, persona or business state is changed by this migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create function public.get_public_post_comment_thread(
  p_target_type text,
  p_target_id uuid,
  p_comment_id uuid
)
returns table (
  id uuid, salon_id uuid, look_id uuid, update_id uuid, beauty_post_id uuid,
  parent_comment_id uuid, root_comment_id uuid, reply_depth integer,
  author_user_id uuid, author_display_name text, body text,
  is_salon_reply boolean, created_at timestamptz, updated_at timestamptz,
  edited_at timestamptz
)
language sql stable security definer
set search_path = pg_catalog, public
as $$
  with recursive readable as not materialized (
    -- Reuse the same platform-hold/ancestor projection as the existing public
    -- paginator. Own hidden/reported comments are not a public destination.
    select c.* from moderation_public.salon_profile_comments c
    where c.status in ('published', 'visible')
      and not public.social_users_blocked(public.current_public_user_id(), c.author_user_id)
      and ((p_target_type = 'beauty_post' and c.beauty_post_id = p_target_id)
        or (p_target_type = 'salon_profile_look' and c.look_id = p_target_id)
        or (p_target_type = 'salon_profile_update' and c.update_id = p_target_id))
      and public.post_comment_target_is_public(c.look_id, c.update_id, c.beauty_post_id, c.salon_id)
  ), ancestors as (
    select c.*, array[c.id] as visited, 0 as walk_depth
    from readable c where c.id = p_comment_id
    union all
    select parent.*, child.visited || parent.id, child.walk_depth + 1
    from ancestors child join readable parent on parent.id = child.parent_comment_id
      and parent.look_id is not distinct from child.look_id
      and parent.update_id is not distinct from child.update_id
      and parent.beauty_post_id is not distinct from child.beauty_post_id
      and parent.salon_id is not distinct from child.salon_id
    where child.walk_depth < 8 and not parent.id = any(child.visited)
  ), valid_root as (
    select root.id from ancestors root
    where root.parent_comment_id is null
      and not exists(select 1 from ancestors a where a.parent_comment_id is not null
        and coalesce(a.root_comment_id, a.parent_comment_id) <> root.id)
  )
  select a.id, a.salon_id, a.look_id, a.update_id, a.beauty_post_id,
    a.parent_comment_id, a.root_comment_id, a.reply_depth, a.author_user_id,
    coalesce(nullif(btrim(a.author_display_name), ''), 'Reylumi customer'),
    a.body, a.is_salon_reply, a.created_at, a.updated_at, a.edited_at
  from ancestors a
  where exists(select 1 from valid_root)
  order by a.walk_depth desc
  limit 9;
$$;
revoke all on function public.get_public_post_comment_thread(text,uuid,uuid) from public;
grant execute on function public.get_public_post_comment_thread(text,uuid,uuid) to anon,authenticated;

notify pgrst, 'reload schema';
commit;
