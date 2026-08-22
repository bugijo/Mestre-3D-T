-- Requires the server persistence path that upserts with
-- onConflict=session_code,action_id and ignoreDuplicates=true.

-- Keep the preflight and DDL in one statement/lock window so a concurrent
-- writer cannot introduce a duplicate between validation and constraint build.
do $$
begin
  execute 'lock table public.session_events in share row exclusive mode';

  if exists (
    select 1
    from public.session_events
    group by session_code, action_id
    having count(*) > 1
  ) then
    raise exception using
      errcode = '23505',
      message = '00010 blocked: duplicate (session_code, action_id) groups exist',
      hint = 'Run tests/00010_action_id_preflight.sql and reconcile duplicates before retrying.';
  end if;

  if not exists (
    select 1
    from pg_constraint constraint_definition
    where constraint_definition.conrelid = 'public.session_events'::regclass
      and constraint_definition.contype = 'u'
      and (
        select array_agg(attribute.attname order by key_column.ordinality)
        from unnest(constraint_definition.conkey) with ordinality
          as key_column(attnum, ordinality)
        join pg_attribute attribute
          on attribute.attrelid = constraint_definition.conrelid
         and attribute.attnum = key_column.attnum
      ) = array['session_code', 'action_id']::name[]
  ) then
    execute $ddl$
      alter table public.session_events
        add constraint session_events_session_code_action_id_key
        unique (session_code, action_id)
    $ddl$;
  end if;
end;
$$;
