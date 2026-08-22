-- Local PostgreSQL-only compatibility bootstrap.
-- A real `supabase db reset` remains the authoritative integration test; this
-- file only supplies the minimum Supabase roles/auth objects for offline SQL
-- syntax and catalog-contract checks without credentials or application data.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    create role supabase_admin nologin;
  end if;
end;
$$;

create schema if not exists auth;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create table if not exists auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb not null default '{}'
);

-- The remote installation has this advisor/event-trigger helper even though it
-- is not represented in 00001..00008. A no-op local body exercises 00009's
-- conditional hardening without pretending to reproduce platform behavior.
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
security definer
as $$
begin
  null;
end;
$$;

drop event trigger if exists ensure_rls;
create event trigger ensure_rls
  on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
