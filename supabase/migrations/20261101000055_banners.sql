-- =============================================================================
-- Decaynet :: 0055 banners
--
-- Message boxes at the top of a page, like a wiki's {{stub}} or "this article
-- needs citations": an icon, a bold title, a few lines of text and, beside
-- them, an optional box of links ("Shortcuts", "See also").
--
--   banner_templates  reusable banners (stub, unsourced, …) any page can use;
--                     moderators keep the library
--   page_banners      a banner on one page: a template (with an optional note
--                     for this page: "the 1950s", "since the 2008 fire"), or
--                     one written just for that page
--
-- Article text can also place a template where it's written, as {{stub}} or
-- {{unsourced|the 1950s}} on a line of its own.
-- =============================================================================

create table public.banner_templates (
  id text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  label text not null,
  description text,
  -- the stripe down its side: notice (blue), content (orange), style (yellow),
  -- warning (red), success (green), info (grey), history (purple)
  tone text not null default 'notice'
    check (tone in ('notice', 'content', 'style', 'warning', 'success', 'info', 'history')),
  icon text check (char_length(icon) <= 16),
  title text,                        -- inline markdown
  -- markdown. Filled in for each page: {{page}} (its name), {{since}} (when the banner went up)
  -- and {{note}} (the page's note, in brackets; a template without {{note}} shows it on a line of its own)
  body text not null default '',
  links_title text,                  -- the side box's heading
  links jsonb not null default '[]'  -- [{ "label": "…", "href": "…" }]
    check (jsonb_typeof(links) = 'array'),
  sort int not null default 0,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger touch before update on public.banner_templates for each row execute function internal.touch_updated_at();

create table public.page_banners (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete cascade,
  template_id text references public.banner_templates (id) on delete cascade on update cascade,
  -- a page's own banner (no template), or what it changes about the template's
  tone text check (tone in ('notice', 'content', 'style', 'warning', 'success', 'info', 'history')),
  icon text check (char_length(icon) <= 16),
  title text,
  body text,
  note text,                         -- shown as {{note}} in the template's text
  links_title text,
  links jsonb check (links is null or jsonb_typeof(links) = 'array'),
  sort int not null default 0,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint page_banner_has_words check (template_id is not null or coalesce(nullif(title, ''), nullif(body, '')) is not null)
);
create index page_banners_entity_idx on public.page_banners (entity_id, sort);
-- one of each template on a page
create unique index page_banners_one_template on public.page_banners (entity_id, template_id) where template_id is not null;
create trigger touch before update on public.page_banners for each row execute function internal.touch_updated_at();
create trigger log_change after insert or update or delete on public.page_banners
  for each row execute function internal.log_change();

alter table public.banner_templates enable row level security;
create policy "read banner_templates" on public.banner_templates for select to anon, authenticated using (true);
create policy "moderators write banner_templates" on public.banner_templates for all to authenticated
  using ((select public.is_moderator())) with check ((select public.is_moderator()));

-- like a wiki: any contributor can put a banner up or take it down (the change log keeps who)
alter table public.page_banners enable row level security;
create policy "read visible page_banners" on public.page_banners for select to anon, authenticated
  using ((select public.has_permission('view_private')) or not public.entity_hidden(entity_id));
create policy "contributors insert page_banners" on public.page_banners for insert to authenticated
  with check ((select public.is_editor()));
create policy "contributors update page_banners" on public.page_banners for update to authenticated
  using ((select public.is_editor())) with check ((select public.is_editor()));
create policy "contributors delete page_banners" on public.page_banners for delete to authenticated
  using ((select public.is_editor()));

grant select on public.banner_templates, public.page_banners to anon, authenticated;
grant insert, update, delete on public.banner_templates, public.page_banners to authenticated;

-- A starter library; edit or remove any of them in Admin › Banners
insert into public.banner_templates (id, label, description, tone, icon, title, body, sort) values
  ('stub', 'Stub', 'Too short to be more than a start', 'notice', '🌰',
   'This page is a stub.',
   'It''s too short to tell more than the basics about {{page}}. You can help by adding what you know, with a source.', 10),
  ('unsourced', 'Needs sources', 'Facts or text without citations', 'content', '📚',
   'This page needs sources.',
   'Some of what it says isn''t cited yet{{note}}. Add a source to the facts, or a citation in the text; claims without one may be removed.', 20),
  ('under-construction', 'Being written', 'Someone is working on it right now', 'info', '🛠️',
   'This page is being written.',
   'Expect it to change, and to be incomplete for a while{{note}}.', 30),
  ('disputed', 'Disputed', 'Sources disagree, or a fact is in doubt', 'warning', '⚠️',
   'The accuracy of this page is disputed.',
   'Sources disagree about some of it{{note}}. See the facts and their confidence marks before relying on it.', 40),
  ('speculative', 'Speculative', 'Reconstructed or guessed from indirect evidence', 'style', '🔍',
   'Parts of this page are reconstructed.',
   'Dates or shapes are inferred from indirect evidence (maps, photos, directories) rather than recorded directly{{note}}.', 50),
  ('needs-photos', 'Needs photos', 'No images yet', 'info', '📷',
   'This page has no photos yet.',
   'Have a photo of {{page}}, from any year? Add it as media, or send a tip.', 60),
  ('cleanup', 'Needs cleanup', 'Structure, duplicates or wording to fix', 'style', '🧹',
   'This page needs cleaning up.',
   'It may have duplicate facts, a messy timeline or text that needs tidying{{note}}.', 70),
  ('researched-by-agent', 'Researched by an agent', 'Drafted by an automated research run; to be checked by a person', 'history', '🤖',
   'This page was drafted by automated research.',
   'Its text and facts were gathered by an automated research run{{note}} and haven''t been checked by a person yet. Check the sources before relying on it.', 80)
on conflict (id) do nothing;
