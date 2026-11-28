-- =============================================================================
-- Decaynet :: 0059 media in Records
--
-- * records_grid() returns a media page's file details (type, file, link,
--   creator, rights), for an image column and media columns in the grid.
-- * records_set_pages() also sets media_type, creator and rights on media
--   pages (in the change set, so it's undone with it); other pages in the
--   selection are left alone.
-- =============================================================================

create or replace function public.records_grid(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_at date := coalesce(nullif(p ->> 'at', '')::date, current_date);
  v_at_p public.date_precision := coalesce(nullif(p ->> 'at_p', ''), 'year')::public.date_precision;
  v_win daterange;
  v_fields text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(p -> 'fields') x), array['name', 'status', 'address']);
  v_sort text := coalesce(nullif(p ->> 'sort', ''), 'name');
  v_lim int := least(greatest(coalesce(nullif(p ->> 'limit', '')::int, 100), 1), 500);
  v_off int := greatest(coalesce(nullif(p ->> 'offset', '')::int, 0), 0);
  v_total bigint;
  v_ids uuid[];
  v_page uuid[];
  v_side jsonb := '{}';
  v_depth jsonb := '{}';
  v_rows jsonb;
  v_cells jsonb := '{}';
  fld text;
  f jsonb;
  v jsonb;
  v_gaps float8[];
  v_perp float8[];
  v_pid uuid[];
  i int;
  v_big int;
  v_cut float8;
