-- Queries: AND / OR / NOT over any field, for Records, Advanced search and the API.
--
-- A query is a tree (made by the builder, or parsed from its readable text in the app):
--   group:     {"t": "g", "join": "and" | "or", "not": bool, "items": [...]}
--   condition: {"t": "c", "field": "condition", "op": "in", "value": ["vacant", "abandoned"],
--               "when": {"from": 1950, "to": 1960} | {"ever": true}, "not": bool,
--               "cmp": "ge", "where": {group}, "lo"/"hi"/"lo2"/"hi2": dates the app worked out}
--
-- query_sql() turns it into a WHERE condition on a page (alias `a`, "e" by default). Only known
-- fields and operators are accepted, every value is quoted (%L), relation types and fact keys
-- are checked against the vocabulary, and it raises a readable error for anything else, so the
-- text it returns is safe to run. A field with a history is asked within a window: the "when",
-- or else p_then (the year Records is working in). Operators that say "not" (is not, does not
-- contain, is not one of, has none of, is not empty) are the opposite of their positive, so
-- "condition is not vacant" includes pages with no condition then.
--
-- advanced_search() takes the tree as `where` (and the working year as where_lo / where_hi),
-- ANDed with its other filters, so Records, saved filters and Advanced search all use it.

-- A predicate on one value expression `v`, for a positive operator.
create or replace function public.query_pred(v text, op text, n jsonb, typ text)
returns text language plpgsql stable set search_path = public, extensions as $$
declare
  val text := n #>> '{value}';
  vals text[];
  esc text;
begin
  if jsonb_typeof(n -> 'value') = 'array' then
    vals := array(select x from jsonb_array_elements_text(n -> 'value') x);
  elsif val is not null then
    vals := array[val];
  end if;
  esc := replace(replace(replace(coalesce(val, ''), '\', '\\'), '%', '\%'), '_', '\_');

  if typ = 'text' then
    case op
      when 'eq' then return format('lower(%s) = lower(%L)', v, val);
      when 'contains' then return format('%s ilike %L', v, '%' || esc || '%');
      when 'starts' then return format('%s ilike %L', v, esc || '%');
      when 'ends' then return format('%s ilike %L', v, '%' || esc);
      when 'matches' then return format('public.search_text_matches(%s, %L, %L)', v, val, 'fuzzy');
      when 'pattern' then
        begin
          perform '' ~* val;
        exception when others then
          raise exception '“%” isn''t a pattern that works', val using errcode = '22023';
        end;
        return format('%s ~* %L', v, val);
      when 'in' then return format('lower(%s) = any (%L::text[])', v, array(select lower(x) from unnest(vals) x));
      when 'empty' then return format('nullif(btrim(%s), '''') is null', v);
      else null;
    end case;
  elsif typ = 'number' then
    case op
      when 'eq' then return format('%s = %L::numeric', v, val);
      when 'lt' then return format('%s < %L::numeric', v, val);
      when 'le' then return format('%s <= %L::numeric', v, val);
      when 'gt' then return format('%s > %L::numeric', v, val);
      when 'ge' then return format('%s >= %L::numeric', v, val);
      when 'between' then return format('%s between least(%2$L::numeric, %3$L::numeric) and greatest(%2$L::numeric, %3$L::numeric)', v, val, n ->> 'value2');
      when 'empty' then return format('%s is null', v);
      else null;
    end case;
  elsif typ = 'date' then
    case op
      when 'in' then return format('(%s >= %L::date and %1$s < %3$L::date)', v, n ->> 'lo', n ->> 'hi');
      when 'before' then return format('%s < %L::date', v, n ->> 'lo');
      when 'after' then return format('%s >= %L::date', v, n ->> 'hi');
      when 'between' then return format('(%s >= %L::date and %1$s < %3$L::date)', v, n ->> 'lo', coalesce(n ->> 'hi2', n ->> 'hi'));
      when 'last' then return format('%s >= now() - make_interval(days => %L::int)', v, val);
      when 'empty' then return format('%s is null', v);
      else null;
    end case;
  elsif typ = 'choice' then
    case op
      when 'eq' then return format('%s = %L', v, val);
      when 'in' then return format('%s = any (%L::text[])', v, vals);
      when 'empty' then return format('%s is null', v);
      else null;
    end case;
  elsif typ = 'bool' then
    if op = 'eq' then return format('coalesce(%s, false) = %L::boolean', v, coalesce(val, 'true')); end if;
  end if;
  raise exception 'That operator (%) doesn''t work on this field', op using errcode = '22023';
end;
$$;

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
      when f in ('kind', 'article_status', 'confidence', 'media_type') then 'choice'
      when f in ('article_words', 'citations', 'uncited') then 'number'
      when f = 'private' then 'bool'
      else 'date' end;
    if typ = 'date' and pos in ('in', 'before', 'after', 'between') and (n ->> 'lo') is null then
      raise exception 'A date is needed for %', f using errcode = '22023';
    end if;
    r := public.query_pred(v, pos, n, typ);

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

grant execute on function public.query_pred(text, text, jsonb, text) to anon, authenticated;
grant execute on function public.query_sql(jsonb, daterange, text, int) to anon, authenticated;

-- ---------------------------------------------------------------- advanced_search takes `where`
-- (redefined from 20261101000058; only the query step is new)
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
  -- a query (the builder's tree), asked of the working year unless a condition says when
  if jsonb_typeof(p -> 'where') = 'object' then
    w := w || public.query_sql(p -> 'where',
      case when nullif(p ->> 'where_lo', '') is not null and nullif(p ->> 'where_hi', '') is not null
           then daterange((p ->> 'where_lo')::date, (p ->> 'where_hi')::date, '[)')
           else daterange(make_date(extract(year from v_at)::int, 1, 1), make_date(extract(year from v_at)::int + 1, 1, 1), '[)') end);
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

-- ---------------------------------------------------------------- records_grid passes its year
-- (redefined from 20261101000059: the working year is the query's "then")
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
