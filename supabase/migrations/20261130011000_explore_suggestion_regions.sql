-- Add region-aware bounded metadata suggestions. No search/feed sessions are
-- created. Reuse existing region/address normalization with bounded public
-- evidence for ZIP state and addresses. Apply before the web API update; the
-- legacy city/state RPC keeps its explicit structured argument meaning.
BEGIN;
SET LOCAL search_path=public,extensions;

CREATE INDEX IF NOT EXISTS explore_document_suggestion_city_name_idx
 ON public.explore_salon_documents(city_search,state_code,salon_name_search COLLATE "C",salon_id);
CREATE INDEX IF NOT EXISTS explore_document_suggestion_postal_name_idx
 ON public.explore_salon_documents((left(coalesce(postal_code,''),5)),salon_name_search COLLATE "C",salon_id);

-- Private: the ordinary resolver can infer ZIP state from hidden documents and
-- the full address resolver uses a larger lookup budget. Metadata typing instead
-- proves at most32 public region identities, without sessions or external reads.
CREATE FUNCTION public._explore_suggestion_region(p_location text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
DECLARE label text:=btrim(coalesce(p_location,''));postal text;key text;tokens text[];
 hits jsonb;hit jsonb;states text[]:='{}'::text[];areas jsonb:='[]'::jsonb;area jsonb;state_value text;
BEGIN
 IF length(coalesce(p_location,''))>160 THEN RAISE EXCEPTION 'Invalid suggestion region' USING ERRCODE='22023'; END IF;
 IF label ~ '^\d{5}(-\d{4})?$' THEN
  postal:=left(label,5);
  -- Only visible, current profile evidence may enable a broader state branch.
  -- If the bounded sample has no visible unique state, exact postal A remains
  -- available but B and area-vocabulary widening stay disabled.
  FOR hit IN SELECT to_jsonb(d) FROM (
   SELECT d.salon_id,d.state_code FROM public.explore_salon_documents d
   WHERE left(coalesce(d.postal_code,''),5)=postal AND d.state_code=ANY(public.explore_search_state_codes())
    AND d.has_public_profile AND d.created_at<=now()
    AND (d.public_discovery_published_at IS NULL OR d.public_discovery_published_at<=now())
   ORDER BY d.salon_id LIMIT 32
  ) d LOOP
   IF public.salon_profile_public_salon_exists((hit->>'salon_id')::uuid) THEN
    state_value:=hit->>'state_code';
    IF NOT state_value=ANY(states) THEN states:=array_append(states,state_value); END IF;
   END IF;
  END LOOP;
  RETURN jsonb_build_object('kind','postal','postal',postal,'state',CASE WHEN cardinality(states)=1 THEN states[1] ELSE NULL END,'scope','A','label',postal);
 END IF;
 IF label ~* '^([0-9]+[a-z]?|[nsew][0-9]+[nsew][0-9]+)\s+\S' THEN
  key:=public.explore_unified_address_query(label);tokens:=regexp_split_to_array(key,'\s+');
  IF key !~ '^([0-9]+[a-z]?|[nsew][0-9]+[nsew][0-9]+) ' OR cardinality(tokens)<2 OR cardinality(tokens)>24 THEN
   RETURN jsonb_build_object('kind','invalid');
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) INTO hits FROM (
   SELECT d.salon_id,d.city,d.city_search,d.state_code FROM public.explore_salon_documents d
   WHERE split_part(public.explore_normalize_address(d.address_line1),' ',1)=tokens[1]
    AND public.explore_unified_address_tokens(d.address_line1,d.address_line2,d.city,d.state_code,d.postal_code) @> tokens
    AND nullif(d.city_search,'') IS NOT NULL AND d.state_code=ANY(public.explore_search_state_codes())
    AND d.has_public_profile AND d.created_at<=now()
    AND (d.public_discovery_published_at IS NULL OR d.public_discovery_published_at<=now())
   ORDER BY d.salon_id LIMIT 33
  ) d;
  -- A 33rd cheap hit means we cannot prove uniqueness within the budget. Do not
  -- guess an area, call the full512 resolver, or fall back to statewide names.
  IF jsonb_array_length(hits)>32 THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  FOR hit IN SELECT value FROM jsonb_array_elements(hits) LOOP
   IF public.salon_profile_public_salon_exists((hit->>'salon_id')::uuid) THEN
    area:=jsonb_build_object('city',hit->>'city_search','state',hit->>'state_code');
    IF NOT areas @> jsonb_build_array(area) THEN areas:=areas||jsonb_build_array(area); END IF;
   END IF;
  END LOOP;
  IF jsonb_array_length(areas)<>1 THEN RETURN jsonb_build_object('kind','invalid'); END IF;
  area:=areas->0;
  RETURN area||jsonb_build_object('kind','address','tokens',tokens,'house',tokens[1],'scope','A','label',label);
 END IF;
 RETURN public.explore_search_region(label,NULL,NULL);