begin
  if not public.has_permission('manage_records') then
    raise exception 'You need the manage records permission' using errcode = '42501';
  end if;
  v_win := daterange(public.precision_start(v_at, v_at_p), public.precision_end(v_at, v_at_p), '[)');

  select array_agg(s.id order by s.ord), max(s.total)
    into v_ids, v_total
    from public.advanced_search((p - 'limit' - 'offset' - 'sort' - 'fields' - 'at' - 'at_p' - 'ids_only')
           || jsonb_build_object('light', true, 'limit', 5000, 'offset', 0,
                'sort', case when v_sort in ('relevance', 'name', 'start', 'end', 'updated') then v_sort else 'name' end))
         with ordinality as s (id, slug, kind, name, name_then, matched, matched_in, ef, efp, et, etp, st, sl, sc, ast, addr, lon, lat, score, total, ord);
  if v_ids is null then
    return jsonb_build_object('total', 0, 'listed', 0, 'rows', '[]'::jsonb, 'ids', '[]'::jsonb);
  end if;

  if v_sort in ('west', 'east', 'north', 'south') then
    -- where each page is that year, then which side of the street (the widest gap across the run)
    with pts as (
      select u.id, u.ord, extensions.st_pointonsurface(coalesce(public.geometry_at(u.id, v_at), public.locate(u.id))) as g
        from unnest(v_ids) with ordinality u (id, ord))
    select array_agg(id order by case v_sort when 'west' then extensions.st_x(g) when 'east' then -extensions.st_x(g)
                                             when 'north' then -extensions.st_y(g) else extensions.st_y(g) end nulls last, ord),
           array_agg(id order by perp) filter (where perp is not null),
           array_agg(perp order by perp) filter (where perp is not null)
      into v_ids, v_pid, v_perp
      from (select pts.*, case when v_sort in ('west', 'east') then extensions.st_y(g) * 111320
                               else extensions.st_x(g) * 111320 * cos(radians(extensions.st_y(g))) end as perp
              from pts) x;
    if coalesce(array_length(v_perp, 1), 0) >= 3 then
      v_gaps := array(select v_perp[k + 1] - v_perp[k] from generate_series(1, array_length(v_perp, 1) - 1) k);
      select k into v_big from generate_series(1, array_length(v_gaps, 1)) k order by v_gaps[k] desc limit 1;
      -- a real split: well clear of every other gap, and at least a narrow street wide
      if v_gaps[v_big] >= 8 and v_gaps[v_big] > 2 * coalesce((select max(g) from unnest(v_gaps) with ordinality t (g, k) where k <> v_big), 0) then
        for i in 1 .. array_length(v_pid, 1) loop
          v_side := v_side || jsonb_build_object(v_pid[i]::text,
            case when v_sort in ('west', 'east') then case when i <= v_big then 'south' else 'north' end
                 else case when i <= v_big then 'west' else 'east' end end);
        end loop;
      end if;
    end if;
  elsif v_sort = 'address' then
    select array_agg(u.id order by a.street nulls last, a.num nulls last, a.hn nulls last, u.ord) into v_ids
      from unnest(v_ids) with ordinality u (id, ord)
      left join lateral (
        select lower(public.name_at(x.street_id, v_at)) as street, substring(x.house_number from '^\d+')::numeric as num, x.house_number as hn
          from public.addresses x where x.entity_id = u.id and x.valid && v_win
         order by lower(x.valid) desc nulls last limit 1) a on true;
  elsif v_sort = 'tree' then
    with recursive chain (id, node, depth, path) as (
      select u.id, u.id, 0, array[lower(e.name) || '|' || e.id::text]
        from unnest(v_ids) u (id) join public.entities e on e.id = u.id
      union all
      select c.id, r.object_id, c.depth + 1, array_prepend(lower(pe.name) || '|' || pe.id::text, c.path)
        from chain c
        join public.relations r on r.subject_id = c.node and r.predicate = 'part_of' and r.valid && v_win
        join public.entities pe on pe.id = r.object_id
       where c.depth < 6
    ), deepest as (select distinct on (id) id, depth, path from chain order by id, depth desc)
    select array_agg(d.id order by d.path, u.ord), jsonb_object_agg(d.id::text, d.depth)
      into v_ids, v_depth
      from deepest d join unnest(v_ids) with ordinality u (id, ord) on u.id = d.id;
  end if;

  if coalesce((p ->> 'ids_only')::boolean, false) then
    return jsonb_build_object('total', v_total, 'listed', cardinality(v_ids), 'ids', to_jsonb(v_ids));
  end if;

  v_page := v_ids[v_off + 1 : v_off + v_lim];
  if cardinality(v_page) = 0 then
    return jsonb_build_object('total', v_total, 'listed', cardinality(v_ids), 'rows', '[]'::jsonb);
  end if;

  -- each field's facts then, one query per field
  foreach fld in array v_fields loop
    begin
      f := internal.rec_field(fld);
    exception when sqlstate '22023' then
      continue;
    end;
    execute format($q$
      select coalesce(jsonb_object_agg(k, vals), '{}'::jsonb) from (
        select t.%1$I::text as k,
               jsonb_agg(jsonb_build_object('id', t.id, 'v', %2$s, 'label', internal.rec_value_label($3, %2$s, $4),
                   'f', t.valid_from, 'fp', t.valid_from_precision, 't', t.valid_to, 'tp', t.valid_to_precision,
                   'span', internal.rec_span(t.valid_from, t.valid_from_precision, t.valid_to, t.valid_to_precision),
                   'src', t.source_id, 'src_title', s.title, 'detail', t.source_detail, 'conf', t.confidence)
                 order by lower(t.valid) desc nulls last) as vals
          from public.%3$I t left join public.sources s on s.id = t.source_id
         where t.%1$I = any ($1) and %4$s and t.valid && $2
         group by 1) x$q$,
      f ->> 'ent', f ->> 'val', f ->> 'tbl', f ->> 'filt')
    using v_page, v_win, f, v_at into v;
    v_cells := v_cells || jsonb_build_object(fld, v);
  end loop;

  select jsonb_agg(jsonb_build_object(
           'id', e.id, 'slug', e.slug, 'kind', e.kind, 'name', e.name, 'private', e.is_private,
           'name_then', public.name_at(e.id, v_at), 'summary', e.summary,
           'from', e.exists_from, 'from_p', e.exists_from_precision, 'to', e.exists_to, 'to_p', e.exists_to_precision,
           'span', internal.rec_span(e.exists_from, e.exists_from_precision, e.exists_to, e.exists_to_precision),
           'there', e.lifespan && v_win,
           'parent', (select jsonb_build_object('id', pe.id, 'slug', pe.slug, 'name', public.name_at(pe.id, v_at))
                        from public.relations r join public.entities pe on pe.id = r.object_id
                       where r.subject_id = e.id and r.predicate = 'part_of'
                       order by (r.valid && v_win) desc, lower(r.valid) desc nulls last limit 1),
           'spaces', (select count(*) from public.relations r where r.object_id = e.id and r.predicate = 'part_of'),
           'depth', coalesce((v_depth ->> e.id::text)::int, 0),
           'side', v_side ->> e.id::text,
           'shape', exists (select 1 from public.entity_geometries g where g.entity_id = e.id and g.role <> 'viewpoint' and g.valid && v_win),
           'media', (select jsonb_build_object('type', mi.media_type, 'path', mi.storage_path, 'url', mi.external_url,
                                       'mime', mi.mime_type, 'creator', mi.creator, 'rights', mi.rights)
                       from public.media_items mi where mi.entity_id = e.id),
           'banners', (select coalesce(jsonb_agg(jsonb_build_object('id', pb.id, 'template', pb.template_id,
                                 'label', coalesce(bt.label, nullif(pb.title, ''), 'Banner'), 'icon', coalesce(pb.icon, bt.icon),
                                 'tone', coalesce(pb.tone, bt.tone, 'notice'), 'note', pb.note) order by pb.sort, pb.created_at), '[]'::jsonb)
                         from public.page_banners pb left join public.banner_templates bt on bt.id = pb.template_id
                        where pb.entity_id = e.id),
           'cells', (select coalesce(jsonb_object_agg(fl, coalesce(v_cells -> fl -> e.id::text, '[]'::jsonb)), '{}'::jsonb) from unnest(v_fields) fl)
         ) order by u.ord)
    into v_rows
    from unnest(v_page) with ordinality u (id, ord) join public.entities e on e.id = u.id;

  return jsonb_build_object('total', v_total, 'listed', cardinality(v_ids), 'rows', coalesce(v_rows, '[]'::jsonb));
