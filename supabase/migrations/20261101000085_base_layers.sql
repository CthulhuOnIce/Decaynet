-- =============================================================================
-- Decaynet :: 0085 base layers you can edit, and saved books of sheets
--
-- The base layers under every map (aerial photos, fire-insurance maps, plats…) were a list in
-- the code plus a few an admin typed into Site settings. Now they're rows: every one can be
-- edited, switched off or removed, and new ones added from any tile service (XYZ, WMS, WMTS,
-- ArcGIS, TileJSON, Allmaps, Map Warper).
--
-- A layer can also be STORED: a workbench book saved to the site. Its sheets are cut into map
-- tiles in the browser that saved them and kept in the public "layers" bucket
-- (layers/<layer>/<z>/<x>/<y>.webp), with each sheet's outline, alignment and (if kept) the
-- original scan, so the book can be opened in the workbench again.
-- =============================================================================

create table public.base_layers (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  title text not null check (btrim(title) <> ''),
  group_label text,
  -- aerial: a photo from above; map: a drawn map (Sanborn, plat, atlas); other
  category text not null default 'aerial' check (category in ('aerial', 'map', 'other')),
  -- how it was added; 'stored' is a saved book (its tiles are in the layers bucket)
  source_type text not null default 'xyz'
    check (source_type in ('xyz', 'wms', 'wmts', 'arcgis', 'tilejson', 'allmaps', 'mapwarper', 'stored')),
  source_url text,                       -- the address as it was given
  sublayer text,                         -- which layer of a WMS / ArcGIS MapServer
  tiles text[] not null default '{}',    -- tile address templates ({z}/{x}/{y} or {bbox-epsg-3857})
  tile_size smallint not null default 256 check (tile_size in (256, 512)),
  min_zoom smallint not null default 0 check (min_zoom between 0 and 24),
  max_zoom smallint not null default 21 check (max_zoom between 0 and 24),
  bounds double precision[] check (bounds is null or array_length(bounds, 1) = 4),  -- [west, south, east, north]
  areas jsonb check (areas is null or jsonb_typeof(areas) = 'array'),             -- boxes it really has pictures in
  from_year smallint,
  to_year smallint,
  attribution text not null default '',
  note text,
  enabled boolean not null default true,
  sort integer not null default 0,
  source_id uuid references public.sources (id) on delete set null,
  -- bumped when a stored layer's tiles are written, so browsers fetch them again
  version integer not null default 1,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source_type = 'stored' or cardinality(tiles) > 0)
);
create trigger touch before update on public.base_layers for each row execute function internal.touch_updated_at();

create table public.base_layer_sheets (
  id uuid primary key default gen_random_uuid(),
  layer_id text not null references public.base_layers (id) on delete cascade on update cascade,
  name text not null,
  outline extensions.geometry(Polygon, 4326) not null,
  corners jsonb not null,                 -- [[lon,lat] top-left, top-right, bottom-right, bottom-left]
  alignment jsonb,                        -- the workbench's alignment file, to open it again
  depicts text,
  max_zoom smallint not null,
  tiles text[] not null default '{}',     -- the tiles it drew on ('z/x/y')
  tile_bytes bigint not null default 0,
  original_path text,                     -- the scan as it came, in the layers bucket (if kept)
  original_bytes bigint,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (layer_id, name)
);
create index base_layer_sheets_outline_idx on public.base_layer_sheets using gist (outline);

alter table public.base_layers enable row level security;
alter table public.base_layer_sheets enable row level security;
create policy "read base_layers" on public.base_layers for select to anon, authenticated using (true);
create policy "layer managers write base_layers" on public.base_layers for all to authenticated
  using ((select public.has_permission('manage_layers'))) with check ((select public.has_permission('manage_layers')));
create policy "read base_layer_sheets" on public.base_layer_sheets for select to anon, authenticated using (true);
create policy "layer managers write base_layer_sheets" on public.base_layer_sheets for all to authenticated
  using ((select public.has_permission('manage_layers'))) with check ((select public.has_permission('manage_layers')));

-- the permission came out with the old overlays (0011); it's back for base layers
insert into public.permissions (id, label, description, sort)
values ('manage_layers', 'Manage base layers', 'Add, edit and remove base layers (aerials, fire-insurance maps…), and save workbench books as layers.', 50)
on conflict (id) do update set label = excluded.label, description = excluded.description;
insert into public.role_permissions (role, permission)
values ('editor', 'manage_layers'), ('moderator', 'manage_layers')
on conflict do nothing;

-- Storage: tiles and original scans, public to read
insert into storage.buckets (id, name, public) values ('layers', 'layers', true) on conflict (id) do nothing;
create policy "layers public read" on storage.objects for select to anon, authenticated using (bucket_id = 'layers');
create policy "layer managers upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'layers' and (select public.has_permission('manage_layers')));
create policy "layer managers replace" on storage.objects for update to authenticated
  using (bucket_id = 'layers' and (select public.has_permission('manage_layers')));
