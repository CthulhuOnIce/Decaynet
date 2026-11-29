-- Districts have types: city, historic district, neighborhood, ward, subdivision (Admin →
-- Vocabulary → District types), each drawn its own way on the map: colour, solid / dashed /
-- dotted outline, line weight, fill and label size. A district page's type is in district_details
-- (one row a page, like event_details). Districts without one draw as before.
--
-- map_snapshot (redefined from 20261101000040) also gives every area its size, so the map draws
-- bigger areas behind smaller ones and a click goes to the smallest thing under it.
-- Queries take district_type (query_sql, from 0064) and Records groups by it (records_grid, from 0062).

create table public.district_types (
  id text primary key,
  label text not null,
  plural text,
  color text not null default '#6b6f8f',
  line_style text not null default 'dashed' check (line_style in ('solid', 'dashed', 'dotted')),
  line_width numeric not null default 1.2 check (line_width between 0.2 and 8),
  fill_opacity numeric not null default 0.06 check (fill_opacity between 0 and 1),
  label_size numeric not null default 11 check (label_size between 6 and 32),
  description text,
  sort smallint not null default 100
);

insert into public.district_types (id, label, plural, color, line_style, line_width, fill_opacity, label_size, description, sort) values
  ('city',              'City',              'Cities',              '#d9b44a', 'solid',  2.4, 0.02, 15, 'A municipality: a city, town or village.', 10),
  ('historic_district', 'Historic district', 'Historic districts',  '#c2724e', 'dotted', 1.8, 0.10, 11, 'A district on a historic register (the National Register, a local landmark district).', 20),
  ('neighborhood',      'Neighborhood',      'Neighborhoods',       '#8a8fb8', 'dashed', 1.2, 0.06, 11, 'A neighborhood or quarter, as people knew it.', 30),
  ('ward',              'Ward',              'Wards',               '#5f9a8c', 'dashed', 1.0, 0.03, 10, 'An electoral ward or precinct.', 40),
  ('subdivision',       'Subdivision',       'Subdivisions',        '#a08a62', 'dotted', 1.0, 0.04, 10, 'A subdivision, addition or plat, as recorded.', 50);

alter table public.district_types enable row level security;
create policy "read district_types" on public.district_types for select to anon, authenticated using (true);
create policy "moderators write district_types" on public.district_types for all to authenticated
  using ((select public.is_moderator())) with check ((select public.is_moderator()));

create table public.district_details (
  entity_id uuid primary key references public.entities (id) on delete cascade,
  district_type text not null references public.district_types (id) on update cascade,
  updated_at timestamptz not null default now()
);
create index district_details_type_idx on public.district_details (district_type);
create trigger touch before update on public.district_details for each row execute function internal.touch_updated_at();
create trigger log_change after insert or update or delete on public.district_details for each row execute function internal.log_change();

alter table public.district_details enable row level security;
create policy "read visible district_details" on public.district_details for select to anon, authenticated
  using ((select public.has_permission('view_private')) or not public.entity_hidden(entity_id));
create policy "contributors insert district_details" on public.district_details for insert to authenticated
  with check ((select public.is_editor()));
create policy "contributors update district_details" on public.district_details for update to authenticated
  using ((select public.is_editor())) with check ((select public.is_editor()));
-- clearing a district's type is an edit like setting it
create policy "contributors delete district_details" on public.district_details for delete to authenticated
  using ((select public.is_editor()));

