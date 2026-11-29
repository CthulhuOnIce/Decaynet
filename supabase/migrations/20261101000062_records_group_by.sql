-- Records: group the list by a column, with how many pages each group has (as in ServiceNow's
-- Group By). records_grid takes "group" (a column id: a fact or link column, or kind, lifespan
-- (by decade), parent, banners, media_type, creator, rights, article_status), orders every
-- matching page by its value then (keeping the sort within a group), and returns "groups"
-- [{key, count}] for the whole list and "keys" {page id: its group} for the rows shown.
-- Redefined from 20261101000061.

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
  v_group text := nullif(p ->> 'group', '');
  v_keys jsonb := '{}';
  v_groups jsonb;
  gf jsonb;
begin
  if not public.has_permission('manage_records') then
    raise exception 'You need the manage records permission' using errcode = '42501';
  end if;
  v_win := daterange(public.precision_start(v_at, v_at_p), public.precision_end(v_at, v_at_p), '[)');

  select array_agg(s.id order by s.ord), max(s.total)
    into v_ids, v_total
    from public.advanced_search((p - 'limit' - 'offset' - 'sort' - 'fields' - 'at' - 'at_p' - 'ids_only')
           || jsonb_build_object('light', true, 'limit', 5000, 'offset', 0, 'where_lo', lower(v_win), 'where_hi', upper(v_win),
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

  -- grouped: each page's value of the column then (one label, or several joined), the list
  -- ordered by it (keeping the sort within a group), and how many pages each group has
  if v_group is not null then
    if v_group in ('kind', 'lifespan', 'parent', 'banners', 'media_type', 'creator', 'rights', 'article_status') then
      select coalesce(jsonb_object_agg(u.id::text, k.key) filter (where k.key is not null), '{}') into v_keys
        from unnest(v_ids) u (id)
        join public.entities e on e.id = u.id
        cross join lateral (select case v_group
          when 'kind' then (select ek.label from public.entity_kinds ek where ek.id = e.kind)
          when 'lifespan' then case when e.exists_from is null then null else (extract(year from e.exists_from)::int / 10 * 10)::text || 's' end
          when 'parent' then (select string_agg(distinct public.name_at(r.object_id, v_at), ', ') from public.relations r
                               where r.subject_id = e.id and r.predicate = 'part_of' and r.valid && v_win)
          when 'banners' then (select string_agg(distinct coalesce(bt.label, pb.title, 'own banner'), ', ') from public.page_banners pb
                                 left join public.banner_templates bt on bt.id = pb.template_id where pb.entity_id = e.id)
          when 'media_type' then (select mi.media_type from public.media_items mi where mi.entity_id = e.id)
          when 'creator' then (select nullif(btrim(mi.creator), '') from public.media_items mi where mi.entity_id = e.id)
          when 'rights' then (select nullif(btrim(mi.rights), '') from public.media_items mi where mi.entity_id = e.id)
          when 'article_status' then (select ast.label from public.articles ar join public.article_statuses ast on ast.id = ar.status where ar.entity_id = e.id)
          end as key) k;
    else
      begin
        gf := internal.rec_field(v_group);
      exception when sqlstate '22023' then
        raise exception 'Records can''t group by “%”', v_group using errcode = '22023';
      end;
      execute format($q$
        select coalesce(jsonb_object_agg(k, lbl), '{}'::jsonb) from (
          select t.%1$I::text as k, string_agg(distinct internal.rec_value_label($3, %2$s, $4), ', ') as lbl
            from public.%3$I t
           where t.%1$I = any ($1) and %4$s and t.valid && $2
           group by 1) x$q$,
        gf ->> 'ent', gf ->> 'val', gf ->> 'tbl', gf ->> 'filt')
        into v_keys using v_ids, v_win, gf, v_at;
    end if;
    select array_agg(u.id order by (v_keys ->> u.id::text) is null, lower(v_keys ->> u.id::text), u.ord) into v_ids
      from unnest(v_ids) with ordinality u (id, ord);
    select jsonb_agg(jsonb_build_object('key', g.key, 'count', g.n) order by g.key is null, lower(g.key)) into v_groups
      from (select v_keys ->> u.id::text as key, count(*) as n from unnest(v_ids) u (id) group by 1) g;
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

  return jsonb_build_object('total', v_total, 'listed', cardinality(v_ids), 'rows', coalesce(v_rows, '[]'::jsonb),
    'groups', v_groups,
    'keys', case when v_group is null then null else
      (select coalesce(jsonb_object_agg(k.key, k.value), '{}') from jsonb_each(v_keys) k where k.key::uuid = any (v_page)) end);
end;
$$;

revoke all on function public.records_grid(jsonb) from public, anon;
grant execute on function public.records_grid(jsonb) to authenticated;
