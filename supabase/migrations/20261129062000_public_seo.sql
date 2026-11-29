begin;
-- Internal inventory. Expose only bounded public URL/image discovery through
-- the anonymous functions below; never grant clients access to this view.
create or replace view public._public_seo_salons as
 select l.id,l.name,greatest(s.updated_at,l.updated_at) updated_at,s.public_profile_cover_path
 from public.locations l join public.salon_settings s on s.salon_id=l.id
 where s.public_discovery_enabled and l.status='active'
 and (l.created_at is null or l.created_at<=now())
 and (s.public_discovery_published_at is null or s.public_discovery_published_at<=now());
revoke all on public._public_seo_salons from public,anon,authenticated,service_role;
create or replace view public._public_seo_documents as
select 'salons'::text kind, l.id, '/explore/salons/'||l.id::text path,
 l.updated_at last_modified,
 array_remove(array[case when l.public_profile_cover_path is not null then 'salon-profile-media/'||l.public_profile_cover_path end],null)::text[] images
from public._public_seo_salons l
union all
select 'profiles',p.id,'/explore/beauty/'||p.id::text,p.updated_at,
 array_remove(array[case when p.cover_media_path is not null then 'beauty-profile-media/'||p.cover_media_path end],null)::text[]
from public.beauty_profiles p join public.users u on u.id=p.user_id
where p.visibility='public' and u.status='active'
union all
select 'beauty',b.id,'/explore/beauty/'||b.profile_id::text||'/posts/'||b.id::text,b.updated_at,
 array(select 'beauty-profile-media/'||m.object_path from public.beauty_post_media m where m.post_id=b.id order by m.display_order,m.id limit 1000)
from public.beauty_posts b join public.beauty_profiles p on p.id=b.profile_id join public.users u on u.id=p.user_id
where b.deleted_at is null and b.visibility='public' and b.moderation_status='visible'
 and p.visibility='public' and not b.safety_hold and u.status='active' and b.created_at<=now()
union all
select 'looks',p.id,'/explore/posts/looks/'||p.id::text,p.updated_at,
 array_remove(array[case when p.media_path is not null then 'salon-profile-media/'||p.media_path end],null)::text[]
from public.salon_profile_looks p join public._public_seo_salons s on s.id=p.salon_id
where p.status='published' and not p.safety_hold and coalesce(p.published_at,p.created_at)<=now()
union all
select 'updates',p.id,'/explore/posts/updates/'||p.id::text,p.updated_at,
 array_remove(array[case when p.media_path is not null then 'salon-profile-media/'||p.media_path end],null)::text[]
from public.salon_profile_updates p join public._public_seo_salons s on s.id=p.salon_id
where p.status='published' and not p.safety_hold and coalesce(p.published_at,p.created_at)<=now()
;
revoke all on public._public_seo_documents from public,anon,authenticated,service_role;

create or replace function public.get_public_seo_documents(p_kind text,p_page integer default 0)
returns table(path text,last_modified timestamptz,images text[])
language sql stable security definer set search_path=public set statement_timeout='10s' as $$
 select d.path,d.last_modified,d.images from public._public_seo_documents d
 where d.kind=p_kind and p_page between 0 and 999999
 order by d.id limit 5000 offset (greatest(0,least(p_page,999999))::bigint*5000)
$$;
create or replace function public.get_public_seo_counts()
returns table(kind text,count bigint)
language sql stable security definer set search_path=public set statement_timeout='10s' as $$
 select d.kind,count(*) from public._public_seo_documents d group by d.kind
$$;
create or replace function public.get_public_seo_salon_post(p_kind text,p_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('title',p.title,'caption',coalesce(p.caption,''),'salon_name',l.name,
 'salon_id',l.id,'image_path',p.media_path,'published_at',coalesce(p.published_at,p.created_at))
 from (
 select id,salon_id,title,caption,media_path,published_at,created_at from salon_profile_looks where p_kind='looks' and id=p_id
 union all
 select id,salon_id,title,caption,media_path,published_at,created_at from salon_profile_updates where p_kind='updates' and id=p_id
 ) p join locations l on l.id=p.salon_id
 where exists(select 1 from _public_seo_documents d where d.kind=p_kind and d.id=p_id)
 and not public.social_users_blocked(public.current_public_user_id(),public.social_post_author(case p_kind when 'looks' then 'salon_profile_look' else 'salon_profile_update' end,p_id))
$$;
revoke all on function public.get_public_seo_documents(text,integer),public.get_public_seo_counts(),public.get_public_seo_salon_post(text,uuid) from public;
grant execute on function public.get_public_seo_documents(text,integer),public.get_public_seo_counts(),public.get_public_seo_salon_post(text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
