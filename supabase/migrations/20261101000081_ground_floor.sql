-- How the site numbers floors, for spaces raised to their floor in 3D: 1 is the ground floor
-- (as in the US), or 0 is (as in the UK and Europe, and many floor plans), with 1 the floor above.
alter table public.site_settings
  add column if not exists ground_floor smallint not null default 1
    check (ground_floor in (0, 1));
