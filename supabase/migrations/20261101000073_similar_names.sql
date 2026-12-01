-- "A page with a very similar name": two fixes.
--
-- 1. It returned every match, not the 5 closest: the limit applied to the one row the list was
--    gathered into. For "448 Connecticut Street" on a site with a page for every house on the
--    street, that was a thousand candidates in the report, for each such page.
-- 2. Names that differ in their numbers are different places, not a possible duplicate:
--    "448 Connecticut Street" and "446 Connecticut Street", "Fire Station No. 3" and "No. 4".

-- every number in a name, in order
create or replace function public.imp_numbers(p text) returns text[]
language sql immutable parallel safe as $$
  select coalesce(array(select m[1] from regexp_matches(coalesce(p, ''), '(\d+)', 'g') m), '{}')
$$;

-- pg_trgm's setting has to be known (its library loaded) before a function can carry it
select extensions.similarity('a', 'a');

create or replace function public.imp_similar(p_name text, p_kind text, p_skip uuid[]) returns jsonb
language plpgsql stable security definer
set search_path = public, extensions
set pg_trgm.similarity_threshold = 0.6
as $$
declare
  v_n text := public.imp_norm_name(p_name);
  v_nums text[] := public.imp_numbers(public.imp_norm_name(p_name));
  v_uid uuid := auth.uid();
  v_all boolean := public.has_permission('view_private');
begin
  if v_n is null then return '[]'::jsonb; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'kind', c.kind) order by c.sim desc), '[]')
      from (
        select e.id, e.slug, e.name, e.kind, e.sim
          from (
            select x.id, x.slug, x.name, x.kind, public.imp_norm_name(x.name) as nn, extensions.similarity(public.imp_norm_name(x.name), v_n) as sim
              from public.entities x
             where public.imp_norm_name(x.name) operator(extensions.%) v_n
               and (p_kind is null or public.kinds_compatible(p_kind, x.kind))
               and not (x.id = any (coalesce(p_skip, '{}')))
               -- the read rule, as imp_find applies it
               and (v_all or not x.is_private or x.created_by = v_uid)
          ) e
         where e.sim >= 0.6
           -- other numbers, another place (a name without any is still compared)
           and (cardinality(v_nums) = 0 or cardinality(public.imp_numbers(e.nn)) = 0 or public.imp_numbers(e.nn) = v_nums)
         order by e.sim desc
         limit 5
      ) c);
end;
$$;
revoke all on function public.imp_similar(text, text, uuid[]) from public, anon;
grant execute on function public.imp_similar(text, text, uuid[]) to authenticated;
