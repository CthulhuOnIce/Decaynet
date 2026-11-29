-- Queries: < > <= >= = on text compare its length ("article < 60": articles under 60 words).
-- Long text (article, summary) is counted in words, the rest (names, addresses…) in characters;
-- no text at all is length 0, so "article < 60" includes pages with no article yet.
-- query_sql is redefined from 20261101000061; only the length comparisons are new.

-- how long a text is: its words, or its characters (none: 0)
create or replace function public.query_len(t text, words boolean) returns numeric
language sql immutable set search_path = public as $$
  select case when t is null or btrim(t) = '' then 0
              when words then coalesce(array_length(regexp_split_to_array(btrim(t), '\s+'), 1), 0)
              else char_length(t) end::numeric
$$;
grant execute on function public.query_len(text, boolean) to anon, authenticated;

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
