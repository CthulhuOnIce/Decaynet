-- A space's Floor as written ("2", "G", "2nd", "B"), not cast to a number: a Floor like "Ground"
-- made building_spaces fail, and the building's page with it. The page reads it (floors.ts).
drop function if exists public.building_spaces(uuid, date);
create function public.building_spaces(p_building uuid, p_at date default current_date)
returns table (
  id uuid, slug text, name text, floor text, unit_label text, geojson jsonb,
  tenants text, present boolean,
  exists_from date, exists_from_precision public.date_precision,
  exists_to date, exists_to_precision public.date_precision,
  in_use boolean
)
language sql stable set search_path = public, extensions as $$
  select s.id, s.slug, public.name_at(s.id, p_at),
         nullif(public.attribute_at(s.id, 'floor', p_at) #>> '{}', ''),
         public.attribute_at(s.id, 'unit_label', p_at) #>> '{}',
         st_asgeojson(public.geometry_at(s.id, p_at), 6)::jsonb,
         public.tenants_at(s.id, p_at),
         s.lifespan @> p_at,
         s.exists_from, s.exists_from_precision, s.exists_to, s.exists_to_precision,
         coalesce((select ls.is_extant and ls.decay_level = 0 and ls.id not in ('under_construction', 'proposed')
                     from public.lifecycle_statuses ls where ls.id = public.status_at(s.id, p_at)), false)
    from public.entities s
   where s.kind = 'space'
     and exists (select 1 from public.relations r
                  where r.subject_id = s.id and r.object_id = p_building and r.predicate = 'part_of')
   order by 3
$$;
grant execute on function public.building_spaces(uuid, date) to anon, authenticated;
