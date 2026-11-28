-- =============================================================================
-- Decaynet :: 0056 page bundles (JSON import of whole pages)
--
-- import_pages() takes a bundle of pages (see docs/bundles.md): for each, its
-- article, names, conditions, facts, addresses, links, shapes, tags, external
-- ids and banners, every fact dated and cited. It is written so that a
-- program (a research agent, a script) can build a bundle with very little
-- context and run it again without making duplicates:
--
--   * pages are matched before anything is created: by id, slug, external id
--     (Wikidata…), then by name (any name the page has had) with a compatible
--     kind. Two equally good matches: the page is skipped and both are listed,
--     rather than a third copy made.
--   * everything else is referred to by name: a link's other end ("Broadway"),
--     a condition ("Abandoned"), a tag ("Restaurant"), a fact ("Floors"), a
--     source by its title. A link to a page that doesn't exist yet can make it.
--   * a fact already on the page (same value, same dates; or the same value,
--     undated) is not added again.
--   * p_preview works everything out, reports it and changes nothing.
--
-- The app parses dates ("1920s", "May 1926") and merges repeats of a page
-- within the bundle before calling this; here every date is a date and a
-- precision. An import is one import_batches row: undo_import() takes it all
-- back (pages it made, facts it added, facts it replaced, articles it changed).
-- =============================================================================

-- "The  Gary Hotel." → "gary hotel": names compared loosely
create or replace function public.imp_norm(t text) returns text
language sql immutable as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(t, '')), '[.,''’"“”()]', '', 'g'), '\s+', ' ', 'g')), '')
$$;
-- …and spelled alike: "The Palace Theatre" = "palace theater", "Fifth Ave." = "5th avenue"
create or replace function public.imp_norm_name(t text) returns text
language plpgsql immutable as $$
declare
  v text := public.imp_norm(replace(coalesce(t, ''), '&', ' and '));
  words text[] := array['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
                        'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth',
                        'eighteenth', 'nineteenth', 'twentieth'];
  i int;
begin
  if v is null then return null; end if;
  v := regexp_replace(v, '^the ', '');
  v := regexp_replace(v, '\mtheatre\M', 'theater', 'g');
  v := regexp_replace(v, '\mcentre\M', 'center', 'g');
  for i in 1 .. 20 loop
    v := regexp_replace(v, '\m' || words[i] || '\M',
                        i::text || case when i % 100 between 11 and 13 then 'th' when i % 10 = 1 then 'st' when i % 10 = 2 then 'nd'
                                         when i % 10 = 3 then 'rd' else 'th' end, 'g');
  end loop;
  -- a street's type at the end of its name
  v := regexp_replace(v, '\m(ave|av)$', 'avenue');
  v := regexp_replace(v, '\mst$', 'street');
  v := regexp_replace(v, '\mblvd$', 'boulevard');
  v := regexp_replace(v, '\mrd$', 'road');
  v := regexp_replace(v, '\mdr$', 'drive');
  v := regexp_replace(v, '\mhwy$', 'highway');
  v := regexp_replace(v, '\mco$', 'company');
  return nullif(btrim(regexp_replace(v, '\s+', ' ', 'g')), '');
end;
$$;

create index if not exists entities_norm_name_idx on public.entities (public.imp_norm_name(name));
create index if not exists entity_names_norm_name_idx on public.entity_names (public.imp_norm_name(name));
-- for "a similar name" (trigrams)
create index if not exists entities_norm_name_trgm_idx on public.entities using gin (public.imp_norm_name(name) extensions.gin_trgm_ops);

-- Pages with a name like this one (not the same): what an import asks about rather than making another.
create or replace function public.imp_similar(p_name text, p_kind text) returns jsonb
language sql stable security invoker set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'slug', e.slug, 'name', e.name, 'kind', e.kind) order by sim desc), '[]')
    from (
      select e.*, extensions.similarity(public.imp_norm_name(e.name), public.imp_norm_name(p_name)) as sim
        from public.entities e
       where public.imp_norm_name(e.name) operator(extensions.%) public.imp_norm_name(p_name)
         and (p_kind is null or public.kinds_compatible(p_kind, e.kind))
    ) e
   where e.sim >= 0.6
   limit 5
$$;

-- A free slug for a new page (seeing private pages' slugs too, so it never collides with one)
create or replace function public.imp_new_slug(p_prefix text, p_name text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  v text := coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')), ''), 'page');
begin
  if p_prefix is not null then v := p_prefix || '-' || v; end if;
  v := left(v, 90);
  while exists (select 1 from public.entities where slug = v) loop
    v := regexp_replace(v, '-[0-9a-f]{4}$', '') || '-' || substr(md5(random()::text), 1, 4);
  end loop;
  return v;
end;
$$;
revoke all on function public.imp_new_slug(text, text) from public, anon;
grant execute on function public.imp_new_slug(text, text) to authenticated;

-- A page by a reference: a uuid, a slug, an /e/slug link, or a name (with an optional kind to prefer).
-- Returns {id, by} or {ambiguous: [...]} or null.
create or replace function public.imp_find(p_ref text, p_kinds text[] default null)
returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  v_ref text := btrim(coalesce(p_ref, ''));
  v_id uuid;
  v_n text := public.imp_norm_name(p_ref);
  v_hits jsonb;
begin
  if v_ref = '' then return null; end if;
  if v_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_id from public.entities where id = v_ref::uuid;
    if found then return jsonb_build_object('id', v_id, 'by', 'id'); end if;
  end if;
  v_ref := regexp_replace(v_ref, '^(https?://[^/]+)?/e/([^/?#]+).*$', '\2');
  select id into v_id from public.entities where slug = lower(v_ref);
  if found then return jsonb_build_object('id', v_id, 'by', 'slug'); end if;
  if v_n is null then return null; end if;
  -- by any name it has had
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'slug', e.slug, 'name', e.name, 'kind', e.kind) order by e.name), '[]')
    into v_hits
    from public.entities e
   where (public.imp_norm_name(e.name) = v_n
          or exists (select 1 from public.entity_names n where n.entity_id = e.id and public.imp_norm_name(n.name) = v_n))
     and (p_kinds is null or exists (select 1 from unnest(p_kinds) k where public.kinds_compatible(k, e.kind)));
  if jsonb_array_length(v_hits) = 1 then
    return jsonb_build_object('id', v_hits -> 0 ->> 'id', 'by', 'name');
  elsif jsonb_array_length(v_hits) > 1 then
    -- one of exactly the kind asked for wins
    if p_kinds is not null then
      select coalesce(jsonb_agg(h), '[]') into v_hits from jsonb_array_elements(v_hits) h where h ->> 'kind' = any (p_kinds);
      if jsonb_array_length(v_hits) = 1 then return jsonb_build_object('id', v_hits -> 0 ->> 'id', 'by', 'name'); end if;
      if jsonb_array_length(v_hits) = 0 then return null; end if;
    end if;
    return jsonb_build_object('ambiguous', v_hits);
  end if;
  return null;
