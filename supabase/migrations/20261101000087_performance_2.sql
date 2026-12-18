-- =============================================================================
-- Performance, part 2 (from a performance audit; same results, less time):
-- 1. The read rules of facts, names, shapes, articles… asked entity_visible(entity_id) row by row.
--    It was meant to be inlined, but Postgres never inlines a function whose body has a
--    subquery (EXISTS), so it ran as a query of its own for every row (~3,000 a map). The rules
--    now have the same EXISTS written into them: entities' own read rule still decides, as an
--    index lookup a row. At 25,000 pages: the map ~800 ms -> ~370 ms, a page's facts 1.3 -> 0.4 ms.
--    (IN (select id from entities) was tried: hashed, it scans every page for one page's facts.)
-- 2. map_snapshot(): each area measured flat, corrected for latitude, not on the globe (that
--    was a third of the map's time); and the map built as json, not jsonb: each shape's GeoJSON
--    was parsed into jsonb only to be written out as text again. Whole map: ~115 ms -> ~50 ms.
-- =============================================================================

do $$
declare p record; q text;
begin
  for p in select * from pg_policies where schemaname = 'public' and qual like '%entity_visible(%' loop
    q := regexp_replace(p.qual, 'entity_visible\(([a-z_]+)\)', '(exists (select 1 from public.entities e where e.id = \1))', 'g');
    execute format('alter policy %I on %I.%I using (%s)', p.policyname, p.schemaname, p.tablename, q);
  end loop;
end $$;

-- json, not jsonb: a new return type, so the function is made afresh (same arguments, same grants)
drop function if exists public.map_snapshot(date, text[], double precision, double precision, double precision, double precision, boolean, text);
create or replace function public.map_snapshot(
  p_at date default current_date,
  p_kinds text[] default null,
  p_west double precision default null,
  p_south double precision default null,
  p_east double precision default null,
  p_north double precision default null,
  p_ghosts boolean default true,
  p_tag text default null
) returns json
language sql stable set search_path = public, extensions as $$
  with bbox as (
    select case when p_west is null then null
                else st_makeenvelope(p_west, p_south, p_east, p_north, 4326) end as env
  ),
  live as (
    select distinct on (g.entity_id, g.role)
           g.entity_id, g.role, g.geom, g.confidence, false as ghost
      from public.entity_geometries g
      join public.entities e on e.id = g.entity_id
     cross join bbox
     where g.role <> 'viewpoint'
       and e.kind not in ('event', 'media')
       and (p_kinds is null or e.kind = any (p_kinds))
       and e.lifespan @> p_at
       and g.valid @> p_at
       and (bbox.env is null or g.geom && bbox.env)
     order by g.entity_id, g.role, g.valid_from desc nulls last
  ),
  ghosts as (
    select distinct on (g.entity_id)
           g.entity_id, g.role, g.geom, g.confidence, true as ghost
      from public.entity_geometries g
      join public.entities e on e.id = g.entity_id
     cross join bbox
     where p_ghosts
       and g.role <> 'viewpoint'
       and e.kind in ('building', 'street', 'site', 'infrastructure', 'parcel', 'water', 'landform')
       and (p_kinds is null or e.kind = any (p_kinds))
       and upper(e.lifespan) <= p_at
       and (bbox.env is null or g.geom && bbox.env)
     order by g.entity_id, g.valid_from desc nulls last
  ),
  tagged as (
    select distinct et.entity_id
      from public.tags root
      join public.tag_tree tt on tt.ancestor_id = root.id
      join public.entity_tags et on et.tag_id = tt.id
     where root.slug = p_tag and et.valid @> p_at
  ),
  feats as (
    select * from (select * from live union all select * from ghosts) x
     where p_tag is null
        or x.entity_id in (select entity_id from tagged)
        -- a tagged tenant lights up the space it occupies
        or x.entity_id in (select r.object_id from public.relations r
                            where r.predicate = 'occupies' and r.valid @> p_at
                              and r.subject_id in (select entity_id from tagged))
  )
  select json_build_object(
    'type', 'FeatureCollection',
    'at', p_at,
    'features', coalesce(json_agg(json_build_object(
      'type', 'Feature',
      'id', f.entity_id,
      'geometry', st_asgeojson(f.geom, 7)::json,
      'properties', jsonb_build_object(
        'id', e.id,
        'slug', e.slug,
        'kind', e.kind,
        'role', f.role,
        'name', nm.name,
        'status', st.id,
        'status_label', st.label,
        'decay', coalesce(st.decay_level, 0),
        -- water, streets and roads in use are drawn in their own colour (a green "in use" river or
        -- road says nothing); only a change from that (vacated, abandoned…) is coloured by condition
        'color', case when nc.unstated then nc.color
                      when (e.kind in ('water', 'street')
                            or (e.kind = 'infrastructure' and GeometryType(f.geom) in ('LINESTRING', 'MULTILINESTRING')))
                           and (sa.status is null or nc.in_use) then k.color
                      else coalesce(st.color, k.color) end,
        -- plotted but no condition for this date: work to do (coloured by the site setting)
        'no_status', nc.unstated,
        -- for colouring by article status instead
        'article_status', ar.status,
        'article_color', coalesce(ars.color, '#6f6457'),
        'kind_color', k.color,
        'ghost', f.ghost,
        'extant', not f.ghost and coalesce(st.is_extant, true),
        'confidence', f.confidence,
        -- areas are drawn biggest first, and clicks go to the smallest (square metres)
        -- (flat, corrected for latitude: within a fraction of a percent at a city's scale, and a
        -- twentieth of the time of measuring on the globe, which was a third of the whole map)
        'area', case when GeometryType(f.geom) in ('POLYGON', 'MULTIPOLYGON')
                     then round(st_area(f.geom) * cos(radians((st_ymin(f.geom) + st_ymax(f.geom)) / 2)) * 12392142400.0) end
      ) || case when e.kind = 'district' then jsonb_strip_nulls(jsonb_build_object(
        -- a district's type (city, historic district, neighborhood…) and how it's drawn
        'subtype', dt.label,
        'district_type', dt.id,
        'dt_color', dt.color,
        'dt_line', dt.line_style,
        'dt_width', dt.line_width,
        'dt_fill', dt.fill_opacity,
        'dt_label', dt.label_size
      )) else '{}'::jsonb end
      || case when e.kind = 'space' then jsonb_build_object(
        -- a space in use with no tenant linked: its own name stands in for the tenant (not "vacant")
        'tenant', coalesce(public.tenants_at(e.id, p_at), case when nc.in_use then nm.name end),
        'floor', public.attribute_at(e.id, 'floor', p_at),
        'vacant_space', public.tenants_at(e.id, p_at) is null and not nc.in_use
      ) when o.occupant is not null then jsonb_strip_nulls(jsonb_build_object(
        'occupant', o.occupant,
        -- the place's own name, shown under the occupant unless one name contains the other
        -- ("Gary Land Company" in "Gary Land Company Building")
        'place_name', case when not (strpos(lower(o.place), lower(split_part(o.occupant, ' +', 1))) > 0
                                     or strpos(lower(split_part(o.occupant, ' +', 1)), lower(o.place)) > 0)
                           then o.place end
      )) else '{}'::jsonb end
    ) order by k.sort, st_area(f.geom) desc), '[]'::json)
  )
  from feats f
  join public.entities e on e.id = f.entity_id
  join public.entity_kinds k on k.id = e.kind
  left join public.district_details dd on dd.entity_id = e.id
  left join public.district_types dt on dt.id = dd.district_type
  -- name_at(), status_at() and occupant_label(), written out as joins (0033): one statement,
  -- so the read rules' checks run once per map rather than once per feature
  cross join lateral (
    select coalesce(
      (select n.name from public.entity_names n
        where n.entity_id = e.id and n.valid @> p_at
          and n.name_type in ('official', 'common', 'historic')
        order by n.valid_from desc nulls last,
                 array_position(array['official', 'common', 'historic'], n.name_type)
        limit 1),
      e.name) as name
  ) nm
  left join lateral (
    select s.status from public.entity_states s
     where s.entity_id = e.id and s.valid @> p_at
     order by s.valid_from desc nulls last
     limit 1
  ) sa on true
  left join public.lifecycle_statuses st on st.id = sa.status
  cross join lateral (
    select (not f.ghost and sa.status is null and e.kind in ('building', 'site', 'infrastructure')
            and (select ss.unstated_color from public.site_settings ss) is not null) as unstated,
           (select ss.unstated_color from public.site_settings ss) as color,
           coalesce(st.is_extant and st.decay_level = 0 and st.id not in ('under_construction', 'proposed'), false) as in_use
  ) nc
  left join public.articles ar on ar.entity_id = e.id
  left join public.article_statuses ars on ars.id = ar.status
  left join lateral (
    select case when count(*) = 0 then null
                when count(*) = 1 then min(t.name)
                else (array_agg(t.name order by t.ord))[1] || ' +' || (count(*) - 1)
           end as occupant,
           nm.name as place
      from (select coalesce(
                     (select n.name from public.entity_names n
                       where n.entity_id = r.subject_id and n.valid @> p_at
                         and n.name_type in ('official', 'common', 'historic')
                       order by n.valid_from desc nulls last,
                                array_position(array['official', 'common', 'historic'], n.name_type)
                       limit 1),
                     so.name) as name,
                   row_number() over (order by r.valid_from desc nulls last, r.created_at) as ord
              from public.relations r
              join public.entities so on so.id = r.subject_id
             where r.object_id = e.id
               and r.predicate = 'occupies'
               and r.valid @> p_at) t
     where e.kind in ('building', 'site', 'parcel') and not f.ghost
  ) o on true
$$;

grant execute on function public.map_snapshot(date, text[], double precision, double precision, double precision, double precision, boolean, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