END $$;
REVOKE ALL ON FUNCTION public._explore_suggestion_region(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public._explore_suggestion_rows(
 p_query text,p_category text,p_region jsonb,p_limit integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
DECLARE q text:=coalesce(public.normalize_search_text(p_query),'');
 cat text:=coalesce(public.normalize_search_text(p_category),'');
 region jsonb:=p_region;region_kind text;state_key text;
 n integer:=least(8,greatest(1,coalesce(p_limit,8)));salon_limit integer;
 predicate text;cheap_filter text;branch text;salons jsonb:='[]'::jsonb;more_salons jsonb;areas jsonb;
BEGIN
 IF length(coalesce(p_query,''))>80 OR length(coalesce(p_category,''))>80 THEN
  RAISE EXCEPTION 'Invalid suggestion input' USING ERRCODE='22023';
 END IF;
 IF length(q)<2 THEN RETURN '[]'::jsonb; END IF;
 IF cat='all' THEN cat:=''; END IF;
 region_kind:=region->>'kind';state_key:=nullif(region->>'state','');
 IF region_kind IS NULL OR region_kind NOT IN ('global','state','city','postal','address') THEN RETURN '[]'::jsonb; END IF;
 IF state_key IS NOT NULL AND NOT state_key=ANY(public.explore_search_state_codes()) THEN RETURN '[]'::jsonb; END IF;
 predicate:=public.explore_search_region_predicate(region);
 IF state_key IS NOT NULL THEN predicate:='('||predicate||')'||format(' AND d.state_code=%L',state_key); END IF;
 cheap_filter:=format('d.salon_name_search COLLATE "C">=%L COLLATE "C" AND d.salon_name_search COLLATE "C"<%L COLLATE "C"',q,q||chr(1114111));
 IF cat<>'' THEN cheap_filter:=cheap_filter||format(' AND d.service_category_search_text LIKE %L','%'||cat||'%'); END IF;
 cheap_filter:=cheap_filter||' AND d.created_at<=now() AND (d.public_discovery_published_at IS NULL OR d.public_discovery_published_at<=now())';
 salon_limit:=least(5,n);
 -- Geography/category/time eligibility precede the candidate cap. Live public
 -- checks stay after a MATERIALIZED cap: at most32 checks per name branch.
 -- Including region proof, one RPC checks at most96 public identities. Hidden
 -- candidates may yield fewer hints; never scan an unbounded common prefix.
 branch:='WITH candidates AS MATERIALIZED (
  SELECT d.salon_id,d.salon_name,d.city,d.state_code,d.salon_name_search FROM public.explore_salon_documents d
  WHERE %s AND (%s) ORDER BY d.salon_name_search COLLATE "C",d.salon_id LIMIT 32
 ) SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',d.salon_id,''kind'',''salon'',''label'',d.salon_name,
  ''detail'',concat_ws('', '',nullif(d.city,''''),nullif(d.state_code,'''')),''scope'',%L,''scopeLabel'',%L)
  ORDER BY d.salon_name_search COLLATE "C",d.salon_id),''[]''::jsonb)
 FROM (SELECT c.* FROM candidates c WHERE public.salon_profile_public_salon_exists(c.salon_id)
  ORDER BY c.salon_name_search COLLATE "C",c.salon_id LIMIT %s) d';
 EXECUTE format(branch,cheap_filter,predicate,'A',CASE WHEN region_kind='global' THEN '' ELSE 'In '||coalesce(region->>'label','') END,salon_limit) INTO salons;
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
REVOKE ALL ON FUNCTION public._explore_suggestion_rows(text,text,jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.get_public_explore_search_suggestions_v2(
 p_query text,p_category text DEFAULT NULL,p_location text DEFAULT NULL,p_limit integer DEFAULT 8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
BEGIN
 IF length(coalesce(p_query,''))>80 OR length(coalesce(p_category,''))>80 OR length(coalesce(p_location,''))>160 THEN
  RAISE EXCEPTION 'Invalid suggestion input' USING ERRCODE='22023';
 END IF;
 IF length(coalesce(public.normalize_search_text(p_query),''))<2 THEN RETURN '[]'::jsonb; END IF;
 RETURN public._explore_suggestion_rows(p_query,p_category,public._explore_suggestion_region(p_location),p_limit);
END $$;
REVOKE ALL ON FUNCTION public.get_public_explore_search_suggestions_v2(text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_explore_search_suggestions_v2(text,text,text,integer) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_public_explore_search_suggestions(
 p_query text,p_category text DEFAULT NULL,p_city text DEFAULT NULL,p_state text DEFAULT NULL,p_limit integer DEFAULT 8
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,extensions SET plan_cache_mode=force_custom_plan SET jit=off AS $$
DECLARE city_value text:=btrim(coalesce(p_city,''));state_value text:=upper(btrim(coalesce(p_state,'')));region jsonb;
BEGIN
 IF length(coalesce(p_city,''))>160 OR length(coalesce(p_state,''))>2 THEN RAISE EXCEPTION 'Invalid suggestion input' USING ERRCODE='22023'; END IF;
 IF state_value<>'' AND NOT state_value=ANY(public.explore_search_state_codes()) THEN RETURN '[]'::jsonb; END IF;
 -- p_city is explicitly a city, even when its name is also a state. Only the
 -- free-text v2 endpoint interprets a standalone "Washington" as WA.
 IF city_value<>'' THEN
  region:=jsonb_build_object('kind','city','city',public.normalize_search_text(city_value),'state',nullif(state_value,''),'scope','A',
   'label',city_value||CASE WHEN state_value<>'' THEN ', '||state_value ELSE '' END);
 ELSIF state_value<>'' THEN region:=jsonb_build_object('kind','state','state',state_value,'scope','A','label',state_value);
 ELSE region:=jsonb_build_object('kind','global','scope','C','label','Matching salons across regions'); END IF;
 RETURN public._explore_suggestion_rows(p_query,p_category,region,p_limit);
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
