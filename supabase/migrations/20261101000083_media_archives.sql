-- =============================================================================
-- Decaynet :: 0083 archived copies of linked media
--
-- A photo (or other media) added as a link to someone else's site is saved to the
-- Internet Archive in the background, like source links (0029), and the site shows
-- the archived copy when the original stops loading.
--
--   media_archives.link        the link that was archived (a changed link is redone)
--   media_archives.archive_url the snapshot (https://web.archive.org/web/<time>/<link>)
--   media_archives.checked_at  last attempt (the background sweep retries daily)
--   media_archives.error       why the last attempt didn't work
--
-- Kept apart from media_items so the archiving doesn't show up as edits in the
-- page's history. Uses site_settings.archive_sources (on by default).
-- =============================================================================

create table if not exists public.media_archives (
  entity_id uuid primary key references public.media_items (entity_id) on delete cascade,
  link text not null,
  archive_url text,
  checked_at timestamptz not null default now(),
  error text
);
create index if not exists media_archives_link_idx on public.media_archives (link);
create index if not exists media_items_external_url_idx on public.media_items (external_url) where external_url is not null;

alter table public.media_archives enable row level security;
drop policy if exists "read media_archives" on public.media_archives;
create policy "read media_archives" on public.media_archives for select to anon, authenticated using (true);
drop policy if exists "editors write media_archives" on public.media_archives;
create policy "editors write media_archives" on public.media_archives for all to authenticated
  using ((select public.is_editor())) with check ((select public.is_editor()));

comment on table public.media_archives is 'Internet Archive copies of media added as links (see archive.ts).';

-- Linked media still to archive: never tried, its link changed since, or it failed over a day ago.
create or replace function public.media_to_archive(p_limit int default 10)
returns table (entity_id uuid, external_url text)
language sql stable security definer set search_path = public as $$
  select mi.entity_id, mi.external_url
    from public.media_items mi
    left join public.media_archives ma on ma.entity_id = mi.entity_id
   where mi.external_url is not null and mi.storage_path is null
     and (ma.entity_id is null
          or ma.link is distinct from mi.external_url
          or (ma.archive_url is null and ma.checked_at < now() - interval '1 day'))
   order by ma.checked_at nulls first
   limit greatest(1, least(p_limit, 100))
$$;
revoke execute on function public.media_to_archive(int) from public, anon;
grant execute on function public.media_to_archive(int) to authenticated, service_role;

comment on column public.site_settings.archive_sources is 'Save source links and linked media to the Internet Archive automatically.';