create or replace function public.map_snapshot(
  p_at date default current_date,
  p_kinds text[] default null,
  p_west double precision default null,
  p_south double precision default null,
  p_east double precision default null,
  p_north double precision default null,
  p_ghosts boolean default true,
  p_tag text default null
) returns jsonb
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
  select jsonb_build_object(
    'type', 'FeatureCollection',
    'at', p_at,
    'features', coalesce(jsonb_agg(jsonb_build_object(
      'type', 'Feature',
      'id', f.entity_id,
      'geometry', st_asgeojson(f.geom, 7)::jsonb,
      'properties', jsonb_build_object(
        'id', e.id,
        'slug', e.slug,
        'kind', e.kind,
        'role', f.role,
        'name', nm.name,
        'status', st.id,
        'status_label', st.label,
        'decay', coalesce(st.decay_level, 0),
        'color', case when nc.unstated then nc.color else coalesce(st.color, k.color) end,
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
        'area', case when GeometryType(f.geom) in ('POLYGON', 'MULTIPOLYGON') then round(st_area(f.geom::geography)) end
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
    ) order by k.sort, st_area(f.geom) desc), '[]'::jsonb)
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

-- ---------------------------------------------------------------- queries: district_type
create or replace function public.query_sql(n jsonb, p_then daterange default null, a text default 'e', depth int default 0)
returns text language plpgsql stable set search_path = public, extensions as $$
declare
  f text := n ->> 'field';
  op text := n ->> 'op';
  neg boolean := coalesce((n ->> 'not')::boolean, false);
  pos text;
  opneg boolean := false;
  win daterange;
  wl text;
  vals text[];
  parts text[] := '{}';
  item jsonb;
  r text;
  rows text;        -- "from … where …" of the rows a field with several values has
  v text;           -- the value expression within those rows
  other text;       -- links: the other page's id within those rows
  sub text := 'q' || depth;
  cnt text;         -- what count() counts
  v_len text;       -- a length comparison (lt, le, gt, ge, eq), on a text field
  v_words boolean;  -- …counting words (long text) rather than characters
  cmp text;
  typ text;
  k text;
  rel text;
  dir text;
begin
  if depth > 12 then raise exception 'That query nests too deep' using errcode = '22023'; end if;
  if n is null or jsonb_typeof(n) <> 'object' then return 'true'; end if;

  -- ---- groups
  if n ->> 't' = 'g' then
    for item in select x from jsonb_array_elements(coalesce(n -> 'items', '[]')) x loop
      parts := parts || public.query_sql(item, p_then, a, depth + 1);
    end loop;
    r := case when cardinality(parts) = 0 then 'true'
              else '(' || array_to_string(parts, case when n ->> 'join' = 'or' then ' or ' else ' and ' end) || ')' end;
    return case when neg then 'not ' || r else r end;
  end if;

  -- ---- one condition: the positive operator, and whether it's negated
  pos := case op when 'ne' then 'eq' when 'not_contains' then 'contains' when 'not_in' then 'in'
                 when 'has_none' then 'has' when 'not_empty' then 'empty' else op end;
  opneg := pos is distinct from op;
  if pos like 'len\_%' then
    v_len := substr(pos, 5);
    if v_len not in ('lt', 'le', 'gt', 'ge', 'eq') or (n ->> 'value') !~ '^\d+(\.\d+)?$' then
      raise exception 'A length is a number (of words or characters)' using errcode = '22023';
    end if;
    v_words := f in ('article', 'summary');
  end if;
  if jsonb_typeof(n -> 'value') = 'array' then
    vals := array(select x from jsonb_array_elements_text(n -> 'value') x);
  elsif n ->> 'value' is not null then
    vals := array[n ->> 'value'];
  end if;
  -- the window a field with history is asked in
  if coalesce((n #>> '{when,ever}')::boolean, false) then
    win := null;
  elsif n #>> '{when,from}' is not null or n #>> '{when,to}' is not null then
    win := daterange(make_date(coalesce(n #>> '{when,from}', n #>> '{when,to}')::int, 1, 1),
                     make_date(coalesce(n #>> '{when,to}', n #>> '{when,from}')::int + 1, 1, 1), '[)');
  else
    win := p_then;
  end if;
  wl := case when win is null then null else format('%L::daterange', win) end;

  -- ---- the page's own fields: one value each
  v := case f
    when 'title' then format('%s.name', a)
    when 'slug' then format('%s.slug', a)
    when 'kind' then format('%s.kind', a)
    when 'summary' then format('%s.summary', a)
    when 'article' then format('(select ar.body from public.articles ar where ar.entity_id = %s.id)', a)
    when 'article_status' then format('(select ar.status from public.articles ar where ar.entity_id = %s.id)', a)
    when 'article_words' then format('coalesce((select ar.word_count from public.articles ar where ar.entity_id = %s.id), 0)::numeric', a)
    when 'confidence' then format('%s.lifespan_confidence::text', a)
    when 'private' then format('%s.is_private', a)
    when 'media_type' then format('(select mi.media_type from public.media_items mi where mi.entity_id = %s.id)', a)
    when 'creator' then format('(select mi.creator from public.media_items mi where mi.entity_id = %s.id)', a)
    when 'rights' then format('(select mi.rights from public.media_items mi where mi.entity_id = %s.id)', a)
    when 'district_type' then format('(select dd.district_type from public.district_details dd where dd.entity_id = %s.id)', a)
    when 'start' then format('%s.exists_from', a)
    when 'end' then format('%s.exists_to', a)
    when 'created' then format('%s.created_at', a)
    when 'updated' then format('%s.updated_at', a)
    when 'citations' then format('(select count(*) from public.facts fc where fc.entity_id = %s.id and fc.source_id is not null)::numeric', a)
    when 'uncited' then format('(select count(*) from public.facts fc where fc.entity_id = %s.id and fc.source_id is null)::numeric', a)
    else null end;
  if v is not null then
    typ := case
      when f in ('title', 'slug', 'summary', 'article', 'creator', 'rights') then 'text'
      when f in ('kind', 'article_status', 'confidence', 'media_type', 'district_type') then 'choice'
      when f in ('article_words', 'citations', 'uncited') then 'number'
      when f = 'private' then 'bool'
      else 'date' end;
    if typ = 'date' and pos in ('in', 'before', 'after', 'between') and (n ->> 'lo') is null then
      raise exception 'A date is needed for %', f using errcode = '22023';
    end if;
    if v_len is not null then
      if typ <> 'text' then raise exception 'Only text has a length' using errcode = '22023'; end if;
      r := public.query_pred(format('public.query_len(%s, %L)', v, v_words), v_len, n, 'number');
    else
      r := public.query_pred(v, pos, n, typ);
    end if;

  -- the lifespan overlapping a time
  elsif f = 'existed' then
    r := case pos
      when 'in' then format('%s.lifespan && daterange(%L::date, %L::date, ''[)'')', a, n ->> 'lo', n ->> 'hi')
      when 'between' then format('%s.lifespan && daterange(%L::date, %L::date, ''[)'')', a, n ->> 'lo', coalesce(n ->> 'hi2', n ->> 'hi'))
      when 'before' then format('%s.exists_from < %L::date', a, n ->> 'lo')
      when 'after' then format('(%s.exists_to is null or %1$s.exists_to >= %2$L::date)', a, n ->> 'hi')
      when 'empty' then format('(%s.exists_from is null and %1$s.exists_to is null)', a)
      else null end;

  -- who edited it: "me", or a person
  elsif f = 'edited_by' then
    if pos not in ('eq', 'in') then raise exception 'Edited by takes “is” or “is one of”' using errcode = '22023'; end if;
    if exists (select 1 from unnest(vals) x where x <> 'me' and x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      raise exception 'Edited by: “me”, or a person''s id' using errcode = '22023';
    end if;
    r := format('(%1$s.created_by = any (%2$s) or exists (select 1 from public.change_log cl where cl.entity_id = %1$s.id and cl.actor_id = any (%2$s)))', a,
                format('array[%s]::uuid[]', (select string_agg(case when x = 'me' then 'auth.uid()' else format('%L::uuid', x) end, ', ') from unnest(vals) x)));

  -- inside a building (its spaces, and theirs)
  elsif f = 'inside' then
    if pos not in ('eq', 'in') then raise exception 'Inside takes “is” or “is one of”' using errcode = '22023'; end if;
    r := format('%s.id in (select s.id from public.entities b cross join lateral public.interior_spaces(b.id) s where b.slug = any (%L::text[]))', a, vals);

  else
    -- ---- fields with several values (and most with a history): their rows
    if f = 'name' then
      rows := format('from (select nm.name from public.entity_names nm where nm.entity_id = %1$s.id%2$s union all select %1$s.name) t (v) where true', a,
                     case when wl is not null then ' and nm.valid && ' || wl else '' end);
      v := 't.v'; typ := 'text';
    elsif f = 'condition' then
      rows := format('from public.entity_states s where s.entity_id = %s.id%s', a, case when wl is not null then ' and s.valid && ' || wl else '' end);
      v := 's.status'; typ := 'choice';
    elsif f in ('address', 'street', 'house_number') then
      rows := format('from public.addresses x %s where x.entity_id = %s.id%s',
        case f
          when 'address' then 'cross join lateral (values (public.address_label(x.house_number, (select st.name from public.entities st where st.id = x.street_id), x.raw_address)), (x.raw_address)) t (v)'
          when 'street' then 'cross join lateral (select st.name from public.entities st where st.id = x.street_id union all select sn.name from public.entity_names sn where sn.entity_id = x.street_id union all select (public.split_address(x.raw_address)).street) t (v)'
          else '' end,
        a, case when wl is not null then ' and x.valid && ' || wl else '' end);
      v := case when f = 'house_number' then $v$substring(coalesce(x.house_number, (public.split_address(x.raw_address)).house_number) from '^\d+')::numeric$v$ else 't.v' end;
      typ := case when f = 'house_number' then 'number' else 'text' end;
    elsif f = 'tags' then
      rows := format('from public.entity_tags et join public.tag_tree tt on tt.id = et.tag_id join public.tags tg on tg.id = tt.ancestor_id where et.entity_id = %s.id%s', a,
                     case when wl is not null then ' and et.valid && ' || wl else '' end);
      v := 'tg.slug'; typ := 'multi'; cnt := 'et.tag_id';
    elsif f = 'shape' then
      rows := format($r$from public.entity_geometries g where g.entity_id = %s.id and g.role <> 'viewpoint'%s$r$, a, case when wl is not null then ' and g.valid && ' || wl else '' end);
      v := 'g.id::text'; typ := 'multi';
    elsif f = 'banners' then
      rows := format('from public.page_banners pb where pb.entity_id = %s.id', a);
      v := $v$coalesce(pb.template_id, 'custom')$v$; typ := 'multi';
    elsif f = 'sources' then
      rows := format('from public.facts fc where fc.entity_id = %s.id and fc.source_id is not null', a);
      v := 'fc.source_id::text'; typ := 'multi';
    elsif f like 'fact:%' then
      k := substr(f, 6);
      select ak.value_type into typ from public.attribute_keys ak where ak.id = k;
      if typ is null then raise exception 'There''s no fact “%”', k using errcode = '22023'; end if;
      rows := format('from public.entity_attributes ea where ea.entity_id = %s.id and ea.key = %L%s', a, k, case when wl is not null then ' and ea.valid && ' || wl else '' end);
      if typ in ('number', 'year') then
        v := $v$case when jsonb_typeof(ea.value) = 'number' then (ea.value #>> '{}')::numeric end$v$; typ := 'number';
      elsif typ = 'boolean' then
        v := $v$(lower(ea.value #>> '{}') in ('true', 'yes', '1'))$v$; typ := 'bool';
      else
        v := $v$(ea.value #>> '{}')$v$; typ := 'text';
      end if;
    elsif f like 'rel:%' or f = 'links' then
      if f = 'links' then
        rows := format('from public.relations r where (r.subject_id = %1$s.id or r.object_id = %1$s.id)%2$s', a, case when wl is not null then ' and r.valid && ' || wl else '' end);
        other := format('(case when r.subject_id = %s.id then r.object_id else r.subject_id end)', a);
      else
        rel := split_part(f, ':', 2);
        dir := split_part(f, ':', 3);
        if not exists (select 1 from public.relation_types rt where rt.id = rel) or dir not in ('in', 'out') then
          raise exception 'There''s no link “%”', f using errcode = '22023';
        end if;
        rows := format('from public.relations r where r.predicate = %L and r.%s = %s.id%s', rel, case when dir = 'out' then 'subject_id' else 'object_id' end, a,
                       case when wl is not null then ' and r.valid && ' || wl else '' end);
        other := case when dir = 'out' then 'r.object_id' else 'r.subject_id' end;
      end if;
      v := format('(select op.slug from public.entities op where op.id = %s)', other); typ := 'multi';
    else
      raise exception 'There''s no field “%”', f using errcode = '22023';
    end if;

    -- ---- what to ask of those rows
    if pos = 'empty' then
      r := format('not exists (select 1 %s)', rows);
    elsif pos = 'count' then
      cmp := case n ->> 'cmp' when 'ge' then '>=' when 'gt' then '>' when 'eq' then '=' when 'le' then '<=' when 'lt' then '<' end;
      if cmp is null or (n ->> 'value') !~ '^\d+$' then raise exception 'Count needs a comparison and a whole number' using errcode = '22023'; end if;
      if n -> 'where' is not null and other is null then raise exception 'Only links can count “where”' using errcode = '22023'; end if;
      r := format('(select count(distinct %s) %s%s) %s %s',
                  coalesce(cnt, other, v), rows,
                  case when n -> 'where' is not null
                       then format(' and exists (select 1 from public.entities %1$s where %1$s.id = %2$s and %3$s)', sub, other, public.query_sql(n -> 'where', p_then, sub, depth + 1))
                       else '' end,
                  cmp, (n ->> 'value')::int);
    elsif pos = 'where' then
      if other is null then raise exception '“where” only works on links' using errcode = '22023'; end if;
      r := format('exists (select 1 %s and exists (select 1 from public.entities %3$s where %3$s.id = %2$s and %4$s))', rows, other, sub,
                  public.query_sql(n -> 'where', p_then, sub, depth + 1));
    elsif typ = 'multi' then
      if pos not in ('has', 'has_all') or vals is null or cardinality(vals) = 0 then
        raise exception 'Pick what it has' using errcode = '22023';
      end if;
      if other is not null then
        v := other;
        vals := array(select coalesce((select en.id::text from public.entities en where en.slug = x), '00000000-0000-0000-0000-000000000000') from unnest(vals) x);
        r := (select string_agg(format('exists (select 1 %s and %s = %L::uuid)', rows, v, x), case when pos = 'has_all' then ' and ' else ' or ' end) from unnest(vals) x);
      else
        r := (select string_agg(format('exists (select 1 %s and %s = %L)', rows, v, x), case when pos = 'has_all' then ' and ' else ' or ' end) from unnest(vals) x);
      end if;
      r := '(' || r || ')';
    elsif v_len is not null then
      if typ <> 'text' then raise exception 'Only text has a length' using errcode = '22023'; end if;
      r := format('exists (select 1 %s and %s)', rows, public.query_pred(format('public.query_len(%s, %L)', v, v_words), v_len, n, 'number'));
    else
      r := format('exists (select 1 %s and %s)', rows, public.query_pred(v, pos, n, typ));
    end if;
  end if;

  if r is null then raise exception 'That operator (%) doesn''t work on %', op, f using errcode = '22023'; end if;
  -- a missing value is "no", so NOT and the negative operators include it
  r := format('coalesce(%s, false)', r);
  if opneg then r := 'not ' || r; end if;
  if neg then r := 'not (' || r || ')'; end if;
  return r;
end;
$$;
grant execute on function public.query_sql(jsonb, daterange, text, int) to anon, authenticated;

-- ---------------------------------------------------------------- Records: group by district type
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
    if v_group in ('kind', 'lifespan', 'parent', 'banners', 'media_type', 'creator', 'rights', 'article_status', 'district_type') then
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
          when 'district_type' then (select dt.label from public.district_details dd join public.district_types dt on dt.id = dd.district_type where dd.entity_id = e.id)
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
