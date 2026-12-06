-- Vitro: photos placed in a 3D model of the city as it stood.
--
-- 1. Heights for the 3D model. A building's height as of a date: its Height fact (feet), or else its
--    Floors times a storey height (Site settings, default 12 ft), or else one storey. Facts are dated,
--    so the model changes as buildings go up, gain floors or come down.
-- 2. The camera a photo was taken from, as a fact media pages have ("Camera (Vitro)"): where it
--    stood (lon, lat, height above the ground in metres), which way it looked (heading clockwise from
--    north, pitch up from level, roll) and its vertical field of view; `indoors` when it was placed
--    in a space (only roughly right). Just the camera: the scene is rebuilt from the model of the
--    photo's year, and the points it was placed by aren't kept.

alter table public.site_settings
  add column if not exists storey_height_ft numeric not null default 12
    check (storey_height_ft > 0 and storey_height_ft < 100);

-- a fact whose value is a structured camera
alter table public.attribute_keys drop constraint if exists attribute_keys_value_type_check;
alter table public.attribute_keys add constraint attribute_keys_value_type_check
  check (value_type in ('text', 'number', 'year', 'url', 'boolean', 'camera'));

insert into public.attribute_keys (id, label, value_type, unit, applies_to, sort)
values ('camera', 'Camera (Vitro)', 'camera', null, array['media'], 900)
on conflict (id) do update set value_type = 'camera', applies_to = array['media'];

-- the number in a fact's value ("45", 45, "45 ft")
create or replace function public.fact_number(v jsonb) returns numeric
language sql immutable as $$
  select nullif(substring(coalesce(v #>> '{}', '') from '[0-9]+(?:\.[0-9]+)?'), '')::numeric
$$;

/** Each page's height in metres as of a date (with what it came from): for the 3D model. */
create or replace function public.building_heights(p_at date, p_ids uuid[])
returns table (id uuid, height_m real, floors numeric, basis text)
language sql stable security invoker set search_path = public as $$
  with s as (select coalesce((select storey_height_ft from public.site_settings limit 1), 12) as storey_ft),
  ids as (select distinct unnest(p_ids) as id)
  select ids.id,
         (coalesce(h.ft, f.n * s.storey_ft, s.storey_ft) * 0.3048)::real,
         f.n,
         case when h.ft is not null then 'height' when f.n is not null then 'floors' else 'default' end
    from ids
    cross join s
    left join lateral (
      select public.fact_number(a.value) as ft from public.entity_attributes a
       where a.entity_id = ids.id and a.key = 'height' and public.fact_number(a.value) > 0
         and (a.valid is null or a.valid @> p_at)
       order by a.valid_from desc nulls last limit 1) h on true
    left join lateral (
      select public.fact_number(a.value) as n from public.entity_attributes a
       where a.entity_id = ids.id and a.key = 'floors' and public.fact_number(a.value) > 0
         and (a.valid is null or a.valid @> p_at)
       order by a.valid_from desc nulls last limit 1) f on true
$$;
grant execute on function public.building_heights(date, uuid[]) to anon, authenticated;
