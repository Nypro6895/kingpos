begin;
create or replace function public.get_public_seo_post_context(p_kind text,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare
 source_type text; salon_id_value uuid; caption_value text; modified_value timestamptz;
 salon_value jsonb; salon_modified timestamptz; services_value jsonb:='[]'; linked_ids uuid[]:='{}'; bookable boolean:=false; services_visible boolean:=false;
begin
 if not exists(select 1 from public._public_seo_documents d where d.kind=p_kind and d.id=p_id) then return null; end if;
 source_type:=case p_kind when 'beauty' then 'beauty_post' when 'looks' then 'salon_profile_look' when 'updates' then 'salon_profile_update' end;
 if source_type is null or public.social_users_blocked(public.current_public_user_id(),public.social_post_author(source_type,p_id)) then return null; end if;
 if p_kind='beauty' then
  select b.caption,greatest(b.updated_at,p.updated_at,u.updated_at),a.salon_id into caption_value,modified_value,salon_id_value
  from beauty_posts b join beauty_profiles p on p.id=b.profile_id join users u on u.id=p.user_id
  left join beauty_post_attributions a on a.post_id=b.id where b.id=p_id;
 elsif p_kind='looks' then
  select caption,updated_at,salon_id,array_remove(array[service_id],null) into caption_value,modified_value,salon_id_value,linked_ids from salon_profile_looks where id=p_id;
 else
  select caption,updated_at,salon_id,array_remove(array[service_id],null) into caption_value,modified_value,salon_id_value,linked_ids from salon_profile_updates where id=p_id;
 end if;
 select jsonb_build_object('id',s.id,'name',coalesce(nullif(btrim(settings.business_name),''),s.name),
  'city',settings.city,'state',settings.state,'href','/explore/salons/'||s.id::text),greatest(modified_value,s.updated_at)
 into salon_value,salon_modified from _public_seo_salons s join salon_settings settings on settings.salon_id=s.id where s.id=salon_id_value;
 modified_value:=greatest(modified_value,salon_modified);
 services_visible:=salon_value is not null and coalesce((select show_services from salon_profile_preferences where salon_id=salon_id_value),true);
 if services_visible then
  select linked_ids||coalesce(array_agg(distinct x.id) filter(where x.id is not null),'{}') into linked_ids
  from salon_profile_content_booking_configs c
  left join salon_profile_content_booking_services extra on extra.config_id=c.id and extra.salon_id=c.salon_id and extra.is_active
  cross join lateral(values(c.primary_service_id),(extra.service_id))x(id)
  where c.salon_id=salon_id_value and ((p_kind='looks' and c.look_id=p_id) or(p_kind='updates' and c.update_id=p_id));
  select coalesce(booking_enabled and online_booking_visible and coalesce(guest_booking_enabled,true),false) into bookable from booking_settings where salon_id=salon_id_value;
  select coalesce(jsonb_agg(jsonb_build_object('id',offered.id,'name',offered.name,'linked',offered.linked,
   'href',case when bookable then '/book/'||salon_id_value::text||'?serviceId='||offered.id::text else '/explore/salons/'||salon_id_value::text||'#services' end) order by offered.linked desc,offered.name,offered.id),'[]'),
   greatest(modified_value,max(offered.updated_at)) into services_value,modified_value
  from(select catalog.id,catalog.name,service.updated_at,catalog.id=any(linked_ids) linked
   from get_public_salon_profile_services(salon_id_value) catalog join services service on service.id=catalog.id
   where catalog.id=any(linked_ids)
   order by (catalog.id=any(linked_ids)) desc,catalog.name,catalog.id limit 4)offered;
 end if;
 return jsonb_build_object('caption',caption_value,'modified_at',modified_value,'salon',salon_value,'services',services_value,'services_visible',services_visible);
end $$;

create or replace function public.get_public_seo_salon_post(p_kind text,p_id uuid)
returns jsonb language sql stable security definer set search_path=public as $$
 select jsonb_build_object('title',p.title,'caption',coalesce(p.caption,''),'salon_name',l.name,'salon_id',l.id,
 'image_path',p.media_path,'image_width',media.width,'image_height',media.height,'published_at',coalesce(p.published_at,p.created_at),'context',context.value)
 from(
 select id,salon_id,title,caption,media_path,published_at,created_at from salon_profile_looks where p_kind='looks' and id=p_id
 union all select id,salon_id,title,caption,media_path,published_at,created_at from salon_profile_updates where p_kind='updates' and id=p_id
 )p join locations l on l.id=p.salon_id
 cross join lateral(select public.get_public_seo_post_context(p_kind,p_id) value)context
 left join lateral(select width,height from salon_profile_media_assets m where m.salon_id=p.salon_id and m.object_path=p.media_path and m.bucket='salon-profile-media' and m.deleted_at is null order by m.updated_at desc limit 1)media on true
 where context.value is not null
$$;

-- Cross-entity changes also update sitemap freshness without rewriting user posts.
create or replace view public._public_seo_revision_by_salon as
 select salon_id,max(updated_at) modified_at from(
 select salon_id,updated_at from services union all select salon_id,updated_at from salon_profile_content_booking_configs
 )r group by salon_id;
revoke all on public._public_seo_revision_by_salon from public,anon,authenticated,service_role;
create or replace function public.get_public_seo_documents(p_kind text,p_page integer default 0)
returns table(path text,last_modified timestamptz,images text[])
language sql stable security definer set search_path=public set statement_timeout='10s' as $$
 with selected as(select d.* from _public_seo_documents d where d.kind=p_kind and p_page between 0 and 999999
  order by d.id limit 5000 offset(greatest(0,least(p_page,999999))::bigint*5000))
 select d.path,greatest(d.last_modified,s.updated_at,r.modified_at,profile.updated_at,author.updated_at),d.images
 from selected d
 left join beauty_posts beauty on d.kind='beauty' and beauty.id=d.id
 left join beauty_profiles profile on profile.id=case when d.kind='profiles' then d.id else beauty.profile_id end
 left join users author on author.id=profile.user_id
 left join beauty_post_attributions attribution on attribution.post_id=beauty.id
 left join salon_profile_looks look on d.kind='looks' and look.id=d.id
 left join salon_profile_updates salon_update on d.kind='updates' and salon_update.id=d.id
 left join _public_seo_salons s on s.id=case when d.kind='salons' then d.id else coalesce(attribution.salon_id,look.salon_id,salon_update.salon_id) end
 left join _public_seo_revision_by_salon r on r.salon_id=s.id
 order by d.id
$$;
revoke all on function public.get_public_seo_post_context(text,uuid) from public;
grant execute on function public.get_public_seo_post_context(text,uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