end;
$$;

revoke all on function public.records_grid(jsonb) from public, anon;
grant execute on function public.records_grid(jsonb) to authenticated;

create or replace function public.records_set_pages(p_set uuid, p_ids uuid[], p_patch jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_set public.change_sets := internal.rec_open_set(p_set);
  v_sets text[] := '{}';
  v_n int;
  k text;
  v_before bigint := (select coalesce(max(id), 0) from public.change_log);
  -- a media page's own fields (media_items)
  v_media text[] := '{}';
  v_mn int := 0;
begin
  for k in select jsonb_object_keys(p_patch) loop
    if k = 'media_type' then
      if not (p_patch ->> k) = any (array['photo', 'postcard', 'map', 'aerial', 'document', 'newspaper', 'video', 'audio', 'drawing', 'other']) then
        raise exception 'There''s no media type “%”', p_patch ->> k using errcode = '22023';
      end if;
      v_media := array_append(v_media, format('media_type = %L', p_patch ->> k));
    elsif k in ('creator', 'rights') then
      v_media := array_append(v_media, format('%I = %L', k, nullif(btrim(p_patch ->> k), '')));
    elsif k = 'name' then
      if nullif(btrim(p_patch ->> k), '') is null then
        raise exception 'A page needs a title' using errcode = '22023';
      end if;
      v_sets := array_append(v_sets, format('name = %L', btrim(regexp_replace(p_patch ->> k, '\s+', ' ', 'g'))));
    elsif k = 'summary' then
      v_sets := array_append(v_sets, format('summary = %L', nullif(btrim(p_patch ->> k), '')));
    elsif k = 'is_private' then
      v_sets := array_append(v_sets, format('is_private = %L', (p_patch ->> k)::boolean));
    elsif k in ('exists_from', 'exists_to') then
      v_sets := array_append(v_sets, format('%I = %L::date', k, nullif(p_patch ->> k, '')));
    elsif k in ('exists_from_precision', 'exists_to_precision') then
      v_sets := array_append(v_sets, format('%I = %L::public.date_precision', k, p_patch ->> k));
    elsif k = 'lifespan_confidence' then
      v_sets := array_append(v_sets, format('lifespan_confidence = %L::public.confidence_level', p_patch ->> k));
    else
      raise exception 'Records can''t change “%” here', k using errcode = '22023';
    end if;
  end loop;
  if cardinality(v_sets) = 0 and cardinality(v_media) = 0 then
    return jsonb_build_object('changed', 0);
  end if;
  perform set_config('decaynet.change_set', p_set::text, true);
  v_n := 0;
  if cardinality(v_sets) > 0 then
    execute format('update public.entities set %s where id = any ($1)', array_to_string(v_sets, ', ')) using p_ids;
    get diagnostics v_n = row_count;
  end if;
  if cardinality(v_media) > 0 then
    -- only media pages have these; the others are left as they are
    execute format('update public.media_items set %s where entity_id = any ($1)', array_to_string(v_media, ', ')) using p_ids;
    get diagnostics v_mn = row_count;
    v_n := greatest(v_n, v_mn);
  end if;
  update public.change_sets set updated_at = now() where id = p_set;
  perform set_config('decaynet.change_set', '', true);
  return jsonb_build_object('changed', v_n, 'after', v_before);
end;
$$;

revoke all on function public.records_set_pages(uuid, uuid[], jsonb) from public, anon;
grant execute on function public.records_set_pages(uuid, uuid[], jsonb) to authenticated;
