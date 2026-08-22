-- Catalog-only assertion for the uniqueness required by server/persistence.mjs.
do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.session_events'::regclass
      and c.contype = 'u'
      and (
        select array_agg(a.attname order by key_column.ordinality)
        from unnest(c.conkey) with ordinality as key_column(attnum, ordinality)
        join pg_attribute a
          on a.attrelid = c.conrelid
         and a.attnum = key_column.attnum
      ) = array['session_code', 'action_id']::name[]
  ) then
    raise exception 'Missing UNIQUE (session_code, action_id) on public.session_events';
  end if;
end;
$$;