end;
$$;

-- An item's dates and citation, with the import's defaults
create or replace function public.imp_src(p_it jsonb, p_sources jsonb, p_default uuid)
returns uuid
language plpgsql stable security invoker set search_path = public as $$
declare
  v text := nullif(btrim(coalesce(p_it ->> 'source', '')), '');
  v_id uuid;
begin
  if v is null then return p_default; end if;
  if p_sources ? v then return (p_sources ->> v)::uuid; end if;
  if v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_id from public.sources where id = v::uuid;
    if found then return v_id; end if;
  end if;
  select id into v_id from public.sources where public.imp_norm(title) = public.imp_norm(v) order by created_at limit 1;
  return coalesce(v_id, p_default);
end;
$$;

-- the same dates (as windows: "1970s" is 1979 at decade precision too), or the item undated
-- (an undated value already there in any years counts as there)
create or replace function public.imp_same_time(p_it jsonb, f date, fp public.date_precision, t date, tp public.date_precision) returns boolean
language sql immutable as $$
  select (p_it ->> 'valid_from' is null and p_it ->> 'valid_to' is null)
      or (public.precision_start((p_it ->> 'valid_from')::date, coalesce(p_it ->> 'valid_from_precision', 'year')::public.date_precision)
            is not distinct from public.precision_start(f, fp)
          and public.precision_start((p_it ->> 'valid_to')::date, coalesce(p_it ->> 'valid_to_precision', 'year')::public.date_precision)
            is not distinct from public.precision_start(t, tp))
$$;

create or replace function public.imp_bump(p_counts jsonb, p_section text, p_what text) returns jsonb
language sql immutable as $$
  select jsonb_set(p_counts, array[p_section],
    coalesce(p_counts -> p_section, '{}'::jsonb) || jsonb_build_object(p_what, coalesce((p_counts -> p_section ->> p_what)::int, 0) + 1))
$$;

create or replace function public.import_pages(p_bundle jsonb, p_opts jsonb default '{}', p_preview boolean default false)
returns jsonb
language plpgsql security invoker set search_path = public, extensions as $$
declare
  v_pages jsonb := coalesce(p_bundle -> 'pages', '[]');
  v_conf text := coalesce(p_opts ->> 'confidence', 'probable');
  v_create boolean := coalesce((p_opts ->> 'create')::boolean, true);
  v_private boolean := coalesce((p_opts ->> 'private')::boolean, false);
  v_default_kind text := nullif(p_opts ->> 'default_kind', '');
  v_sources jsonb := '{}';        -- bundle source key → uuid
  v_default_src uuid;
  v_ids jsonb := '{}';           -- page key → entity uuid
  v_results jsonb := '[]';
  v_res jsonb;
  v_created uuid[] := '{}';
  v_added jsonb := '{}';         -- table → [row ids]
  v_removed jsonb := '{}';       -- table → [rows], for undo
  v_articles jsonb := '{}';      -- entity → {body, status} before
  v_before jsonb := '{}';        -- entity → its row before
  v_new_sources jsonb := '[]';
  p jsonb; it jsonb; s jsonb; x jsonb; v_hit jsonb;
  v_key text; v_id uuid; v_other uuid; v_src uuid; v_row uuid; v_tag uuid;
  v_counts jsonb; v_warn jsonb; v_kind text; v_txt text; v_n int;
  v_ent public.entities;
  v_art public.articles;
  v_batch uuid;
  v_replace text[];
  v_kinds text[];
  k text;
