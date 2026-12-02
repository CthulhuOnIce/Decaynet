-- Two tools for pages that are really one place:
--
-- 1. find_duplicates (Admin → Duplicates): pairs of pages of a kind whose footprints overlap "too
--    much" while both stood. Traced neighbours clip each other all the time (a shared wall drawn a
--    little wide), so a pair counts only when the overlap is a large share of the smaller footprint
--    (default 60%) and they stood together for a large share of the shorter lifespan (default 50%).
--    Pairs marked "not duplicates" are kept in duplicate_dismissals and not listed again.
--
-- 2. merge_relations_and_delete (Edit facts → Danger zone): before deleting a page, move its links
--    (both ways: what it's in, who occupied it, the photos that depict it…) to another page, so two
--    duplicate pages that each had some of the connections end up as one with all of them.

-- ------------------------------------------------------------------ 1. duplicates

create table if not exists public.duplicate_dismissals (
  a uuid not null references public.entities (id) on delete cascade,
  b uuid not null references public.entities (id) on delete cascade,
  dismissed_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (a, b),
  check (a < b)
);
alter table public.duplicate_dismissals enable row level security;
drop policy if exists "record managers see dismissals" on public.duplicate_dismissals;
create policy "record managers see dismissals" on public.duplicate_dismissals for select to authenticated
  using ((select public.has_permission('manage_records')));
drop policy if exists "record managers dismiss" on public.duplicate_dismissals;
create policy "record managers dismiss" on public.duplicate_dismissals for insert to authenticated
  with check ((select public.has_permission('manage_records')));
drop policy if exists "record managers undismiss" on public.duplicate_dismissals;
create policy "record managers undismiss" on public.duplicate_dismissals for delete to authenticated
  using ((select public.has_permission('manage_records')));

/** how much of the shorter of two lifespans they share (1 when either is open-ended: it can't be ruled out) */
create or replace function public.dup_time_share(a daterange, b daterange) returns numeric
language sql immutable as $$
  select case
    when a is null or b is null or not (a && b) then 0
    when lower_inf(a) or upper_inf(a) or lower_inf(b) or upper_inf(b) then 1
    else (upper(a * b) - lower(a * b))::numeric
         / nullif(least(upper(a) - lower(a), upper(b) - lower(b)), 0)
  end
$$;

/** how much of the smaller of two shapes the other covers (0–1); a ring that crosses itself is repaired first */
create or replace function public.dup_overlap(a extensions.geometry, b extensions.geometry) returns numeric
language plpgsql immutable set search_path = public, extensions set client_min_messages = warning as $$
declare
  ga extensions.geometry := a;
  gb extensions.geometry := b;
  small double precision;
begin
  if not extensions.st_isvalid(ga) then ga := extensions.st_collectionextract(extensions.st_makevalid(ga), 3); end if;
  if not extensions.st_isvalid(gb) then gb := extensions.st_collectionextract(extensions.st_makevalid(gb), 3); end if;
  if extensions.st_isempty(ga) or extensions.st_isempty(gb) or not extensions.st_intersects(ga, gb) then return 0; end if;
  small := least(extensions.st_area(ga::extensions.geography), extensions.st_area(gb::extensions.geography));
  if small <= 0 then return 0; end if;
  return (extensions.st_area(extensions.st_intersection(ga, gb)::extensions.geography) / small)::numeric;
exception when others then
  return 0;
end;
$$;

create or replace function public.find_duplicates(
  p_kind text default 'building',
  p_min_area numeric default 0.6,
  p_min_time numeric default 0.5,
  p_limit int default 200,
  p_dismissed boolean default false
)
returns table (
  a_id uuid, a_name text, a_slug text, a_from date, a_to date, a_geom jsonb,
  b_id uuid, b_name text, b_slug text, b_from date, b_to date, b_geom jsonb,
  area_share numeric, time_share numeric, together text, dismissed boolean
)
language plpgsql stable security definer set search_path = public, extensions
-- a hand-traced ring that crosses itself is repaired, not skipped; the validity check's notices aren't wanted
set client_min_messages = warning
as $$
begin
  if not public.has_permission('manage_records') then
    raise exception 'Finding duplicates needs the manage records permission' using errcode = '42501';
  end if;
  return query
  with pairs as (
    -- candidates through the spatial index: two shapes whose boxes meet, of two pages of the kind,
    -- in force at once while both places stood; then how much they really overlap
    select a.entity_id as a, b.entity_id as b, max(public.dup_overlap(a.geom, b.geom)) as share
      from public.entity_geometries a
      join public.entities ea on ea.id = a.entity_id and ea.kind = p_kind
      join public.entity_geometries b on b.geom operator(extensions.&&) a.geom and b.entity_id > a.entity_id
      join public.entities eb on eb.id = b.entity_id and eb.kind = p_kind
     where a.role in ('shape', 'footprint', 'boundary') and b.role in ('shape', 'footprint', 'boundary')
       and extensions.st_geometrytype(a.geom) in ('ST_Polygon', 'ST_MultiPolygon')
       and extensions.st_geometrytype(b.geom) in ('ST_Polygon', 'ST_MultiPolygon')
       and (a.valid is null or b.valid is null or a.valid && b.valid)
       and (ea.lifespan is null or eb.lifespan is null or ea.lifespan && eb.lifespan)
     group by 1, 2
  )
  select ea.id, ea.name, ea.slug, ea.exists_from, ea.exists_to,
         (select extensions.st_asgeojson(extensions.st_union(x.geom), 7)::jsonb from public.entity_geometries x
           where x.entity_id = ea.id and extensions.st_geometrytype(x.geom) in ('ST_Polygon', 'ST_MultiPolygon')),
         eb.id, eb.name, eb.slug, eb.exists_from, eb.exists_to,
         (select extensions.st_asgeojson(extensions.st_union(x.geom), 7)::jsonb from public.entity_geometries x
           where x.entity_id = eb.id and extensions.st_geometrytype(x.geom) in ('ST_Polygon', 'ST_MultiPolygon')),
         round(p.share, 3),
         round(public.dup_time_share(ea.lifespan, eb.lifespan), 3),
         -- the years both stood
         case when ea.lifespan is null or eb.lifespan is null then null
              else concat_ws('–',
                     case when lower_inf(ea.lifespan * eb.lifespan) then '?' else extract(year from lower(ea.lifespan * eb.lifespan))::text end,
                     case when upper_inf(ea.lifespan * eb.lifespan) then '' else extract(year from upper(ea.lifespan * eb.lifespan) - 1)::text end)
         end,
         d.a is not null
    from pairs p
    join public.entities ea on ea.id = p.a
    join public.entities eb on eb.id = p.b
    left join public.duplicate_dismissals d on d.a = p.a and d.b = p.b
   where p.share >= p_min_area
     and public.dup_time_share(ea.lifespan, eb.lifespan) >= p_min_time
     and (p_dismissed or d.a is null)
   order by p.share desc, public.dup_time_share(ea.lifespan, eb.lifespan) desc, ea.name
   limit greatest(1, least(p_limit, 1000));
end;
$$;
revoke all on function public.find_duplicates(text, numeric, numeric, int, boolean) from public, anon;
grant execute on function public.find_duplicates(text, numeric, numeric, int, boolean) to authenticated;

-- ------------------------------------------------------------------ 2. merge relations, then delete

-- Every link to or from p_from moves to p_into, then p_from is deleted. A link the other page
-- already has (the same link type, other end and dates) is dropped rather than doubled, and one
-- between the two pages themselves goes (a page isn't linked to itself). Runs with the caller's
-- rights: editing links needs an editor, deleting the page a moderator or its creator; if the
-- page can't be deleted nothing is moved.
create or replace function public.merge_relations_and_delete(p_from uuid, p_into uuid)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_between int;
  v_doubled int;
  v_out int;
  v_in int;
begin
  if p_from = p_into then raise exception 'Pick another page to move the links to' using errcode = '22023'; end if;
  if not exists (select 1 from public.entities where id = p_into) then
    raise exception 'The page to move the links to wasn''t found' using errcode = '22023';
  end if;

  -- links between the two: would become a page linked to itself
  delete from public.relations
   where (subject_id = p_from and object_id = p_into) or (subject_id = p_into and object_id = p_from);
  get diagnostics v_between = row_count;

  -- links the other page already has
  delete from public.relations r
   where (r.subject_id = p_from and exists (
            select 1 from public.relations x where x.subject_id = p_into and x.predicate = r.predicate and x.object_id = r.object_id
              and x.valid_from is not distinct from r.valid_from and x.valid_to is not distinct from r.valid_to))
      or (r.object_id = p_from and exists (
            select 1 from public.relations x where x.object_id = p_into and x.predicate = r.predicate and x.subject_id = r.subject_id
              and x.valid_from is not distinct from r.valid_from and x.valid_to is not distinct from r.valid_to));
  get diagnostics v_doubled = row_count;

  update public.relations set subject_id = p_into, updated_at = now() where subject_id = p_from;
  get diagnostics v_out = row_count;
  update public.relations set object_id = p_into, updated_at = now() where object_id = p_from;
  get diagnostics v_in = row_count;

  delete from public.entities where id = p_from;
  if not found then
    raise exception 'Only moderators or the person who made the page can delete it' using errcode = '42501';
  end if;
  return jsonb_build_object('moved', v_out + v_in, 'from_it', v_out, 'to_it', v_in, 'already', v_doubled, 'between', v_between);
end;
$$;
revoke all on function public.merge_relations_and_delete(uuid, uuid) from public, anon;
grant execute on function public.merge_relations_and_delete(uuid, uuid) to authenticated;
