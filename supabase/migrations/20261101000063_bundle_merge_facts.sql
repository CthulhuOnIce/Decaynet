-- Page bundles: importing the same facts again doesn't add them twice, even when the dates are
-- written differently.
--
-- A fact was "already there" only when its value and its dates matched exactly, so a second import
-- that dated it differently ("active from 1923" then "active 1923-1950", "1923" then "May 1923",
-- an undated architect then one from 1923) added a second, overlapping copy. Now a fact with the
-- same value whose time overlaps or touches one already on the page (or either is undated) is that
-- fact (an end nobody stated isn't taken as "forever": "active 1923–…" and "active 1990–2000" stay
-- two records): the one on the page takes what the import adds to it, and nothing new is inserted.
--   * an end it didn't have (a stated date beats "not stated"; the page's dates are never cleared)
--   * a wider span (the earlier start, the later end)
--   * a finer date for the same time ("May 1923" within "1923")
--   * a citation, page reference, note or description it didn't have
-- Counted as "merged" in the preview, and undo_import puts the old row back. Spans that don't touch
-- (active 1923-1950, active again 1990-2000) are still separate records.
--
-- Also: a link written with its reverse label ("occupied by", "designed") points the other way, as
-- it says, instead of the wrong way (or not at all).
--
-- import_pages is redefined from 20261101000060; only those change.

