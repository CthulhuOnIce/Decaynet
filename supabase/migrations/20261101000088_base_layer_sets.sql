-- =============================================================================
-- Base layer sets: one layer made of others ("Sanborn 1926, all volumes"), each volume drawn where
-- it has pictures. Nothing is copied: a set lists its members (source_type 'set', members), and
-- the maps draw each one. Its years, area and zooms are its members' unless given.
-- =============================================================================

alter table public.base_layers add column if not exists members text[];

alter table public.base_layers drop constraint if exists base_layers_source_type_check;
alter table public.base_layers add constraint base_layers_source_type_check
  check (source_type in ('xyz', 'wms', 'wmts', 'arcgis', 'tilejson', 'allmaps', 'mapwarper', 'stored', 'set'));

-- a layer has its tiles, a saved book its own, a set its members
alter table public.base_layers drop constraint if exists base_layers_check;
alter table public.base_layers add constraint base_layers_check
  check (source_type = 'stored' or (source_type = 'set' and cardinality(members) > 0) or cardinality(tiles) > 0);

comment on column public.base_layers.members is 'A set''s layers (ids), drawn first to last; null for any other layer.';

-- a layer removed leaves the sets it was in (a set left with none goes too)
create or replace function internal.base_layer_left() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.base_layers set members = array_remove(members, old.id)
   where source_type = 'set' and old.id = any (members) and cardinality(members) > 1;
  delete from public.base_layers where source_type = 'set' and members = array[old.id];
  return old;
end $$;
drop trigger if exists left_sets on public.base_layers;
create trigger left_sets after delete on public.base_layers
  for each row when (old.source_type <> 'set') execute function internal.base_layer_left();

-- the saved sheets over a page's shapes: of layers switched on, or in a set that is (the volumes of
-- a set are often switched off themselves, so only the set is offered)
create or replace function public.sheets_over(p_entity uuid)
returns table (layer_id text, sheet_id uuid, name text, depicts text, max_zoom smallint)
language sql stable set search_path = public, extensions as $$
  select s.layer_id, s.id, s.name, s.depicts, s.max_zoom
    from public.base_layer_sheets s
    join public.base_layers l on l.id = s.layer_id
   where (l.enabled or exists (select 1 from public.base_layers st
                                where st.enabled and st.source_type = 'set' and l.id = any (st.members)))
     and exists (select 1 from public.entity_geometries g
                  where g.entity_id = p_entity and g.role <> 'viewpoint'
                    and st_intersects(g.geom, s.outline))
$$;
