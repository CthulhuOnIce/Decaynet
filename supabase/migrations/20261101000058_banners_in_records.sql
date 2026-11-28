-- =============================================================================
-- Decaynet :: 0058 banners in search and Records
--
-- * advanced_search() (and so Advanced search and Admin › Records) filters by
--   banner: with any of some templates ("custom": a page's own banner), with
--   none of them, or has / has no banners at all (props.banners).
-- * records_grid() returns each row's banners, for a Banners column.
-- * records_banners(): put a banner on many pages at once, or take one down,
--   inside a Records change set (so it's in the set's log, and undone with it).
-- =============================================================================

create or replace function public.advanced_search(p jsonb)
returns table (
  id uuid, slug text, kind text, name text, name_then text, matched text, matched_in text,
  exists_from date, exists_from_precision public.date_precision, exists_to date, exists_to_precision public.date_precision,
  status text, status_label text, status_color text, article_status text, address text,
  lon double precision, lat double precision, score real, total bigint
)
-- the query is put together from the filters actually asked for (values quoted with %L), so the
-- planner sees plain conditions rather than "the filter is off, or ..." for every one of them
language plpgsql stable security invoker set search_path = public, extensions as $fn$
declare
  q text := nullif(btrim(p ->> 'q'), '');
  v_mode text := coalesce(nullif(p ->> 'match', ''), 'fuzzy');
  v_in text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(p -> 'in') x), array['names']);
  y0 int := nullif(p ->> 'from_year', '')::int;
  y1 int := nullif(p ->> 'to_year', '')::int;
  v_win daterange;
  v_wsql text := '';
  v_at date := make_date(coalesce(nullif(p ->> 'status_year', '')::int, y1, extract(year from current_date)::int), 7, 1);
  v_dated boolean := y1 is not null;
  w text[] := '{}';
  cand text[] := '{}';
  arr text[];
  pr jsonb := coalesce(p -> 'props', '{}');
  fx jsonb;
  k text;
  v_sort text := coalesce(nullif(p ->> 'sort', ''), 'relevance');
  v_order text;
  -- light: ids and names only, for Records to sort and page itself (up to 5,000)
  v_light boolean := coalesce((p ->> 'light')::boolean, false) and public.has_permission('manage_records');
  v_lim int := least(greatest(coalesce(nullif(p ->> 'limit', '')::int, 50), 1), case when v_light then 5000 else 200 end);
  v_off int := greatest(coalesce(nullif(p ->> 'offset', '')::int, 0), 0);
  v_found text;
  v_street_names constant text := '(select s.name from public.entities s where s.id = x.street_id union all select n.name from public.entity_names n where n.entity_id = x.street_id)';
  v_number constant text := 'substring(coalesce(x.house_number, (public.split_address(x.raw_address)).house_number) from $re$^\d+$re$)::numeric';
  sql text;
  -- "set" / "unset" properties: what having it means
  props constant jsonb := jsonb_build_object(
    'start', 'e.exists_from is not null',
    'end', 'e.exists_to is not null',
    'shape', $p$exists (select 1 from public.entity_geometries g where g.entity_id = e.id and g.role <> 'viewpoint')$p$,
    'address', 'exists (select 1 from public.addresses x where x.entity_id = e.id)',
    'condition', 'exists (select 1 from public.entity_states x where x.entity_id = e.id)',
    'sources', 'exists (select 1 from public.facts f where f.entity_id = e.id and f.source_id is not null)',
    'article', 'coalesce(a.word_count, 0) >= 60',
    'photos', $p$exists (select 1 from public.relations r where r.object_id = e.id and r.predicate = 'depicts')$p$,
    'tags', 'exists (select 1 from public.entity_tags x where x.entity_id = e.id)',
    'links', 'exists (select 1 from public.relations r where r.subject_id = e.id or r.object_id = e.id)',
    'names', 'exists (select 1 from public.entity_names x where x.entity_id = e.id)',
    'spaces', $p$exists (select 1 from public.relations r join public.entities s on s.id = r.subject_id and s.kind = 'space' where r.object_id = e.id and r.predicate = 'part_of')$p$,
    'banners', 'exists (select 1 from public.page_banners pb where pb.entity_id = e.id)');
