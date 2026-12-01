-- Aerial photo layers an admin adds (Admin → Site settings → Map), offered on the map and in the
-- workbench beside the built-in ones (Indiana's statewide orthophotos, the USGS imagery): a
-- university's scanned and georeferenced old flights, a county's own orthophotos.
-- Each: { label, from, to, url, layer?, attribution? }, where url is an XYZ template, a WMS, or an
-- ArcGIS MapServer / ImageServer address (see src/lib/map/baselayers.ts).

alter table public.site_settings
  add column if not exists aerial_layers jsonb not null default '[]'
    check (jsonb_typeof(aerial_layers) = 'array');