-- the time a record's dates are known to cover: start to end; with one end not stated, just the
-- window of the stated one ("1923–…" is 1923, not 1923 onwards: an end nobody gave isn't "forever")
create or replace function public.imp_known(f date, fp public.date_precision, t date, tp public.date_precision) returns daterange
language sql immutable set search_path = public as $$
  select case
    when f is null and t is null then null
    when t is null then daterange(public.precision_start(f, fp), public.precision_end(f, fp), '[]')
    when f is null then daterange(public.precision_start(t, tp), public.precision_end(t, tp), '[]')
    else daterange(public.precision_start(f, fp), greatest(public.precision_end(t, tp), public.precision_end(f, fp)), '[]') end
$$;

-- the item's time and a record's overlap or touch; an undated one goes with any time
create or replace function public.imp_overlaps(p_it jsonb, f date, fp public.date_precision, t date, tp public.date_precision) returns boolean
language sql immutable set search_path = public as $$
  select (p_it ->> 'valid_from' is null and p_it ->> 'valid_to' is null)
      or (f is null and t is null)
      or public.imp_known((p_it ->> 'valid_from')::date, coalesce(p_it ->> 'valid_from_precision', 'year')::public.date_precision,
                          (p_it ->> 'valid_to')::date, coalesce(p_it ->> 'valid_to_precision', 'year')::public.date_precision)
         && public.imp_known(f, fp, t, tp)
$$;

-- one end of a span, given two: what's stated beats nothing; the same time at two precisions, the
-- finer; otherwise the earlier start (p_later false) or the later end (p_later true)
create or replace function public.imp_pick_end(d0 date, p0 public.date_precision, d1 date, p1 public.date_precision, p_later boolean,
                                               out d date, out p public.date_precision)
language plpgsql immutable set search_path = public as $$
begin
  if d1 is null then d := d0; p := p0; return; end if;
  if d0 is null then d := d1; p := p1; return; end if;
  if daterange(public.precision_start(d0, p0), public.precision_end(d0, p0)) && daterange(public.precision_start(d1, p1), public.precision_end(d1, p1)) then
    if p1 < p0 then d := d1; p := p1; else d := d0; p := p0; end if;
    return;
  end if;
  if (p_later and d1 > d0) or (not p_later and d1 < d0) then d := d1; p := p1; else d := d0; p := p0; end if;
end;
$$;

-- a record takes what an import adds to the same fact: its dates widened or refined, and a
-- citation, note or description it lacked. Returns {what: already} or {what: merged, old: row}.
create or replace function public.imp_absorb(p_tbl text, p_id uuid, p_it jsonb, p_src uuid) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_old jsonb;
  s record;
  e record;
  v_src uuid;
  v_detail text;
  v_note text;
  v_desc text;
begin
  if p_tbl not in ('entity_names', 'entity_states', 'entity_attributes', 'addresses', 'relations', 'entity_geometries', 'entity_tags') then
    raise exception 'imp_absorb: %', p_tbl;
  end if;
  execute format('select to_jsonb(t) from public.%I t where id = $1', p_tbl) into v_old using p_id;
  if v_old is null then return jsonb_build_object('what', 'already'); end if;
  s := public.imp_pick_end((v_old ->> 'valid_from')::date, (v_old ->> 'valid_from_precision')::public.date_precision,
                           (p_it ->> 'valid_from')::date, coalesce(p_it ->> 'valid_from_precision', 'year')::public.date_precision, false);
  e := public.imp_pick_end((v_old ->> 'valid_to')::date, (v_old ->> 'valid_to_precision')::public.date_precision,
                           (p_it ->> 'valid_to')::date, coalesce(p_it ->> 'valid_to_precision', 'year')::public.date_precision, true);
  v_src := coalesce((v_old ->> 'source_id')::uuid, p_src);
  v_detail := coalesce(v_old ->> 'source_detail', nullif(btrim(p_it ->> 'source_detail'), ''));
  v_note := coalesce(v_old ->> 'note', nullif(btrim(p_it ->> 'note'), ''));
  v_desc := case when p_tbl = 'entity_states' then coalesce(v_old ->> 'description', nullif(btrim(p_it ->> 'description'), '')) end;
  if (s.d, s.p, e.d, e.p) is not distinct from ((v_old ->> 'valid_from')::date, (v_old ->> 'valid_from_precision')::public.date_precision,
                                                 (v_old ->> 'valid_to')::date, (v_old ->> 'valid_to_precision')::public.date_precision)
     and v_src is not distinct from (v_old ->> 'source_id')::uuid
     and v_detail is not distinct from v_old ->> 'source_detail'
     and v_note is not distinct from v_old ->> 'note'
     and (p_tbl <> 'entity_states' or v_desc is not distinct from v_old ->> 'description') then
    return jsonb_build_object('what', 'already');
  end if;
  execute format('update public.%I set valid_from = $1, valid_from_precision = $2, valid_to = $3, valid_to_precision = $4,
                    source_id = $5, source_detail = $6, note = $7%s where id = $8',
                 p_tbl, case when p_tbl = 'entity_states' then ', description = $9' else '' end)
    using s.d, coalesce(s.p, 'year'), e.d, coalesce(e.p, 'year'), v_src, v_detail, v_note, p_id, v_desc;
  return jsonb_build_object('what', 'merged', 'old', v_old);
end;
$$;

revoke all on function public.imp_absorb(text, uuid, jsonb, uuid) from public, anon;
grant execute on function public.imp_absorb(text, uuid, jsonb, uuid) to authenticated;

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
  v_same uuid;
  v_abs jsonb;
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
        if v_hit is null and coalesce((p_opts ->> 'match_names')::boolean, true) and not coalesce((p ->> 'new')::boolean, false) then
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
          v_res := v_res || jsonb_build_object('action', 'similar', 'candidates', v_hit -> 'similar', 'given_kind', v_kind);
        elsif v_hit ? 'ambiguous' then
          v_res := v_res || jsonb_build_object('action', 'ambiguous', 'candidates', v_hit -> 'ambiguous', 'given_kind', v_kind);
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
          v_res := v_res || jsonb_build_object('action', 'error', 'needs', 'kind', 'given_kind', v_kind, 'error',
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
             or (p ->> 'exists_from' is not null and ((p ->> 'exists_from')::date, coalesce((p ->> 'exists_from_precision')::public.date_precision, 'year'))
                   is distinct from (v_ent.exists_from, v_ent.exists_from_precision))
             or (p ->> 'exists_to' is not null and ((p ->> 'exists_to')::date, coalesce((p ->> 'exists_to_precision')::public.date_precision, 'year'))
                   is distinct from (v_ent.exists_to, v_ent.exists_to_precision))
             or (p ->> 'lifespan_confidence' is not null and (p ->> 'lifespan_confidence')::public.confidence_level is distinct from v_ent.lifespan_confidence) then
            -- the summary is only filled in; a lifespan the bundle gives is what the page's is now
            -- (a correction: "built 1909", not 1910). Undoing the import puts the old one back.
            v_before := v_before || jsonb_build_object(v_id, to_jsonb(v_ent));
            update public.entities set
              summary = coalesce(summary, nullif(btrim(p ->> 'summary'), '')),
              exists_from = coalesce((p ->> 'exists_from')::date, exists_from),
              exists_from_precision = case when p ->> 'exists_from' is not null then coalesce((p ->> 'exists_from_precision')::public.date_precision, 'year') else exists_from_precision end,
              exists_to = coalesce((p ->> 'exists_to')::date, exists_to),
              exists_to_precision = case when p ->> 'exists_to' is not null then coalesce((p ->> 'exists_to_precision')::public.date_precision, 'year') else exists_to_precision end,
              lifespan_confidence = coalesce((p ->> 'lifespan_confidence')::public.confidence_level, lifespan_confidence)
             where id = v_id;
            v_counts := public.imp_bump(v_counts, 'identity',
              case when (v_ent.exists_from is not null and p ->> 'exists_from' is not null
                         and ((p ->> 'exists_from')::date, coalesce((p ->> 'exists_from_precision')::public.date_precision, 'year')) is distinct from (v_ent.exists_from, v_ent.exists_from_precision))
                     or (v_ent.exists_to is not null and p ->> 'exists_to' is not null
                         and ((p ->> 'exists_to')::date, coalesce((p ->> 'exists_to_precision')::public.date_precision, 'year')) is distinct from (v_ent.exists_to, v_ent.exists_to_precision))
                   then 'lifespan_updated' else 'filled' end);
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
          begin
            -- "Find A Grave" → find-a-grave
          it := jsonb_set(it, '{source}', to_jsonb(btrim(regexp_replace(lower(coalesce(it ->> 'source', '')), '[^a-z0-9_.]+', '-', 'g'), '-')));
            if it ->> 'source' !~ '^[a-z0-9][a-z0-9_.-]{0,39}$' or nullif(btrim(coalesce(it ->> 'id', '')), '') is null then
              v_warn := v_warn || to_jsonb(format('External id %s "%s": a source is a short name like wikidata or nrhp, and it needs an id.', it ->> 'source', it ->> 'id'));
              v_counts := public.imp_bump(v_counts, 'external_ids', 'skipped'); continue;
            end if;
            if exists (select 1 from public.entity_external_ids where source = it ->> 'source' and external_id = it ->> 'id') then
              v_counts := public.imp_bump(v_counts, 'external_ids', 'already');
            else
              insert into public.entity_external_ids (source, external_id, entity_id, url) values (it ->> 'source', it ->> 'id', v_id, it ->> 'url');
              v_added := jsonb_set(v_added, '{entity_external_ids}', coalesce(v_added -> 'entity_external_ids', '[]') || jsonb_build_array(jsonb_build_array(it ->> 'source', it ->> 'id')));
              v_counts := public.imp_bump(v_counts, 'external_ids', 'added');
            end if;
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'external id', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'external_ids', 'skipped');
          end;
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
          begin
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select n.id into v_same from public.entity_names n
             where n.entity_id = v_id and public.imp_norm_name(n.name) = public.imp_norm_name(it ->> 'name')
               and public.imp_overlaps(it, n.valid_from, n.valid_from_precision, n.valid_to, n.valid_to_precision)
             order by public.imp_same_time(it, n.valid_from, n.valid_from_precision, n.valid_to, n.valid_to_precision) desc,
                      abs(coalesce(n.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('entity_names', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'entity_names', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['names'], coalesce(v_removed -> 'names', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['entity_names'], coalesce(v_added -> 'entity_names', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'names', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'name', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'names', 'skipped');
          end;
        end loop;

        -- conditions
        for it in select value from jsonb_array_elements(coalesce(p -> 'conditions', '[]')) loop
          begin
            select id into v_txt from public.lifecycle_statuses
             where id = lower(it ->> 'status') or public.imp_norm(label) = public.imp_norm(it ->> 'status') or id = replace(lower(it ->> 'status'), ' ', '_');
            if v_txt is null then
              v_warn := v_warn || to_jsonb(format('No condition called "%s".', it ->> 'status'));
              v_counts := public.imp_bump(v_counts, 'conditions', 'skipped'); continue;
            end if;
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select st.id into v_same from public.entity_states st
             where st.entity_id = v_id and st.status = v_txt
               and public.imp_overlaps(it, st.valid_from, st.valid_from_precision, st.valid_to, st.valid_to_precision)
             order by public.imp_same_time(it, st.valid_from, st.valid_from_precision, st.valid_to, st.valid_to_precision) desc,
                      abs(coalesce(st.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('entity_states', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'entity_states', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['conditions'], coalesce(v_removed -> 'conditions', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['entity_states'], coalesce(v_added -> 'entity_states', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'conditions', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'condition', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'conditions', 'skipped');
          end;
        end loop;

        -- facts (attributes)
        for it in select value from jsonb_array_elements(coalesce(p -> 'facts', '[]')) loop
          begin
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
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select a.id into v_same from public.entity_attributes a
             where a.entity_id = v_id and a.key = v_txt
                         and (a.value = x or public.imp_norm(a.value #>> '{}') = public.imp_norm(x #>> '{}'))
               and public.imp_overlaps(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision)
             order by public.imp_same_time(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision) desc,
                      abs(coalesce(a.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('entity_attributes', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'entity_attributes', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['facts'], coalesce(v_removed -> 'facts', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['entity_attributes'], coalesce(v_added -> 'entity_attributes', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'facts', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'fact', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'facts', 'skipped');
          end;
        end loop;

        -- addresses: "512 Broadway", or its parts; the street is a street page when one is found
        for it in select value from jsonb_array_elements(coalesce(p -> 'addresses', '[]')) loop
          begin
            v_other := null;
            if it ->> 'street' is not null then
              x := public.imp_find(it ->> 'street', array['street']);
              if x ? 'id' then v_other := (x ->> 'id')::uuid; end if;
            end if;
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select a.id into v_same from public.addresses a
             where a.entity_id = v_id
                         and ((v_other is not null and a.street_id = v_other and a.house_number is not distinct from (it ->> 'house_number')
                               and a.unit is not distinct from (it ->> 'unit'))
                              or (public.imp_norm(a.raw_address) = public.imp_norm(coalesce(it ->> 'raw', concat_ws(' ', it ->> 'house_number', it ->> 'street')))))
               and public.imp_overlaps(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision)
             order by public.imp_same_time(it, a.valid_from, a.valid_from_precision, a.valid_to, a.valid_to_precision) desc,
                      abs(coalesce(a.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('addresses', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'addresses', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['addresses'], coalesce(v_removed -> 'addresses', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['addresses'], coalesce(v_added -> 'addresses', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'addresses', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'addresse', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'addresses', 'skipped');
          end;
        end loop;

        -- links: to a page in the bundle, an existing page, or a new one (if its kind is known)
        for it in select value from jsonb_array_elements(coalesce(p -> 'links', '[]')) loop
          begin
            select id into v_txt from public.relation_types
             where id = lower(it ->> 'predicate') or public.imp_norm(label) = public.imp_norm(it ->> 'predicate')
                or public.imp_norm(inverse_label) = public.imp_norm(it ->> 'predicate') or id = replace(lower(it ->> 'predicate'), ' ', '_');
            if v_txt is null then
              v_warn := v_warn || to_jsonb(format('No link type "%s" (see the vocabulary).', it ->> 'predicate'));
              v_counts := public.imp_bump(v_counts, 'links', 'skipped'); continue;
            end if;
            -- written the other way round ("occupied by" for occupies): the link points the other way
            if not exists (select 1 from public.relation_types rt where rt.id = v_txt
                             and (rt.id = lower(it ->> 'predicate') or public.imp_norm(rt.label) = public.imp_norm(it ->> 'predicate')
                                  or rt.id = replace(lower(it ->> 'predicate'), ' ', '_'))) then
              it := it || jsonb_build_object('direction', case when it ->> 'direction' = 'in' then 'out' else 'in' end);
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
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select r.id into v_same from public.relations r
             where r.predicate = v_txt
                          and ((coalesce(it ->> 'direction', 'out') = 'out' and r.subject_id = v_id and r.object_id = v_other)
                            or (it ->> 'direction' = 'in' and r.subject_id = v_other and r.object_id = v_id))
               and public.imp_overlaps(it, r.valid_from, r.valid_from_precision, r.valid_to, r.valid_to_precision)
             order by public.imp_same_time(it, r.valid_from, r.valid_from_precision, r.valid_to, r.valid_to_precision) desc,
                      abs(coalesce(r.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('relations', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'relations', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['links'], coalesce(v_removed -> 'links', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['relations'], coalesce(v_added -> 'relations', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'links', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'link', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'links', 'skipped');
          end;
        end loop;

        -- shapes (GeoJSON in lon/lat)
        for it in select value from jsonb_array_elements(coalesce(p -> 'shapes', '[]')) loop
          begin
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select g.id into v_same from public.entity_geometries g
             where g.entity_id = v_id and g.role = coalesce(it ->> 'role', 'shape')
                         -- the same shape, to within about 20 cm (exports round coordinates)
                         and GeometryType(g.geom) = GeometryType(ST_GeomFromGeoJSON(it ->> 'geometry'))
                         and ST_HausdorffDistance(g.geom, ST_SetSRID(ST_GeomFromGeoJSON(it ->> 'geometry'), 4326)) < 0.000002
               and public.imp_overlaps(it, g.valid_from, g.valid_from_precision, g.valid_to, g.valid_to_precision)
             order by public.imp_same_time(it, g.valid_from, g.valid_from_precision, g.valid_to, g.valid_to_precision) desc,
                      abs(coalesce(g.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('entity_geometries', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'entity_geometries', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['shapes'], coalesce(v_removed -> 'shapes', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['entity_geometries'], coalesce(v_added -> 'entity_geometries', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'shapes', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'shape', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'shapes', 'skipped');
          end;
        end loop;

        -- tags, by slug or label
        for it in select value from jsonb_array_elements(coalesce(p -> 'tags', '[]')) loop
          begin
            select id into v_tag from public.tags
             where slug = lower(it ->> 'tag') or public.imp_norm(label) = public.imp_norm(it ->> 'tag')
             order by (slug = lower(it ->> 'tag')) desc limit 1;
            if v_tag is null then
              v_warn := v_warn || to_jsonb(format('No tag "%s".', it ->> 'tag'));
              v_counts := public.imp_bump(v_counts, 'tags', 'skipped'); continue;
            end if;
            -- the same fact at an overlapping time (or undated): it takes what this adds, rather than a copy
            v_same := null;
            select t.id into v_same from public.entity_tags t
             where t.entity_id = v_id and t.tag_id = v_tag
               and public.imp_overlaps(it, t.valid_from, t.valid_from_precision, t.valid_to, t.valid_to_precision)
             order by public.imp_same_time(it, t.valid_from, t.valid_from_precision, t.valid_to, t.valid_to_precision) desc,
                      abs(coalesce(t.valid_from, '1000-01-01'::date) - coalesce((it ->> 'valid_from')::date, '1000-01-01'::date))
             limit 1;
            if v_same is not null then
              v_abs := public.imp_absorb('entity_tags', v_same, it, public.imp_src(it, v_sources, v_default_src));
              -- undo puts the old row back (one this import added itself is simply removed)
              if v_abs ->> 'what' = 'merged' and not (coalesce(v_added -> 'entity_tags', '[]') ? v_same::text) then
                v_removed := jsonb_set(v_removed, array['tags'], coalesce(v_removed -> 'tags', '[]') || jsonb_build_array(v_abs -> 'old'));
                v_added := jsonb_set(v_added, array['entity_tags'], coalesce(v_added -> 'entity_tags', '[]') || to_jsonb(v_same));
              end if;
              v_counts := public.imp_bump(v_counts, 'tags', v_abs ->> 'what'); continue;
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'tag', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'tags', 'skipped');
          end;
        end loop;

        -- banners: a template (by id or label) with a note, or the page's own
        for it in select value from jsonb_array_elements(coalesce(p -> 'banners', '[]')) loop
          begin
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
          exception when others then
            v_warn := v_warn || to_jsonb(format('A %s was skipped: %s', 'banner', sqlerrm));
            v_counts := public.imp_bump(v_counts, 'banners', 'skipped');
          end;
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