begin
  if y0 is not null or y1 is not null then
    v_win := daterange(case when y0 is not null then make_date(y0, 1, 1) end, case when y1 is not null then make_date(y1 + 1, 1, 1) end, '[)');
    v_wsql := format('%L::daterange', v_win);
  end if;

  -- ------------------------------------------------------------------ which pages
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'kinds') x);
  if arr is not null then w := w || format('e.kind = any (%L::text[])', arr); end if;
  -- these pages (a selection from the workbench), or everything inside a building
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'ids') x);
  if arr is not null then w := w || format('e.id = any (%L::uuid[])', arr); end if;
  if nullif(p ->> 'inside', '') is not null then
    w := w || format('e.id in (select s.id from public.interior_spaces(%L::uuid) s)', (p ->> 'inside')::uuid);
  end if;
  if v_win is not null then w := w || ('e.lifespan && ' || v_wsql); end if;
  if nullif(p #>> '{started,from}', '') is not null then w := w || format('e.exists_from >= %L::date', make_date((p #>> '{started,from}')::int, 1, 1)); end if;
  if nullif(p #>> '{started,to}', '') is not null then w := w || format('e.exists_from < %L::date', make_date((p #>> '{started,to}')::int + 1, 1, 1)); end if;
  if nullif(p #>> '{ended,from}', '') is not null then w := w || format('e.exists_to >= %L::date', make_date((p #>> '{ended,from}')::int, 1, 1)); end if;
  if nullif(p #>> '{ended,to}', '') is not null then w := w || format('e.exists_to < %L::date', make_date((p #>> '{ended,to}')::int + 1, 1, 1)); end if;
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'confidences') x);
  if arr is not null then w := w || format('e.lifespan_confidence = any (%L::public.confidence_level[])', arr); end if;
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'article_statuses') x);
  if arr is not null then w := w || format('a.status = any (%L::text[])', arr); end if;
  -- the condition in a year, or none recorded then
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'statuses') x);
  if arr is not null or coalesce((p ->> 'status_none')::boolean, false) then
    w := w || ('(' || concat_ws(' or ',
      case when arr is not null then format('public.status_at(e.id, %L::date) = any (%L::text[])', v_at, arr) end,
      case when coalesce((p ->> 'status_none')::boolean, false) then format('public.status_at(e.id, %L::date) is null', v_at) end) || ')');
  end if;
  -- tags, with their sub-traits (held within the years, when given)
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'tags') x);
  if arr is not null then
    w := w || format('exists (select 1 from public.entity_tags et join public.tag_tree tt on tt.id = et.tag_id where et.entity_id = e.id and tt.ancestor_id = any (%L::uuid[])%s)',
                     arr, case when v_win is not null then ' and et.valid && ' || v_wsql else '' end);
  end if;
  -- banners: with any of these templates (custom: a page's own banner), or with none of them
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'banners') x);
  if arr is not null then
    w := w || format('exists (select 1 from public.page_banners pb where pb.entity_id = e.id and (pb.template_id = any (%L::text[])%s))',
                     arr, case when 'custom' = any (arr) then ' or pb.template_id is null' else '' end);
  end if;
  arr := (select array_agg(x) from jsonb_array_elements_text(p -> 'without_banners') x);
  if arr is not null then
    w := w || format('not exists (select 1 from public.page_banners pb where pb.entity_id = e.id and (pb.template_id = any (%L::text[])%s))',
                     arr, case when 'custom' = any (arr) then ' or pb.template_id is null' else '' end);
  end if;
  for k in select jsonb_object_keys(pr) loop
    if props ? k and pr ->> k in ('set', 'unset') then
      w := w || ((case when pr ->> k = 'unset' then 'not ' else '' end) || '(' || (props ->> k) || ')');
    end if;
  end loop;
  -- facts: in a range, matching text, or not recorded
  for fx in select * from jsonb_array_elements(coalesce(p -> 'facts', '[]')) loop
    continue when nullif(fx ->> 'key', '') is null;
    if coalesce((fx ->> 'unset')::boolean, false) then
      w := w || format('not exists (select 1 from public.entity_attributes t where t.entity_id = e.id and t.key = %L)', fx ->> 'key');
    else
      w := w || format('exists (select 1 from public.entity_attributes t where t.entity_id = e.id and t.key = %L%s%s%s%s)', fx ->> 'key',
        case when v_win is not null then ' and t.valid && ' || v_wsql else '' end,
        case when nullif(fx ->> 'min', '') is not null then format($m$ and jsonb_typeof(t.value) = 'number' and (t.value #>> '{}')::numeric >= %L::numeric$m$, fx ->> 'min') else '' end,
        case when nullif(fx ->> 'max', '') is not null then format($m$ and jsonb_typeof(t.value) = 'number' and (t.value #>> '{}')::numeric <= %L::numeric$m$, fx ->> 'max') else '' end,
        case when nullif(btrim(fx ->> 'text'), '') is not null then format($m$ and public.search_text_matches(t.value #>> '{}', %L, 'fuzzy')$m$, btrim(fx ->> 'text')) else '' end);
    end if;
  end loop;
  -- an address on a street (any of its names), within house numbers
  if nullif(btrim(p ->> 'street'), '') is not null or nullif(p ->> 'number_from', '') is not null or nullif(p ->> 'number_to', '') is not null then
    w := w || format('exists (select 1 from public.addresses x where x.entity_id = e.id%s%s%s%s)',
      case when v_win is not null then ' and x.valid && ' || v_wsql else '' end,
      case when nullif(btrim(p ->> 'street'), '') is not null then format(
        $m$ and (exists (select 1 from %1$s sn where public.search_text_matches(sn.name, %2$L, 'fuzzy')) or public.search_text_matches((public.split_address(x.raw_address)).street, %2$L, 'fuzzy'))$m$,
        v_street_names, btrim(p ->> 'street')) else '' end,
      case when nullif(p ->> 'number_from', '') is not null then format(' and %s >= %L::numeric', v_number, p ->> 'number_from') else '' end,
      case when nullif(p ->> 'number_to', '') is not null then format(' and %s <= %L::numeric', v_number, p ->> 'number_to') else '' end);
  end if;

  -- ------------------------------------------------------------------ the text
  if q is not null then
    if 'names' = any (v_in) then
      cand := array_append(cand, $c$select b.id, b.name as t, 'name' as how from base b$c$);
      cand := array_append(cand, ($c$select n.entity_id, n.name, 'other name' from public.entity_names n join base b on b.id = n.entity_id$c$
                       || case when v_win is not null then ' where n.valid && ' || v_wsql else '' end));
    end if;
    if 'addresses' = any (v_in) then
      cand := array_append(cand, (format($c$select x.entity_id, coalesce(x.house_number || ' ', '') || sn.name, 'address' from public.addresses x join base b on b.id = x.entity_id join lateral %s sn on true$c$, v_street_names)
                       || case when v_win is not null then ' where x.valid && ' || v_wsql else '' end));
      cand := array_append(cand, ($c$select x.entity_id, x.raw_address, 'address' from public.addresses x join base b on b.id = x.entity_id where x.raw_address is not null$c$
                       || case when v_win is not null then ' and x.valid && ' || v_wsql else '' end));
    end if;
    if 'summary' = any (v_in) then cand := array_append(cand, $c$select b.id, b.summary, 'summary' from base b where b.summary is not null$c$); end if;
    if 'article' = any (v_in) then cand := array_append(cand, $c$select ar.entity_id, ar.body, 'article' from public.articles ar join base b on b.id = ar.entity_id where ar.body <> ''$c$); end if;
    if cardinality(cand) = 0 then cand := array_append(cand, $c$select b.id, b.name as t, 'name' as how from base b$c$); end if;
    -- long texts are searched word for word (a close spelling of a whole article means nothing)
    v_found := format($h$
      select b.*, h.how, h.matched, h.score from base b join (
        select distinct on (c.id) c.id, c.how,
               case when c.how in ('summary', 'article') and length(c.t) > 160
                    then '…' || substr(c.t, greatest(1, position(lower($1) in lower(c.t)) - 60), 160) || '…' else c.t end as matched,
               case when c.how in ('summary', 'article') then 0.4::real else public.search_text_score(c.t, $1) end as score
          from (%s) c (id, t, how)
         where public.search_text_matches(c.t, $1, case when c.how in ('summary', 'article') then %L else %L end)
           -- an address with a house number: the number has to be the same (512 isn't 780 Broadway)
           and (c.how <> 'address' or (public.split_address($1)).house_number is null
                or lower((public.split_address(c.t)).house_number) = lower((public.split_address($1)).house_number))
         order by c.id, 4 desc) h on h.id = b.id$h$,
      array_to_string(cand, ' union all '), case when v_mode = 'fuzzy' then 'contains' else v_mode end, v_mode);
  else
    v_found := 'select b.*, null::text as how, null::text as matched, 0::real as score from base b';
  end if;

  v_order := case v_sort
    when 'name' then 'lower(f.name)'
    when 'start' then 'f.exists_from nulls last, lower(f.name)'
    when 'end' then 'f.exists_to nulls last, lower(f.name)'
    when 'updated' then 'f.updated_at desc nulls last, lower(f.name)'
    else case when q is not null then 'f.score desc, lower(f.name)' else 'lower(f.name)' end end;

  if v_light then
    sql := format($q$
      with base as materialized (
        select e.id, e.slug, e.kind, e.name, e.summary, e.exists_from, e.exists_from_precision, e.exists_to, e.exists_to_precision,
               e.updated_at, a.status as art_status
          from public.entities e left join public.articles a on a.entity_id = e.id
         where %1$s
      ),
      found as (%2$s),
      page as (select f.*, count(*) over () as total from found f order by %3$s limit %4$s offset %5$s)
      select pg.id, pg.slug, pg.kind, pg.name, null::text, pg.matched, pg.how,
             pg.exists_from, pg.exists_from_precision, pg.exists_to, pg.exists_to_precision,
             null::text, null::text, null::text, pg.art_status, null::text, null::float8, null::float8, pg.score::real, pg.total
        from page pg
       order by %6$s
    $q$,
      case when cardinality(w) = 0 then 'true' else array_to_string(w, ' and ') end,
      v_found, v_order, v_lim, v_off, replace(v_order, 'f.', 'pg.'));
    return query execute sql using q, v_at, v_dated;
    return;
  end if;

  sql := format($q$
    with base as materialized (
      select e.id, e.slug, e.kind, e.name, e.summary, e.exists_from, e.exists_from_precision, e.exists_to, e.exists_to_precision,
             e.updated_at, a.status as art_status
        from public.entities e left join public.articles a on a.entity_id = e.id
       where %1$s
    ),
    found as (%2$s),
    page as (select f.*, count(*) over () as total from found f order by %3$s limit %4$s offset %5$s)
    select pg.id, pg.slug, pg.kind, pg.name,
           case when $3 then public.name_at(pg.id, $2) end,
           pg.matched, pg.how,
           pg.exists_from, pg.exists_from_precision, pg.exists_to, pg.exists_to_precision,
           st.id, st.label, st.color, pg.art_status,
           public.address_at(pg.id, $2),
           st_x(st_pointonsurface(gm.g)), st_y(st_pointonsurface(gm.g)),
           pg.score::real, pg.total
      from page pg
      left join public.lifecycle_statuses st on st.id = public.status_at(pg.id, $2)
      left join lateral (select coalesce(public.geometry_at(pg.id, $2), public.locate(pg.id)) as g) gm on true
     order by %6$s
  $q$,
    case when cardinality(w) = 0 then 'true' else array_to_string(w, ' and ') end,
    v_found, v_order, v_lim, v_off, replace(v_order, 'f.', 'pg.'));
  return query execute sql using q, v_at, v_dated;
end;
$fn$;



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

-- Put a template up on these pages (with a note; an existing one gets the note), or take it down
-- (p_remove). p_template 'custom' with p_remove takes down the pages' own banners.
-- Returns {added, updated, removed, after} (after: for undoing it as the last edit).
create or replace function public.records_banners(p_set uuid, p_ids uuid[], p_template text, p_note text default null, p_remove boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_set public.change_sets := internal.rec_open_set(p_set);
  v_added int := 0;
  v_updated int := 0;
  v_removed int := 0;
  -- the log before: "undo last" takes back what came after it
  v_before bigint := (select coalesce(max(id), 0) from public.change_log);
begin
  if coalesce(array_length(p_ids, 1), 0) = 0 then
    raise exception 'Pick the pages first' using errcode = '22023';
  end if;
  if array_length(p_ids, 1) > 5000 then
    raise exception 'That''s more than 5,000 pages at once; split it up' using errcode = '22023';
  end if;
  if not p_remove and not exists (select 1 from public.banner_templates where id = p_template) then
    raise exception 'There''s no banner called %', p_template using errcode = '22023';
  end if;
  perform set_config('decaynet.change_set', p_set::text, true);
  if p_remove then
    delete from public.page_banners
     where entity_id = any (p_ids)
       and (template_id = p_template or (p_template = 'custom' and template_id is null));
    get diagnostics v_removed = row_count;
  else
    update public.page_banners set note = nullif(btrim(p_note), '')
     where entity_id = any (p_ids) and template_id = p_template
       and note is distinct from nullif(btrim(p_note), '') and nullif(btrim(p_note), '') is not null;
    get diagnostics v_updated = row_count;
    insert into public.page_banners (entity_id, template_id, note, sort)
    select e.id, p_template, nullif(btrim(p_note), ''),
           coalesce((select max(sort) from public.page_banners b where b.entity_id = e.id), 0) + 10
      from public.entities e
     where e.id = any (p_ids)
       and not exists (select 1 from public.page_banners b where b.entity_id = e.id and b.template_id = p_template);
    get diagnostics v_added = row_count;
  end if;
  update public.change_sets set updated_at = now() where id = p_set;
  perform set_config('decaynet.change_set', '', true);
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'removed', v_removed, 'after', v_before);
end;
$$;
revoke all on function public.records_banners(uuid, uuid[], text, text, boolean) from public, anon;
grant execute on function public.records_banners(uuid, uuid[], text, text, boolean) to authenticated;