create policy "layer managers remove" on storage.objects for delete to authenticated
  using (bucket_id = 'layers' and (select public.has_permission('manage_layers')));

-- -----------------------------------------------------------------------------
-- The layers that were built in (src/lib/map/baselayers.ts before this), as rows
-- -----------------------------------------------------------------------------
insert into public.base_layers (id, title, group_label, category, source_type, source_url, tiles, tile_size, max_zoom, bounds, areas, from_year, to_year, attribution, note, sort)
select id, title, grp, 'aerial', st, url, array[tile], ts, mz, b, ar, f, t, attr, note, row_number() over () * 10
  from (values
  ('lake-2026', 'Lake County 2026', 'Lake County, Indiana', 'xyz', 'https://tiles.arcgis.com/tiles/8CXRnvSfSpwdf0R6/arcgis/rest/services/LakeIN2026/MapServer', 'https://tiles.arcgis.com/tiles/8CXRnvSfSpwdf0R6/arcgis/rest/services/LakeIN2026/MapServer/tile/{z}/{y}/{x}', 256, 21, array[-87.54, 41.156, -87.217, 41.716], null::jsonb, 2026, 2026, 'lake', null),
  ('lake-2025', 'Lake County 2025', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN2025/MapServer/tile/{z}/{y}/{x}', 256, 21, array[-87.54, 41.156, -87.217, 41.716], null, 2025, 2025, 'lake', null),
  ('lake-2023', 'Lake County 2023', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeCountyAerial2023/MapServer/tile/{z}/{y}/{x}', 256, 21, array[-87.54, 41.156, -87.217, 41.716], null, 2023, 2023, 'lake', null),
  ('lake-2018', 'Lake County 2018', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN2018/MapServer/tile/{z}/{y}/{x}', 256, 20, array[-87.54, 41.156, -87.217, 41.716], null, 2018, 2018, 'lake', null),
  ('lake-2013', 'Lake County 2013', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN2013/MapServer/tile/{z}/{y}/{x}', 256, 20, array[-87.54, 41.156, -87.217, 41.716], null, 2013, 2013, 'lake', null),
  ('lake-2008', 'Lake County 2008', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN2008/MapServer/tile/{z}/{y}/{x}', 256, 20, array[-87.54, 41.156, -87.217, 41.716], null, 2008, 2008, 'lake', null),
  ('lake-2005', 'Lake County 2005', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN2005/MapServer/tile/{z}/{y}/{x}', 256, 20, array[-87.54, 41.156, -87.217, 41.716], null, 2005, 2005, 'lake', null),
  ('lake-1998', 'Lake County 1998', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN1998/MapServer/tile/{z}/{y}/{x}', 256, 19, array[-87.54, 41.156, -87.217, 41.716], null, 1998, 1998, 'lake', null),
  ('lake-1980', 'Lake County 1980 (black & white)', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN1980/MapServer/tile/{z}/{y}/{x}', 256, 19, array[-87.54, 41.156, -87.217, 41.716], null, 1980, 1980, 'lake', null),
  ('lake-1978', 'Lake County 1978 (black & white)', 'Lake County, Indiana', 'xyz', null, 'https://lcsogis.lakecountyin.org/server/rest/services/Hosted/LakeIN1978/MapServer/tile/{z}/{y}/{x}', 256, 19, array[-87.54, 41.156, -87.217, 41.716], null, 1978, 1978, 'lake', null),
  ('in-current', 'Indiana, newest (2022–2025)', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/Indiana_Current_Imagery/ImageServer', 'igio:Indiana_Current_Imagery', 512, 21, array[-88.3, 37.7, -84.7, 41.95], null, 2022, 2025, 'igio', null),
  ('in-2016', 'Indiana 2016–2019', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/Indiana_2016_2019_Imagery/ImageServer', 'igio:Indiana_2016_2019_Imagery', 512, 21, array[-88.3, 37.7, -84.7, 41.95], null, 2016, 2019, 'igio', null),
  ('in-2011', 'Indiana 2011–2013', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/Indiana_2011_2013_Imagery/ImageServer', 'igio:Indiana_2011_2013_Imagery', 512, 20, array[-88.3, 37.7, -84.7, 41.95], null, 2011, 2013, 'igio', null),
  ('in-2005', 'Indiana 2005', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/Indiana_2005_Imagery/ImageServer', 'igio:Indiana_2005_Imagery', 512, 21, array[-88.3, 37.7, -84.7, 41.95], null, 2005, 2005, 'igio', null),
  ('in-1998', 'Indiana 1998 (black & white)', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/NRCS_1998/ImageServer', 'igio:NRCS_1998', 512, 18, array[-88.3, 37.7, -84.7, 41.95], null, 1998, 1998, 'igio', null),
  ('in-1970s', 'Indiana 1970s (6 counties, black & white)', 'Indiana, statewide', 'arcgis', 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/Indiana_1970s_Imagery/ImageServer', 'igio:Indiana_1970s_Imagery', 512, 19, array[-87.79, 38.39, -86.58, 39.65],
     '[[-87.65,39.222,-87.158,39.639],[-87.671,38.887,-87.227,39.276],[-87.781,38.393,-87.056,38.951],[-87.279,38.89,-86.589,39.205],[-87.291,38.486,-86.874,38.927],[-87.255,39.124,-86.924,39.642]]'::jsonb,
     1970, 1979, 'igio', 'Only Vigo, Sullivan, Knox, Greene, Daviess and Clay counties (1976–1979).'),
  ('usgs', 'USGS (whole US, recent)', 'United States', 'xyz', 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer', 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', 256, 16, null, null, 2020, 2025, 'usgs', null)
  ) v (id, title, grp, st, url, tile0, ts, mz, b, ar, f, t, attr0, note)
  cross join lateral (select
    case when tile0 like 'igio:%'
      then 'https://di-ingov.img.arcgis.com/arcgis/rest/services/DynamicWebMercator/' || substr(tile0, 6) || '/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image'
      else tile0 end as tile,
    case attr0
      when 'lake' then '<a href="https://lakecountyhub-lakeingispro.hub.arcgis.com/" target="_blank" rel="noopener">Lake County, Indiana GIS</a>'
      when 'igio' then '<a href="https://www.indianamap.org/" target="_blank" rel="noopener">IndianaMap</a> / IGIO orthophotos (CC0)'
      else '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS The National Map</a>' end as attr
  ) x
on conflict (id) do nothing;
-- the USGS layer is the fallback: last in its list
update public.base_layers set sort = 100000 where id = 'usgs';

-- The ones an admin added in Site settings (0072), as rows of their own
do $$
declare
  a jsonb;
  i int := 0;
  u text;
  lay text;
  t text;
  base text;
begin
  for a in select value from public.site_settings, jsonb_array_elements(aerial_layers) loop
    i := i + 1;
    u := btrim(coalesce(a ->> 'url', ''));
    lay := nullif(btrim(coalesce(a ->> 'layer', '')), '');
    t := null;
    if u !~ '^https://' or coalesce(btrim(a ->> 'label'), '') = '' then continue; end if;
    if u ~ '\{z\}|\{bbox-epsg-3857\}' then
      t := u;
    elsif u ~* '/(MapServer|ImageServer)/?(\?.*)?$' then
      base := regexp_replace(u, '/?(\?.*)?$', '');
      t := case when base ~* 'ImageServer$'
        then base || '/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image'
        else base || '/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image'
               || coalesce('&layers=show:' || lay, '') end;
    elsif u ~* 'wms' then
      t := split_part(u, '?', 1) || '?service=WMS&request=GetMap&version=1.1.1&layers=' || coalesce(lay, '')
           || '&styles=&format=image/png&transparent=true&srs=EPSG:3857&width=512&height=512&bbox={bbox-epsg-3857}';
    end if;
    if t is null then continue; end if;
    insert into public.base_layers (id, title, group_label, category, source_type, source_url, sublayer, tiles, tile_size, from_year, to_year, attribution, sort)
    values ('site-' || i, a ->> 'label', 'Added for this site', 'aerial',
            case when u ~ '\{z\}|\{bbox' then 'xyz' when u ~* 'Server' then 'arcgis' else 'wms' end,
            u, lay, array[t], case when t like '%{z}%' then 256 else 512 end,
            nullif(a ->> 'from', '')::numeric::smallint,
            coalesce(nullif(a ->> 'to', '')::numeric::smallint, nullif(a ->> 'from', '')::numeric::smallint),
            coalesce(a ->> 'attribution', ''), 500 + i)
    on conflict (id) do nothing;
  end loop;
end $$;
-- they're edited on the Base layers page now
update public.site_settings set aerial_layers = '[]' where aerial_layers <> '[]';

-- -----------------------------------------------------------------------------
-- Which saved sheets show a page: the sheets whose outline meets any shape the page has had
-- -----------------------------------------------------------------------------
create or replace function public.sheets_over(p_entity uuid)
returns table (layer_id text, sheet_id uuid, name text, depicts text, max_zoom smallint)
language sql stable set search_path = public, extensions as $$
  select s.layer_id, s.id, s.name, s.depicts, s.max_zoom
    from public.base_layer_sheets s
    join public.base_layers l on l.id = s.layer_id and l.enabled
   where exists (select 1 from public.entity_geometries g
                  where g.entity_id = p_entity and g.role <> 'viewpoint'
                    and st_intersects(g.geom, s.outline))
$$;
grant execute on function public.sheets_over(uuid) to anon, authenticated;
