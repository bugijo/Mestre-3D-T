-- Trigger behavior only. Synthetic rows are isolated in a transaction and
-- rolled back; no remote Auth data or credentials are used.
begin;

insert into auth.users (id, email, raw_user_meta_data)
values
  (
    '00000000-0000-4000-8000-000000000091',
    'local-contract@example.invalid',
    '{"display_name":"Local Contract"}'::jsonb
  ),
  (
    '00000000-0000-4000-8000-000000000092',
    null,
    '{}'::jsonb
  );

do $$
begin
  if not exists (
    select 1
    from public.profiles
    where id = '00000000-0000-4000-8000-000000000091'
      and display_name = 'Local Contract'
  ) then
    raise exception 'handle_new_user did not preserve metadata display_name';
  end if;

  if not exists (
    select 1
    from public.profiles
    where id = '00000000-0000-4000-8000-000000000092'
      and display_name = ''
  ) then
    raise exception 'handle_new_user did not provide the required empty fallback';
  end if;
end;
$$;

rollback;
