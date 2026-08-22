-- Isolated behavior check for ensure_rls. All objects are rolled back.
begin;

create schema migration_contract_private;
create table public.migration_contract_public_table (id integer);
create table migration_contract_private.migration_contract_private_table (id integer);

do $$
begin
  if not (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'migration_contract_public_table'
  ) then
    raise exception 'ensure_rls did not enable RLS on a new public table';
  end if;

  if (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'migration_contract_private'
      and c.relname = 'migration_contract_private_table'
  ) then
    raise exception 'ensure_rls changed a table outside the public schema';
  end if;
end;
$$;

rollback;