begin
  if not (public.has_permission('bulk_edit') and public.has_permission('edit_content')) then
    raise exception 'Importing pages needs the bulk edit and edit content permissions' using errcode = '42501';
  end if;
  if jsonb_typeof(v_pages) <> 'array' then
    raise exception 'A bundle has a list of pages' using errcode = '22023';
  end if;
  if jsonb_array_length(v_pages) > 1000 then
    raise exception 'That''s more than 1,000 pages at once; split it up' using errcode = '22023';
  end if;

  begin
    -- ---------------------------------------------------------------- sources
    for s in select value from jsonb_array_elements(coalesce(p_bundle -> 'sources', '[]')) loop
      v_key := coalesce(s ->> 'key', s ->> 'id', s ->> 'title');
      v_row := null;
      if s ->> 'id' ~* '^[0-9a-f-]{36}$' then select id into v_row from public.sources where id = (s ->> 'id')::uuid; end if;
      if v_row is null and nullif(s ->> 'url', '') is not null then
        select id into v_row from public.sources where lower(url) = lower(s ->> 'url') order by created_at limit 1;
      end if;
      if v_row is null and nullif(s ->> 'title', '') is not null then
        select id into v_row from public.sources
         where public.imp_norm(title) = public.imp_norm(s ->> 'title')
           and (s ->> 'author' is null or author is null or public.imp_norm(author) = public.imp_norm(s ->> 'author'))
         order by created_at limit 1;
      end if;
      if v_row is null and nullif(s ->> 'title', '') is not null then
        insert into public.sources (title, kind, author, publisher, published_on, published_precision, url, archive_url, repository, call_number, notes)
        values (s ->> 'title', coalesce(s ->> 'kind', 'other'), s ->> 'author', s ->> 'publisher', (s ->> 'published_on')::date,
                coalesce(s ->> 'published_precision', 'year')::public.date_precision, s ->> 'url', s ->> 'archive_url',
                s ->> 'repository', s ->> 'call_number', s ->> 'notes')
        returning id into v_row;
        v_new_sources := v_new_sources || jsonb_build_object('key', v_key, 'id', v_row, 'title', s ->> 'title');
      end if;
      if v_row is not null and v_key is not null then v_sources := v_sources || jsonb_build_object(v_key, v_row); end if;
    end loop;
    v_default_src := public.imp_src(jsonb_build_object('source', p_opts ->> 'source'), v_sources, null);

    -- ---------------------------------------------------------------- pass 1: find or make every page
    for p in select value from jsonb_array_elements(v_pages) loop
      v_key := p ->> 'key';
      v_res := jsonb_build_object('key', v_key, 'name', p ->> 'name', 'warnings', '[]'::jsonb, 'counts', '{}'::jsonb);
      begin
        v_hit := null;
        v_kind := coalesce(nullif(p ->> 'kind', ''), v_default_kind);
        -- by id or slug
        if p ->> 'id' is not null then v_hit := public.imp_find(p ->> 'id'); end if;
        if v_hit is null and p ->> 'slug' is not null then
          select jsonb_build_object('id', id, 'by', 'slug') into v_hit from public.entities where slug = p ->> 'slug';
        end if;
        -- by external id (and a Wikidata fact)
        if v_hit is null then
          select jsonb_build_object('id', x2.entity_id, 'by', x2.source)
            into v_hit
            from jsonb_array_elements(coalesce(p -> 'external_ids', '[]')) e
            join public.entity_external_ids x2 on x2.source = e ->> 'source' and x2.external_id = e ->> 'id'
           limit 1;
        end if;
        if v_hit is null then
          select jsonb_build_object('id', a.entity_id, 'by', 'wikidata')
            into v_hit
            from jsonb_array_elements(coalesce(p -> 'external_ids', '[]')) e
            join public.entity_attributes a on a.key = 'wikidata' and a.value #>> '{}' = e ->> 'id'
           where e ->> 'source' = 'wikidata'
           limit 1;
        end if;
        -- by name, or any of the names given for it
        if v_hit is null and coalesce((p_opts ->> 'match_names')::boolean, true) then
          for v_txt in select value from jsonb_array_elements_text(jsonb_build_array(p ->> 'name') || coalesce(p -> 'aka', '[]')) loop
            v_hit := public.imp_find(v_txt, case when v_kind is not null then array[v_kind] end);
            -- a uuid or slug as a name is not a match by name
            if v_hit ? 'by' and v_hit ->> 'by' <> 'name' then v_hit := null; end if;
            exit when v_hit is not null;
          end loop;
        end if;

        -- no match, but a page with a name very like it: ask, rather than make a second one
        if v_hit is null and v_create and not coalesce((p ->> 'new')::boolean, false)
           and coalesce((p_opts ->> 'match_names')::boolean, true) and nullif(p ->> 'name', '') is not null then
          x := public.imp_similar(p ->> 'name', v_kind);
          if jsonb_array_length(x) > 0 then v_hit := jsonb_build_object('similar', x); end if;
        end if;

        if v_hit ? 'similar' then
          v_res := v_res || jsonb_build_object('action', 'similar', 'candidates', v_hit -> 'similar');
        elsif v_hit ? 'ambiguous' then
          v_res := v_res || jsonb_build_object('action', 'ambiguous', 'candidates', v_hit -> 'ambiguous');
        elsif v_hit is not null then
          v_id := (v_hit ->> 'id')::uuid;
          select * into v_ent from public.entities where id = v_id;
          v_ids := v_ids || jsonb_build_object(v_key, v_id);
          v_res := v_res || jsonb_build_object('action', 'matched', 'matched_by', v_hit ->> 'by', 'entity_id', v_id, 'slug', v_ent.slug, 'page', v_ent.name, 'kind', v_ent.kind);
          if v_kind is not null and not public.kinds_compatible(v_kind, v_ent.kind) then
            v_res := jsonb_set(v_res, '{warnings}', (v_res -> 'warnings') || to_jsonb(format('It''s a %s here, not a %s: the kind is left as it is.', v_ent.kind, v_kind)));
          end if;
        elsif not v_create then
          v_res := v_res || jsonb_build_object('action', 'not_found');
        elsif v_kind is null or not exists (select 1 from public.entity_kinds where id = v_kind) then
          v_res := v_res || jsonb_build_object('action', 'error', 'error',
            case when v_kind is null then 'A new page needs a kind (building, organization, person…).' else format('Unknown kind "%s".', v_kind) end);
        else
          insert into public.entities (kind, slug, name, summary, exists_from, exists_from_precision, exists_to, exists_to_precision,
                                       lifespan_confidence, is_private)
          values (v_kind,
                  case when p ->> 'slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and not exists (select 1 from public.entities where slug = p ->> 'slug')
                       then p ->> 'slug' else public.imp_new_slug(null, p ->> 'name') end,
                  p ->> 'name', nullif(btrim(p ->> 'summary'), ''),
                  (p ->> 'exists_from')::date, coalesce(p ->> 'exists_from_precision', 'year')::public.date_precision,
                  (p ->> 'exists_to')::date, coalesce(p ->> 'exists_to_precision', 'year')::public.date_precision,
                  coalesce(p ->> 'lifespan_confidence', v_conf)::public.confidence_level,
                  coalesce((p ->> 'private')::boolean, v_private))
          returning * into v_ent;
          v_created := v_created || v_ent.id;
          v_ids := v_ids || jsonb_build_object(v_key, v_ent.id);
          v_res := v_res || jsonb_build_object('action', 'created', 'entity_id', v_ent.id, 'slug', v_ent.slug, 'page', v_ent.name, 'kind', v_ent.kind);
        end if;
      exception when others then
        v_res := v_res || jsonb_build_object('action', 'error', 'error', sqlerrm);
      end;
      v_results := v_results || v_res;
    end loop;

    -- ---------------------------------------------------------------- pass 2: what each page says
    for p in select value from jsonb_array_elements(v_pages) loop
      v_key := p ->> 'key';
      v_n := (select i - 1 from jsonb_array_elements(v_results) with ordinality r(v, i) where v ->> 'key' = v_key limit 1);
      v_res := v_results -> v_n;
      if not (v_ids ? v_key) or v_res ->> 'action' not in ('created', 'matched') then continue; end if;
      v_id := (v_ids ->> v_key)::uuid;
      v_counts := '{}';
      v_warn := v_res -> 'warnings';
      v_replace := array(select jsonb_array_elements_text(coalesce(p -> 'replace', '[]')));
      begin
        select * into v_ent from public.entities where id = v_id;

        -- identity: a matched page keeps its name and fills in what it lacks (or takes it all, with replace: identity)
        if v_res ->> 'action' = 'matched' then
          if 'identity' = any (v_replace) then
            v_before := v_before || jsonb_build_object(v_id, to_jsonb(v_ent));
            update public.entities set
              name = coalesce(nullif(p ->> 'name', ''), name),
              summary = coalesce(nullif(btrim(p ->> 'summary'), ''), summary),
              exists_from = coalesce((p ->> 'exists_from')::date, exists_from),
              exists_from_precision = coalesce((p ->> 'exists_from_precision')::public.date_precision, exists_from_precision),
              exists_to = coalesce((p ->> 'exists_to')::date, exists_to),
              exists_to_precision = coalesce((p ->> 'exists_to_precision')::public.date_precision, exists_to_precision),
              lifespan_confidence = coalesce((p ->> 'lifespan_confidence')::public.confidence_level, lifespan_confidence)
             where id = v_id;
            v_counts := public.imp_bump(v_counts, 'identity', 'replaced');
          elsif (v_ent.summary is null and nullif(btrim(p ->> 'summary'), '') is not null)
             or (v_ent.exists_from is null and p ->> 'exists_from' is not null)
             or (v_ent.exists_to is null and p ->> 'exists_to' is not null) then
            v_before := v_before || jsonb_build_object(v_id, to_jsonb(v_ent));
            update public.entities set
              summary = coalesce(summary, nullif(btrim(p ->> 'summary'), '')),
              exists_from = coalesce(exists_from, (p ->> 'exists_from')::date),
              exists_from_precision = case when exists_from is null then coalesce((p ->> 'exists_from_precision')::public.date_precision, exists_from_precision) else exists_from_precision end,
              exists_to = coalesce(exists_to, (p ->> 'exists_to')::date),
              exists_to_precision = case when exists_to is null then coalesce((p ->> 'exists_to_precision')::public.date_precision, exists_to_precision) else exists_to_precision end
             where id = v_id;
            v_counts := public.imp_bump(v_counts, 'identity', 'filled');
          end if;
          -- the name it was given, if the page doesn't have it yet, is kept as another name
          if nullif(p ->> 'name', '') is not null
             and public.imp_norm_name(p ->> 'name') is distinct from public.imp_norm_name(v_ent.name)
             and not exists (select 1 from public.entity_names where entity_id = v_id and public.imp_norm_name(name) = public.imp_norm_name(p ->> 'name'))
             and not ('identity' = any (v_replace)) then
            insert into public.entity_names (entity_id, name, name_type, confidence, source_id)
            values (v_id, p ->> 'name', 'alternate', v_conf::public.confidence_level, v_default_src) returning id into v_row;
            v_added := jsonb_set(v_added, '{entity_names}', coalesce(v_added -> 'entity_names', '[]') || to_jsonb(v_row));
            v_counts := public.imp_bump(v_counts, 'names', 'added');
          end if;
        end if;

        if p ->> 'event_type' is not null then
          insert into public.event_details (entity_id, event_type) values (v_id, p ->> 'event_type')
          on conflict (entity_id) do update set event_type = excluded.event_type;
        end if;

        -- external ids
        for it in select value from jsonb_array_elements(coalesce(p -> 'external_ids', '[]')) loop
          if exists (select 1 from public.entity_external_ids where source = it ->> 'source' and external_id = it ->> 'id') then
            v_counts := public.imp_bump(v_counts, 'external_ids', 'already');
          else
            insert into public.entity_external_ids (source, external_id, entity_id, url) values (it ->> 'source', it ->> 'id', v_id, it ->> 'url');
            v_added := jsonb_set(v_added, '{entity_external_ids}', coalesce(v_added -> 'entity_external_ids', '[]') || jsonb_build_array(jsonb_build_array(it ->> 'source', it ->> 'id')));
            v_counts := public.imp_bump(v_counts, 'external_ids', 'added');
          end if;
        end loop;

        -- replace: the page's rows of those sections go first (kept for undo)
        foreach v_txt in array v_replace loop
          continue when v_txt not in ('names', 'conditions', 'facts', 'addresses', 'links', 'shapes', 'tags', 'banners');
          execute format(
            'with gone as (delete from public.%1$I where %2$I = $1 returning *) select coalesce(jsonb_agg(to_jsonb(gone)), ''[]'') from gone',
            case v_txt when 'names' then 'entity_names' when 'conditions' then 'entity_states' when 'facts' then 'entity_attributes'
                       when 'addresses' then 'addresses' when 'links' then 'relations' when 'shapes' then 'entity_geometries'
                       when 'tags' then 'entity_tags' else 'page_banners' end,
            case v_txt when 'links' then 'subject_id' else 'entity_id' end)
          into x using v_id;
          v_removed := jsonb_set(v_removed, array[v_txt], coalesce(v_removed -> v_txt, '[]') || x);
          if jsonb_array_length(x) > 0 then
            v_counts := jsonb_set(v_counts, array[v_txt], coalesce(v_counts -> v_txt, '{}') || jsonb_build_object('replaced', jsonb_array_length(x)));
          end if;
        end loop;

        -- names
        for it in select value from jsonb_array_elements(coalesce(p -> 'names', '[]')) loop
          if exists (select 1 from public.entity_names n where n.entity_id = v_id and public.imp_norm_name(n.name) = public.imp_norm_name(it ->> 'name')
                       and public.imp_same_time(it, n.valid_from, n.valid_from_precision, n.valid_to, n.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'names', 'already'); continue;
          end if;
          insert into public.entity_names (entity_id, name, name_type, language, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                           confidence, source_id, source_detail, note)
          values (v_id, it ->> 'name', coalesce(it ->> 'type', 'official'), coalesce(it ->> 'language', 'en'),
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{entity_names}', coalesce(v_added -> 'entity_names', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'names', 'added');
        end loop;

        -- conditions
        for it in select value from jsonb_array_elements(coalesce(p -> 'conditions', '[]')) loop
          select id into v_txt from public.lifecycle_statuses
           where id = lower(it ->> 'status') or public.imp_norm(label) = public.imp_norm(it ->> 'status') or id = replace(lower(it ->> 'status'), ' ', '_');
          if v_txt is null then
            v_warn := v_warn || to_jsonb(format('No condition called "%s".', it ->> 'status'));
            v_counts := public.imp_bump(v_counts, 'conditions', 'skipped'); continue;
          end if;
          if exists (select 1 from public.entity_states st where st.entity_id = v_id and st.status = v_txt and public.imp_same_time(it, st.valid_from, st.valid_from_precision, st.valid_to, st.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'conditions', 'already'); continue;
          end if;
          insert into public.entity_states (entity_id, status, description, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                            confidence, source_id, source_detail, note)
          values (v_id, v_txt, nullif(btrim(it ->> 'description'), ''),
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{entity_states}', coalesce(v_added -> 'entity_states', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'conditions', 'added');
        end loop;

        -- facts (attributes)
        for it in select value from jsonb_array_elements(coalesce(p -> 'facts', '[]')) loop
          select id into v_txt from public.attribute_keys
           where id = lower(it ->> 'key') or public.imp_norm(label) = public.imp_norm(it ->> 'key') or id = replace(lower(it ->> 'key'), ' ', '_');
          if v_txt is null then
            v_warn := v_warn || to_jsonb(format('No fact called "%s" (see the vocabulary).', it ->> 'key'));
            v_counts := public.imp_bump(v_counts, 'facts', 'skipped'); continue;
          end if;
          x := coalesce(it -> 'value', 'null');
          if (select value_type from public.attribute_keys where id = v_txt) = 'number' and jsonb_typeof(x) = 'string' then
            if x #>> '{}' ~ '^-?[0-9]+(\.[0-9]+)?$' then x := to_jsonb((x #>> '{}')::numeric);
            else
              v_warn := v_warn || to_jsonb(format('%s "%s" isn''t a number.', v_txt, x #>> '{}'));
              v_counts := public.imp_bump(v_counts, 'facts', 'skipped'); continue;
            end if;
          end if;
          if jsonb_typeof(x) = 'null' then v_counts := public.imp_bump(v_counts, 'facts', 'skipped'); continue; end if;
          if exists (select 1 from public.entity_attributes a where a.entity_id = v_id and a.key = v_txt
                       and (a.value = x or public.imp_norm(a.value #>> '{}') = public.imp_norm(x #>> '{}'))
                       and public.imp_same_time(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'facts', 'already'); continue;
          end if;
          insert into public.entity_attributes (entity_id, key, value, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                                confidence, source_id, source_detail, note)
          values (v_id, v_txt, x,
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{entity_attributes}', coalesce(v_added -> 'entity_attributes', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'facts', 'added');
        end loop;

        -- addresses: "512 Broadway", or its parts; the street is a street page when one is found
        for it in select value from jsonb_array_elements(coalesce(p -> 'addresses', '[]')) loop
          v_other := null;
          if it ->> 'street' is not null then
            x := public.imp_find(it ->> 'street', array['street']);
            if x ? 'id' then v_other := (x ->> 'id')::uuid; end if;
          end if;
          if exists (select 1 from public.addresses a where a.entity_id = v_id
                       and ((v_other is not null and a.street_id = v_other and a.house_number is not distinct from (it ->> 'house_number')
                             and a.unit is not distinct from (it ->> 'unit'))
                            or (public.imp_norm(a.raw_address) = public.imp_norm(coalesce(it ->> 'raw', concat_ws(' ', it ->> 'house_number', it ->> 'street')))))
                       and public.imp_same_time(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'addresses', 'already'); continue;
          end if;
          insert into public.addresses (entity_id, street_id, house_number, unit, postal_code, raw_address, valid_from, valid_from_precision,
                                        valid_to, valid_to_precision, confidence, source_id, source_detail, note)
          values (v_id, v_other, it ->> 'house_number', it ->> 'unit', it ->> 'postal_code',
                  coalesce(it ->> 'raw', nullif(concat_ws(' ', it ->> 'house_number', it ->> 'street'), '')),
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{addresses}', coalesce(v_added -> 'addresses', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'addresses', 'added');
          if v_other is null and it ->> 'street' is not null then
            v_warn := v_warn || to_jsonb(format('No street page "%s": the address is kept as written.', it ->> 'street'));
          end if;
        end loop;

        -- links: to a page in the bundle, an existing page, or a new one (if its kind is known)
        for it in select value from jsonb_array_elements(coalesce(p -> 'links', '[]')) loop
          select id into v_txt from public.relation_types
           where id = lower(it ->> 'predicate') or public.imp_norm(label) = public.imp_norm(it ->> 'predicate')
              or public.imp_norm(inverse_label) = public.imp_norm(it ->> 'predicate') or id = replace(lower(it ->> 'predicate'), ' ', '_');
          if v_txt is null then
            v_warn := v_warn || to_jsonb(format('No link type "%s" (see the vocabulary).', it ->> 'predicate'));
            v_counts := public.imp_bump(v_counts, 'links', 'skipped'); continue;
          end if;
          v_other := null;
          -- the other end: a page of this bundle (by its key) first
          if v_ids ? (it ->> 'target_key') then v_other := (v_ids ->> (it ->> 'target_key'))::uuid; end if;
          if v_other is null then
            select case when coalesce(it ->> 'direction', 'out') = 'in' then subject_kinds else object_kinds end into v_kinds
              from public.relation_types where id = v_txt;
            if nullif(it ->> 'target_kind', '') is not null then v_kinds := array[it ->> 'target_kind']; end if;
            x := public.imp_find(it ->> 'target', nullif(v_kinds, '{}'));
            if x ? 'ambiguous' then
              v_warn := v_warn || to_jsonb(format('"%s" could be any of %s: give its slug.', it ->> 'target',
                         (select string_agg(h ->> 'slug', ', ') from jsonb_array_elements(x -> 'ambiguous') h)));
              v_counts := public.imp_bump(v_counts, 'links', 'skipped'); continue;
            elsif x ? 'id' then
              v_other := (x ->> 'id')::uuid;
            elsif v_create and coalesce(array_length(v_kinds, 1), 0) = 1 and nullif(btrim(it ->> 'target'), '') is not null
                  and it ->> 'target' !~* '^[0-9a-f-]{36}$' then
              insert into public.entities (kind, slug, name, is_private)
              values (v_kinds[1], public.imp_new_slug(null, it ->> 'target'), btrim(it ->> 'target'), v_private)
              returning id into v_other;
              v_created := v_created || v_other;
              v_counts := public.imp_bump(v_counts, 'links', 'new_pages');
              v_warn := v_warn || to_jsonb(format('Made a new %s page "%s" to link to.', v_kinds[1], it ->> 'target'));
            else
              v_warn := v_warn || to_jsonb(format('No page "%s" to link to%s.', it ->> 'target',
                         case when coalesce(array_length(v_kinds, 1), 0) <> 1 then ' (say its target_kind to make one)' else '' end));
              v_counts := public.imp_bump(v_counts, 'links', 'skipped'); continue;
            end if;
          end if;
          if v_other = v_id then
            v_counts := public.imp_bump(v_counts, 'links', 'skipped'); continue;
          end if;
          if exists (select 1 from public.relations r
                      where r.predicate = v_txt
                        and ((coalesce(it ->> 'direction', 'out') = 'out' and r.subject_id = v_id and r.object_id = v_other)
                          or (it ->> 'direction' = 'in' and r.subject_id = v_other and r.object_id = v_id))
                        and public.imp_same_time(it, r.valid_from, r.valid_from_precision, r.valid_to, r.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'links', 'already'); continue;
          end if;
          insert into public.relations (subject_id, predicate, object_id, qualifiers, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                        confidence, source_id, source_detail, note)
          values (case when it ->> 'direction' = 'in' then v_other else v_id end, v_txt, case when it ->> 'direction' = 'in' then v_id else v_other end,
                  coalesce(it -> 'qualifiers', '{}'),
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{relations}', coalesce(v_added -> 'relations', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'links', 'added');
        end loop;

        -- shapes (GeoJSON in lon/lat)
        for it in select value from jsonb_array_elements(coalesce(p -> 'shapes', '[]')) loop
          if exists (select 1 from public.entity_geometries g where g.entity_id = v_id and g.role = coalesce(it ->> 'role', 'shape')
                       -- the same shape, to within about 20 cm (exports round coordinates)
                       and GeometryType(g.geom) = GeometryType(ST_GeomFromGeoJSON(it ->> 'geometry'))
                       and ST_HausdorffDistance(g.geom, ST_SetSRID(ST_GeomFromGeoJSON(it ->> 'geometry'), 4326)) < 0.000002
                       and public.imp_same_time(it, g.valid_from, g.valid_from_precision, g.valid_to, g.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'shapes', 'already'); continue;
          end if;
          insert into public.entity_geometries (entity_id, role, geom, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                                confidence, source_id, source_detail, note)
          values (v_id, coalesce(it ->> 'role', 'shape'), ST_SetSRID(ST_GeomFromGeoJSON(it ->> 'geometry'), 4326),
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{entity_geometries}', coalesce(v_added -> 'entity_geometries', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'shapes', 'added');
        end loop;

        -- tags, by slug or label
        for it in select value from jsonb_array_elements(coalesce(p -> 'tags', '[]')) loop
          select id into v_tag from public.tags
           where slug = lower(it ->> 'tag') or public.imp_norm(label) = public.imp_norm(it ->> 'tag')
           order by (slug = lower(it ->> 'tag')) desc limit 1;
          if v_tag is null then
            v_warn := v_warn || to_jsonb(format('No tag "%s".', it ->> 'tag'));
            v_counts := public.imp_bump(v_counts, 'tags', 'skipped'); continue;
          end if;
          if exists (select 1 from public.entity_tags t where t.entity_id = v_id and t.tag_id = v_tag and public.imp_same_time(it, t.valid_from, t.valid_from_precision, t.valid_to, t.valid_to_precision)) then
            v_counts := public.imp_bump(v_counts, 'tags', 'already'); continue;
          end if;
          insert into public.entity_tags (entity_id, tag_id, valid_from, valid_from_precision, valid_to, valid_to_precision,
                                          confidence, source_id, source_detail, note)
          values (v_id, v_tag,
                  (it ->> 'valid_from')::date, coalesce(it ->> 'valid_from_precision', 'year')::public.date_precision,
                  (it ->> 'valid_to')::date, coalesce(it ->> 'valid_to_precision', 'year')::public.date_precision,
                  coalesce(it ->> 'confidence', v_conf)::public.confidence_level, public.imp_src(it, v_sources, v_default_src),
                  it ->> 'source_detail', it ->> 'note')
          returning id into v_row;
          v_added := jsonb_set(v_added, '{entity_tags}', coalesce(v_added -> 'entity_tags', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'tags', 'added');
        end loop;

        -- banners: a template (by id or label) with a note, or the page's own
        for it in select value from jsonb_array_elements(coalesce(p -> 'banners', '[]')) loop
          v_txt := null;
          if it ->> 'template' is not null then
            select id into v_txt from public.banner_templates
             where id = lower(it ->> 'template') or public.imp_norm(label) = public.imp_norm(it ->> 'template');
            if v_txt is null then
              v_warn := v_warn || to_jsonb(format('No banner "%s".', it ->> 'template'));
              v_counts := public.imp_bump(v_counts, 'banners', 'skipped'); continue;
            end if;
            if exists (select 1 from public.page_banners where entity_id = v_id and template_id = v_txt) then
              update public.page_banners set note = coalesce(nullif(it ->> 'note', ''), note) where entity_id = v_id and template_id = v_txt;
              v_counts := public.imp_bump(v_counts, 'banners', 'already'); continue;
            end if;
          elsif exists (select 1 from public.page_banners where entity_id = v_id and template_id is null
                          and coalesce(title, '') = coalesce(it ->> 'title', '') and coalesce(body, '') = coalesce(it ->> 'body', '')) then
            v_counts := public.imp_bump(v_counts, 'banners', 'already'); continue;
          end if;
          insert into public.page_banners (entity_id, template_id, note, tone, icon, title, body, links_title, links, sort)
          values (v_id, v_txt, it ->> 'note', it ->> 'tone', it ->> 'icon', it ->> 'title', it ->> 'body', it ->> 'links_title', it -> 'links',
                  coalesce((select max(sort) from public.page_banners where entity_id = v_id), 0) + 10)
          returning id into v_row;
          v_added := jsonb_set(v_added, '{page_banners}', coalesce(v_added -> 'page_banners', '[]') || to_jsonb(v_row));
          v_counts := public.imp_bump(v_counts, 'banners', 'added');
        end loop;

        -- the article: replace (a new revision), append, or only if it's empty
        if p -> 'article' is not null and jsonb_typeof(p -> 'article') = 'object' then
          select * into v_art from public.articles where entity_id = v_id;
          v_txt := coalesce(p -> 'article' ->> 'body', '');
          -- [cite:key] (a source of the bundle) → [cite:its id]
          for k, x in select key, value from jsonb_each(v_sources) loop
            v_txt := replace(replace(v_txt, '[cite:' || k || ']', '[cite:' || (x #>> '{}') || ']'), '[cite:' || k || '|', '[cite:' || (x #>> '{}') || '|');
          end loop;
          x := p -> 'article';
          if coalesce(x ->> 'mode', 'replace') = 'if_empty' and btrim(coalesce(v_art.body, '')) <> '' then
            v_counts := public.imp_bump(v_counts, 'article', 'kept');
          elsif coalesce(x ->> 'mode', 'replace') = 'append' and strpos(coalesce(v_art.body, ''), btrim(v_txt)) > 0 then
            v_counts := public.imp_bump(v_counts, 'article', 'already');
          elsif btrim(v_txt, E' \t\r\n') = btrim(replace(coalesce(v_art.body, ''), E'\r\n', E'\n'), E' \t\r\n')
                and coalesce(x ->> 'status', v_art.status) = v_art.status then
            v_counts := public.imp_bump(v_counts, 'article', 'already');
          else
            if not (v_articles ? v_id::text) then
              v_articles := v_articles || jsonb_build_object(v_id, jsonb_build_object('body', v_art.body, 'status', v_art.status));
            end if;
            if x ->> 'mode' = 'append' and btrim(coalesce(v_art.body, '')) <> '' then
              v_txt := rtrim(v_art.body) || E'\n\n' || v_txt;
            end if;
            perform public.save_article(v_id, v_txt, coalesce(x ->> 'edit_summary', 'Imported'), x ->> 'status');
            v_counts := public.imp_bump(v_counts, 'article', case when x ->> 'mode' = 'append' then 'appended' else 'written' end);
          end if;
        end if;

        v_res := v_res || jsonb_build_object('counts', v_counts, 'warnings', v_warn);
      exception when others then
        v_res := v_res || jsonb_build_object('action', 'error', 'error', sqlerrm, 'counts', '{}'::jsonb);
      end;
      v_results := jsonb_set(v_results, array[v_n::text], v_res);
    end loop;

    if not p_preview then
      insert into public.import_batches (sources, summary, created_entity_ids)
      values (array['pages'],
              jsonb_build_object('label', p_opts ->> 'label', 'added', v_added, 'removed', v_removed, 'articles', v_articles,
                                 'entities_before', v_before, 'new_sources', v_new_sources,
                                 'pages', jsonb_build_object(
                                   'created', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'created'),
                                   'matched', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'matched'),
                                   'skipped', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' not in ('created', 'matched')))),
              v_created)
      returning id into v_batch;
    else
      raise exception using errcode = 'DN001', message = 'preview';
    end if;
  exception when sqlstate 'DN001' then
    null; -- a preview: everything above is rolled back, the report stays
  end;

  return jsonb_build_object(
    'batch_id', v_batch,
    'preview', p_preview,
    'pages', v_results,
    'new_sources', v_new_sources,
    'totals', jsonb_build_object(
      'created', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'created'),
      'matched', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'matched'),
      'ambiguous', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'ambiguous'),
      'similar', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'similar'),
      'not_found', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'not_found'),
      'errors', (select count(*) from jsonb_array_elements(v_results) r where r ->> 'action' = 'error'),
      'facts_added', (select coalesce(sum((c.value ->> 'added')::int), 0) from jsonb_array_elements(v_results) r, jsonb_each(r -> 'counts') c where c.value ? 'added'),
      'facts_already', (select coalesce(sum((c.value ->> 'already')::int), 0) from jsonb_array_elements(v_results) r, jsonb_each(r -> 'counts') c where c.value ? 'already'),
      'linked_new_pages', (select coalesce(sum((r -> 'counts' -> 'links' ->> 'new_pages')::int), 0) from jsonb_array_elements(v_results) r)));
end;
$$;
revoke all on function public.import_pages(jsonb, jsonb, boolean) from public, anon;
grant execute on function public.import_pages(jsonb, jsonb, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Undo, for every kind of import: what it added goes, what it replaced comes back,
-- articles and pages it changed go back to how they were, pages it made go.
-- -----------------------------------------------------------------------------
create or replace function public.undo_import(p_batch uuid)
returns integer
language plpgsql security invoker set search_path = public as $$
declare
  v_ids uuid[];
  v_sum jsonb;
  v_n integer;
  tbl text;
  k text;
  x jsonb;
  r jsonb;
  v_cols text;
begin
  if not public.has_permission('moderate') then
    raise exception 'Only moderators can undo an import' using errcode = '42501';
  end if;
  select created_entity_ids, summary into v_ids, v_sum from public.import_batches where id = p_batch and undone_at is null;
  if v_ids is null then
    raise exception 'Unknown or already undone import' using errcode = 'P0002';
  end if;
  -- what it added
  if v_sum -> 'added' is not null then
    foreach tbl in array array['relations', 'entity_names', 'entity_tags', 'entity_attributes', 'addresses', 'entity_geometries',
                               'entity_states', 'page_banners'] loop
      if jsonb_array_length(coalesce(v_sum -> 'added' -> tbl, '[]')) > 0 then
        execute format('delete from public.%I where id = any ($1)', tbl)
          using array(select (x2.v)::uuid from jsonb_array_elements_text(v_sum -> 'added' -> tbl) x2(v));
      end if;
    end loop;
    for x in select value from jsonb_array_elements(coalesce(v_sum -> 'added' -> 'entity_external_ids', '[]')) loop
      delete from public.entity_external_ids where source = x ->> 0 and external_id = x ->> 1;
    end loop;
  end if;
  -- what it replaced
  for k, x in select key, value from jsonb_each(coalesce(v_sum -> 'removed', '{}')) loop
    tbl := case k when 'names' then 'entity_names' when 'conditions' then 'entity_states' when 'facts' then 'entity_attributes'
                  when 'addresses' then 'addresses' when 'links' then 'relations' when 'shapes' then 'entity_geometries'
                  when 'tags' then 'entity_tags' when 'banners' then 'page_banners' end;
    continue when tbl is null;
    for r in select value from jsonb_array_elements(x) loop
      -- the stored columns only (valid is worked out from the dates)
      select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols
        from pg_attribute
       where attrelid = ('public.' || quote_ident(tbl))::regclass and attnum > 0 and not attisdropped
         and attgenerated = '' and r ? attname::text;
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) on conflict do nothing', tbl, v_cols)
        using r;
    end loop;
  end loop;
  -- articles back as they were (a new revision, so the history shows it)
  for k, x in select key, value from jsonb_each(coalesce(v_sum -> 'articles', '{}')) loop
    if exists (select 1 from public.entities where id = k::uuid) and not (k::uuid = any (v_ids)) then
      perform public.save_article(k::uuid, coalesce(x ->> 'body', ''), 'Undo import', x ->> 'status');
    end if;
  end loop;
  -- pages' own fields back as they were
  for k, x in select key, value from jsonb_each(coalesce(v_sum -> 'entities_before', '{}')) loop
    update public.entities set
      name = x ->> 'name', summary = x ->> 'summary',
      exists_from = (x ->> 'exists_from')::date, exists_from_precision = (x ->> 'exists_from_precision')::public.date_precision,
      exists_to = (x ->> 'exists_to')::date, exists_to_precision = (x ->> 'exists_to_precision')::public.date_precision,
      lifespan_confidence = (x ->> 'lifespan_confidence')::public.confidence_level
     where id = k::uuid;
  end loop;
  delete from public.entities where id = any (v_ids);
  get diagnostics v_n = row_count;
  update public.import_batches set undone_at = now() where id = p_batch;
  return v_n;
end;
$$;
