-- Imports, faster again: 0069 split big bundles into parts, but on a hosted database (slower than
-- a laptop) a part of 100 pages could still pass the 8 s limit. Two things took half the time:
--
-- 1. The permission checks. Every row an import writes is checked by the row-level rules, which
--    call is_editor() / is_moderator() / has_permission(): about 40 calls a page. They were SQL
--    functions with SECURITY DEFINER and SET search_path, which Postgres can't inline and plans
--    afresh in every statement that calls them (0.1 ms or so a call). As plpgsql they keep their
--    plans for the session: about six times faster. Same rules, same results.
--
-- 2. "A page with a very similar name": the trigram search used pg_trgm's default threshold (0.3)
--    and then threw away everything under 0.6, so on a big site it fetched and re-normalised a few
--    hundred near-misses for each page. It now asks the index for 0.6 and up directly.
--
-- 3. The tally of what each page got (imp_bump, once per fact) is plpgsql too.

create or replace function public.has_permission(p_permission text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (
    select 1 from public.profiles pr
     where pr.id = auth.uid()
       and not pr.suspended
       and (pr.role = 'admin'
            or exists (select 1 from public.role_permissions rp
                        where rp.role = pr.role and rp.permission = p_permission)));
end;
$$;

create or replace function public.is_editor() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return public.has_permission('edit_content');
end;
$$;

create or replace function public.is_moderator() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return public.has_permission('moderate');
end;
$$;

-- pg_trgm's setting has to be known (its library loaded) before a function can carry it
select extensions.similarity('a', 'a');

-- p_skip: pages not to count (the ones this import just made: two pages in one bundle with names
-- alike, "Hotel Gary" and "Hotel Gary Annex", are two pages, not a possible duplicate)
create or replace function public.imp_similar(p_name text, p_kind text, p_skip uuid[]) returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
-- what % means here: the same 0.6 as below, so the index hands back only those
set pg_trgm.similarity_threshold = 0.6
as $$
declare
  v_n text := public.imp_norm_name(p_name);
  v_uid uuid := auth.uid();
  v_all boolean := public.has_permission('view_private');
begin
  if v_n is null then return '[]'::jsonb; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'slug', e.slug, 'name', e.name, 'kind', e.kind) order by sim desc), '[]')
      from (
        select e.*, extensions.similarity(public.imp_norm_name(e.name), v_n) as sim
          from public.entities e
         where public.imp_norm_name(e.name) operator(extensions.%) v_n
           and (p_kind is null or public.kinds_compatible(p_kind, e.kind))
           and not (e.id = any (coalesce(p_skip, '{}')))
           -- the read rule, as imp_find applies it
           and (v_all or not e.is_private or e.created_by = v_uid)
      ) e
     where e.sim >= 0.6
     limit 5);
end;
$$;
revoke all on function public.imp_similar(text, text, uuid[]) from public, anon;
grant execute on function public.imp_similar(text, text, uuid[]) to authenticated;

-- the import's tally (called for every fact): plpgsql keeps its plan, a non-inlined SQL function
-- is planned again on every call
create or replace function public.imp_bump(p_counts jsonb, p_section text, p_what text) returns jsonb
language plpgsql immutable as $$
begin
  return jsonb_set(p_counts, array[p_section],
    coalesce(p_counts -> p_section, '{}'::jsonb) || jsonb_build_object(p_what, coalesce((p_counts -> p_section ->> p_what)::int, 0) + 1));
end;
$$;
