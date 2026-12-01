-- Records without a source, for admins. Every edit in Records was cited to the source picked in
-- its context bar (or skipped without one). An admin may now leave it empty: the edits are made
-- uncited (and Maintenance lists them as uncited, as any other). Everyone else still picks one.
-- internal.rec_item as in 0049, with the admin let through at the two places it asked for a source.

create or replace function internal.rec_item(p_item jsonb, p_ctx jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_field text := p_item ->> 'field';
  f jsonb := internal.rec_field(p_item ->> 'field');
  v_op text := coalesce(p_item ->> 'op', 'set');
  v_mode text := coalesce(p_item ->> 'mode', p_ctx ->> 'mode', 'seen');
  v_at date := coalesce(p_item ->> 'at', p_ctx ->> 'at')::date;
  v_at_p public.date_precision := coalesce(p_item ->> 'at_p', p_ctx ->> 'at_p', 'year')::public.date_precision;
  v_to date := (case when p_item ? 'at' then p_item ->> 'to' else coalesce(p_item ->> 'to', p_ctx ->> 'to') end)::date;
  v_to_p public.date_precision := coalesce(case when p_item ? 'at' then p_item ->> 'to_p' else coalesce(p_item ->> 'to_p', p_ctx ->> 'to_p') end, 'year')::public.date_precision;
  v_src uuid := (case when p_item ? 'source_id' then p_item ->> 'source_id' else p_ctx ->> 'source_id' end)::uuid;
  v_detail text := nullif(btrim(case when p_item ? 'source_id' then p_item ->> 'source_detail' else coalesce(p_item ->> 'source_detail', p_ctx ->> 'source_detail') end), '');
  v_conf public.confidence_level := coalesce(p_item ->> 'confidence', p_ctx ->> 'confidence', 'probable')::public.confidence_level;
  v_conflict text := coalesce(p_item ->> 'conflict', p_ctx ->> 'conflict', 'skip');
  v_note text := nullif(btrim(coalesce(p_item ->> 'note', p_ctx ->> 'note', '')), '');
  v_entity uuid := (p_item ->> 'entity')::uuid;
  e public.entities;
  v_value jsonb;
  v_rows jsonb;
  r jsonb;
  s jsonb;          -- a row with the same value
  s2 jsonb;
  x jsonb;
  cs_lo date; cs_hi date; ce_lo date; ce_hi date;
  v_explicit boolean;
  v_targets jsonb := '[]';   -- rows to keep out of the window: [{row, kind}]
  v_blockers jsonb;          -- rows that stop a gap being bridged
  v_kind text;
  v_hurts jsonb := '[]';
  v_steps jsonb := '[]';
  v_out jsonb;
  v_new uuid;
  v_new_to date; v_new_to_p public.date_precision;
  v_lbl text;
  v_when text;
  v_bridge boolean;
  v_dispute boolean := false;
  v_srcname text;
  -- an admin may work without a source (the edits are uncited)
  v_admin boolean := exists (select 1 from public.profiles pr where pr.id = auth.uid() and pr.role = 'admin' and not pr.suspended);
begin
  v_out := jsonb_build_object('entity', v_entity, 'field', v_field, 'op', v_op, 'mode', v_mode);
  select * into e from public.entities where id = v_entity;
  if not found then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'no such page');
  end if;
  v_out := v_out || jsonb_build_object('name', e.name, 'slug', e.slug, 'kind', e.kind);
  if v_op not in ('set', 'add', 'remove') then
    raise exception 'Unknown change “%”', v_op using errcode = '22023';
  end if;
  if v_mode not in ('seen', 'starting', 'only', 'correct') then
    raise exception 'Unknown way to date a change “%”', v_mode using errcode = '22023';
  end if;
  if v_at is null then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'no year: set one in the context bar');
  end if;
  if v_op = 'add' and not (f ->> 'multi')::boolean then
    v_op := 'set';
  end if;
  v_value := internal.rec_norm(f, p_item -> 'value');
  if v_value is null and v_op <> 'remove' then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'nothing to set it to');
  end if;
  if v_mode = 'only' and v_to is null then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', '“only” needs an end year');
  end if;
  if v_mode = 'starting' then
    v_to := null;
  end if;
  if v_to is not null and public.precision_start(v_to, v_to_p) < public.precision_start(v_at, v_at_p) then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'the range ends before it starts');
  end if;
  if v_src is null and v_mode <> 'correct' and not v_admin then
    return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'no source: pick the source you''re working from');
  end if;
  v_srcname := (select title from public.sources where id = v_src);

  cs_lo := public.precision_start(v_at, v_at_p);
  cs_hi := public.precision_end(v_at, v_at_p);
  if v_to is not null then
    ce_lo := public.precision_start(v_to, v_to_p);
    ce_hi := public.precision_end(v_to, v_to_p);
  end if;
  v_when := internal.rec_span(v_at, v_at_p, coalesce(v_to, v_at), case when v_to is null then v_at_p else v_to_p end);
  v_lbl := internal.rec_value_label(f, v_value, v_at);
  v_out := v_out || jsonb_build_object('value_label', v_lbl, 'when', v_when);

  -- not there then: say so rather than give a page facts outside its life
  if v_op <> 'remove' and e.lifespan is not null
     and not (e.lifespan && daterange(cs_lo, coalesce(ce_hi, cs_hi), '[)')) then
    return v_out || jsonb_build_object('outcome', 'skipped',
      'reason', 'not there in ' || v_when || ' (' || internal.rec_span(e.exists_from, e.exists_from_precision, e.exists_to, e.exists_to_precision) || ')');
  end if;

  v_rows := internal.rec_rows(f, v_entity);

  -- ---- remove: keep this value (or any value) out of the window ----
  if v_op = 'remove' then
    if v_mode = 'correct' then
      -- a row that shouldn't be there at all
      for r in select value from jsonb_array_elements(v_rows) loop
        if (v_value is null or r -> 'v' = v_value) and (r ->> 'lo')::date < cs_hi and (r ->> 'hi')::date > cs_lo then
          execute format('delete from public.%I where id = $1', f ->> 'tbl') using (r ->> 'id')::uuid;
          v_steps := v_steps || to_jsonb('removed ' || internal.rec_value_label(f, r -> 'v', v_at) || ' (' || internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ')');
        end if;
      end loop;
    else
      v_explicit := v_to is not null;
      for r in select value from jsonb_array_elements(v_rows) loop
        if v_value is null or r -> 'v' = v_value then
          v_kind := internal.rec_cut_kind(r, cs_lo, cs_hi, ce_lo, ce_hi, v_explicit);
          if v_kind <> 'fine' then
            v_targets := v_targets || jsonb_build_object('row', r, 'kind', v_kind);
          end if;
        end if;
      end loop;
    end if;
  elsif v_mode = 'correct' then
    -- ---- correct: the row in force then gets the right value; no new history ----
    select value into r from jsonb_array_elements(v_rows) value
     where (value ->> 'lo')::date < cs_hi and (value ->> 'hi')::date > cs_lo
       and (v_op = 'set' or value -> 'v' = v_value)
     order by (value ->> 'lo')::date desc limit 1;
    if r is not null and r -> 'v' = v_value then
      return v_out || jsonb_build_object('outcome', 'already', 'steps', '[]'::jsonb);
    elsif r is not null then
      perform internal.rec_set_value(f, (r ->> 'id')::uuid, v_value);
      return v_out || jsonb_build_object('outcome', 'changed', 'steps',
        jsonb_build_array('corrected ' || internal.rec_value_label(f, r -> 'v', v_at) || ' → ' || v_lbl || ' (' ||
          internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ')'));
    elsif v_src is null and not v_admin then
      return v_out || jsonb_build_object('outcome', 'skipped', 'reason', 'nothing recorded in ' || v_when || ' to correct; pick a source to add it');
    end if;
    v_mode := 'seen';
  end if;

  if v_op <> 'remove' then
    -- the same value, overlapping the window (or each end of a range)
    select value into s from jsonb_array_elements(v_rows) value
     where value -> 'v' = v_value
       and (value ->> 'lo')::date < cs_hi and (value ->> 'hi')::date > cs_lo
       and (v_mode = 'starting' or ce_lo is null or ((value ->> 'lo')::date < ce_hi and (value ->> 'hi')::date > ce_lo))
     order by (value ->> 'lo')::date limit 1;

    if s is not null then
      -- ---- already so: cite it if it has no source ----
      if s ->> 'src' is null and v_src is not null then
        execute format('update public.%I set source_id = $2, source_detail = $3 where id = $1', f ->> 'tbl')
          using (s ->> 'id')::uuid, v_src, v_detail;
        v_out := v_out || jsonb_build_object('outcome', 'cited', 'steps',
          jsonb_build_array('cited ' || coalesce(v_srcname, 'the source') || ' on ' || v_lbl || ' (' ||
            internal.rec_span((s->>'f')::date, (s->>'fp')::public.date_precision, (s->>'t')::date, (s->>'tp')::public.date_precision) || ')'));
      else
        v_out := v_out || jsonb_build_object('outcome', 'already', 'steps', '[]'::jsonb);
      end if;
      if v_op = 'add' or v_mode = 'starting' then
        return v_out;
      end if;
      -- a set: something else overlapping the window too is cut back (below)
      v_explicit := true;
      if ce_lo is null then ce_lo := cs_lo; ce_hi := cs_hi; end if;
      for r in select value from jsonb_array_elements(v_rows) loop
        if r -> 'v' <> v_value then
          v_kind := internal.rec_cut_kind(r, cs_lo, cs_hi, ce_lo, ce_hi, false);
          if v_kind = 'delete' then
            v_targets := v_targets || jsonb_build_object('row', r, 'kind', v_kind);
          end if;
        end if;
      end loop;
      if jsonb_array_length(v_targets) = 0 then
        return v_out;
      end if;
      v_steps := coalesce(v_out -> 'steps', '[]');
    else
      v_steps := '[]';
      if v_mode = 'starting' then
        -- something else starting that same year is this change, recorded differently
        select value into x from jsonb_array_elements(v_rows) value
         where value -> 'v' <> v_value and value ->> 'f' is not null
           and (value ->> 'lo')::date >= cs_lo and (value ->> 'lo')::date < cs_hi
           and v_op = 'set'
         order by (value ->> 'lo')::date limit 1;
        if x is not null then
          if internal.rec_cut_hurts(x, 'delete', v_src) and v_conflict <> 'trim' then
            return v_out || jsonb_build_object('outcome', 'conflict',
              'reason', 'it''s recorded as ' || internal.rec_value_label(f, x -> 'v', v_at) || ' from ' ||
                internal.rec_span((x->>'f')::date, (x->>'fp')::public.date_precision, (x->>'t')::date, (x->>'tp')::public.date_precision) ||
                ', cited to ' || coalesce((select title from public.sources where id = (x ->> 'src')::uuid), 'another source'));
          end if;
          perform internal.rec_set_value(f, (x ->> 'id')::uuid, v_value);
          if x ->> 'src' is null then
            execute format('update public.%I set source_id = $2, source_detail = $3 where id = $1', f ->> 'tbl')
              using (x ->> 'id')::uuid, v_src, v_detail;
          end if;
          return v_out || jsonb_build_object('outcome', 'changed', 'steps',
            jsonb_build_array('changed ' || internal.rec_value_label(f, x -> 'v', v_at) || ' → ' || v_lbl || ' (' ||
              internal.rec_span((x->>'f')::date, (x->>'fp')::public.date_precision, (x->>'t')::date, (x->>'tp')::public.date_precision) || ')'));
        end if;
        -- up to the next recorded change
        select value into x from jsonb_array_elements(v_rows) value
         where (value ->> 'lo')::date >= cs_hi and (v_op = 'set' or value -> 'v' = v_value)
         order by (value ->> 'lo')::date limit 1;
        v_new_to := (x ->> 'f')::date;
        v_new_to_p := coalesce((x ->> 'fp')::public.date_precision, 'year');
        if x is not null then
          ce_lo := (x ->> 'lo')::date;
          ce_hi := public.precision_end(v_new_to, v_new_to_p);
        end if;
        v_explicit := false;
        v_new := null;
      else
        if v_mode = 'seen' and v_to is null and v_op = 'set' then
          -- something else recorded from this same year, from this source (or none): the same
          -- sighting, entered wrong. Correct it rather than add a second record beside it
          select value into x from jsonb_array_elements(v_rows) value
           where value -> 'v' <> v_value and value ->> 'f' is not null
             and (value ->> 'lo')::date >= cs_lo and (value ->> 'lo')::date < cs_hi
             and (value ->> 'src' is null or (value ->> 'src')::uuid = v_src)
           order by (value ->> 'lo')::date limit 1;
          if x is not null then
            perform internal.rec_set_value(f, (x ->> 'id')::uuid, v_value);
            if x ->> 'src' is null then
              execute format('update public.%I set source_id = $2, source_detail = $3 where id = $1', f ->> 'tbl')
                using (x ->> 'id')::uuid, v_src, v_detail;
            end if;
            return v_out || jsonb_build_object('outcome', 'changed', 'steps',
              jsonb_build_array('corrected ' || internal.rec_value_label(f, x -> 'v', v_at) || ' → ' || v_lbl || ' (' ||
                internal.rec_span((x->>'f')::date, (x->>'fp')::public.date_precision, (x->>'t')::date, (x->>'tp')::public.date_precision) || ')'));
          end if;
        end if;
        -- seen / only: widen a neighbour with the same value when nothing else comes between
        v_bridge := v_mode = 'seen';
        v_blockers := (select coalesce(jsonb_agg(value), '[]') from jsonb_array_elements(v_rows) value
                        where value -> 'v' <> v_value and f ->> 'tbl' <> 'entity_tags');
        -- before: the latest same-valued row ending before the window ends
        select value into s from jsonb_array_elements(v_rows) value
         where value -> 'v' = v_value and (value ->> 'lo')::date < cs_lo and (value ->> 'hi')::date <= coalesce(ce_lo, cs_lo)
         order by (value ->> 'hi')::date desc limit 1;
        if s is not null and not ((s ->> 'hi')::date >= cs_lo or (v_bridge and not exists (
              select 1 from jsonb_array_elements(v_blockers) b
               where (b ->> 'lo')::date < cs_lo and (b ->> 'hi')::date > (s ->> 'hi')::date))) then
          s := null;
        end if;
        -- after: the earliest same-valued row starting after the window
        select value into s2 from jsonb_array_elements(v_rows) value
         where value -> 'v' = v_value and (value ->> 'lo')::date >= cs_hi and (value ->> 'hi')::date > coalesce(ce_hi, cs_hi)
         order by (value ->> 'lo')::date limit 1;
        if s2 is not null and not ((s2 ->> 'lo')::date <= coalesce(ce_hi, cs_hi) or (v_bridge and not exists (
              select 1 from jsonb_array_elements(v_blockers) b
               where (b ->> 'lo')::date < (s2 ->> 'lo')::date and (b ->> 'hi')::date > coalesce(ce_lo, cs_lo)))) then
          s2 := null;
        end if;

        -- the window this value now claims, which other values are kept out of
        v_explicit := true;
        if ce_lo is null then ce_lo := cs_lo; ce_hi := cs_hi; end if;

        if s is null and s2 is null then
          if v_to is null and v_op = 'set' then
            -- one sighting of a single-valued field: it holds up to the next recorded
            -- change, unless what was there has a stated end beyond this year (then just the year)
            if not exists (select 1 from jsonb_array_elements(v_rows) value
                            where value -> 'v' <> v_value and value ->> 't' is not null
                              and (value ->> 'lo')::date < cs_lo and (value ->> 'hi')::date > cs_hi) then
              select value into x from jsonb_array_elements(v_rows) value
               where (value ->> 'lo')::date >= cs_lo and value -> 'v' <> v_value
                 and not ((value ->> 'lo')::date < cs_lo)
               order by (value ->> 'lo')::date limit 1;
              if x is not null then
                v_new_to := (x ->> 'f')::date;
                v_new_to_p := coalesce((x ->> 'fp')::public.date_precision, 'year');
                ce_lo := (x ->> 'lo')::date;
                ce_hi := public.precision_end(v_new_to, v_new_to_p);
                if ce_lo < cs_hi then
                  ce_lo := cs_lo; ce_hi := cs_hi; -- starts that same year: just this year
                end if;
              else
                v_new_to := null;
                ce_lo := null; ce_hi := null;
              end if;
              v_explicit := false;
            else
              v_new_to := v_at; v_new_to_p := v_at_p;
            end if;
          else
            v_new_to := coalesce(v_to, v_at);
            v_new_to_p := case when v_to is null then v_at_p else v_to_p end;
          end if;
        end if;
      end if;

      -- other values in the claimed window
      if v_op = 'set' then
        for r in select value from jsonb_array_elements(v_rows) loop
          if r -> 'v' <> v_value then
            v_kind := internal.rec_cut_kind(r, cs_lo, cs_hi, ce_lo, ce_hi, v_explicit);
            if v_kind <> 'fine' then
              v_targets := v_targets || jsonb_build_object('row', r, 'kind', v_kind);
            end if;
          end if;
        end loop;
      end if;
    end if;
  end if;

  -- ---- would any cut change what another source says? ----
  for x in select value from jsonb_array_elements(v_targets) loop
    if internal.rec_cut_hurts(x -> 'row', x ->> 'kind', v_src) then
      v_hurts := v_hurts || x;
    end if;
  end loop;
  if jsonb_array_length(v_hurts) > 0 then
    if v_conflict = 'skip' or (v_conflict = 'dispute' and v_op = 'remove') then
      x := v_hurts -> 0 -> 'row';
      return v_out || jsonb_build_object('outcome', 'conflict',
        'reason', 'it would ' || case v_hurts -> 0 ->> 'kind' when 'trim' then 'end' when 'start' then 'move the start of' when 'split' then 'split' else 'remove' end
          || ' ' || internal.rec_value_label(f, x -> 'v', v_at) || ' (' ||
          internal.rec_span((x->>'f')::date, (x->>'fp')::public.date_precision, (x->>'t')::date, (x->>'tp')::public.date_precision) ||
          '), cited to ' || coalesce((select title from public.sources where id = (x ->> 'src')::uuid), 'another source'));
    elsif v_conflict = 'dispute' then
      -- leave those as they are; this one goes in alongside, marked disputed
      v_dispute := true;
      v_targets := (select coalesce(jsonb_agg(t), '[]') from jsonb_array_elements(v_targets) t
                     where not internal.rec_cut_hurts(t -> 'row', t ->> 'kind', v_src));
      s := null; s2 := null;
      if v_new_to is null and v_mode <> 'starting' then
        v_new_to := coalesce(v_to, v_at);
        v_new_to_p := case when v_to is null then v_at_p else v_to_p end;
      end if;
    end if;
  end if;

  -- ---- write it ----
  for x in select value from jsonb_array_elements(v_targets) loop
    r := x -> 'row';
    v_kind := x ->> 'kind';
    if v_kind = 'trim' then
      execute format('update public.%I set valid_to = $2, valid_to_precision = $3 where id = $1', f ->> 'tbl')
        using (r ->> 'id')::uuid, v_at, v_at_p;
      v_steps := v_steps || to_jsonb('ended ' || internal.rec_value_label(f, r -> 'v', v_at) || ' (' ||
        internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ') by ' || public.fuzzy_label(v_at, v_at_p));
    elsif v_kind = 'start' then
      execute format('update public.%I set valid_from = $2, valid_from_precision = $3 where id = $1', f ->> 'tbl')
        using (r ->> 'id')::uuid, coalesce(v_to, v_new_to, v_at), coalesce(case when v_to is null then v_new_to_p end, v_to_p);
      v_steps := v_steps || to_jsonb('moved the start of ' || internal.rec_value_label(f, r -> 'v', v_at) || ' (' ||
        internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ') to ' ||
        public.fuzzy_label(coalesce(v_to, v_new_to, v_at), coalesce(case when v_to is null then v_new_to_p end, v_to_p)));
    elsif v_kind = 'split' then
      perform internal.rec_copy_from(f ->> 'tbl', (r ->> 'id')::uuid, coalesce(v_to, v_new_to, v_at), coalesce(case when v_to is null then v_new_to_p end, v_to_p, v_at_p));
      execute format('update public.%I set valid_to = $2, valid_to_precision = $3 where id = $1', f ->> 'tbl')
        using (r ->> 'id')::uuid, v_at, v_at_p;
      v_steps := v_steps || to_jsonb('split ' || internal.rec_value_label(f, r -> 'v', v_at) || ' (' ||
        internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ') around ' || v_when);
    elsif v_kind = 'delete' then
      execute format('delete from public.%I where id = $1', f ->> 'tbl') using (r ->> 'id')::uuid;
      v_steps := v_steps || to_jsonb('removed ' || internal.rec_value_label(f, r -> 'v', v_at) || ' (' ||
        internal.rec_span((r->>'f')::date, (r->>'fp')::public.date_precision, (r->>'t')::date, (r->>'tp')::public.date_precision) || ')');
    end if;
  end loop;

  if v_op <> 'remove' and coalesce(v_out ->> 'outcome', '') not in ('cited', 'already') then
    if s is not null or s2 is not null then
      -- widen the neighbour(s), or add a row of our own between them when they're another source's
      if s is not null and s2 is not null then
        if s ->> 'src' is null or (s ->> 'src')::uuid = v_src then
          execute format('update public.%I set valid_to = $2, valid_to_precision = $3, source_id = coalesce(source_id, $4), source_detail = case when source_id is null then $5 else source_detail end where id = $1', f ->> 'tbl')
            using (s ->> 'id')::uuid, (s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision, v_src, v_detail;
          v_steps := v_steps || to_jsonb('carried ' || v_lbl || ' (' || internal.rec_span((s->>'f')::date, (s->>'fp')::public.date_precision, (s->>'t')::date, (s->>'tp')::public.date_precision) || ') on to ' || public.fuzzy_label((s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision));
        else
          perform internal.rec_insert(f, v_entity, v_value, (s ->> 't')::date, (s ->> 'tp')::public.date_precision, (s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision, v_conf, v_src, v_detail, v_note);
          v_steps := v_steps || to_jsonb('added ' || v_lbl || ' ' || internal.rec_span((s ->> 't')::date, (s ->> 'tp')::public.date_precision, (s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision) || ', between the records either side');
        end if;
      elsif s is not null then
        v_new_to := coalesce(v_to, v_at);
        v_new_to_p := case when v_to is null then v_at_p else v_to_p end;
        if s ->> 'src' is null or (s ->> 'src')::uuid = v_src then
          execute format('update public.%I set valid_to = $2, valid_to_precision = $3, source_id = coalesce(source_id, $4), source_detail = case when source_id is null then $5 else source_detail end where id = $1', f ->> 'tbl')
            using (s ->> 'id')::uuid, v_new_to, v_new_to_p, v_src, v_detail;
          v_steps := v_steps || to_jsonb('carried ' || v_lbl || ' (' || internal.rec_span((s->>'f')::date, (s->>'fp')::public.date_precision, (s->>'t')::date, (s->>'tp')::public.date_precision) || ') on to ' || public.fuzzy_label(v_new_to, v_new_to_p));
        else
          perform internal.rec_insert(f, v_entity, v_value, (s ->> 't')::date, (s ->> 'tp')::public.date_precision, v_new_to, v_new_to_p, v_conf, v_src, v_detail, v_note);
          v_steps := v_steps || to_jsonb('added ' || v_lbl || ' ' || internal.rec_span((s ->> 't')::date, (s ->> 'tp')::public.date_precision, v_new_to, v_new_to_p) || ', following on from the record before');
        end if;
      else
        if s2 ->> 'src' is null or (s2 ->> 'src')::uuid = v_src then
          execute format('update public.%I set valid_from = $2, valid_from_precision = $3, source_id = coalesce(source_id, $4), source_detail = case when source_id is null then $5 else source_detail end where id = $1', f ->> 'tbl')
            using (s2 ->> 'id')::uuid, v_at, v_at_p, v_src, v_detail;
          v_steps := v_steps || to_jsonb('started ' || v_lbl || ' (' || internal.rec_span((s2->>'f')::date, (s2->>'fp')::public.date_precision, (s2->>'t')::date, (s2->>'tp')::public.date_precision) || ') from ' || public.fuzzy_label(v_at, v_at_p));
        else
          perform internal.rec_insert(f, v_entity, v_value, v_at, v_at_p, (s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision, v_conf, v_src, v_detail, v_note);
          v_steps := v_steps || to_jsonb('added ' || v_lbl || ' ' || internal.rec_span(v_at, v_at_p, (s2 ->> 'f')::date, (s2 ->> 'fp')::public.date_precision) || ', leading up to the record after');
        end if;
      end if;
    else
      if v_op = 'add' and v_mode = 'seen' and v_to is null then
        v_new_to := v_at; v_new_to_p := v_at_p;   -- a sighting of one of several: just that year
      end if;
      perform internal.rec_insert(f, v_entity, v_value, v_at, v_at_p, v_new_to, coalesce(v_new_to_p, 'year'),
        case when v_dispute then 'disputed' else v_conf end, v_src, v_detail, v_note);
      v_steps := v_steps || to_jsonb('added ' || v_lbl || ' ' || internal.rec_span(v_at, v_at_p, v_new_to, coalesce(v_new_to_p, 'year')) ||
        case when v_dispute then ' (disputed: other sources say otherwise)' else '' end);
    end if;
  end if;

  if jsonb_array_length(v_steps) = 0 then
    return v_out || jsonb_build_object('outcome', coalesce(v_out ->> 'outcome', 'already'), 'steps', '[]'::jsonb);
  end if;
  return v_out || jsonb_build_object('outcome', case when v_out ->> 'outcome' = 'cited' and jsonb_array_length(v_steps) = 1 then 'cited' else 'changed' end,
                                     'steps', v_steps);
end;
$$;
revoke all on function internal.rec_item(jsonb, jsonb) from public;
