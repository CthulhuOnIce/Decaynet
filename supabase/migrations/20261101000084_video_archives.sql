-- =============================================================================
-- Decaynet :: 0084 copies of YouTube videos on a video archive
--
-- The Internet Archive often keeps a YouTube page but not its video. So a YouTube
-- link in a source or a linked media item is also looked up on PreserveTube
-- (preservetube.com), which keeps the video itself. Saving there needs a person
-- (it asks for a captcha), so editors get a one-click "Save on PreserveTube"; the
-- background check then finds the copy and keeps its link here. One row a video,
-- however many links point to it.
-- =============================================================================

create table if not exists public.video_archives (
  service text not null default 'preservetube',
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  archive_url text,
  checked_at timestamptz not null default now(),
  error text,
  primary key (service, video_id)
);

alter table public.video_archives enable row level security;
drop policy if exists "read video_archives" on public.video_archives;
create policy "read video_archives" on public.video_archives for select to anon, authenticated using (true);
drop policy if exists "editors write video_archives" on public.video_archives;
create policy "editors write video_archives" on public.video_archives for all to authenticated
  using ((select public.is_editor())) with check ((select public.is_editor()));

comment on table public.video_archives is 'Copies of YouTube videos on a video archive (PreserveTube), found by the background check (see videoArchive.ts).';

-- YouTube links in sources and linked media, for the background check to look up
create or replace function public.youtube_links()
returns table (url text)
language sql stable security definer set search_path = public as $$
  select distinct u from (
    select s.url as u from public.sources s where s.url ~* '^https?://([a-z]+\.)?(youtube\.com|youtu\.be)/'
    union all
    select mi.external_url from public.media_items mi where mi.external_url ~* '^https?://([a-z]+\.)?(youtube\.com|youtu\.be)/'
  ) x
$$;
revoke execute on function public.youtube_links() from public, anon;
grant execute on function public.youtube_links() to authenticated, service_role;
