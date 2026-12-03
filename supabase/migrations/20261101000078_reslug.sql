-- Changing a page's address (its slug), from Edit facts → Danger zone, without breaking links.
--  - slug_redirects keeps each old address and the page it now belongs to: /e/<old> redirects to
--    the page, an import (or a link) naming a page by its old slug still finds it.
--  - reslug_entity changes it: moderators, or the person who made the page (as for deleting it).
--    An old address another page had is taken over (the new owner wins); taking back one of the
--    page's own old addresses just removes that redirect.
--  - slug_target answers "where did this address go?" for anyone who may see the page.

create table if not exists public.slug_redirects (
  old_slug text primary key check (old_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  entity_id uuid not null references public.entities (id) on delete cascade,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists slug_redirects_entity_idx on public.slug_redirects (entity_id);
alter table public.slug_redirects enable row level security;
drop policy if exists "read redirects of visible pages" on public.slug_redirects;
create policy "read redirects of visible pages" on public.slug_redirects for select to anon, authenticated
  using (public.entity_visible(entity_id));
-- written only by reslug_entity (below)

create or replace function public.slug_target(p_slug text) returns text
language sql stable security invoker set search_path = public as $$
  select e.slug from public.slug_redirects r join public.entities e on e.id = r.entity_id
   where r.old_slug = lower(btrim(p_slug))
$$;
grant execute on function public.slug_target(text) to anon, authenticated;

create or replace function public.reslug_entity(p_id uuid, p_slug text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_new text := lower(btrim(coalesce(p_slug, '')));
  v_old text;
  v_creator uuid;
begin
  select slug, created_by into v_old, v_creator from public.entities where id = p_id;
  if v_old is null then raise exception 'No such page' using errcode = '22023'; end if;
  -- (a page with no recorded creator is a moderator's to change)
  if not (public.is_moderator() or coalesce(v_creator = auth.uid() and public.is_editor(), false)) then
    raise exception 'Only moderators or the person who made the page can change its address' using errcode = '42501';
  end if;
  if v_new !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(v_new) > 120 then
    raise exception 'An address is lower-case letters and numbers, with single dashes between words (palace-theater-1925)' using errcode = '22023';
  end if;
  if v_new = v_old then return v_new; end if;
  if exists (select 1 from public.entities where slug = v_new) then
    raise exception 'Another page already has the address /e/%', v_new using errcode = '22023';
  end if;
  -- the new address is no one's old one any more (this page's own, or another's)
  delete from public.slug_redirects where old_slug = v_new;
  update public.entities set slug = v_new, updated_at = now() where id = p_id;
  insert into public.slug_redirects (old_slug, entity_id) values (v_old, p_id)
  on conflict (old_slug) do update set entity_id = excluded.entity_id, created_by = auth.uid(), created_at = now();
  return v_new;
end;
$$;
revoke all on function public.reslug_entity(uuid, text) from public, anon;
grant execute on function public.reslug_entity(uuid, text) to authenticated;

-- finding a page (imports, links): by an old address too (as in 0069 otherwise)
create or replace function public.imp_find(p_ref text, p_kinds text[] default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_ref text := btrim(coalesce(p_ref, ''));
  v_id uuid;
  v_n text := public.imp_norm_name(p_ref);
  v_hits jsonb;
  v_uid uuid := auth.uid();
  v_all boolean := public.has_permission('view_private');
begin
  if v_ref = '' then return null; end if;
  if v_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select id into v_id from public.entities where id = v_ref::uuid and (v_all or not is_private or created_by = v_uid);
    if found then return jsonb_build_object('id', v_id, 'by', 'id'); end if;
  end if;
  v_ref := regexp_replace(v_ref, '^(https?://[^/]+)?/e/([^/?#]+).*$', '\2');
  select id into v_id from public.entities where slug = lower(v_ref) and (v_all or not is_private or created_by = v_uid);
  if found then return jsonb_build_object('id', v_id, 'by', 'slug'); end if;
  -- an address the page had before it was renamed
  select e.id into v_id from public.slug_redirects r join public.entities e on e.id = r.entity_id
   where r.old_slug = lower(v_ref) and (v_all or not e.is_private or e.created_by = v_uid);
  if found then return jsonb_build_object('id', v_id, 'by', 'slug'); end if;
  if v_n is null then return null; end if;
  -- by any name it has had (through the indexes on the normalised names)
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'slug', e.slug, 'name', e.name, 'kind', e.kind) order by e.name), '[]')
    into v_hits
    from public.entities e
   where e.id in (select x.id from public.entities x where public.imp_norm_name(x.name) = v_n
                  union
                  select n.entity_id from public.entity_names n where public.imp_norm_name(n.name) = v_n)
     and (v_all or not e.is_private or e.created_by = v_uid)
     and (p_kinds is null or exists (select 1 from unnest(p_kinds) k where public.kinds_compatible(k, e.kind)));
  if jsonb_array_length(v_hits) = 1 then
    return jsonb_build_object('id', v_hits -> 0 ->> 'id', 'by', 'name');
  elsif jsonb_array_length(v_hits) > 1 then
    -- one of exactly the kind asked for wins
    if p_kinds is not null then
      select coalesce(jsonb_agg(h), '[]') into v_hits from jsonb_array_elements(v_hits) h where h ->> 'kind' = any (p_kinds);
      if jsonb_array_length(v_hits) = 1 then return jsonb_build_object('id', v_hits -> 0 ->> 'id', 'by', 'name'); end if;
      if jsonb_array_length(v_hits) = 0 then return null; end if;
    end if;
    return jsonb_build_object('ambiguous', v_hits);
  end if;
  return null;
end;
$$;
revoke all on function public.imp_find(text, text[]) from public, anon;
grant execute on function public.imp_find(text, text[]) to authenticated;

alter function public.reslug_entity(uuid, text) set jit = off;
