-- A page's pictures from above: the base layers now go under its footprint map (a menu and an
-- outline switch). The older gallery (every layer side by side, under "From above") is a setting.
alter table public.site_settings
  add column if not exists from_above_gallery boolean not null default false;
