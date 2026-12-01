-- Add region-aware bounded metadata suggestions. No search/feed sessions are
-- created. Uses the same existing region resolver as submitted search. Apply
-- before the web API update; the legacy RPC stays callable by older clients.
BEGIN;
SET LOCAL search_path=public,extensions;

CREATE INDEX IF NOT EXISTS explore_document_suggestion_city_name_idx
 ON public.explore_salon_documents(city_search,state_code,salon_name_search COLLATE "C",salon_id);
CREATE INDEX IF NOT EXISTS explore_document_suggestion_postal_name_idx
 ON public.explore_salon_documents((left(coalesce(postal_code,''),5)),salon_name_search COLLATE "C",salon_id);

CREATE FUNCTION public.get_public_explore_search_suggestions_v2(
 p_query text,p_category text DEFAULT NULL,p_location text DEFAULT NULL,p_limit integer DEFAULT 8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
DECLARE q text:=coalesce(public.normalize_search_text(p_query),'');
 cat text:=coalesce(public.normalize_search_text(p_category),'');
 location_value text:=btrim(coalesce(p_location,'')); region jsonb;region_kind text;state_key text;
 n integer:=least(8,greatest(1,coalesce(p_limit,8)));salon_limit integer;
 predicate text;cheap_filter text;branch text;salons jsonb:='[]'::jsonb;more_salons jsonb;areas jsonb;
BEGIN
 IF length(coalesce(p_query,''))>80 OR length(coalesce(p_category,''))>80 OR length(location_value)>160 THEN
  RAISE EXCEPTION 'Invalid suggestion input' USING ERRCODE='22023';
 END IF;
 IF length(q)<2 THEN RETURN '[]'::jsonb; END IF;
 IF cat='all' THEN cat:=''; END IF;
 region:=public.explore_search_region(location_value,NULL,NULL);
 region_kind:=region->>'kind';state_key:=nullif(region->>'state','');
 -- Only the intentional empty location can produce nationwide suggestions.
 IF region_kind='global' AND location_value<>'' THEN RETURN '[]'::jsonb; END IF;
 IF state_key IS NOT NULL AND NOT state_key=ANY(public.explore_search_state_codes()) THEN RETURN '[]'::jsonb; END IF;
 predicate:=public.explore_search_region_predicate(region);
 IF state_key IS NOT NULL THEN predicate:='('||predicate||')'||format(' AND d.state_code=%L',state_key); END IF;
 cheap_filter:=format('d.salon_name_search COLLATE "C">=%L COLLATE "C" AND d.salon_name_search COLLATE "C"<%L COLLATE "C"',q,q||chr(1114111));
 IF cat<>'' THEN cheap_filter:=cheap_filter||format(' AND d.service_category_search_text LIKE %L','%'||cat||'%'); END IF;
 cheap_filter:=cheap_filter||' AND d.created_at<=now() AND (d.public_discovery_published_at IS NULL OR d.public_discovery_published_at<=now())';
 salon_limit:=least(5,n);
 -- Geography/category/time eligibility precede the candidate cap. Live public
 -- checks stay after a MATERIALIZED cap: at most32 checks per branch, at most64
 -- overall. Hidden candidates may yield fewer optional hints; never scan an
 -- unbounded common prefix to pad the dropdown.
 branch:='WITH candidates AS MATERIALIZED (
  SELECT d.salon_id,d.salon_name,d.city,d.state_code,d.salon_name_search FROM public.explore_salon_documents d
  WHERE %s AND (%s) ORDER BY d.salon_name_search COLLATE "C",d.salon_id LIMIT 32
 ) SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',d.salon_id,''kind'',''salon'',''label'',d.salon_name,
  ''detail'',concat_ws('', '',nullif(d.city,''''),nullif(d.state_code,'''')),''scope'',%L,''scopeLabel'',%L)
  ORDER BY d.salon_name_search COLLATE "C",d.salon_id),''[]''::jsonb)
 FROM (SELECT c.* FROM candidates c WHERE public.salon_profile_public_salon_exists(c.salon_id)
  ORDER BY c.salon_name_search COLLATE "C",c.salon_id LIMIT %s) d';
 EXECUTE format(branch,cheap_filter,predicate,'A',CASE WHEN region_kind='global' THEN '' ELSE 'In '||coalesce(region->>'label',location_value) END,salon_limit) INTO salons;
 -- B is a clearly labelled same-state fill, never a path to other states.
 -- ZIP identity stays intact: a neighbouring ZIP is B rather than a false A.
 IF state_key IS NOT NULL AND region_kind<>'state' AND jsonb_array_length(salons)<salon_limit THEN
  EXECUTE format(branch,cheap_filter,format('d.state_code=%L AND NOT(coalesce((%s),false))',state_key,predicate),
   'B','Elsewhere in '||state_key,salon_limit-jsonb_array_length(salons)) INTO more_salons;
  salons:=salons||more_salons;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id','area:'||a.city_search||':'||a.state_code,'kind','area',
  'label',a.city||', '||a.state_code,'detail','Location') ORDER BY a.city_search,a.state_code),'[]'::jsonb) INTO areas
 FROM (SELECT a.* FROM public.explore_search_area_names a
  WHERE a.city_search>=q COLLATE "C" AND a.city_search<(q||chr(1114111)) COLLATE "C"
   AND (state_key IS NULL OR a.state_code=state_key)
   AND (region_kind='global' OR state_key IS NOT NULL OR region_kind='city' AND a.city_search=region->>'city')
  ORDER BY a.city_search,a.state_code LIMIT 3) a;
 RETURN (SELECT coalesce(jsonb_agg(value ORDER BY ord),'[]'::jsonb)
  FROM (SELECT value,ord FROM jsonb_array_elements(salons||areas) WITH ORDINALITY e(value,ord) ORDER BY ord LIMIT n) x);
END $$;
REVOKE ALL ON FUNCTION public.get_public_explore_search_suggestions_v2(text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_explore_search_suggestions_v2(text,text,text,integer) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_public_explore_search_suggestions(
 p_query text,p_category text DEFAULT NULL,p_city text DEFAULT NULL,p_state text DEFAULT NULL,p_limit integer DEFAULT 8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
DECLARE city_value text:=btrim(coalesce(p_city,''));state_value text:=upper(btrim(coalesce(p_state,'')));location_value text;
BEGIN
 IF length(coalesce(p_city,''))>160 OR length(coalesce(p_state,''))>2 THEN RAISE EXCEPTION 'Invalid suggestion input' USING ERRCODE='22023'; END IF;
 IF state_value<>'' AND NOT state_value=ANY(public.explore_search_state_codes()) THEN RETURN '[]'::jsonb; END IF;
 location_value:=CASE WHEN city_value<>'' AND state_value<>'' THEN city_value||', '||state_value ELSE city_value||state_value END;
 RETURN public.get_public_explore_search_suggestions_v2(p_query,p_category,location_value,p_limit);
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
