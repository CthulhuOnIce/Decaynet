-- =============================================================================
-- Administration → Doctor: what the database can say about a slow map. One read-only report for
-- people who manage the site's settings: how long the map's queries take inside the database (no
-- network, no read rules), the state of the tables they read, the shapes with the most points, and
-- the settings that matter. The app measures the rest (the network, the read rules, the browser)
-- and works out what it means: src/lib/doctor.ts.
-- =============================================================================
create or replace function public.map_doctor(
  p_at date default current_date,
  p_west double precision default null,
  p_south double precision default null,
  p_east double precision default null,
  p_north double precision default null
) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  t0 timestamptz;
  ids uuid[];
  ms_snapshot double precision;
  ms_heights double precision;
  ms_moments double precision;
  v_tables jsonb;
  v_indexes jsonb;
  v_shapes jsonb;
  v_totals jsonb;
  v_slow jsonb := '[]'::jsonb;
  v_busy int := 0;
  env geometry := case when p_west is null then null else st_makeenvelope(p_west, p_south, p_east, p_north, 4326) end;
  -- the tables a map is made from
  watched text[] := array['entities', 'entity_geometries', 'entity_names', 'entity_states', 'entity_attributes',
                          'relations', 'articles', 'entity_tags', 'event_details', 'media_items'];
begin
  if not public.has_permission('manage_settings') then
    raise exception 'You don''t have the “manage settings” permission.' using errcode = '42501';
  end if;

  -- once to warm the cache (as it is on a site in use), then timed
  perform public.map_snapshot(p_at, null, p_west, p_south, p_east, p_north, true, null);
  t0 := clock_timestamp();
  perform public.map_snapshot(p_at, null, p_west, p_south, p_east, p_north, true, null);
  ms_snapshot := extract(epoch from clock_timestamp() - t0) * 1000;

  select array_agg(distinct e.id) into ids
    from public.entity_geometries g join public.entities e on e.id = g.entity_id
   where e.kind in ('building', 'infrastructure', 'space') and (env is null or g.geom && env);
  t0 := clock_timestamp();
  perform count(*) from public.building_heights(p_at, coalesce(ids, '{}'));
  ms_heights := extract(epoch from clock_timestamp() - t0) * 1000;

  t0 := clock_timestamp();
  perform public.moments_near(p_at => p_at, p_years => 5, p_west => p_west, p_south => p_south, p_east => p_east, p_north => p_north);
  ms_moments := extract(epoch from clock_timestamp() - t0) * 1000;

  select coalesce(jsonb_agg(jsonb_build_object(
           'table', s.relname, 'rows', s.n_live_tup, 'dead', s.n_dead_tup,
           'analyzed', greatest(s.last_analyze, s.last_autoanalyze),
           'changed', s.n_mod_since_analyze,
           'seq_scans', s.seq_scan, 'idx_scans', coalesce(s.idx_scan, 0),
           'bytes', pg_total_relation_size(s.relid)) order by s.n_live_tup desc), '[]'::jsonb)
    into v_tables
    from pg_stat_user_tables s
   where s.schemaname = 'public' and s.relname = any (watched);

  -- the indexes the map can't do without (by what they index, whatever they're called), and any left invalid
  select jsonb_build_object(
    'missing', (select coalesce(jsonb_agg(w.t || ' (' || w.c || ')'), '[]'::jsonb)
                  from (values ('entity_geometries', 'geom'), ('entity_geometries', 'entity_id'), ('entity_names', 'entity_id'),
                               ('entity_states', 'entity_id'), ('entity_attributes', 'entity_id'), ('relations', 'object_id'),
                               ('relations', 'subject_id'), ('entities', 'kind')) w(t, c)
                 where not exists (
                   select 1 from pg_index i
                     join pg_class tc on tc.oid = i.indrelid
                     join pg_namespace n on n.oid = tc.relnamespace
                     join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
                    where n.nspname = 'public' and tc.relname = w.t and a.attname = w.c and i.indisvalid)),
    'invalid', (select coalesce(jsonb_agg(ic.relname), '[]'::jsonb)
                  from pg_index i
                  join pg_class ic on ic.oid = i.indexrelid
                  join pg_namespace n on n.oid = ic.relnamespace
                 where n.nspname = 'public' and not i.indisvalid)
  ) into v_indexes;

  -- the shapes with the most points in this view
  with g as (
    select e.name, e.slug, e.kind, st_npoints(g.geom) as points
      from public.entity_geometries g join public.entities e on e.id = g.entity_id
     where g.role <> 'viewpoint' and (env is null or g.geom && env)
  )
  select jsonb_build_object('shapes', count(*), 'points', coalesce(sum(points), 0)),
         (select coalesce(jsonb_agg(to_jsonb(top)), '[]'::jsonb) from (select * from g order by points desc limit 8) top)
    into v_totals, v_shapes
    from g;

  select count(*) into v_busy from pg_stat_activity
   where datname = current_database() and state = 'active' and pid <> pg_backend_pid()
     and backend_type = 'client backend' and now() - query_start > interval '5 seconds';

  -- the slowest kinds of statement so far, where pg_stat_statements is installed (Supabase has it)
  begin
    execute $q$
      select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from (
        select left(regexp_replace(query, '\s+', ' ', 'g'), 160) as query, calls,
               round(mean_exec_time::numeric, 1) as mean_ms, round(total_exec_time::numeric) as total_ms
          from pg_stat_statements
         where dbid = (select oid from pg_database where datname = current_database())
           and calls >= 5 and mean_exec_time > 100
           and query !~* '^\s*(create|alter|drop|copy|vacuum|analyze|refresh|set|begin|commit|do|grant)\M'
         order by total_exec_time desc limit 6) x $q$ into v_slow;
  exception when others then
    v_slow := '[]'::jsonb;
  end;

  return jsonb_build_object(
    'ms', jsonb_build_object('snapshot', ms_snapshot, 'heights', ms_heights, 'moments', ms_moments),
    'tables', v_tables,
    'indexes', v_indexes,
    'totals', v_totals,
    'heaviest', v_shapes,
    'slow_statements', v_slow,
    'long_running', v_busy,
    'settings', jsonb_build_object(
      'version', current_setting('server_version'),
      'jit', current_setting('jit'),
      'shared_buffers', pg_size_bytes(current_setting('shared_buffers')),
      'connections', (select count(*) from pg_stat_activity where datname = current_database()),
      'max_connections', current_setting('max_connections')::int),
    'database_bytes', pg_database_size(current_database()),
    -- how often a page was already in memory
    'cache_hit', (select round(blks_hit::numeric / nullif(blks_hit + blks_read, 0), 4) from pg_stat_database where datname = current_database())
  );
end $$;

revoke all on function public.map_doctor(date, double precision, double precision, double precision, double precision) from public, anon;
grant execute on function public.map_doctor(date, double precision, double precision, double precision, double precision) to authenticated;

notify pgrst, 'reload schema';
